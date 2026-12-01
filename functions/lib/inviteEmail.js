const { normalizeLoginEmail } = require('./email');

const BAD_EMAIL = 'That email does not look right.';
const CHAMBER_EMAIL_REQUIRED =
  'Chamber staff invites need the email address of the person you are inviting. Only that address can use the link.';

/**
 * Check the email an invite is locked to.
 *
 * A chamber invite with no email was a bearer token: whoever opened the link
 * first, within 14 days, became chamber staff. So a chamber invite must name a
 * real address, and redemption already refuses any other signed-in email.
 *
 * Business and player invites are unchanged. Their email stays optional, since
 * a business invite opened from a different address becomes a claim request
 * the chamber confirms rather than a grant.
 *
 * Returns { emailHint } (normalized for chamber invites) or { error }.
 */
const checkInviteEmail = (role, emailHint) => {
  if (role === 'chamber') {
    const email = normalizeLoginEmail(emailHint);
    if (email === undefined) return { error: BAD_EMAIL };
    if (!email) return { error: CHAMBER_EMAIL_REQUIRED };
    return { emailHint: email };
  }
  if (emailHint != null && (typeof emailHint !== 'string' || emailHint.length > 254)) {
    return { error: BAD_EMAIL };
  }
  return { emailHint };
};

module.exports = { checkInviteEmail, CHAMBER_EMAIL_REQUIRED };
