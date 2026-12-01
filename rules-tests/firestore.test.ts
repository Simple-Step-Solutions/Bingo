/**
 * Firestore security rules tests.
 *
 * Run with:  npm run test:rules
 * (that wraps `firebase emulators:exec`, which needs a JRE on PATH)
 *
 * Every test here corresponds to a hole found in the Phase 0 review, or to a
 * property Phase 2 depends on. If one starts failing, a real exploit has been
 * reopened.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, getDocs, addDoc, query, where, orderBy, limit, serverTimestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'sss-hvgcc-bingo-rules-test';
const BOOTSTRAP_EMAIL = 'logan@simplestepsolutions.com';

let env: RulesTestEnvironment;

/**
 * The claims syncRoleClaims gives each staff fixture. Rules read the role from
 * the token only, so a fixture's role document means nothing without these.
 */
const FIXTURE_CLAIMS: Record<string, Record<string, unknown>> = {
  chamber1: { role: 'chamber' },
  admin1: { role: 'admin' },
  bizowner: { role: 'business', bid: 'bizA' },
};

/** An authed context with a verified email and the fixture's role claim, if any. */
const authed = (uid: string, email = `${uid}@example.com`, emailVerified = true) =>
  env.authenticatedContext(uid, {
    email, email_verified: emailVerified, ...(FIXTURE_CLAIMS[uid] || {}),
  }).firestore();

/**
 * An authed context carrying a role claim, which is what syncRoleClaims
 * produces and what the rules read first.
 */
const authedAs = (uid: string, claims: Record<string, unknown>, email = `${uid}@example.com`) =>
  env.authenticatedContext(uid, { email, email_verified: true, ...claims }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  // Seed with rules disabled.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/player1'), {
      uid: 'player1', email: 'player1@example.com', displayName: 'Player One',
      role: 'player', roleSelected: true, town: 'Yorktown',
    });
    await setDoc(doc(db, 'users/player2'), {
      uid: 'player2', email: 'player2@example.com', displayName: 'Player Two',
      role: 'player', roleSelected: true, town: 'Yorktown',
    });
    await setDoc(doc(db, 'users/newbie'), {
      uid: 'newbie', email: 'newbie@example.com', displayName: 'New Bie',
      role: 'player', roleSelected: false, town: '',
    });
    await setDoc(doc(db, 'users/chamber1'), {
      uid: 'chamber1', email: 'chamber1@example.com', role: 'chamber',
      roleSelected: true, town: 'Yorktown',
    });
    await setDoc(doc(db, 'users/admin1'), {
      uid: 'admin1', email: 'admin1@example.com', role: 'admin',
      roleSelected: true, town: 'Yorktown',
    });
    await setDoc(doc(db, 'users/bizowner'), {
      uid: 'bizowner', email: 'bizowner@example.com', role: 'business',
      roleSelected: true, businessId: 'bizA',
    });
    // Has a chamber CLAIM but a player document. Proves the claim path works
    // on its own, which is what the rules will rely on after step 8.
    await setDoc(doc(db, 'users/claimchamber'), {
      uid: 'claimchamber', email: 'claimchamber@example.com',
      role: 'player', roleSelected: true,
    });

    await setDoc(doc(db, 'businesses/bizA'), { name: 'Cafe A', town: 'Yorktown' });
    await setDoc(doc(db, 'businesses/bizB'), { name: 'Shop B', town: 'Peekskill' });

    await setDoc(doc(db, 'business_secrets/bizA'), {
      businessId: 'bizA', code: 'HVG-A2K7-QW9Z-M4TR-P8XN', codeHash: 'deadbeef',
    });
    await setDoc(doc(db, 'business_secrets/bizB'), {
      businessId: 'bizB', code: 'HVG-ZZZZ-ZZZZ-ZZZZ-ZZZZ', codeHash: 'cafebabe',
    });
    await setDoc(doc(db, 'code_index/deadbeef'), { businessId: 'bizA', active: true });
    await setDoc(doc(db, 'claim_requests/bizA_player2'), {
      uid: 'player2', email: 'player2@example.com', businessId: 'bizA', businessName: 'Cafe A',
      source: 'code', status: 'pending',
    });

    // Pre-event board, keyed by uid alone.
    await setDoc(doc(db, 'boards/player1'), {
      cells: ['bizA', 'bizB', 'FREE'], size: 3, town: 'Yorktown', userId: 'player1',
    });
    // Event-scoped board: ownership lives in the document, not the id.
    await setDoc(doc(db, 'boards/evt1_player2'), {
      cells: ['bizB', 'bizA', 'FREE'], size: 3, town: 'Yorktown',
      userId: 'player2', eventId: 'evt1',
    });

    await setDoc(doc(db, 'events/evt1'), {
      name: 'Fall Bingo 2026', status: 'active',
      startsAt: null, endsAt: null, boardSize: 3, difficulty: 50,
    });
    await setDoc(doc(db, 'events/evt0'), {
      name: 'Spring Bingo 2026', status: 'archived',
      startsAt: null, endsAt: null, boardSize: 3, difficulty: 50,
    });

    await setDoc(doc(db, 'completions/player1_bizA'), {
      userId: 'player1', businessId: 'bizA', town: 'Yorktown',
    });
    await setDoc(doc(db, 'completions/player2_bizB'), {
      userId: 'player2', businessId: 'bizB', town: 'Peekskill',
    });
    await setDoc(doc(db, 'completion_evidence/player1_bizA'), {
      completionId: 'player1_bizA', userId: 'player1', businessId: 'bizA',
      ip: '203.0.113.7', userAgent: 'Mozilla/5.0', appCheck: 'absent',
      reportedLat: 41.29, reportedLng: -73.92,
    });

    await setDoc(doc(db, 'wins/player1'), {
      userId: 'player1', userName: 'Player One', redeemed: false,
    });
    await setDoc(doc(db, 'wins/evt1_player2'), {
      userId: 'player2', userName: 'Player Two', redeemed: false, eventId: 'evt1',
    });
    await setDoc(doc(db, 'verification_attempts/a1'), {
      uid: 'player1', outcome: 'out_of_range', distanceM: 4200,
    });
    await setDoc(doc(db, 'rate_limits/verify_player1'), { count: 1, windowStart: 0 });

    await setDoc(doc(db, 'raffle_entries/r1'), {
      userId: 'player1', userName: 'Player One', userEmail: 'player1@example.com',
    });
    await setDoc(doc(db, 'raffle_entries/r2'), {
      userId: 'player2', userName: 'Player Two', userEmail: 'player2@example.com',
    });

    // Keyed by the token hash, and carrying no plaintext.
    await setDoc(doc(db, 'invites/a1b2c3hash'), {
      role: 'chamber', used: false,
      expiresAt: '2099-01-01T00:00:00.000Z', createdBy: 'admin1',
      emailHint: 'someone@a-real-business.com',
    });

    await setDoc(doc(db, 'settings/global'), { boardSize: 3, difficulty: 50 });
    await setDoc(doc(db, 'notifications/n1'), {
      userId: 'all', message: 'hi', type: 'info', timestamp: '2026-11-01T00:00:00.000Z',
    });
    // Personal ones name a business, which is exactly what must not leak.
    await setDoc(doc(db, 'notifications/n2'), {
      userId: 'player2', message: 'You now manage Cafe A.', type: 'info',
      timestamp: '2026-11-02T00:00:00.000Z',
    });
    await setDoc(doc(db, 'notifications/n3'), {
      userId: 'player1', message: 'Your claim was approved.', type: 'info',
      timestamp: '2026-11-03T00:00:00.000Z',
    });
  });
});

// ---------------------------------------------------------------------------

describe('privilege escalation', () => {
  test('a player cannot promote themselves to admin', async () => {
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { role: 'admin' }));
  });

  test('a player cannot promote themselves to chamber', async () => {
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { role: 'chamber' }));
  });

  test('THE ORIGINAL HOLE: a new user cannot pick admin during role selection', async () => {
    const db = authed('newbie');
    await assertFails(
      setDoc(doc(db, 'users/newbie'), { role: 'admin', roleSelected: true }, { merge: true }),
    );
  });

  test('a new user cannot pick chamber during role selection', async () => {
    const db = authed('newbie');
    await assertFails(
      setDoc(doc(db, 'users/newbie'), { role: 'chamber', roleSelected: true }, { merge: true }),
    );
  });

  test('a new user CAN complete role selection as a player', async () => {
    const db = authed('newbie');
    await assertSucceeds(
      setDoc(doc(db, 'users/newbie'), { role: 'player', roleSelected: true }, { merge: true }),
    );
  });

  test('role selection cannot be replayed once roleSelected is true', async () => {
    const db = authed('player1');
    await assertFails(
      setDoc(doc(db, 'users/player1'), { role: 'chamber', roleSelected: true }, { merge: true }),
    );
  });

  test('a signup cannot create its own doc as admin', async () => {
    const db = authed('fresh');
    await assertFails(setDoc(doc(db, 'users/fresh'), {
      uid: 'fresh', email: 'fresh@example.com', displayName: '',
      role: 'admin', roleSelected: false, town: '',
    }));
  });

  test('a signup cannot create its doc pre-selected', async () => {
    const db = authed('fresh');
    await assertFails(setDoc(doc(db, 'users/fresh'), {
      uid: 'fresh', email: 'fresh@example.com', displayName: '',
      role: 'player', roleSelected: true, town: '',
    }));
  });

  test('a signup cannot smuggle extra fields into its own doc', async () => {
    const db = authed('fresh');
    await assertFails(setDoc(doc(db, 'users/fresh'), {
      uid: 'fresh', email: 'fresh@example.com', displayName: '',
      role: 'player', roleSelected: false, town: '', businessId: 'bizA',
    }));
  });

  test('a signup cannot claim an email it does not own', async () => {
    const db = authed('fresh', 'fresh@example.com');
    await assertFails(setDoc(doc(db, 'users/fresh'), {
      uid: 'fresh', email: BOOTSTRAP_EMAIL, displayName: '',
      role: 'player', roleSelected: false, town: '',
    }));
  });

  test('the real client bootstrap still works', async () => {
    const db = authed('fresh');
    await assertSucceeds(setDoc(doc(db, 'users/fresh'), {
      uid: 'fresh', email: 'fresh@example.com', displayName: '',
      role: 'player', roleSelected: false, town: '',
    }));
  });

  test('chamber staff cannot change anyone role', async () => {
    const db = authed('chamber1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { role: 'chamber' }));
  });

  test('chamber staff cannot rewrite a user email', async () => {
    const db = authed('chamber1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { email: 'attacker@evil.com' }));
  });

  test('chamber staff cannot link a user to a business', async () => {
    // businessId now implies a custom claim, so it has to move through
    // setUserRole or the token and the document drift apart.
    const db = authed('chamber1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { businessId: 'bizA' }));
  });

  test('even an admin cannot change a role directly any more', async () => {
    // Role changes go through the setUserRole callable, which moves the claim
    // in the same operation and revokes refresh tokens on demotion.
    const db = authed('admin1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { role: 'business' }));
  });

  test('the hardcoded bootstrap email no longer grants anything', async () => {
    // It used to be trusted in the rules. It is now a server-side check inside
    // the bootstrapAdmin callable, so holding the address proves nothing here.
    const db = authed('boot', BOOTSTRAP_EMAIL, true);
    await assertFails(setDoc(doc(db, 'settings/global'), { boardSize: 9 }, { merge: true }));
  });
});

describe('custom claims (the only source of a role)', () => {
  test('a chamber CLAIM grants chamber access with a player document', async () => {
    const db = authedAs('claimchamber', { role: 'chamber' });
    await assertSucceeds(getDocs(collection(db, 'users')));
    await assertSucceeds(setDoc(doc(db, 'settings/global'), { boardSize: 4 }, { merge: true }));
  });

  test('a staff DOCUMENT alone grants nothing without the claim', async () => {
    // The dual-trust fallback is gone. Only the server can set a claim, so a
    // rules mistake that ever let a user write their own role document would
    // no longer hand them staff access.
    const db = authedAs('chamber1', {});
    await assertFails(getDocs(collection(db, 'users')));
    const owner = authedAs('bizowner', {});
    await assertFails(
      getDocs(query(collection(owner, 'completions'), where('businessId', '==', 'bizA'))),
    );
  });

  test('DOCUMENTED LAG: a stale chamber claim still works after demotion', async () => {
    // Rules cannot check token revocation, so a demoted user keeps rule-level
    // access until their token refreshes, up to an hour. This is asserted so
    // nobody "fixes" it here instead of in the callables, which do check
    // tokensValidAfterTime. If this test starts failing, check that the
    // callables still enforce it.
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/claimchamber'),
        { role: 'player' }, { merge: true });
    });
    const db = authedAs('claimchamber', { role: 'chamber' });
    await assertSucceeds(getDocs(collection(db, 'users')));
  });

  test('a forged-looking claim is still just a claim the server signed', async () => {
    // Sanity check that an absent claim means player, not "no role at all".
    const db = authedAs('player1', {});
    await assertFails(getDocs(collection(db, 'users')));
  });

  test('a business claim scopes completions without a document read', async () => {
    const db = authedAs('bizowner', { role: 'business', bid: 'bizA' });
    await assertSucceeds(
      getDocs(query(collection(db, 'completions'), where('businessId', '==', 'bizA'))),
    );
    await assertFails(
      getDocs(query(collection(db, 'completions'), where('businessId', '==', 'bizB'))),
    );
  });
});

describe('profile self-edits still work', () => {
  test('a player can update ordinary profile fields', async () => {
    const db = authed('player1');
    await assertSucceeds(updateDoc(doc(db, 'users/player1'), {
      displayName: 'Renamed', lastActive: 'now',
      currentLocation: { lat: 41.2, lng: -73.8 },
    }));
  });

  test('a player can register an FCM token', async () => {
    const db = authed('player1');
    await assertSucceeds(updateDoc(doc(db, 'users/player1'), { fcmTokens: ['abc'] }));
  });

  test('a player cannot link themselves to a business', async () => {
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { businessId: 'bizA' }));
  });

  test('a player cannot edit another user', async () => {
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'users/player2'), { displayName: 'hacked' }));
  });

  test('a player cannot read another user profile', async () => {
    const db = authed('player1');
    await assertFails(getDoc(doc(db, 'users/player2')));
  });

  test('a player cannot list all users', async () => {
    const db = authed('player1');
    await assertFails(getDocs(collection(db, 'users')));
  });

  test('a player cannot delete anyone', async () => {
    const db = authed('player1');
    await assertFails(deleteDoc(doc(db, 'users/player1')));
  });
});

describe('boards are server-owned', () => {
  test('a player CAN read their own board', async () => {
    const db = authed('player1');
    await assertSucceeds(getDoc(doc(db, 'boards/player1')));
  });

  test('THE STRIP-MALL ATTACK: a player cannot write their own board', async () => {
    // Rewriting the board to nine businesses in one plaza wins the game in ten
    // minutes without leaving the parking lot, and is far cheaper than
    // spoofing GPS nine times.
    const db = authed('player1');
    await assertFails(setDoc(doc(db, 'boards/player1'), {
      cells: ['bizA', 'bizA', 'bizA'], size: 3,
    }));
  });

  test('a player cannot read another player board', async () => {
    const db = authed('player1');
    await assertFails(getDoc(doc(db, 'boards/player2')));
  });

  test('not even chamber or admin can write a board', async () => {
    const chamber = authed('chamber1');
    await assertFails(setDoc(doc(chamber, 'boards/player1'), { cells: [], size: 3 }));
    const admin = authed('admin1');
    await assertFails(setDoc(doc(admin, 'boards/player1'), { cells: [], size: 3 }));
  });

  test('chamber CAN read boards for support', async () => {
    const db = authed('chamber1');
    await assertSucceeds(getDoc(doc(db, 'boards/player1')));
  });

  test('THE PROFILE BOARD: a player cannot write a board onto their own profile', async () => {
    // ensureBoard used to copy users/{uid}.bingoBoard into boards/, so a
    // one-square board written here won the game on a single scan.
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'users/player1'), { bingoBoard: ['bizA'] }));
    await assertFails(updateDoc(doc(db, 'users/player1'), {
      bingoBoard: ['bizA', 'FREE', 'bizB', 'x', 'x', 'x', 'x', 'x', 'x'],
    }));
    await assertFails(updateDoc(doc(db, 'users/player1'), { boardSize: 1 }));
  });

  test('nor smuggle one in during role selection', async () => {
    const db = authed('newbie');
    await assertFails(updateDoc(doc(db, 'users/newbie'), {
      role: 'player', roleSelected: true, bingoBoard: ['bizA'],
    }));
  });

  test('the Profile reset button can still clear the old board field', async () => {
    const db = authed('player1');
    await assertSucceeds(setDoc(doc(db, 'users/player1'),
      { bingoBoard: [], onboardingComplete: false }, { merge: true }));
  });

  test('an account still carrying an old board can edit other fields', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'users/player1'), { bingoBoard: ['bizA', 'bizB'] });
    });
    const db = authed('player1');
    await assertSucceeds(updateDoc(doc(db, 'users/player1'), { displayName: 'Still Me' }));
  });
});

describe('business codes are unguessable', () => {
  test('a player cannot read any business secret', async () => {
    const db = authed('player1');
    await assertFails(getDoc(doc(db, 'business_secrets/bizA')));
    await assertFails(getDocs(collection(db, 'business_secrets')));
  });

  test('a business owner CAN read their own secret', async () => {
    const db = authed('bizowner');
    await assertSucceeds(getDoc(doc(db, 'business_secrets/bizA')));
  });

  test('a business owner cannot read another business secret', async () => {
    const db = authed('bizowner');
    await assertFails(getDoc(doc(db, 'business_secrets/bizB')));
  });

  test('nobody can list business secrets, not even chamber', async () => {
    // A list would hand over every code in the game in one request.
    const db = authed('chamber1');
    await assertFails(getDocs(collection(db, 'business_secrets')));
    await assertSucceeds(getDoc(doc(db, 'business_secrets/bizA')));
  });

  test('nobody can read the code index at all', async () => {
    for (const uid of ['player1', 'bizowner', 'chamber1', 'admin1']) {
      const db = authed(uid);
      await assertFails(getDoc(doc(db, 'code_index/deadbeef')));
    }
  });

  test('claim requests: chamber reads them, the requester reads their own, nobody else', async () => {
    await assertSucceeds(getDoc(doc(authed('chamber1'), 'claim_requests/bizA_player2')));
    await assertSucceeds(getDocs(collection(authed('chamber1'), 'claim_requests')));
    await assertSucceeds(getDoc(doc(authed('player2'), 'claim_requests/bizA_player2')));
    // It carries the requester's email.
    await assertFails(getDoc(doc(authed('player1'), 'claim_requests/bizA_player2')));
    await assertFails(getDocs(collection(authed('player1'), 'claim_requests')));
  });

  test('nobody can create or approve a claim request from the browser', async () => {
    // Approving one grants the business role, so it only happens in decideClaimRequest.
    await assertFails(setDoc(doc(authed('player1'), 'claim_requests/bizB_player1'), {
      uid: 'player1', businessId: 'bizB', status: 'pending',
    }));
    await assertFails(setDoc(doc(authed('chamber1'), 'claim_requests/bizA_player2'), { status: 'approved' }, { merge: true }));
    await assertFails(setDoc(doc(authed('player2'), 'claim_requests/bizA_player2'), { status: 'approved' }, { merge: true }));
  });

  test('nobody can write a secret or an index entry', async () => {
    const db = authed('admin1');
    await assertFails(setDoc(doc(db, 'business_secrets/bizA'), { code: 'MINE' }, { merge: true }));
    await assertFails(setDoc(doc(db, 'code_index/deadbeef'), { businessId: 'bizB' }, { merge: true }));
  });

  test('codes cannot be smuggled back onto the public business document', async () => {
    const db = authed('chamber1');
    await assertFails(setDoc(doc(db, 'businesses/bizA'),
      { qrCode: 'CHAMBER_bizA' }, { merge: true }));
    await assertFails(setDoc(doc(db, 'businesses/bizA'),
      { nfcId: '04:A2:B3' }, { merge: true }));
  });
});

describe('completions are server-written', () => {
  test('a player cannot forge a completion', async () => {
    // This is what made the geofence, the duplicate check and the pause switch
    // all skippable: they were client-side ifs guarding an unguarded addDoc.
    const db = authed('player1');
    await assertFails(addDoc(collection(db, 'completions'), {
      userId: 'player1', businessId: 'bizB', town: 'Peekskill',
    }));
    await assertFails(setDoc(doc(db, 'completions/player1_bizB'), {
      userId: 'player1', businessId: 'bizB',
    }));
  });

  test('not even chamber can create a completion directly', async () => {
    const db = authed('chamber1');
    await assertFails(addDoc(collection(db, 'completions'), {
      userId: 'player1', businessId: 'bizB',
    }));
  });

  test('a completion cannot be edited after the fact', async () => {
    const db = authed('admin1');
    await assertFails(updateDoc(doc(db, 'completions/player1_bizA'), { businessId: 'bizB' }));
  });

  test('chamber can still delete a completion', async () => {
    const db = authed('chamber1');
    await assertSucceeds(deleteDoc(doc(db, 'completions/player1_bizA')));
  });
});

describe('completion evidence is chamber only', () => {
  test('chamber and admin can read visitor IP, device and GPS', async () => {
    for (const db of [authed('chamber1'), authed('admin1'), authedAs('claimchamber', { role: 'chamber' })]) {
      await assertSucceeds(getDoc(doc(db, 'completion_evidence/player1_bizA')));
      await assertSucceeds(getDocs(collection(db, 'completion_evidence')));
    }
  });

  test('THE LEAK: the owner of the visited business cannot read it', async () => {
    // They can read the completion itself, which is the point: who and when,
    // not where the visitor's phone was or what network it was on.
    const owner = authed('bizowner');
    await assertSucceeds(getDoc(doc(owner, 'completions/player1_bizA')));
    await assertFails(getDoc(doc(owner, 'completion_evidence/player1_bizA')));
    await assertFails(getDocs(query(collection(owner, 'completion_evidence'),
      where('businessId', '==', 'bizA'))));

    const claimOwner = authedAs('bizowner', { role: 'business', bid: 'bizA' });
    await assertFails(getDoc(doc(claimOwner, 'completion_evidence/player1_bizA')));
  });

  test('the player cannot read their own evidence, nor anyone else', async () => {
    const own = authed('player1');
    await assertFails(getDoc(doc(own, 'completion_evidence/player1_bizA')));
    await assertFails(getDocs(query(collection(own, 'completion_evidence'),
      where('userId', '==', 'player1'))));
    await assertFails(getDoc(doc(authed('player2'), 'completion_evidence/player1_bizA')));
  });

  test('nobody can write or delete it, not even admin', async () => {
    for (const uid of ['player1', 'bizowner', 'chamber1', 'admin1']) {
      const db = authed(uid);
      await assertFails(setDoc(doc(db, 'completion_evidence/player1_bizA'), { ip: '1.1.1.1' }, { merge: true }));
      await assertFails(setDoc(doc(db, 'completion_evidence/new1'), { userId: uid }));
      await assertFails(deleteDoc(doc(db, 'completion_evidence/player1_bizA')));
    }
  });
});

describe('wins and verification attempts', () => {
  test('a player can see their own win but not write one', async () => {
    const db = authed('player1');
    await assertSucceeds(getDoc(doc(db, 'wins/player1')));
    await assertFails(setDoc(doc(db, 'wins/player1'), { redeemed: true }, { merge: true }));
  });

  test('a player cannot declare themselves a winner', async () => {
    const db = authed('player2');
    await assertFails(setDoc(doc(db, 'wins/player2'), {
      userId: 'player2', redeemed: false,
    }));
  });

  test('a player cannot see another player win', async () => {
    const db = authed('player2');
    await assertFails(getDoc(doc(db, 'wins/player1')));
  });

  test('rejected attempts are visible to chamber and nobody else', async () => {
    const chamber = authed('chamber1');
    await assertSucceeds(getDocs(collection(chamber, 'verification_attempts')));

    const player = authed('player1');
    await assertFails(getDocs(collection(player, 'verification_attempts')));
    await assertFails(getDoc(doc(player, 'verification_attempts/a1')));
  });

  test('nobody can delete the evidence', async () => {
    const db = authed('admin1');
    await assertFails(deleteDoc(doc(db, 'verification_attempts/a1')));
  });
});

describe('rate limits', () => {
  test('nobody can read or clear their own rate limit bucket', async () => {
    for (const uid of ['player1', 'chamber1', 'admin1']) {
      const db = authed(uid);
      await assertFails(getDoc(doc(db, 'rate_limits/verify_player1')));
      await assertFails(deleteDoc(doc(db, 'rate_limits/verify_player1')));
    }
  });
});

describe('PII exposure', () => {
  test('a player cannot list every raffle entry', async () => {
    const db = authed('player1');
    await assertFails(getDocs(collection(db, 'raffle_entries')));
  });

  test('a player CAN list their own raffle entries', async () => {
    const db = authed('player1');
    await assertSucceeds(
      getDocs(query(collection(db, 'raffle_entries'), where('userId', '==', 'player1'))),
    );
  });

  test('THE RAFFLE STUFFING: a player cannot write raffle entries directly', async () => {
    // The draw picks per entry, so unlimited client creates bought unlimited
    // odds with no completions. enterRaffle is the only way in now.
    const db = authed('player1');
    await assertFails(addDoc(collection(db, 'raffle_entries'), {
      userId: 'player1', userName: 'x', userEmail: 'x',
    }));
    await assertFails(setDoc(doc(db, 'raffle_entries/legacy_player1'), { userId: 'player1' }));
    await assertFails(updateDoc(doc(db, 'raffle_entries/r1'), { userName: 'renamed' }));
  });

  test('chamber still cannot add raffle entries by hand, but can remove them', async () => {
    const db = authed('chamber1');
    await assertFails(addDoc(collection(db, 'raffle_entries'), { userId: 'chamber1' }));
    await assertSucceeds(deleteDoc(doc(db, 'raffle_entries/r1')));
  });

  test('a player cannot query another user raffle entries', async () => {
    const db = authed('player1');
    await assertFails(
      getDocs(query(collection(db, 'raffle_entries'), where('userId', '==', 'player2'))),
    );
  });

  test('a player cannot list every completion', async () => {
    const db = authed('player1');
    await assertFails(getDocs(collection(db, 'completions')));
  });

  test('a player CAN list their own completions', async () => {
    const db = authed('player1');
    await assertSucceeds(
      getDocs(query(collection(db, 'completions'), where('userId', '==', 'player1'))),
    );
  });

  test('a business owner CAN list completions for their own business', async () => {
    const db = authed('bizowner');
    await assertSucceeds(
      getDocs(query(collection(db, 'completions'), where('businessId', '==', 'bizA'))),
    );
  });

  test('a business owner cannot list completions for another business', async () => {
    const db = authed('bizowner');
    await assertFails(
      getDocs(query(collection(db, 'completions'), where('businessId', '==', 'bizB'))),
    );
  });

  test('chamber staff can still list everything they need', async () => {
    const db = authed('chamber1');
    await assertSucceeds(getDocs(collection(db, 'completions')));
    await assertSucceeds(getDocs(collection(db, 'raffle_entries')));
    await assertSucceeds(getDocs(collection(db, 'users')));
  });
});

describe('invites', () => {
  test('a player cannot list invites', async () => {
    const db = authed('player1');
    await assertFails(getDocs(collection(db, 'invites')));
  });

  test('a player cannot read a single invite', async () => {
    const db = authed('player1');
    await assertFails(getDoc(doc(db, 'invites/a1b2c3hash')));
  });

  test('a player cannot query an invite by token', async () => {
    const db = authed('player1');
    await assertFails(
      getDocs(query(collection(db, 'invites'), where('token', '==', 'SECRETTOKEN'))),
    );
  });

  test('nobody can replay a spent invite', async () => {
    const db = authed('chamber1');
    await assertFails(updateDoc(doc(db, 'invites/a1b2c3hash'), { used: false }));
  });

  test('a player cannot mark an invite used', async () => {
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'invites/a1b2c3hash'), { used: true, usedBy: 'player1' }));
  });

  test('chamber can read invites but no longer create them directly', async () => {
    // Creation moved to the createInvite callable, which generates the token
    // with a CSPRNG and stores only its hash. A client-written invite would
    // have to carry a plaintext token, defeating the point.
    const db = authed('chamber1');
    await assertSucceeds(getDocs(collection(db, 'invites')));
    await assertFails(addDoc(collection(db, 'invites'), {
      token: 'X', role: 'business', used: false, createdBy: 'chamber1',
    }));
  });

  test('chamber cannot delete an invite to cover its tracks', async () => {
    const db = authed('chamber1');
    await assertFails(deleteDoc(doc(db, 'invites/a1b2c3hash')));
  });
});

describe('audit log', () => {
  test('the actor cannot be forged', async () => {
    const db = authed('chamber1');
    await assertFails(addDoc(collection(db, 'audit_log'), {
      actorUid: 'admin1', actorEmail: 'admin1@example.com',
      action: 'change_role', targetUid: 'player1', details: {},
    }));
  });

  test('an honest entry is accepted', async () => {
    const db = authed('chamber1');
    await assertSucceeds(addDoc(collection(db, 'audit_log'), {
      actorUid: 'chamber1', actorEmail: 'chamber1@example.com',
      action: 'reset_board', targetUid: 'player1', details: {},
    }));
  });

  test('a player cannot write or read the audit log', async () => {
    const db = authed('player1');
    await assertFails(addDoc(collection(db, 'audit_log'), { actorUid: 'player1', action: 'x' }));
    await assertFails(getDocs(collection(db, 'audit_log')));
  });

  test('the log is append-only', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'audit_log/a1'), { actorUid: 'admin1', action: 'x' });
    });
    const db = authed('admin1');
    await assertFails(updateDoc(doc(db, 'audit_log/a1'), { action: 'y' }));
    await assertFails(deleteDoc(doc(db, 'audit_log/a1')));
  });
});

describe('settings and businesses', () => {
  test('a player cannot write settings', async () => {
    const db = authed('player1');
    await assertFails(setDoc(doc(db, 'settings/global'), { boardSize: 5 }, { merge: true }));
  });

  test('a player cannot write businesses', async () => {
    const db = authed('player1');
    await assertFails(setDoc(doc(db, 'businesses/bizA'), { name: 'Pwned' }, { merge: true }));
  });

  test('a business owner cannot edit their own business record', async () => {
    const db = authed('bizowner');
    await assertFails(setDoc(doc(db, 'businesses/bizA'), { task: 'free stuff' }, { merge: true }));
  });

  test('chamber staff can write settings and businesses', async () => {
    const db = authed('chamber1');
    await assertSucceeds(setDoc(doc(db, 'settings/global'), { boardSize: 4 }, { merge: true }));
    await assertSucceeds(setDoc(doc(db, 'businesses/bizA'), { task: 'Buy a coffee' }, { merge: true }));
  });
});

describe('free space logos', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const logo = (uid: string, dataUrl = PNG) => ({ dataUrl, updatedBy: uid, updatedAt: serverTimestamp() });

  test('chamber staff can set, replace and remove a town logo', async () => {
    const db = authed('chamber1');
    await assertSucceeds(setDoc(doc(db, 'free_space_logos/Peekskill'), logo('chamber1')));
    await assertSucceeds(setDoc(doc(db, 'free_space_logos/Peekskill'), logo('chamber1')));
    await assertSucceeds(deleteDoc(doc(db, 'free_space_logos/Peekskill')));
  });

  test('the chamber claim alone is enough', async () => {
    const db = authedAs('claimchamber', { role: 'chamber' });
    await assertSucceeds(setDoc(doc(db, 'free_space_logos/_all'), logo('claimchamber')));
  });

  test('players and business owners cannot set or remove one', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'free_space_logos/_all'), { dataUrl: PNG, updatedBy: 'chamber1' });
    });
    await assertFails(setDoc(doc(authed('player1'), 'free_space_logos/Yorktown'), logo('player1')));
    await assertFails(setDoc(doc(authed('bizowner'), 'free_space_logos/Yorktown'), logo('bizowner')));
    await assertFails(deleteDoc(doc(authed('player1'), 'free_space_logos/_all')));
  });

  test('any signed-in player can read one, a signed-out visitor cannot', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'free_space_logos/_all'), { dataUrl: PNG, updatedBy: 'chamber1' });
    });
    await assertSucceeds(getDoc(doc(authed('player1'), 'free_space_logos/_all')));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'free_space_logos/_all')));
  });

  test('only raster image data URLs are accepted', async () => {
    const db = authed('chamber1');
    const svg = 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+';
    await assertFails(setDoc(doc(db, 'free_space_logos/_all'), logo('chamber1', svg)));
    await assertFails(setDoc(doc(db, 'free_space_logos/_all'), logo('chamber1', 'https://example.com/logo.png')));
    await assertFails(setDoc(doc(db, 'free_space_logos/_all'), logo('chamber1', 'data:image/png;base64,' + 'A'.repeat(250000))));
  });

  test('the document carries nothing else and names its real author', async () => {
    const db = authed('chamber1');
    await assertFails(setDoc(doc(db, 'free_space_logos/_all'), { ...logo('chamber1'), extra: true }));
    await assertFails(setDoc(doc(db, 'free_space_logos/_all'), logo('admin1')));
  });
});

describe('notifications', () => {
  test('a player cannot broadcast a notification', async () => {
    const db = authed('player1');
    await assertFails(addDoc(collection(db, 'notifications'), {
      userId: 'all', message: 'spam', type: 'info',
    }));
  });

  test('chamber staff can broadcast', async () => {
    const db = authed('chamber1');
    await assertSucceeds(addDoc(collection(db, 'notifications'), {
      userId: 'all', message: 'Game starts Saturday', type: 'game',
    }));
  });

  // The exact query useNotifications runs, ordered and unordered (the
  // fallback while the composite index builds).
  const mine = (db: ReturnType<typeof authed>, uid: string) =>
    query(collection(db, 'notifications'), where('userId', 'in', ['all', uid]));

  test('a player reads broadcasts and their own, and nothing else', async () => {
    const db = authed('player1');
    const ordered = await assertSucceeds(getDocs(
      query(mine(db, 'player1'), orderBy('timestamp', 'desc'), limit(50)),
    ));
    assert.deepEqual(ordered.docs.map(d => d.id), ['n3', 'n1']);
    const unordered = await assertSucceeds(getDocs(mine(db, 'player1')));
    assert.deepEqual(unordered.docs.map(d => d.id).sort(), ['n1', 'n3']);
  });

  test('a business owner gets the same scoped view', async () => {
    const db = authed('bizowner');
    const snap = await assertSucceeds(getDocs(mine(db, 'bizowner')));
    assert.deepEqual(snap.docs.map(d => d.id), ['n1']);
  });

  test('the unfiltered listener an old cached client runs is refused for a player', async () => {
    const db = authed('player1');
    await assertFails(getDocs(
      query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(50)),
    ));
    await assertFails(getDocs(collection(db, 'notifications')));
  });

  test('a player cannot ask for someone else by name', async () => {
    const db = authed('player1');
    await assertFails(getDocs(query(collection(db, 'notifications'), where('userId', '==', 'player2'))));
    await assertFails(getDocs(query(collection(db, 'notifications'), where('userId', 'in', ['all', 'player2']))));
    await assertFails(getDoc(doc(db, 'notifications/n2')));
  });

  test('a player can open a broadcast or their own by id', async () => {
    const db = authed('player1');
    await assertSucceeds(getDoc(doc(db, 'notifications/n1')));
    await assertSucceeds(getDoc(doc(db, 'notifications/n3')));
  });

  test('chamber staff still read everything, by claim or by document', async () => {
    for (const db of [authed('chamber1'), authedAs('claimchamber', { role: 'chamber' })]) {
      const snap = await assertSucceeds(getDocs(
        query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(50)),
      ));
      assert.deepEqual(snap.docs.map(d => d.id), ['n3', 'n2', 'n1']);
    }
  });

  test('signed-out visitors read nothing, not even broadcasts', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'notifications/n1')));
  });
});

describe('unauthenticated access', () => {
  test('an anonymous visitor can read nothing', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'settings/global')));
    await assertFails(getDocs(collection(db, 'businesses')));
    await assertFails(getDoc(doc(db, 'users/player1')));
    await assertFails(getDoc(doc(db, 'boards/player1')));
    await assertFails(getDoc(doc(db, 'business_secrets/bizA')));
  });
});

describe('events', () => {
  test('any player can read the event, so the app can explain itself', async () => {
    // "The game opens on Saturday" is a far better answer at a shop counter
    // than a scan that fails with nothing.
    const db = authed('player1');
    await assertSucceeds(getDoc(doc(db, 'events/evt1')));
    await assertSucceeds(getDocs(collection(db, 'events')));
  });

  test('nobody can write an event, not even an admin', async () => {
    // The window is what gates verification, so it moves through callables.
    for (const uid of ['player1', 'chamber1', 'admin1']) {
      const db = authed(uid);
      await assertFails(setDoc(doc(db, 'events/evt1'), { status: 'active' }, { merge: true }));
      await assertFails(addDoc(collection(db, 'events'), { name: 'Mine', status: 'active' }));
    }
  });

  test('a player cannot reopen a closed event to keep scanning', async () => {
    const db = authed('player1');
    await assertFails(updateDoc(doc(db, 'events/evt0'), { status: 'active' }));
    await assertFails(setDoc(doc(db, 'settings/global'), { activeEventId: 'evt0' }, { merge: true }));
  });
});

describe('event-scoped board and win ids', () => {
  test('a player can read their event-scoped board', async () => {
    // The id is evt1_player2, so ownership has to come from the document.
    const db = authed('player2');
    await assertSucceeds(getDoc(doc(db, 'boards/evt1_player2')));
  });

  test('a player cannot read someone else event-scoped board', async () => {
    const db = authed('player1');
    await assertFails(getDoc(doc(db, 'boards/evt1_player2')));
  });

  test('a player still cannot write an event-scoped board', async () => {
    const db = authed('player2');
    await assertFails(setDoc(doc(db, 'boards/evt1_player2'), {
      cells: ['bizA', 'bizA', 'FREE'], size: 3, userId: 'player2', eventId: 'evt1',
    }));
  });

  test('a player cannot forge a board by claiming an id that is not theirs', async () => {
    const db = authed('player1');
    await assertFails(setDoc(doc(db, 'boards/evt1_player1'), {
      cells: ['bizA', 'bizA', 'FREE'], size: 3, userId: 'player1', eventId: 'evt1',
    }));
  });

  test('event-scoped wins follow the same ownership rule', async () => {
    const owner = authed('player2');
    await assertSucceeds(getDoc(doc(owner, 'wins/evt1_player2')));

    const other = authed('player1');
    await assertFails(getDoc(doc(other, 'wins/evt1_player2')));
    await assertFails(setDoc(doc(other, 'wins/evt1_player1'), { userId: 'player1' }));
  });
});

// A placeholder so the suite fails loudly if the seed data ever stops loading.
test('seed data is present', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await getDoc(doc(ctx.firestore(), 'users/player1'));
    assert.equal(snap.exists(), true);
  });
});
