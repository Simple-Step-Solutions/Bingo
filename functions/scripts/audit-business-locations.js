/**
 * Read-only: list the businesses verifyVisit will now refuse for having no
 * location.
 *
 * verifyVisit used to skip the geofence for any business without a valid pin,
 * so its code worked from anywhere. It now refuses a PHYSICAL business with no
 * pin ("This business's location isn't set up yet...") and only skips the
 * geofence for businesses marked online: true. A business that is really
 * online-only but predates the online flag, or a shop whose address never
 * geocoded, will start refusing players the moment that deploys.
 *
 * Run this BEFORE deploying, and fix each one it lists in Chamber Manager:
 * either tick "Online only, no storefront", or search the address and pick it.
 *
 * Usage
 * -----
 *   gcloud auth application-default login
 *
 *   FIRESTORE_DATABASE_ID=ai-studio-b22a3d46-2072-4ec8-b7cc-b2370d5fdd10 \
 *   GOOGLE_CLOUD_PROJECT=sss-hvgcc-bingo \
 *     node functions/scripts/audit-business-locations.js
 *
 * Writes nothing. There is no --apply.
 */
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { locationRule } = require('../lib/visitRecord');

const databaseId = process.env.FIRESTORE_DATABASE_ID;
const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;

if (!databaseId) {
  console.error('FIRESTORE_DATABASE_ID is required.');
  console.error('The app runs on a named database; without this the script');
  console.error('reads an empty (default) database and reports nothing.');
  process.exit(1);
}
if (!projectId) {
  console.error('GOOGLE_CLOUD_PROJECT is required (e.g. sss-hvgcc-bingo).');
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(databaseId);

async function main() {
  console.log(`project  ${projectId}`);
  console.log(`database ${databaseId}\n`);

  const snap = await db.collection('businesses').get();
  if (snap.empty) {
    console.error('No business documents found. Check FIRESTORE_DATABASE_ID.');
    process.exit(1);
  }

  const counts = { geofence: 0, online: 0, no_location: 0 };
  for (const doc of snap.docs) {
    const b = doc.data();
    const rule = locationRule(b);
    counts[rule] += 1;
    if (rule === 'no_location') {
      console.log(`  NO PIN  ${doc.id}  ${b.name || '(no name)'}  [${b.town || 'no town'}]  ` +
        `address="${b.address || ''}"  lat=${b.lat} lng=${b.lng}`);
    }
  }

  console.log(`\n${snap.size} businesses: ${counts.geofence} with a pin, ` +
    `${counts.online} online only, ${counts.no_location} with NO pin (players will be refused).`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
