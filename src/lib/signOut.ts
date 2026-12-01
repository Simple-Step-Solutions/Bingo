import { signOut } from 'firebase/auth';
import { terminate, clearIndexedDbPersistence } from 'firebase/firestore';
import { auth, db } from '../firebase';

/**
 * Sign out and leave nothing of this account on the device.
 *
 * Firestore runs with a persistent IndexedDB cache (see firebase.ts), so
 * everything a session ever read stays on disk after signOut(): for chamber
 * staff that includes users and business_secrets, meaning every business code
 * and login email. On a shared chamber tablet the next person could read it
 * straight out of the browser's storage. Every sign-out button goes through
 * here so that cache is deleted.
 *
 * A terminated Firestore instance cannot be restarted, so this ends with a
 * full navigation to a fresh page instead of trying to carry on.
 *
 * Clearing is best effort. If it fails or hangs (another tab or an older
 * cached copy of the app holding the database open), the person is still
 * signed out and still lands on the sign-in screen; only the wipe is skipped.
 * Throws only if signOut() itself fails, in which case nothing has changed.
 */

const CHANNEL = 'chamber-bingo-signout';
const CLEAR_TIMEOUT_MS = 4000;

let inProgress = false;

const withTimeout = <T,>(work: Promise<T>, ms: number) =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)),
  ]);

export const signOutAndClearCache = async (): Promise<void> => {
  if (inProgress) return;
  inProgress = true;

  try {
    await signOut(auth);
  } catch (err) {
    inProgress = false;
    throw err;
  }

  try {
    await withTimeout((async () => {
      await terminate(db);
      await clearIndexedDbPersistence(db);
    })(), CLEAR_TIMEOUT_MS);
  } catch (err) {
    console.warn('Signed out, but the offline cache could not be cleared:', err);
  }

  // Deleting the database shuts Firestore down in every other open tab of the
  // app too, and a shut-down instance cannot be reused. Those tabs are already
  // signed out (auth state is shared), so send them to a fresh page as well.
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage('signed-out');
    channel.close();
  } catch { /* BroadcastChannel unsupported: the other tab recovers on its next load */ }

  // replace, not assign, so Back does not return to a signed-in page.
  window.location.replace('/');
};

/**
 * Reload this tab when another tab signs out through signOutAndClearCache.
 * Returns a cleanup function, for use directly as an effect.
 */
export const reloadWhenSignedOutElsewhere = (): (() => void) => {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => window.location.replace('/');
  return () => channel.close();
};
