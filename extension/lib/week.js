// "Your week" (1.3.7): what Tabatha counts, on this computer only, for a screen that arrives in 1.3.8. Nothing here is shown
// or sent anywhere. Per day (the local calendar day): tabs opened (o), tabs closed (c), and the seconds spent on each site
// (s: { host: seconds }) while that site was the active tab of the focused Chrome window. Hosts only, never an address.
// Kept 56 days. Written to storage.local at most every 30 s: in between, counts wait in storage.session (memory).
//
//   week:     { 'YYYY-MM-DD': { o, c, s: { 'example.com': 123 } } }              (storage.local)
//   weekPend: the same shape, counted since the last write                       (storage.session)
//   weekCur:  { host, since } the stretch being timed now, or null              (storage.session)
//
// The rules are pure functions; `track` / `bump` / `flushWeek` keep the storage.
import { KEY, LIMITS } from './constants.js';
import { withLock } from './store.js';
import { dayKey } from './promo-rules.js';

const L = chrome.storage.local;
const S = chrome.storage.session;
const DAY = 86400e3;

// ---------- the rules (pure)

/** The site of an address: 'https://www.Example.com:8080/a?b' → 'example.com'. '' for anything that isn't a web page. */
export function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return /^[a-z0-9.-]{1,100}$/.test(host) && host !== '.' ? host : '';
  } catch { return ''; }
}

/** Seconds of one stretch: whole seconds since `since`, but never more than the cap (the user probably walked away). */
export function stretchSeconds(since, now) {
  if (!Number.isFinite(since) || !Number.isFinite(now) || now <= since) return 0;
  return Math.min(LIMITS.WEEK_STRETCH_S, Math.round((now - since) / 1000));
}

/**
 * What changed since the stretch began, given where the user is now.
 *   cur: { host, since } | null — the stretch being timed;  world: { focused, host } — a normal Chrome window has focus and its
 *   active tab is on `host` ('' = not a web page).
 * Returns { secs, host, cur }: seconds to add to `host` (if any), and the stretch to time from now on.
 */
export function step(cur, world, now) {
  const secs = cur ? stretchSeconds(cur.since, now) : 0;
  const host = cur ? cur.host : '';
  const next = world && world.focused && world.host ? { host: world.host, since: now } : null;
  return { secs, host, cur: next };
}

const isCount = (n) => Number.isFinite(n) && n >= 0 && n <= 1e7;
/** One day's counts, made safe (at most WEEK_MAX_HOSTS sites, the longest kept). */
function cleanDay(v) {
  const o = v && typeof v === 'object' ? v : {};
  const s = {};
  if (o.s && typeof o.s === 'object') {
    for (const [h, n] of Object.entries(o.s)) if (/^[a-z0-9.-]{1,100}$/.test(h) && isCount(n) && n > 0) s[h] = Math.round(n);
  }
  const hosts = Object.entries(s);
  if (hosts.length > LIMITS.WEEK_MAX_HOSTS) {
    hosts.sort((a, b) => b[1] - a[1]);
    for (const [h] of hosts.slice(LIMITS.WEEK_MAX_HOSTS)) delete s[h];
  }
  return { o: isCount(o.o) ? Math.floor(o.o) : 0, c: isCount(o.c) ? Math.floor(o.c) : 0, s };
}
const isDayKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k);

/** Anything read from storage, made safe: real days only, nothing older than WEEK_DAYS. */
export function cleanWeek(v, now = Date.now()) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  const oldest = dayKey(now - LIMITS.WEEK_DAYS * DAY);
  for (const k of Object.keys(v)) if (isDayKey(k) && k >= oldest && k <= dayKey(now + DAY)) out[k] = cleanDay(v[k]);
  return out;
}

/** `week` plus `add`, day by day. */
export function merge(week, add, now = Date.now()) {
  const out = cleanWeek(week, now);
  for (const [k, d] of Object.entries(cleanWeek(add, now))) {
    const cur = out[k] || { o: 0, c: 0, s: {} };
    cur.o += d.o; cur.c += d.c;
    for (const [h, n] of Object.entries(d.s)) cur.s[h] = (cur.s[h] || 0) + n;
    out[k] = cleanDay(cur);
  }
  return out;
}

/** `delta` ({ o?, c?, host?, secs? }) counted on the day of `now`. */
export function addDelta(week, delta, now = Date.now()) {
  const day = { o: delta.o || 0, c: delta.c || 0, s: {} };
  if (delta.host && delta.secs > 0) day.s[delta.host] = delta.secs;
  return merge(week, { [dayKey(now)]: day }, now);
}

// ---------- the storage

/** Count `delta`. It waits in memory (storage.session) and is written to storage.local when 30 s have passed since the last write. */
export function bump(delta, now = Date.now()) {
  if (!(delta.o || delta.c || (delta.host && delta.secs > 0))) return Promise.resolve();
  return withLock('weekpend', async () => {
    const o = await S.get([KEY.WEEK_PEND, KEY.WEEK_WROTE]);
    await S.set({ [KEY.WEEK_PEND]: addDelta(o[KEY.WEEK_PEND], delta, now) });
    if (now - (o[KEY.WEEK_WROTE] || 0) >= LIMITS.WEEK_WRITE_MS) await writePending(now);
  });
}
/** Write what is waiting, whatever the time since the last write. */
export const flushWeek = (now = Date.now()) => withLock('weekpend', () => writePending(now));
async function writePending(now) {
  const o = await S.get(KEY.WEEK_PEND);
  const add = o[KEY.WEEK_PEND];
  const cur = (await L.get(KEY.WEEK))[KEY.WEEK];
  const next = merge(cur, add, now); // also drops days past WEEK_DAYS
  if (add && Object.keys(add).length) await L.set({ [KEY.WEEK]: next });
  else if (cur && JSON.stringify(cur) !== JSON.stringify(next)) await L.set({ [KEY.WEEK]: next });
  await S.set({ [KEY.WEEK_PEND]: {}, [KEY.WEEK_WROTE]: now });
}
export async function getWeek(now = Date.now()) {
  const [l, s] = await Promise.all([L.get(KEY.WEEK), S.get(KEY.WEEK_PEND)]);
  return merge(l[KEY.WEEK], s[KEY.WEEK_PEND], now);
}

/**
 * The user is (or is not) somewhere: end the stretch being timed, count it, and start the next one. `world`:
 * { focused, host } as in step(). Serialised, so events that arrive together are counted in order.
 */
export function track(world, now = Date.now()) {
  return withLock('weektrack', async () => {
    const cur = (await S.get(KEY.WEEK_CUR))[KEY.WEEK_CUR] || null;
    const r = step(cur, world, now);
    await S.set({ [KEY.WEEK_CUR]: r.cur });
    await bump({ host: r.host, secs: r.secs }, now);
  });
}
