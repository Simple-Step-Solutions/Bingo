/**
 * The game's open window, as set in the Game Master panel.
 *
 * Only applies while there is no activeEventId: that is the synthetic
 * "legacy" event the live game runs on, whose window the server reads from
 * settings/global gameStartsAt and gameEndsAt (functions/lib/events.js).
 * A real event carries its own window and is managed in the Events tab.
 *
 * The server is what actually refuses a visit. This exists so the board can
 * say the game is closed before a player walks into a shop to find out.
 */

export interface GameWindowFields {
  activeEventId?: string;
  gameStartsAt?: string | null;
  gameEndsAt?: string | null;
}

export type GameWindowState =
  | { state: 'open' }
  | { state: 'notStarted'; startsAt: Date }
  | { state: 'closed'; endsAt: Date };

const parse = (v: string | null | undefined): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Same boundaries as eventBlockReason on the server: both instants are open. */
export function gameWindowState(settings: GameWindowFields | null | undefined, now = Date.now()): GameWindowState {
  if (!settings || settings.activeEventId) return { state: 'open' };
  const startsAt = parse(settings.gameStartsAt);
  if (startsAt && now < startsAt.getTime()) return { state: 'notStarted', startsAt };
  const endsAt = parse(settings.gameEndsAt);
  if (endsAt && now > endsAt.getTime()) return { state: 'closed', endsAt };
  return { state: 'open' };
}

/** `2026-09-15T18:00` for a datetime-local input, in the browser's timezone. */
export const toLocalInput = (iso: string | null | undefined): string => {
  const d = parse(iso);
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** An ISO instant from a datetime-local value, or null for an empty or bad one. */
export const fromLocalInput = (value: string): string | null => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export const formatGameDate = (d: Date): string =>
  d.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
