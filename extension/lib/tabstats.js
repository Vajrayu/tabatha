// Tab counts and tab ages (1.3.7, 25 Oct), for the metrics strip. On this computer only; nothing here is sent anywhere.
//
//   tabstats: { since, days: { 'YYYY-MM-DD': { p, n } }, rec: { n, t } }                          (storage.local)
//     since: when Tabatha started keeping these; days: the day's highest number of open tabs (p) and the last number seen
//     that day (n), 56 days; rec: the most tabs ever open at once, and when.
//   seen: { normalizedUrl: firstSeenMs }                                                              (storage.local)
//     when Tabatha first saw each page that is open now (Chrome doesn't say when a tab was opened). Pages no longer open are
//     dropped, except in the first minute after Chrome starts (it may still be putting tabs back).
//
// The rules are pure functions; noteCount / noteSeen keep the storage (the worker calls them).
import { KEY, LIMITS } from './constants.js';
import { withLock } from './store.js';
import { dayKey } from './promo-rules.js';
import { normalizeUrl } from './ext.js';

const L = chrome.storage.local;
const DAY = 86400e3;
const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= 1e6;
const isTime = (n) => Number.isFinite(n) && n > 0;

/** Anything read from storage, made safe (days past TABSTATS_DAYS dropped). */
export function cleanStats(v, now = Date.now()) {
  const o = v && typeof v === 'object' ? v : {};
  const days = {};
  const oldest = dayKey(now - LIMITS.TABSTATS_DAYS * DAY);
  if (o.days && typeof o.days === 'object') {
    for (const [k, d] of Object.entries(o.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && k >= oldest && d && isCount(d.p) && isCount(d.n)) days[k] = { p: d.p, n: d.n };
  }
  const rec = o.rec && isCount(o.rec.n) && isTime(o.rec.t) ? { n: o.rec.n, t: o.rec.t } : null;
  return { since: isTime(o.since) ? o.since : 0, days, rec };
}
/** The stats after `n` tabs were seen open at `now`. */
export function withCount(stats, n, now = Date.now()) {
  const k = dayKey(now);
  const d = stats.days[k] || { p: 0, n: 0 };
  const days = { ...stats.days, [k]: { p: Math.max(d.p, n), n } };
  const rec = !stats.rec || n > stats.rec.n ? { n, t: now } : stats.rec;
  return { since: stats.since || now, days, rec };
}
/** The open pages' first-seen times: new pages added at `now`; with `prune`, pages not open dropped. Capped. */
export function withSeen(seen, urls, now = Date.now(), { prune = false } = {}) {
  const keys = [...new Set(urls.map(normalizeUrl).filter(Boolean))];
  const out = {};
  if (!prune) for (const [k, t] of Object.entries(seen || {})) if (isTime(t)) out[k] = t;
  for (const k of keys) out[k] = isTime(seen && seen[k]) ? seen[k] : now;
  const all = Object.entries(out);
  if (all.length <= LIMITS.SEEN_MAX) return out;
  const open = new Set(keys);
  return Object.fromEntries(all.sort((a, b) => (open.has(b[0]) - open.has(a[0])) || (b[1] - a[1])).slice(0, LIMITS.SEEN_MAX));
}

// ---------- the storage (worker)
let lastWrite = 0, lastPeak = -1, lastN = -1, lastDay = '';
/** `n` tabs are open now. Written at once when it beats the day's peak (or a new day starts), else at most every TABSTATS_WRITE_MS. */
export function noteCount(n, now = Date.now()) {
  if (!isCount(n)) return Promise.resolve();
  const day = dayKey(now);
  const newDay = day !== lastDay;
  const write = newDay || n > lastPeak || (now - lastWrite >= LIMITS.TABSTATS_WRITE_MS && n !== lastN);
  if (!write) return Promise.resolve();
  lastPeak = Math.max(n, newDay ? 0 : lastPeak); lastWrite = now; lastN = n; lastDay = day;
  return withLock('tabstats', async () => {
    const next = withCount(cleanStats((await L.get(KEY.TABSTATS))[KEY.TABSTATS], now), n, now);
    await L.set({ [KEY.TABSTATS]: next });
    lastPeak = next.days[day].p;
  });
}
/** These pages are open now (the urls of every normal tab). */
export function noteSeen(urls, { prune = false, now = Date.now() } = {}) {
  return withLock('seen', async () => {
    const cur = (await L.get(KEY.SEEN))[KEY.SEEN];
    const next = withSeen(cur && typeof cur === 'object' ? cur : {}, urls, now, { prune });
    if (!sameTimes(next, cur)) await L.set({ [KEY.SEEN]: next });
  });
}
// Same pages and times, whatever the key order (the order follows the tabs, so JSON text would differ on every tab move).
function sameTimes(a, b) {
  if (!b || typeof b !== 'object') return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => b[k] === a[k]);
}
export async function getTabStats(now = Date.now()) { return cleanStats((await L.get(KEY.TABSTATS))[KEY.TABSTATS], now); }
export async function getSeen() { const v = (await L.get(KEY.SEEN))[KEY.SEEN]; return v && typeof v === 'object' ? v : {}; }

/**
 * The clutter score (0-100, playful, never a judgement): duplicates and forgotten tabs weigh most, then tabs outside any
 * group, then many windows. Returns { score, parts: [{ key, share, weight, points }] } so the card can show the sum.
 */
export function clutter({ tabs, dupes, stale, ungrouped, windows }) {
  const r = (x) => (tabs ? Math.min(1, x / tabs) : 0);
  const parts = [
    { key: 'dupes', share: r(dupes), weight: 35 },
    { key: 'stale', share: r(stale), weight: 35 },
    { key: 'ungrouped', share: r(ungrouped), weight: 15 },
    { key: 'windows', share: Math.min(1, Math.max(0, windows - 1) / 10), weight: 15 },
  ].map((p) => ({ ...p, points: Math.round(p.share * p.weight) }));
  return { score: tabs ? Math.min(100, parts.reduce((s, p) => s + p.points, 0)) : 0, parts };
}
