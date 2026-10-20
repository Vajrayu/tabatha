// How often Tabatha may mention Pro (1.3.7). Pure functions over the `promo` record in storage.local:
//   { day: { <mention>: 'YYYY-MM-DD' }, quietUntil: <ms>, stepShown: <bool>, peekAt: <ms> }
// The rules, which every Pro surface follows:
//   - the top-right Pro button and the Settings card are Pro's permanent home; everything else is temporary;
//   - a Pro mention in context (a limit was hit) shows at most once a day, per kind;
//   - after "Not right now" Pro is quiet for 14 days (the top button stays);
//   - the big Pro step is shown once in a user's life;
//   - Y-bit peeks over the Pro button once a week;
//   - Pro users see none of it.
const DAY = 86400e3;
export const QUIET_DAYS = 14;
export const PEEK_EVERY_DAYS = 7;

export const emptyPromo = () => ({ day: {}, quietUntil: 0, stepShown: false, peekAt: 0 });

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (v) => Number.isFinite(v) && v > 0;
/** Anything read from storage, made safe. */
export function cleanPromo(v) {
  const o = v && typeof v === 'object' ? v : {};
  const day = {};
  if (o.day && typeof o.day === 'object') for (const [k, d] of Object.entries(o.day)) if (/^[a-z0-9-]{1,40}$/i.test(k) && isDay(d)) day[k] = d;
  return { day, quietUntil: isTime(o.quietUntil) ? o.quietUntil : 0, stepShown: o.stepShown === true, peekAt: isTime(o.peekAt) ? o.peekAt : 0 };
}

/** The local calendar day, 'YYYY-MM-DD'. */
export const dayKey = (now = Date.now()) => { const d = new Date(now); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/** May this kind of mention be shown now? (Not while quiet, and not twice on one day.) */
export const mentionAllowed = (p, key, now = Date.now()) => now >= p.quietUntil && p.day[key] !== dayKey(now);
/** Record that it was shown. */
export function withMention(p, key, now = Date.now()) {
  const day = { ...p.day, [key]: dayKey(now) };
  const keep = new Set([dayKey(now), dayKey(now - DAY), dayKey(now - 2 * DAY)]);
  for (const k of Object.keys(day)) if (!keep.has(day[k])) delete day[k]; // only the last few days are ever looked at
  return { ...p, day };
}
/** "Not right now": nothing but the top button for two weeks. */
export const withQuiet = (p, now = Date.now()) => ({ ...p, quietUntil: now + QUIET_DAYS * DAY });
export const isQuiet = (p, now = Date.now()) => now < p.quietUntil;
/** The Pro step is for Free users, once in their life, and not while quiet. */
export const stepDue = (p, now = Date.now()) => !p.stepShown && now >= p.quietUntil;
export const withStepShown = (p) => ({ ...p, stepShown: true });
/** Y-bit's peek over the top button: once a week, and not while quiet. */
export const peekDue = (p, now = Date.now()) => now >= p.quietUntil && now - p.peekAt >= PEEK_EVERY_DAYS * DAY;
export const withPeek = (p, now = Date.now()) => ({ ...p, peekAt: now });
