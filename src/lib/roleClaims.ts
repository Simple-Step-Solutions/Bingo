/**
 * Whether the signed-in token already carries the role the profile says.
 *
 * Security rules read the role from the token's custom claims only. The
 * server sets those claims when a role changes (setUserRole, redeemInvite,
 * decideClaimRequest, syncRoleClaims), but a session that is already open
 * keeps its old token for up to an hour. When the profile and the token
 * disagree, the app forces a refresh so a newly promoted owner or staff member
 * can use their new screens straight away.
 *
 * Mirrors syncRoleClaims: player is the ABSENCE of a role claim, and bid is
 * set only for a business with a businessId.
 */
import type { User } from 'firebase/auth';

const ROLES = ['player', 'business', 'chamber', 'admin'];

export interface ProfileRole { role?: string; businessId?: string | null }

export const claimsMatchProfile = (
  profile: ProfileRole,
  claims: Record<string, unknown>,
): boolean => {
  const role = profile.role && ROLES.includes(profile.role) ? profile.role : 'player';
  const wantRole = role === 'player' ? undefined : role;
  const wantBid = role === 'business' && typeof profile.businessId === 'string' && profile.businessId
    ? profile.businessId
    : undefined;
  const haveRole = claims.role === 'player' ? undefined : claims.role;
  return haveRole === wantRole && (claims.bid ?? undefined) === wantBid;
};

/**
 * Refresh the token when it lags the profile. Runs on every profile snapshot,
 * so the common case (they match) reads only the cached token, with no
 * network call. On a mismatch it forces a refresh, retrying for a little while
 * because a role edited in the console reaches the claim through the
 * syncRoleClaims trigger a moment after the document changes.
 */
let inFlight: Promise<void> | null = null;
const RETRY_DELAYS_MS = [0, 2000, 5000, 15000];

export const refreshClaimsIfStale = (user: User, profile: ProfileRole): Promise<void> => {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      if (claimsMatchProfile(profile, (await user.getIdTokenResult()).claims)) return;
      for (const delay of RETRY_DELAYS_MS) {
        if (delay) await new Promise(r => setTimeout(r, delay));
        if (claimsMatchProfile(profile, (await user.getIdTokenResult(true)).claims)) return;
      }
    } catch {
      // Offline or signed out mid-way. The SDK refreshes hourly regardless.
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
};
