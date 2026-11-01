// Window names that survive a restart (1.3.9, Pro). A name the user gives a window lives in storage.session (setWinName)
// and is gone when Chrome quits, because windows get new ids. With Pro it is also written down here with the window's
// pages, and after a restart the name finds its window again when most of those pages are open in one window (the same
// 60% rule as workspaces and bringing windows back). A closed window keeps its name in the closed-windows list.
// Kept on this computer (storage.local), like the window snapshots: a name, the browser session and window it was last
// seen in, and up to KEPT_TABS addresses.
//
// A kept name: { name, b, wid, t, tabs: [{ u }] }
import { shareOpen, openKeysOf } from './session.js';
import { withLock } from './store.js';
import { LIMITS, KEY } from './constants.js';

export const KEPT_KEY = 'wnkept';
const KEPT_MAX = 60;
const KEPT_TABS = 100;
const KEPT_DAYS = 90; // a name whose window hasn't been seen for this long is dropped
const L = chrome.storage.local;

const clean = (v) => {
  if (!v || typeof v !== 'object' || typeof v.name !== 'string' || !v.name.trim() || !Number.isInteger(v.wid) || !Number.isFinite(v.b) || !Array.isArray(v.tabs)) return null;
  const tabs = v.tabs.filter((x) => x && typeof x.u === 'string').slice(0, KEPT_TABS).map((x) => ({ u: x.u }));
  return { name: v.name.trim().slice(0, 40), b: v.b, wid: v.wid, t: Number.isFinite(v.t) ? v.t : 0, tabs };
};
export async function getKeptNames() {
  const v = (await L.get(KEPT_KEY))[KEPT_KEY];
  return Array.isArray(v) ? v.map(clean).filter(Boolean) : [];
}
const setKept = (list) => L.set({ [KEPT_KEY]: list.slice(0, KEPT_MAX) });
export const keptNameOf = (list, b, wid) => (list.find((x) => x.b === b && x.wid === wid) || {}).name || '';

// Write down (or, with an empty name, forget) the name of window `win` (a snapshot window: b, wid, tabs).
export function keepName(win, name) {
  return withLock('wnkept', async () => {
    const list = (await getKeptNames()).filter((x) => !(x.b === win.b && x.wid === win.wid));
    const n = String(name || '').trim().slice(0, 40);
    if (n) list.unshift({ name: n, b: win.b, wid: win.wid, t: Date.now(), tabs: (win.tabs || []).slice(0, KEPT_TABS).map((x) => ({ u: x.u })) });
    await setKept(list);
  });
}
export const forgetKeptNames = () => L.remove(KEPT_KEY);

// The worker, after each window snapshot (Pro only): names follow their windows' pages; a name whose window is gone looks
// for a window that has most of its pages and has no name yet, and gives it its name (storage.session) again.
export function followNames(snapshot, now = Date.now()) {
  return withLock('wnkept', async () => {
    const list = await getKeptNames();
    if (!list.length) return list;
    const S = chrome.storage.session;
    const names = (await S.get(KEY.WIN_NAMES))[KEY.WIN_NAMES] || {};
    const live = new Map(snapshot.map((w) => [`${w.b}:${w.wid}`, w]));
    const taken = new Set();
    let changed = false, renamed = false;
    for (const k of list) {
      const w = live.get(`${k.b}:${k.wid}`);
      if (!w) continue;
      taken.add(`${w.b}:${w.wid}`);
      const tabs = w.tabs.slice(0, KEPT_TABS).map((x) => ({ u: x.u }));
      if (JSON.stringify(tabs) !== JSON.stringify(k.tabs)) { k.tabs = tabs; changed = true; }
      if (now - k.t > 3600e3) { k.t = now; changed = true; }
      if (names[w.wid] !== k.name) { names[w.wid] = k.name; renamed = true; }
    }
    for (const k of list) {
      if (live.has(`${k.b}:${k.wid}`)) continue;
      const w = snapshot.find((x) => !taken.has(`${x.b}:${x.wid}`) && !names[x.wid] && shareOpen(k, openKeysOf(x.tabs.map((y) => ({ url: y.u })))) >= LIMITS.SESSION_BACK_RATIO);
      if (!w) continue;
      taken.add(`${w.b}:${w.wid}`);
      Object.assign(k, { b: w.b, wid: w.wid, t: now });
      names[w.wid] = k.name;
      changed = renamed = true;
    }
    const kept = list.filter((k) => now - k.t < KEPT_DAYS * 86400e3);
    if (kept.length !== list.length) changed = true;
    if (changed) await setKept(kept);
    if (renamed) await S.set({ [KEY.WIN_NAMES]: names });
    return kept;
  });
}
