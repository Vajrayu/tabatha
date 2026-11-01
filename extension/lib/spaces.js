// Workspaces (1.3.9). A workspace is a window you saved under a name. While its window is open it follows it (the
// worker updates it from every window snapshot, lib/session.js); when the window closes it keeps what it last had, and
// opening it brings the window back (asleep, like a closed window). After a restart window ids change: a workspace finds
// its window again when most of its pages are open in one window (the same 60% rule as bringing windows back).
// Free keeps SPACES_FREE workspaces, Pro as many as it likes (up to SPACES_MAX). Names and pages are kept on this
// computer (storage.local), like the window snapshots.
//
// A workspace: { id, name, t, b, wid, tabs: [{ u, ti, pin?, g? }], active, gs? } (a snapshot window plus id and name;
// b + wid: the window it follows in browser session b).
import { cleanWin, shareOpen, openKeysOf } from './session.js';
import { withLock } from './store.js';
import { LIMITS } from './constants.js';

export const SPACES_KEY = 'spaces';
export const SPACES_FREE = 3;
export const SPACES_MAX = 60;
const L = chrome.storage.local;

function cleanSpace(v) {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.id) return null;
  const w = cleanWin(v);
  if (!w) return null;
  return { ...w, id: v.id.slice(0, 40), name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 40) : 'Workspace' };
}
export async function getSpaces() {
  const v = (await L.get(SPACES_KEY))[SPACES_KEY];
  return Array.isArray(v) ? v.map(cleanSpace).filter(Boolean) : [];
}
const setSpaces = (list) => L.set({ [SPACES_KEY]: list.slice(0, SPACES_MAX) });
export const spaceOf = (spaces, wid, boot) => spaces.find((s) => s.wid === wid && s.b === boot) || null;

// Save window `win` (a snapshot window: wid, b, tabs, active) as a workspace. `max`: how many the plan keeps.
// Resolves to the workspace, or { full: true } when the plan's limit is reached. A window that already is one is renamed.
export function addSpace(win, name, max) {
  return withLock('spaces', async () => {
    const list = await getSpaces();
    const had = spaceOf(list, win.wid, win.b);
    if (had) { had.name = name.trim().slice(0, 40) || had.name; await setSpaces(list); return had; }
    if (list.length >= Math.min(max, SPACES_MAX)) return { full: true };
    const s = cleanSpace({ ...win, t: Date.now(), id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name });
    if (!s) return null;
    list.push(s);
    await setSpaces(list);
    return s;
  });
}
export function renameSpace(id, name) {
  return withLock('spaces', async () => {
    const list = await getSpaces();
    const s = list.find((x) => x.id === id);
    if (s && name.trim()) { s.name = name.trim().slice(0, 40); await setSpaces(list); }
  });
}
// Removing a workspace leaves its window (if open) as it is.
export function removeSpace(id) {
  return withLock('spaces', async () => setSpaces((await getSpaces()).filter((x) => x.id !== id)));
}
// The worker, after each window snapshot: workspaces follow their windows. A workspace whose window is gone (closed, or a
// restart) looks for a window that has most of its pages and isn't another workspace's; otherwise it stays as it was.
export function followSpaces(snapshot) {
  return withLock('spaces', async () => {
    const list = await getSpaces();
    if (!list.length) return list;
    const live = new Map(snapshot.map((w) => [`${w.b}:${w.wid}`, w]));
    const taken = new Set();
    let changed = false;
    for (const s of list) { // first the ones whose window is still there
      const w = live.get(`${s.b}:${s.wid}`);
      if (!w) continue;
      taken.add(`${w.b}:${w.wid}`);
      if (JSON.stringify([w.tabs, w.active, w.gs]) !== JSON.stringify([s.tabs, s.active, s.gs])) {
        Object.assign(s, { tabs: w.tabs, active: w.active, t: Date.now() });
        if (w.gs) s.gs = w.gs; else delete s.gs;
        changed = true;
      }
    }
    for (const s of list) { // then the others: is their window back?
      if (live.has(`${s.b}:${s.wid}`)) continue;
      const w = snapshot.find((x) => !taken.has(`${x.b}:${x.wid}`) && shareOpen(s, openKeysOf(x.tabs.map((y) => ({ url: y.u })))) >= LIMITS.SESSION_BACK_RATIO);
      if (!w) continue;
      taken.add(`${w.b}:${w.wid}`);
      Object.assign(s, { b: w.b, wid: w.wid });
      changed = true;
    }
    if (changed) await setSpaces(list);
    return list;
  });
}
