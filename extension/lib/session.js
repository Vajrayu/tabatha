// Bringing windows back (1.3.7). Tabatha writes down the open windows (lastSession, storage.local), so after a restart
// it can offer the ones Chrome didn't bring back, and it keeps the windows you close (closedwins) for the left list.
// Pure rules first (shape, size, the 60% rule), then the storage. Nothing here opens anything: lib/restore.js does.
//
// A window: { wid, t, b, k, tabs: [{ u, ti, pin?, g? }], active, gs? }
//   wid: Chrome's window id (only meaningful within one browser session b), t: when it was written down,
//   b: the browser session (bootAt), k: its number in the switcher ("Window k"; a name you gave the window is not
//   written down: names stay in memory until Chrome quits, see setWinName),
//   tabs: url, title, pinned, index into gs; active: index of the tab it showed; gs: [{ ti, c }] its tab groups.
import { KEY, LIMITS } from './constants.js';
import { isWorthReopening, normalizeUrl } from './ext.js';
import { withLock } from './store.js';
import { planInfo, limits, pro } from './plan.js';

const L = chrome.storage.local;
const S = chrome.storage.session;
const isId = (n) => Number.isInteger(n) && n >= 0;
const isTime = (n) => Number.isFinite(n) && n > 0;
const COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
const keepable = (u) => typeof u === 'string' && u.length <= 2048 && /^(https?|file|ftp|chrome):/.test(u) && isWorthReopening(u);

// ---------- the rules (pure)

/**
 * The snapshot of these windows (from chrome.windows.getAll({ populate: true })), most recently focused first.
 * Leaves out incognito windows, popups and apps (Tabatha's own windows are popups), and pages not worth bringing back.
 * `groups`: Chrome group id -> { title, color }.
 */
export function snapshotOf(windows, { boot, now = Date.now(), groups = new Map(), focused = null } = {}) {
  const normal = windows.filter((w) => w && w.type === 'normal' && !w.incognito && Array.isArray(w.tabs));
  const byAge = normal.map((w) => w.id).sort((a, b) => a - b); // "Window k" follows the order the windows were opened in
  const out = [];
  for (const w of normal) {
    let tabs = w.tabs.filter((x) => keepable(x.url || x.pendingUrl));
    if (!tabs.length) continue;
    const act = tabs.find((x) => x.active) || tabs[0];
    if (tabs.length > LIMITS.SESSION_MAX_TABS) { // the first 500, and the one it showed
      const keep = tabs.slice(0, LIMITS.SESSION_MAX_TABS - 1);
      tabs = keep.includes(act) ? tabs.slice(0, LIMITS.SESSION_MAX_TABS) : [...keep, act];
    }
    const gs = [];
    const gi = new Map();
    const row = (x) => {
      const r = { u: x.url || x.pendingUrl, ti: String(x.title || '').slice(0, 200) };
      if (x.pinned) r.pin = 1;
      if (x.groupId >= 0 && groups.has(x.groupId)) {
        if (!gi.has(x.groupId)) { const g = groups.get(x.groupId); gi.set(x.groupId, gs.length); gs.push({ ti: String(g.title || '').slice(0, 80), c: COLORS.includes(g.color) ? g.color : 'grey' }); }
        r.g = gi.get(x.groupId);
      }
      return r;
    };
    const win = { wid: w.id, t: now, b: boot, k: byAge.indexOf(w.id) + 1, tabs: tabs.map(row), active: Math.max(0, tabs.indexOf(act)) };
    if (gs.length) win.gs = gs;
    out.push(win);
  }
  out.sort((a, b) => (b.wid === focused) - (a.wid === focused));
  return fitBytes(out, LIMITS.SESSION_MAX_BYTES);
}

/** Drop windows from the end until the list is under `max` bytes as JSON (titles are cut first). */
export function fitBytes(list, max) {
  const size = (x) => JSON.stringify(x).length;
  if (size(list) <= max) return list;
  const short = list.map((w) => ({ ...w, tabs: w.tabs.map((x) => ({ ...x, ti: x.ti.slice(0, 60) })) }));
  while (short.length > 1 && size(short) > max) short.pop();
  return size(short) <= max ? short : [];
}

/** How much of window `w` is open now: the share of its pages among `openKeys` (normalized URLs). */
export function shareOpen(w, openKeys) {
  if (!w.tabs.length) return 1;
  let n = 0;
  for (const x of w.tabs) if (openKeys.has(normalizeUrl(x.u))) n++;
  return n / w.tabs.length;
}
/** A window is back when at least 60% of its pages are open. */
export const isBack = (w, openKeys) => shareOpen(w, openKeys) >= LIMITS.SESSION_BACK_RATIO;
/** The windows of a session that are not back. */
export const missingWindows = (session, openKeys) => session.filter((w) => !isBack(w, openKeys));
/** The normalized URLs of these open tabs. */
export const openKeysOf = (tabs) => new Set(tabs.map((x) => normalizeUrl(x.url || x.pendingUrl || '')).filter(Boolean));
export const tabCount = (wins) => wins.reduce((n, w) => n + w.tabs.length, 0);
/** One key per window, across browser sessions. */
export const winKey = (w) => `${w.b}:${w.wid}`;

/** A window read from storage, or null if it doesn't look like one. Also used on what the switcher sends. */
export function cleanWin(w) {
  if (!w || typeof w !== 'object' || !isId(w.wid) || !isTime(w.b) || !Array.isArray(w.tabs)) return null;
  const tabs = w.tabs.filter((x) => x && keepable(x.u)).slice(0, LIMITS.SESSION_MAX_TABS).map((x) => {
    const r = { u: x.u, ti: typeof x.ti === 'string' ? x.ti.slice(0, 200) : '' };
    if (x.pin) r.pin = 1;
    if (isId(x.g)) r.g = x.g;
    return r;
  });
  if (!tabs.length) return null;
  const out = { wid: w.wid, b: w.b, t: isTime(w.t) ? w.t : w.b, k: isId(w.k) ? w.k : 1, tabs, active: isId(w.active) && w.active < tabs.length ? w.active : 0 };
  if (Array.isArray(w.gs)) out.gs = w.gs.slice(0, 50).map((g) => ({ ti: g && typeof g.ti === 'string' ? g.ti.slice(0, 80) : '', c: g && COLORS.includes(g.c) ? g.c : 'grey' }));
  if (isTime(w.closedAt)) out.closedAt = w.closedAt;
  return out;
}
const cleanList = (v) => (Array.isArray(v) ? v.map(cleanWin).filter(Boolean) : []);

// ---------- the snapshot (storage.local)

export async function getLastSession() { return cleanList((await L.get(KEY.LAST_SESSION))[KEY.LAST_SESSION]); }
export async function getPrevSession() { return cleanList((await L.get(KEY.PREV_SESSION))[KEY.PREV_SESSION]); }
export const setLastSession = (wins) => withLock('session', () => L.set({ [KEY.LAST_SESSION]: wins }));

/**
 * Start of a browser session (onStartup): the snapshot written in the session before becomes prevSession (Free keeps
 * only that one), before anything of this session can be written over it. A snapshot of this same session (the worker
 * started again) is left alone. `archive(wins)`, given when this Chrome has Pro, is handed the session that prevSession
 * is about to replace, so Pro can keep it as an earlier session; if it fails the rotation goes on.
 */
export function rotateSession(boot, { archive = null } = {}) {
  return withLock('session', async () => {
    const last = await getLastSession();
    if (!last.length || last.every((w) => w.b === boot)) return;
    if (archive) {
      const old = await getPrevSession();
      if (old.length) { try { await archive(old); } catch { /* keeping the old session is a courtesy: the rotation goes on */ } }
    }
    await L.set({ [KEY.PREV_SESSION]: last.filter((w) => w.b !== boot) });
    await L.remove(KEY.LAST_SESSION);
  });
}

// ---------- Pro's past sessions (the keeping itself is pro/sessions.js; without the Pro package none of this does anything)

/** What pro/sessions.js needs from this build to keep the past sessions (`lim`: limits() of the plan). */
export const sessionsCtx = (lim) => ({
  L, key: KEY.SESSIONS, withLock, cleanWin, fitBytes, days: lim.sessionDays, max: lim.sessions,
  maxBytes: LIMITS.SESSIONS_MAX_BYTES, winBytes: LIMITS.SESSION_MAX_BYTES,
});
/** The past sessions Pro kept, newest first ([] without Pro). */
export async function getPastSessions() {
  if (!pro || !pro.sessions || !(await planInfo()).pro) return [];
  return pro.sessions.list(sessionsCtx(await limits())).catch(() => []);
}
/** Keep a session that ended (rotateSession's `archive`). Only with Pro. */
export async function archivePast(wins) {
  if (!pro || !pro.sessions || !(await planInfo()).pro) return;
  await pro.sessions.archive(sessionsCtx(await limits()), wins);
}
/** At start-up: Pro drops what is past its limits; without Pro nothing is kept (what an earlier Pro left is deleted). */
export async function prunePast() {
  if (pro && pro.sessions && (await planInfo()).pro) return pro.sessions.prune(sessionsCtx(await limits()));
  await L.remove(KEY.SESSIONS);
}

// While Chrome is still putting the last session back, a snapshot would write down a half-restored Chrome over the
// real session. The worker holds snapshots from onStartup until the start-up check is done (or SNAP_HOLD_MS passes).
export const holdSnapshots = (until) => S.set({ [KEY.SNAP_HOLD]: { until, settled: false } });
export const releaseSnapshots = () => S.set({ [KEY.SNAP_HOLD]: { until: 0, settled: true } });
/** 'held' (don't write), 'due' (the hold ran out without the check: settle first), or 'free'. */
export async function snapshotState(now = Date.now()) {
  const v = (await S.get(KEY.SNAP_HOLD))[KEY.SNAP_HOLD];
  if (!v || v.settled) return 'free';
  return now < v.until ? 'held' : 'due';
}

// ---------- closed windows (storage.local)

/** Closed windows, newest first, the ones older than `days` dropped. */
export async function getClosedWins(days, now = Date.now()) {
  const cutoff = now - days * 86400e3;
  return cleanList((await L.get(KEY.CLOSED_WINS))[KEY.CLOSED_WINS]).filter((w) => (w.closedAt || 0) > cutoff).sort((a, b) => b.closedAt - a.closedAt);
}
/** Add windows that closed (once each: a window counts once whichever way its closing was seen), keep `days`. */
export function addClosedWins(wins, days, now = Date.now()) {
  return withLock('closedwins', async () => {
    const keys = new Set(wins.map(winKey));
    const cur = (await getClosedWins(days, now)).filter((w) => !keys.has(winKey(w)));
    const next = fitBytes([...wins.map((w) => ({ ...w, closedAt: w.closedAt || now })), ...cur]
      .sort((a, b) => b.closedAt - a.closedAt).slice(0, LIMITS.CLOSED_WINS_MAX), LIMITS.SESSION_MAX_BYTES);
    await L.set({ [KEY.CLOSED_WINS]: next });
  });
}
/** Forget closed windows (brought back). */
export function removeClosedWins(keys, days) {
  const drop = new Set(keys);
  return withLock('closedwins', async () => {
    const cur = await getClosedWins(days);
    await L.set({ [KEY.CLOSED_WINS]: cur.filter((w) => !drop.has(winKey(w))) });
  });
}
