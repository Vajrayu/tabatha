// Two storage areas, on purpose:
//   - chrome.storage.session: MRU order, overlay flag, launch token. Kept in
//     memory only, wiped when the browser closes, readable only by extension
//     pages - never by content scripts or websites.
//   - chrome.storage.local: tab previews, keyed by normalized URL (tab IDs
//     don't survive a restart). Written to disk, kept 7 days, capped by count
//     and size. Images never leave the device: nothing here touches the network.
//
// Values are still validated on every read. Nothing untrusted can write here
// today, but a bug elsewhere shouldn't be able to turn bad data into bad
// behaviour.

import { KEY, LIMITS, previewKey, tabMetaKey, PREVIEW_PREFIX, WINDOW_STATES, MODES } from './constants.js';
import { normalizeUrl, isWorthReopening, cmpVersion, onSites } from './ext.js';
import { emptyReview } from './review.js';
import { cleanPromo } from './promo-rules.js';

const S = chrome.storage.session;
const L = chrome.storage.local;

// Every read-modify-write goes through one queue so concurrent events
// (e.g. onActivated + onRemoved firing together) can't lose updates.
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

// Same, but across contexts: the worker and the switcher page both write some
// keys, and Web Locks are shared by every page of the extension.
export function withLock(name, fn) {
  return navigator.locks ? navigator.locks.request('tabatha:' + name, fn) : serial(fn);
}

// ---------- validation ----------
const isId = (v) => Number.isInteger(v) && v >= 0;
const isTime = (v) => Number.isFinite(v) && v > 0;
const isImage = (v) => typeof v === 'string' && v.startsWith(PREVIEW_PREFIX) && v.length < 4 * 1024 * 1024;
const isPreview = (p) => !!p && typeof p === 'object' && isImage(p.img) && isTime(p.t);

// The preview index: { [normalizedUrl]: { t: capturedAt, n: imageLength, s: last time an open tab had this URL } }.
// `s` is optional on read (older entries): it then counts as `t`.
function cleanIndex(v) {
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, e] of Object.entries(v)) {
      if (k && k.length <= LIMITS.MAX_URL_KEY && e && isTime(e.t) && Number.isFinite(e.n) && e.n >= 0) out[k] = { t: e.t, n: e.n, s: isTime(e.s) ? e.s : e.t };
    }
  }
  return out;
}

// ---------- MRU ----------
export async function getMru() {
  const v = (await S.get(KEY.MRU))[KEY.MRU];
  return Array.isArray(v) ? v.filter(isId).slice(0, LIMITS.MAX_MRU) : [];
}
export function touchMru(tabId) {
  return serial(async () => {
    const mru = (await getMru()).filter((id) => id !== tabId);
    mru.unshift(tabId);
    await S.set({ [KEY.MRU]: mru.slice(0, LIMITS.MAX_MRU) });
  });
}
export function removeFromMru(tabId) {
  return serial(async () => {
    await S.set({ [KEY.MRU]: (await getMru()).filter((id) => id !== tabId) });
  });
}
export function replaceInMru(oldId, newId) {
  return serial(async () => {
    const mru = (await getMru()).filter((id) => id !== newId).map((id) => (id === oldId ? newId : id));
    await S.set({ [KEY.MRU]: mru });
  });
}
export function seedMru(tabIds) {
  return serial(async () => {
    if (!(await getMru()).length) await S.set({ [KEY.MRU]: tabIds.filter(isId) });
  });
}

// ---------- previews (storage.local, keyed by normalized URL) ----------
const keyOf = (url) => {
  const k = normalizeUrl(url);
  return k && k.length <= LIMITS.MAX_URL_KEY ? k : '';
};

// Previews have no expiry on read: cleanupPreviews() is the only thing that
// deletes them, and it never touches a URL an open tab still has.
export async function getPreview(url) {
  const k = keyOf(url);
  if (!k) return null;
  const p = (await L.get(previewKey(k)))[previewKey(k)];
  return isPreview(p) ? p : null;
}

// Returns { [normalizedUrl]: { img, t } } for the URLs that have a preview.
// Look entries up with normalizeUrl(url).
export async function getPreviews(urls) {
  const keys = [...new Set(urls.map(keyOf).filter(Boolean))];
  if (!keys.length) return {};
  const got = await L.get(keys.map(previewKey));
  const out = {};
  for (const k of keys) {
    const p = got[previewKey(k)];
    if (isPreview(p)) out[k] = p;
  }
  return out;
}

// URLs that open tabs have right now (null if Chrome can't tell us). A preview
// for one of these is kept as long as the tab is open, however old it is.
// Starred pages count as open: their previews are kept even while no tab shows them.
async function openKeys() {
  try {
    const [tabs, stars] = await Promise.all([chrome.tabs.query({ windowType: 'normal' }), getStars()]);
    return new Set([...tabs.map((t) => keyOf(t.url || t.pendingUrl)).filter(Boolean), ...Object.keys(stars)]);
  } catch {
    return null;
  }
}

const seen = (e) => Math.max(e.t, e.s);

// Who goes first when over a cap: previews no open tab uses (oldest first),
// then previews open tabs use (oldest capture first). `keep` is never listed.
function evictionOrder(idx, open, keep) {
  const used = (k) => open.has(k);
  return Object.keys(idx)
    .filter((k) => k !== keep)
    .sort((a, b) => (used(a) - used(b)) || (used(a) ? idx[a].t - idx[b].t : seen(idx[a]) - seen(idx[b])));
}

const overCap = (idx) => {
  const keys = Object.keys(idx);
  return keys.length > LIMITS.MAX_PREVIEWS || keys.reduce((sum, k) => sum + idx[k].n, 0) > LIMITS.MAX_PREVIEW_BYTES;
};

// Keys to delete so the cache fits both caps.
function overflow(idx, open, keep) {
  let count = Object.keys(idx).length;
  let bytes = Object.keys(idx).reduce((sum, k) => sum + idx[k].n, 0);
  const out = [];
  for (const k of evictionOrder(idx, open, keep)) {
    if (count <= LIMITS.MAX_PREVIEWS && bytes <= LIMITS.MAX_PREVIEW_BYTES) break;
    out.push(k);
    count--;
    bytes -= idx[k].n;
  }
  return out;
}

export function savePreview(url, data) {
  const k = keyOf(url);
  if (!k || !isPreview(data)) return Promise.resolve();
  const saved = serial(async () => {
    const idx = cleanIndex((await L.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX]);
    idx[k] = { t: data.t, n: data.img.length, s: Date.now() }; // a tab with this URL is open right now
    const open = overCap(idx) ? (await openKeys()) || new Set([k]) : new Set([k]);
    const evict = overflow(idx, open, k);
    evict.forEach((u) => delete idx[u]);
    if (evict.length) await L.remove(evict.map(previewKey));
    const write = () => L.set({ [previewKey(k)]: { img: data.img, t: data.t }, [KEY.PREVIEW_INDEX]: idx });
    try {
      await write();
    } catch {
      // Quota exceeded: drop the first half of the eviction order, then try once more.
      const order = evictionOrder(idx, (await openKeys()) || new Set(), k);
      const old = order.slice(0, Math.ceil(order.length / 2));
      old.forEach((u) => delete idx[u]);
      await L.remove(old.map(previewKey));
      await write();
    }
  });
  saved.then(maybeCleanup).catch(() => {});
  return saved;
}

// When this page's preview was taken (0: none), from the index: no image is read.
export async function getPreviewTime(url) {
  const k = keyOf(url);
  if (!k) return 0;
  const e = cleanIndex((await L.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX])[k];
  return e && Number.isFinite(e.t) ? e.t : 0;
}

// Settings → Sites: no previews for a site. Its previews already kept go at once.
export function forgetPreviewsOn(site) {
  return serial(async () => {
    const idx = cleanIndex((await L.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX]);
    const drop = Object.keys(idx).filter((k) => onSites(k, [site]));
    if (!drop.length) return 0;
    drop.forEach((k) => delete idx[k]);
    await L.remove(drop.map(previewKey));
    await L.set({ [KEY.PREVIEW_INDEX]: idx });
    return drop.length;
  });
}

// Delete previews that no open tab uses and that are older than 7 days (counted
// from the last capture or the last time an open tab had that URL), then trim
// to the count and size caps. Previews of open tabs are never expired.
export function cleanupPreviews() {
  return serial(async () => {
    const open = await openKeys();
    if (!open) return; // can't tell which previews are in use: don't delete anything
    const idx = cleanIndex((await L.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX]);
    const now = Date.now();
    for (const k of open) if (idx[k]) idx[k].s = now;
    const drop = Object.keys(idx).filter((k) => !open.has(k) && seen(idx[k]) <= now - LIMITS.PREVIEW_TTL_MS);
    drop.forEach((k) => delete idx[k]);
    const extra = overflow(idx, open, '');
    extra.forEach((k) => delete idx[k]);
    drop.push(...extra);
    if (drop.length) await L.remove(drop.map(previewKey));
    await L.set({ [KEY.PREVIEW_INDEX]: idx, [KEY.PREVIEW_CLEAN]: now });
  });
}

// Called after every saved preview (i.e. on tab switches): run the cleanup at
// most every 6 hours, and never in the first minute after the browser starts,
// when Chrome may still be restoring tabs (their URLs must count as "open").
let cleaning = false;
async function maybeCleanup() {
  if (cleaning) return;
  const [boot, last] = await Promise.all([S.get(KEY.BOOT_AT), L.get(KEY.PREVIEW_CLEAN)]);
  const now = Date.now();
  if (now - (boot[KEY.BOOT_AT] || 0) < LIMITS.CLEANUP_BOOT_DELAY_MS) return;
  if (now - (last[KEY.PREVIEW_CLEAN] || 0) < LIMITS.CLEANUP_EVERY_MS) return;
  cleaning = true;
  try { await cleanupPreviews(); } finally { cleaning = false; }
}
export const markBoot = () => S.set({ [KEY.BOOT_AT]: Date.now() });
// storage.session is empty at the start of every browser session (and after an extension
// update/reload), so the first worker start that finds no marker is the start of the session.
// This backs up runtime.onStartup, which doesn't fire for every way an extension gets loaded.
export async function ensureBoot() {
  if (!(await S.get(KEY.BOOT_AT))[KEY.BOOT_AT]) await markBoot();
}

// ---------- tabs Chrome has discarded (storage.session) ----------
// tab.discarded is also true for tabs Chrome restores lazily after a restart, which
// aren't "sleeping" in any useful sense. A tab is only shown as Sleeping if we saw
// Chrome discard it during this browser session; storage.session survives the
// service worker being suspended and is wiped on browser restart, like tab ids.
export async function getSlept() {
  const v = (await S.get(KEY.SLEPT))[KEY.SLEPT];
  return Array.isArray(v) ? v.filter(isId) : [];
}
export function markDiscarded(tabId, discarded) {
  if (!isId(tabId)) return Promise.resolve();
  return serial(async () => {
    const cur = await getSlept();
    const has = cur.includes(tabId);
    if (discarded === has) return;
    await S.set({ [KEY.SLEPT]: discarded ? [...cur, tabId].slice(-LIMITS.MAX_SLEPT) : cur.filter((id) => id !== tabId) });
  });
}
export function moveDiscarded(oldId, newId) {
  if (!isId(oldId) || !isId(newId)) return Promise.resolve();
  return serial(async () => {
    const cur = await getSlept();
    if (!cur.includes(oldId)) return;
    await S.set({ [KEY.SLEPT]: [...cur.filter((id) => id !== oldId && id !== newId), newId] });
  });
}

// ---------- closed-tab log (storage.local) ----------
// chrome.sessions only remembers the last 25 closed items, so we keep our own
// log (7 days Free, 90 days Pro). tabs.onRemoved doesn't say what the tab was, so we remember each
// open tab's url/title/icon in storage.session (memory only) as it changes,
// and move it into the log when the tab closes.
const isLoggableUrl = (u) => typeof u === 'string' && u.length <= LIMITS.MAX_URL_KEY && /^(https?|file|ftp|chrome):/.test(u);
const isClosedEntry = (e) => !!e && typeof e === 'object' && isLoggableUrl(e.url) && typeof e.title === 'string'
  && typeof e.favIconUrl === 'string' && isTime(e.closedAt);

// `lim`: { closedDays, closedMax } of the plan (lib/plan.js limits(); Free's numbers if not given). Entries past the
// days, past the count, or past the size are dropped: anything beyond what the plan keeps is not kept.
const FREE_LOG = { closedDays: LIMITS.CLOSED_LOG_TTL_MS / 86400e3, closedMax: LIMITS.MAX_CLOSED_LOG };
function cleanLog(v, lim = FREE_LOG) {
  const cutoff = Date.now() - lim.closedDays * 86400e3;
  const log = Array.isArray(v) ? v.filter((e) => isClosedEntry(e) && e.closedAt > cutoff).slice(0, lim.closedMax) : [];
  let bytes = JSON.stringify(log).length;
  while (bytes > LIMITS.CLOSED_LOG_MAX_BYTES && log.length > 1) bytes -= JSON.stringify(log.pop()).length + 1; // oldest go first
  return log;
}

export async function getClosedLog(lim = FREE_LOG) {
  return cleanLog((await L.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG], lim);
}

const lastMeta = new Map(); // tabId -> last JSON written, to skip repeat writes (lost on worker restart: harmless)
const metaOf = (tab) => {
  const url = (tab && (tab.url || tab.pendingUrl)) || '';
  if (!tab || !isId(tab.id) || tab.incognito || !isLoggableUrl(url) || !isWorthReopening(url)) return null;
  const icon = typeof tab.favIconUrl === 'string' && /^https?:/.test(tab.favIconUrl) && tab.favIconUrl.length <= 512 ? tab.favIconUrl : '';
  return { u: url, ti: String(tab.title || '').slice(0, 300), f: icon };
};

// Call whenever a tab's url, title or icon may have changed.
export function rememberTab(tab) {
  const m = metaOf(tab);
  if (!m) return Promise.resolve();
  const json = JSON.stringify(m);
  if (lastMeta.get(tab.id) === json) return Promise.resolve();
  lastMeta.set(tab.id, json);
  // Batched (1.3.10): a page whose title ticks (a timer, an unread count) changed it every second, one write each.
  metaPending[tabMetaKey(tab.id)] = m;
  if (!metaFlush) { const p = new Promise((r) => setTimeout(r, LIMITS.META_BATCH_MS)).then(() => metaFlush === p ? flushTabMeta() : null); metaFlush = p; }
  return metaFlush;
}
const metaPending = {};
let metaFlush = null; // the timed write the pending titles wait for (a closed tab's own flush may come first: then it does nothing)
function flushTabMeta() {
  metaFlush = null;
  const writes = { ...metaPending };
  for (const k of Object.keys(metaPending)) delete metaPending[k];
  return Object.keys(writes).length ? serial(() => S.set(writes)) : Promise.resolve();
}

export function rememberTabs(tabs) {
  const writes = {};
  for (const tab of tabs) {
    const m = metaOf(tab);
    if (m) { writes[tabMetaKey(tab.id)] = m; lastMeta.set(tab.id, JSON.stringify(m)); }
  }
  return serial(() => S.set(writes));
}

export function forgetTabMeta(tabId) {
  lastMeta.delete(tabId);
  delete metaPending[tabMetaKey(tabId)]; // a batched title still waiting would bring the key back after the remove
  return serial(() => S.remove(tabMetaKey(tabId)));
}

// A tab was closed: add it to the log (newest first, one entry per page).
// `lim` may be a function returning the plan's limits (asked when the log is written).
// Closes are written in batches: closing 200 tabs at once used to read and write the whole log (up to 1 MB with Pro)
// 200 times, holding up this queue (and with it the MRU order) for seconds. Each closed tab's note is still taken from
// memory in order, here; the log itself is written once per CLOSED_LOG_BATCH_MS. Resolves once the tab is in the log.
let closedPending = []; // entries waiting to be written, oldest first
let closedFlush = null; // the write they wait for
export function logClosedTab(tabId, lim = FREE_LOG) {
  lastMeta.delete(tabId);
  if (metaPending[tabMetaKey(tabId)]) flushTabMeta(); // its latest title is still waiting in the batch
  return serial(async () => {
    const k = tabMetaKey(tabId);
    const m = (await S.get(k))[k];
    if (!m) return null; // never saw it (opened and closed instantly), or a blank/own page
    await S.remove(k);
    if (typeof m !== 'object' || !isLoggableUrl(m.u)) return null;
    closedPending.push({ url: m.u, title: typeof m.ti === 'string' ? m.ti : '', favIconUrl: typeof m.f === 'string' ? m.f : '', closedAt: Date.now() });
    if (!closedFlush) closedFlush = new Promise((r) => setTimeout(r, LIMITS.CLOSED_LOG_BATCH_MS)).then(() => serial(() => writeClosed(lim)));
    return { wait: closedFlush }; // (boxed: returning the promise itself would make this queue step wait for a later one)
  }).then((x) => x && x.wait);
}
async function writeClosed(lim) {
  closedFlush = null;
  const add = closedPending;
  closedPending = [];
  if (!add.length) return;
  if (typeof lim === 'function') lim = await lim().catch(() => FREE_LOG);
  const fresh = [];
  const keys = new Set();
  for (const e of add.reverse()) { const key = normalizeUrl(e.url); if (!keys.has(key)) { keys.add(key); fresh.push(e); } } // newest first, once each
  const log = cleanLog((await L.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG], lim).filter((e) => !keys.has(normalizeUrl(e.url)));
  await L.set({ [KEY.CLOSED_LOG]: cleanLog([...fresh, ...log], lim) });
}

// Run once at browser start and after install/update: drop entries past the plan's days, count and size.
export function cleanupClosedLog(lim = FREE_LOG) {
  return serial(async () => {
    const raw = (await L.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG];
    const log = cleanLog(raw, lim);
    if (!Array.isArray(raw) || log.length !== raw.length) await L.set({ [KEY.CLOSED_LOG]: log });
  });
}

// ---------- review prompt counters (storage.local, this device only) ----------
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
function cleanReview(v) {
  const e = emptyReview();
  if (!v || typeof v !== 'object') return e;
  return {
    since: isTime(v.since) ? v.since : e.since, opens: count(v.opens), soft: count(v.soft), lastSoft: count(v.lastSoft),
    asks: count(v.asks), lastAsk: count(v.lastAsk), done: v.done === true,
    day: typeof v.day === 'string' && v.day.length <= 12 ? v.day : '',
  };
}
export async function getReview() {
  return cleanReview((await L.get(KEY.REVIEW))[KEY.REVIEW]);
}
// `change` gets the current counters and returns the new ones.
export function updateReview(change) {
  return withLock('review', async () => {
    const next = cleanReview(change(await getReview()));
    await L.set({ [KEY.REVIEW]: next });
    return next;
  });
}

// ---------- first-run flags (storage.local) ----------
// The first-run tour's tasks, in order (switcher.js shows them; 'tapback' and 'end' are the double tap's round trip).
export const TOUR_STEPS = Object.freeze(['arrows', 'type', 'pages', 'window', 'capture', 'tap', 'tapback', 'end']); // 'pages' 1.3.9
export async function getOnboard() {
  const v = (await L.get(KEY.ONBOARD))[KEY.ONBOARD];
  // cap: the Tabatha version in which the "capture previews" card was answered ('' = not yet)
  // step: the first-run tour's task to pick up at ('' = the first); wel: the welcome page a new install opens has answered
  return {
    at: v && isTime(v.at) ? v.at : 0, flyout: !!(v && v.flyout), tour: !!(v && v.tour), cap: v && typeof v.cap === 'string' ? v.cap.slice(0, 20) : '',
    step: v && TOUR_STEPS.includes(v.step) ? v.step : '', wel: !!(v && v.wel),
    news: v && typeof v.news === 'string' ? v.news.slice(0, 20) : '', // the version whose news card (on the page, after a switch) was shown
  };
}
export function updateOnboard(patch) {
  return withLock('onboard', async () => {
    const next = { ...(await getOnboard()), ...patch };
    await L.set({ [KEY.ONBOARD]: next });
    return next;
  });
}

// ---------- window names (storage.session) ----------
// Names the user gave windows in the switcher. Memory only: Chrome gives windows new ids on restart, so a name lasts until
// Chrome quits. An empty name removes it (the window is "This window" / "Window N" again).
export async function getWinNames() {
  const v = (await S.get(KEY.WIN_NAMES))[KEY.WIN_NAMES];
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, n] of Object.entries(v)) if (isId(+k) && typeof n === 'string' && n.trim()) out[k] = n.slice(0, 40);
  return out;
}
export function setWinName(id, name) {
  if (!isId(id)) return Promise.resolve();
  return serial(async () => {
    const cur = await getWinNames();
    const n = String(name || '').trim().slice(0, 40);
    if (n) cur[id] = n; else delete cur[id];
    await S.set({ [KEY.WIN_NAMES]: cur });
  });
}

// ---------- the update walkthrough (storage.local) ----------
// The version Tabatha was updated from, kept until the walkthrough for it has been shown. If Chrome
// updates Tabatha twice before it is opened, the older version is kept, so nothing is skipped.
const isVersion = (v) => typeof v === 'string' && /^\d+(\.\d+){0,3}$/.test(v);
export async function getWnFrom() {
  const v = (await L.get(KEY.WN_FROM))[KEY.WN_FROM];
  return isVersion(v) ? v : '';
}
export function noteUpdatedFrom(prev) {
  return withLock('wnfrom', async () => {
    if (!isVersion(prev)) return;
    const cur = await getWnFrom();
    if (!cur || cmpVersion(prev, cur) < 0) await L.set({ [KEY.WN_FROM]: prev });
  });
}
export const clearWnFrom = () => L.remove(KEY.WN_FROM);

// How many previews the last capture run took: the switcher that reopens afterwards says "Done: N previews." once.
// It is read when the switcher opens and removed only once the user has seen it (that switcher had focus): a copy
// reopened behind another app that closes unseen leaves it for the next one (1.3.6). Kept up to 10 minutes.
export const setSwept = (n, f = 0) => S.set({ [KEY.SWEPT]: { n: Math.max(0, n | 0), f: Math.max(0, f | 0), t: Date.now() } });
// { n: captured, f: not captured } or null
export async function peekSwept() {
  const v = (await S.get(KEY.SWEPT))[KEY.SWEPT];
  return v && Number.isInteger(v.n) && isTime(v.t) && Date.now() - v.t < 10 * 60 * 1000 ? { n: v.n, f: Number.isInteger(v.f) ? v.f : 0 } : null;
}
export const clearSwept = () => S.remove(KEY.SWEPT);

// ---------- stars (storage.local) ----------
// Pages the user starred, keyed by normalized URL (tab ids don't survive a restart).
// Not bookmarks: they live only in Tabatha, on this computer.
const isStar = (v) => !!v && typeof v === 'object' && typeof v.u === 'string' && v.u.length <= LIMITS.MAX_URL_KEY && isTime(v.t);
export async function getStars() {
  const v = (await L.get(KEY.STARS))[KEY.STARS];
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, e] of Object.entries(v)) if (k && isStar(e)) out[k] = { u: e.u, ti: String(e.ti || '').slice(0, 300), t: e.t };
  }
  return out;
}
// Star or unstar a page. Returns the new state (true = starred).
export function toggleStar(url, title) {
  const k = keyOf(url);
  if (!k) return Promise.resolve(false);
  return withLock('stars', async () => {
    const stars = await getStars();
    let on;
    if (stars[k]) { delete stars[k]; on = false; } else {
      stars[k] = { u: url, ti: String(title || '').slice(0, 300), t: Date.now() };
      on = true;
      const keys = Object.keys(stars).sort((a, b) => stars[b].t - stars[a].t);
      keys.slice(LIMITS.MAX_STARS).forEach((x) => delete stars[x]); // over the cap: the oldest stars go
    }
    await L.set({ [KEY.STARS]: stars });
    return on;
  });
}

// ---------- switcher layout (storage.local) ----------
export const SORTS = Object.freeze(['recent', 'newest', 'oldest', 'name', 'time']); // 'time': Pro, by time spent on the tab's site this week
// How the open tabs are put into sections. Works together with the sort (which orders the tabs inside them).
export const GROUPINGS = Object.freeze(['groups', 'site', 'recent', 'none']);
export async function getView() {
  const v = (await L.get(KEY.VIEW))[KEY.VIEW] || {};
  // Before 1.3.5 "By site" was a sort: it is now a grouping, with the tabs sorted by recent use.
  const oldSite = v.sort === 'site' && !GROUPINGS.includes(v.group);
  return {
    sort: SORTS.includes(v.sort) ? v.sort : 'recent',
    group: oldSite ? 'site' : GROUPINGS.includes(v.group) ? v.group : 'groups',
    collapsed: Array.isArray(v.collapsed) ? v.collapsed.filter((x) => typeof x === 'string' && x.length <= 300).slice(0, LIMITS.MAX_COLLAPSED) : [],
    panel: typeof v.panel === 'boolean' ? v.panel : null, // the right panel: null = not chosen yet (open on wide screens)
    ptab: v.ptab === 'marks' ? 'marks' : 'groups',
    folder: typeof v.folder === 'string' && v.folder.length <= 40 ? v.folder : '', // last bookmark folder used
    metrics: v.metrics === true, // the metrics strip (25 Oct): off until the user turns it on with its icon
    trange: ['today', '7', '30'].includes(v.trange) ? v.trange : '7', // time spent over: today, 7 or 30 days (1.3.9)
    ptExact: v.ptExact === true, // search inside pages: Match case (true) or not (the default; 1.3.9)
    closedFold: v.closedFold === true, // "Recently closed" folded to its header (Hide; a search still shows closed tabs)
    gorder: Array.isArray(v.gorder) ? v.gorder.filter((x) => typeof x === 'string' && x.length <= 60).slice(0, 200) : [], // order of saved groups in the panel
  };
}
export function updateView(patch) {
  return withLock('view', async () => {
    const next = { ...(await getView()), ...patch };
    next.collapsed = next.collapsed.slice(-LIMITS.MAX_COLLAPSED);
    await L.set({ [KEY.VIEW]: next });
    return next;
  });
}

// ---------- settings (storage.local) ----------
export async function getPrefs() {
  const v = (await L.get(KEY.PREFS))[KEY.PREFS] || {};
  return {
    lang: ['auto', 'en', 'ru', 'es'].includes(v.lang) ? v.lang : 'auto',
    startup: v.startup === true,
    restoreOffer: v.restoreOffer === true, // 1.3.7: offer to bring back windows after a restart (1.3.10: off unless turned on)
    showClosed: v.showClosed !== false, // 1.3.8: the "Recently closed" section (off: only a search shows closed tabs)
    dupeNote: v.dupeNote === true, // 1.3.8: the "Already open in another tab" note on pages (1.3.10: off unless turned on)
    nudge: v.nudge === true, // 1.3.8: the occasional "use Alt+Q" tip on pages (1.3.10: off unless turned on)
    pageText: v.pageText === true, // 1.3.9: search inside pages (off until the user turns it on; lib/pagetext.js)
    pageSkip: Array.isArray(v.pageSkip) ? v.pageSkip.filter((x) => typeof x === 'string').slice(0, 200) : [], // sites never read
    noPreview: Array.isArray(v.noPreview) ? v.noPreview.filter((x) => typeof x === 'string').slice(0, 200) : [], // 1.3.9: sites never screenshotted
  };
}
export function updatePrefs(patch) {
  return withLock('prefs', async () => {
    const next = { ...(await getPrefs()), ...patch };
    await L.set({ [KEY.PREFS]: next });
    return next;
  });
}

// Trails is gone since 1.3.11: its settings leave the stored ones, everything else in them stays as it is.
export async function forgetTrailSettings() {
  for (const [lock, key, names] of [['prefs', KEY.PREFS, ['trails']], ['view', KEY.VIEW, ['trailRange', 'trailSort', 'trailShow']]]) {
    await withLock(lock, async () => {
      const cur = (await L.get(key))[key];
      if (!cur || !names.some((n) => n in cur)) return;
      const next = { ...cur };
      for (const n of names) delete next[n];
      await L.set({ [key]: next });
    });
  }
}

// ---------- the "use Alt+Q" nudge (storage.local, this device only) ----------
export async function getNudge() {
  const v = (await L.get(KEY.NUDGE))[KEY.NUDGE] || {};
  return { day: typeof v.day === 'string' ? v.day : '', runs: count(v.runs), shown: count(v.shown), last: count(v.last), never: v.never === true };
}
export function updateNudge(change) {
  return withLock('nudge', async () => {
    const next = change(await getNudge());
    await L.set({ [KEY.NUDGE]: next });
    return next;
  });
}

// ---------- resume (storage.session) ----------
// Capturing one tab in the switcher's own window hides the page the switcher sits on, which closes
// it. The switcher leaves a note of what it was showing, and opens again where it was.
export const setResume = (r) => S.set({ [KEY.RESUME]: { ...r, t: Date.now() } });
export async function takeResume() {
  const r = (await S.get(KEY.RESUME))[KEY.RESUME];
  await S.remove(KEY.RESUME);
  // A note can ask to live longer (a capture run of many tabs), but never more than 10 minutes.
  const ttl = r && Number.isFinite(r.ttl) ? Math.min(Math.max(r.ttl, LIMITS.RESUME_TTL_MS), 10 * 60 * 1000) : LIMITS.RESUME_TTL_MS;
  return r && isTime(r.t) && Date.now() - r.t < ttl ? r : null;
}

// ---------- capture diagnostics (storage.session) ----------
// The last thing that happened when Tabatha tried to take a preview, so the switcher can say
// why one is missing ("Chrome blocked the screenshot: ..."). Memory only; never contains page content.
export async function noteCapture(stage, msg = '', url = '') {
  let host = '';
  try { host = new URL(url).host; } catch {}
  try { await S.set({ [KEY.CAPDIAG]: { t: Date.now(), stage, msg: String(msg), host } }); } catch {}
  // Pages Chrome never lets extensions screenshot (the Web Store, some built-in pages): remember them,
  // so the switcher stops offering "Capture preview" there. A later success forgets the page again.
  const k = url && normalizeUrl(url);
  if (!k) return;
  const blocked = stage === 'error' && /cannot be scripted|cannot access|extensions gallery|chrome:\/\/|edge:\/\//i.test(msg);
  if (!blocked && stage !== 'ok') return;
  try {
    await serial(async () => {
      const list = ((await S.get(KEY.NOCAP))[KEY.NOCAP] || []).filter((x) => typeof x === 'string' && x !== k);
      if (blocked) list.unshift(k);
      await S.set({ [KEY.NOCAP]: list.slice(0, 300) });
    });
  } catch {}
}
export async function getNoCapture() {
  const v = (await S.get(KEY.NOCAP))[KEY.NOCAP];
  return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
}
export async function getCaptureNote() {
  const v = (await S.get(KEY.CAPDIAG))[KEY.CAPDIAG];
  return v && typeof v === 'object' && isTime(v.t) ? { t: v.t, stage: String(v.stage), msg: String(v.msg || ''), host: String(v.host || '') } : null;
}
// Sites where the overlay couldn't be shown clickable (a dark-mode filter, the page's own dialog on top):
// for the rest of this browser session Tabatha opens there as its own window straight away.
export async function isCovered(origin) {
  const v = (await S.get(KEY.COVERED))[KEY.COVERED];
  return Array.isArray(v) && v.includes(origin);
}
export function addCovered(origin) {
  if (typeof origin !== 'string' || !origin || origin === 'null') return Promise.resolve();
  return serial(async () => {
    const v = ((await S.get(KEY.COVERED))[KEY.COVERED] || []).filter((x) => typeof x === 'string' && x !== origin);
    await S.set({ [KEY.COVERED]: [origin, ...v].slice(0, 100) });
  });
}
export function setMru(ids) {
  return serial(() => S.set({ [KEY.MRU]: ids.filter(isId).slice(0, LIMITS.MAX_MRU) }));
}

// ---------- overlay bookkeeping ----------
// Stored (not kept in memory) so a restarted service worker still knows
// not to screenshot a tab that currently has the overlay on top of it.
export const setOverlayTab = (tabId) => S.set({ [KEY.OVERLAY]: { tabId, t: Date.now() } });
export const clearOverlayTab = () => S.remove(KEY.OVERLAY);
// Only if the overlay recorded is the one on `tabId` (a stale copy closing must not clear a fresh one's record).
export async function clearOverlayTabIf(tabId) {
  const o = (await S.get(KEY.OVERLAY))[KEY.OVERLAY];
  if (o && o.tabId === tabId) await S.remove(KEY.OVERLAY);
}
export async function isOverlayTab(tabId) {
  const o = (await S.get(KEY.OVERLAY))[KEY.OVERLAY];
  return !!o && o.tabId === tabId && isTime(o.t) && Date.now() - o.t < 10 * 60 * 1000;
}

// ---------- the start-up open, waiting for Chrome to be in focus (storage.session) ----------
// "Open Tabatha when Chrome starts" after a cold boot: if no Chrome window has focus yet, the open waits for the
// first one that gets it (a worker stopped meanwhile reads this when the focus event wakes it). Memory only.
export const setStartupWait = (until) => S.set({ [KEY.STARTUP_WAIT]: { until } });
export const clearStartupWait = () => S.remove(KEY.STARTUP_WAIT);
export async function getStartupWait() {
  const v = (await S.get(KEY.STARTUP_WAIT))[KEY.STARTUP_WAIT];
  return v && isTime(v.until) ? v : null;
}
// Did the user open Tabatha since this browser session started? (Then the start-up open has nothing to add.)
export async function openedSinceBoot() {
  const o = await S.get([KEY.LAST_OPEN, KEY.BOOT_AT]);
  return (o[KEY.LAST_OPEN] || 0) > (o[KEY.BOOT_AT] || 0);
}

// ---------- launch ----------
// The switcher page has to be web-accessible (it lives in an iframe on the
// page), so any site could try to load it. It only renders when it presents
// the one-time token the background created for this launch. All launch
// details are kept here, so the URL (which the page can see) holds nothing
// but that random token.
export async function createLaunch(ctx) {
  const token = crypto.randomUUID();
  await S.set({ [KEY.LAUNCH]: { token, t: Date.now(), ctx } });
  return token;
}

// Returns the launch context if `token` is the current, unexpired token, and
// invalidates it; otherwise null. A wrong token does not invalidate the real one.
export function consumeLaunch(token) {
  return serial(async () => {
    const l = (await S.get(KEY.LAUNCH))[KEY.LAUNCH];
    if (!l || typeof token !== 'string' || typeof l.token !== 'string' || l.token !== token) return null;
    await S.remove(KEY.LAUNCH);
    if (!isTime(l.t) || Date.now() - l.t > LIMITS.LAUNCH_TTL_MS || !l.ctx) return null;
    const c = l.ctx;
    if (!isId(c.src) || !isId(c.win)) return null;
    return Object.freeze({
      srcTab: c.src,
      srcWin: c.win,
      srcState: WINDOW_STATES.includes(c.state) ? c.state : 'normal',
      dir: c.dir === -1 ? -1 : 1,
      mode: MODES.includes(c.mode) ? c.mode : 'window',
      via: ['key', 'search', 'icon', 'startup', 'resume', 'restore', 'tour'].includes(c.via) ? c.via : 'key', // how it was opened ('search': Alt+S, stays open; 'resume': by Tabatha itself, after a capture run; 'restore': the restore card at start-up; 'tour': the tour's double tap, over the tab it jumped to)
      at: isTime(c.at) ? c.at : 0, // when the key press that opened it was made (a second press soon after it is a double tap)
      tour: c.via === 'tour' && c.tour && TOUR_STEPS.includes(c.tour.step) ? Object.freeze({ step: c.tour.step, replay: c.tour.replay === true }) : null,
    });
  });
}

// ---------- the duplicate note (storage.session, memory only) ----------
// Pages Tabatha opens itself (restore, reopen, a star or bookmark, a search) must not be met with "already open".
export const markOwnOpen = (ms = LIMITS.OWN_OPEN_MS) => S.set({ [KEY.OWN_OPEN]: { until: Date.now() + ms } });
export async function ownOpenNow() {
  const v = (await S.get(KEY.OWN_OPEN))[KEY.OWN_OPEN];
  return !!v && isTime(v.until) && Date.now() < v.until;
}
export function addOwnTabs(ids) {
  return serial(async () => {
    const cur = (await S.get(KEY.OWN_TABS))[KEY.OWN_TABS];
    const all = [...new Set([...(Array.isArray(cur) ? cur.filter(isId) : []), ...ids.filter(isId)])].slice(-2000);
    await S.set({ [KEY.OWN_TABS]: all });
  });
}
export async function isOwnTab(id) {
  const cur = (await S.get(KEY.OWN_TABS))[KEY.OWN_TABS];
  return Array.isArray(cur) && cur.includes(id);
}
const cleanDupes = (v) => {
  const o = v && typeof v === 'object' ? v : {};
  const shown = Array.isArray(o.shown) ? o.shown.filter(isId).slice(-1000) : [];
  const keep = new Set(shown);
  const target = {}; // only for notes still remembered as shown, so it can't outgrow `shown`
  if (o.target && typeof o.target === 'object') for (const [k, x] of Object.entries(o.target)) if (isId(+k) && isId(x) && keep.has(+k)) target[k] = x;
  return { shown, pending: Array.isArray(o.pending) ? o.pending.filter(isId).slice(-1000) : [], target };
};
export async function getDupes() { return cleanDupes((await S.get(KEY.DUPES))[KEY.DUPES]); }
export function updateDupes(fn) {
  return serial(async () => { const next = cleanDupes(fn(await getDupes())); await S.set({ [KEY.DUPES]: next }); return next; });
}

// ---------- how often Pro may be mentioned (storage.local; see lib/promo-rules.js) ----------
export async function getPromo() { return cleanPromo((await L.get(KEY.PROMO))[KEY.PROMO]); }
export function updatePromo(fn) {
  return withLock('promo', async () => { const next = cleanPromo(fn(await getPromo())); await L.set({ [KEY.PROMO]: next }); return next; });
}
