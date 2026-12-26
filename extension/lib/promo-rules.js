// How often Tabatha may mention Pro (1.3.7). Pure functions over the `promo` record in storage.local:
//   { day: { <mention>: 'YYYY-MM-DD' }, quietUntil: <ms>, stepShown: <bool>, stepVer: <version>, peekAt: <ms> }
// The rules, which every Pro surface follows:
//   - the top-right Pro button and the Settings card are Pro's permanent home; everything else is temporary;
//   - a Pro mention in context (a limit was hit) shows at most once a day, per kind;
//   - after "Not right now" Pro is quiet for 14 days (the top button stays);
//   - the big Pro step is shown once in a user's life, and then once per update (Yuvaraj, 1 Dec 2026: every new
//     version asks once; stepVer is the version it last showed in);
//   - Y-bit peeks over the Pro button once a week;
//   - the usage card (1.3.11, the owner, after AltTab's): shown on the web page after a switch (background.js afterSwitch),
//     "You've used Tabatha N times since <month>", one line on Pro, Not now / Get Pro / Don't mention this again. After 14 days and 50 opens, then at most every 30 days, never within a
//     week of the Pro step, never while quiet; "Don't mention this again" ends it for good (nudgeOff);
//   - Pro users see none of it.
const DAY = 86400e3;
export const QUIET_DAYS = 14;
export const PEEK_EVERY_DAYS = 7;

export const emptyPromo = () => ({ day: {}, quietUntil: 0, stepShown: false, stepVer: '', stepAt: 0, peekAt: 0, nudgeAt: 0, nudgeOff: false });

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (v) => Number.isFinite(v) && v > 0;
/** Anything read from storage, made safe. */
export function cleanPromo(v) {
  const o = v && typeof v === 'object' ? v : {};
  const day = {};
  if (o.day && typeof o.day === 'object') for (const [k, d] of Object.entries(o.day)) if (/^[a-z0-9-]{1,40}$/i.test(k) && isDay(d)) day[k] = d;
  return { day, quietUntil: isTime(o.quietUntil) ? o.quietUntil : 0, stepShown: o.stepShown === true,
    stepVer: typeof o.stepVer === 'string' && /^[0-9.]{1,20}$/.test(o.stepVer) ? o.stepVer : '', stepAt: isTime(o.stepAt) ? o.stepAt : 0,
    peekAt: isTime(o.peekAt) ? o.peekAt : 0, nudgeAt: isTime(o.nudgeAt) ? o.nudgeAt : 0, nudgeOff: o.nudgeOff === true };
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
/** The Pro step is for Free users: the first time once in their life (not while quiet), then once in each new version
 * (`ver`, the running version). The per-update ask ignores "quiet": it comes once per release, a month or so apart. */
export const stepDue = (p, ver = '', now = Date.now()) => (!p.stepShown ? now >= p.quietUntil : !!ver && p.stepVer !== ver);
/** Only the per-update ask: the step was shown in an earlier version, not yet in this one. */
export const updateAskDue = (p, ver) => p.stepShown && !!ver && p.stepVer !== ver;
export const withStepShown = (p, ver = '', now = Date.now()) => ({ ...p, stepShown: true, stepVer: ver || p.stepVer || '', stepAt: now });
/** The usage card: is it due? `rv` is the review record ({ since, opens }: real local counts, nothing else is used). */
export const NUDGE_RULES = Object.freeze({ minOpens: 50, firstDays: 14, everyDays: 30, afterStepDays: 7 });
export const nudgeDue = (p, rv, now = Date.now()) => !!rv && !p.nudgeOff && now >= p.quietUntil && rv.opens >= NUDGE_RULES.minOpens
  && now - rv.since >= NUDGE_RULES.firstDays * DAY && now - p.nudgeAt >= NUDGE_RULES.everyDays * DAY && now - p.stepAt >= NUDGE_RULES.afterStepDays * DAY;
export const withNudge = (p, now = Date.now()) => ({ ...p, nudgeAt: now });
export const withNudgeOff = (p) => ({ ...p, nudgeOff: true });
/** Y-bit's peek over the top button: once a week, and not while quiet. */
export const peekDue = (p, now = Date.now()) => now >= p.quietUntil && now - p.peekAt >= PEEK_EVERY_DAYS * DAY;
export const withPeek = (p, now = Date.now()) => ({ ...p, peekAt: now });
