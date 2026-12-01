/**
 * One-off: move visitor IP, device and GPS off existing completions.
 *
 * Business owners can read completions for their own business. Completions
 * used to carry ip, userAgent, appCheck, reportedLat and reportedLng, so an
 * owner could see each visitor's network, browser and GPS fix. verifyVisit now
 * writes those to completion_evidence/{completionId}, which only the chamber
 * can read. This moves the same fields off every completion written before
 * that change.
 *
 * Safe to run at any time after the new functions are deployed, and safe to
 * run twice: a completion that no longer carries the fields is skipped, and a
 * field already present on the evidence document is never overwritten.
 * reviewSuspiciousActivity reads the evidence document and falls back to the
 * old fields, so it gives the same answers before, during and after.
 *
 * Each completion and its evidence document are written in one batch, so a
 * failure part-way never loses a field: either both changed or neither did.
 *
 * Usage
 * -----
 *   gcloud auth application-default login
 *
 *   # Report what would move, without writing anything:
 *   FIRESTORE_DATABASE_ID=ai-studio-b22a3d46-2072-4ec8-b7cc-b2370d5fdd10 \
 *   GOOGLE_CLOUD_PROJECT=sss-hvgcc-bingo \
 *     node functions/scripts/move-completion-evidence.js
 *
 *   # Apply:
 *   ... node functions/scripts/move-completion-evidence.js --apply
 */
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { EVIDENCE_FIELDS } = require('../lib/visitRecord');

const apply = process.argv.includes('--apply');
const databaseId = process.env.FIRESTORE_DATABASE_ID;
const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;

if (!databaseId) {
  console.error('FIRESTORE_DATABASE_ID is required.');
  console.error('The app runs on a named database; without this the script');
  console.error('reads an empty (default) database and reports zero completions.');
  process.exit(1);
}
if (!projectId) {
  console.error('GOOGLE_CLOUD_PROJECT is required (e.g. sss-hvgcc-bingo).');
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(databaseId);

// Two writes per completion, well under the 500-write batch limit.
const PER_BATCH = 200;

async function main() {
  console.log(`project  ${projectId}`);
  console.log(`database ${databaseId}`);
  console.log(apply ? 'mode     APPLY\n' : 'mode     dry run (pass --apply to write)\n');

  const snap = await db.collection('completions').get();
  if (snap.empty) {
    console.error('No completions found. Check FIRESTORE_DATABASE_ID.');
    process.exit(1);
  }

  const toMove = snap.docs.filter(d => EVIDENCE_FIELDS.some(k => k in d.data()));
  console.log(`${snap.size} completions, ${toMove.length} still carry visitor evidence.`);

  let moved = 0;
  let failed = 0;

  for (let i = 0; i < toMove.length; i += PER_BATCH) {
    const chunk = toMove.slice(i, i + PER_BATCH);
    const evidenceRefs = chunk.map(d => db.collection('completion_evidence').doc(d.id));
    const existing = await db.getAll(...evidenceRefs);

    const batch = db.batch();
    chunk.forEach((d, j) => {
      const data = d.data();
      const already = existing[j].exists ? existing[j].data() : {};

      const evidence = {};
      for (const k of EVIDENCE_FIELDS) {
        if (k in data && (already[k] === undefined || already[k] === null)) evidence[k] = data[k];
      }
      if (!existing[j].exists) {
        Object.assign(evidence, {
          completionId: d.id,
          userId: data.userId || null,
          businessId: data.businessId || null,
          eventId: data.eventId || null,
          timestampIso: data.timestampIso || null,
          movedFromCompletion: true,
        });
        if (data.timestamp) evidence.timestamp = data.timestamp;
      }

      const strip = {};
      for (const k of EVIDENCE_FIELDS) if (k in data) strip[k] = FieldValue.delete();

      if (!apply) {
        console.log(`  would move  ${d.id}  ${Object.keys(strip).join(', ')}`);
        return;
      }
      batch.set(evidenceRefs[j], evidence, { merge: true });
      batch.update(d.ref, strip);
    });

    if (apply) {
      try {
        await batch.commit();
        moved += chunk.length;
        console.log(`  moved ${moved} of ${toMove.length}`);
      } catch (err) {
        failed += chunk.length;
        console.error(`  FAIL  batch starting ${chunk[0].id}: ${err.message}`);
      }
    } else {
      moved += chunk.length;
    }
  }

  console.log(`\n${moved} ${apply ? 'moved' : 'to move'}, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
