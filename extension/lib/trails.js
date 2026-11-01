// Trails (1.3.9, Pro): how one page led to the next. Every time a tab moves to a new address (a link, a menu, the back
// button) the worker writes a step: the address, its title and when. A tab opened from another tab (Chrome's
// openerTabId) starts a branch from the step its opener was on. A trail is a tab that wasn't opened from another one,
// with everything that grew from it. Kept on this computer only, in IndexedDB (`tabatha-trails`), like the page text:
// 90 days, at most TRAIL_MAX steps; Free records nothing (and the worker deletes what is there when Pro ends).
//
// A step: { id (auto), tid, i, u, ti, t, otid?, oi? }. tid = "<browser session>:<tab id>" (tab ids restart with Chrome);
// i = the step's place in its tab; otid/oi (first step only) = the tab and step it was opened from.
export const TRAIL_DAYS = 90;
export const TRAIL_MAX = 30000;
const DB = 'tabatha-trails', ST = 'steps';
const idb = () => globalThis.indexedDB;

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = idb().open(DB, 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore(ST, { keyPath: 'id', autoIncrement: true }); s.createIndex('tid', 'tid'); s.createIndex('t', 't'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const keepable = (u) => /^https?:\/\//.test(u || '');
export const sameish = (a, b) => (a || '').split('#')[0] === (b || '').split('#')[0]; // a jump within the page is not a step

// A page that rewrites its address as you use it (a map as you pan, a feed as you scroll) is one step: a change that
// keeps the origin and path within SAME_PAGE_MS of the last step updates that step instead of adding one.
export const SAME_PAGE_MS = 5000;
const pageOf = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return u; } };

// The last step of a tab: remembered here (the worker is the only writer), else read from the database (the worker may
// have restarted since). At most LAST_MAX tabs are remembered.
const LAST_MAX = 500;
const lastSeen = new Map(); // tid → its last step (with id)
const remember = (s) => { lastSeen.delete(s.tid); lastSeen.set(s.tid, s); if (lastSeen.size > LAST_MAX) lastSeen.delete(lastSeen.keys().next().value); return s; };
async function lastOf(d, tid) {
  if (lastSeen.has(tid)) return lastSeen.get(tid);
  const all = await req(d.transaction(ST).objectStore(ST).index('tid').getAll(tid));
  return all.length ? remember(all.reduce((a, b) => (b.i > a.i ? b : a))) : null;
}
const putStep = async (d, s) => { const tx = d.transaction(ST, 'readwrite'); tx.objectStore(ST).put(s); await done(tx); return remember(s); };

/** A tab is at `u` now: a new step unless it is the address its last step has. `from` = { tid, i } for a new tab's first step. */
export async function addStep(tid, u, ti, { from = null, now = Date.now() } = {}) {
  if (!keepable(u)) return null;
  const d = await db();
  const last = await lastOf(d, tid);
  if (last && sameish(last.u, u)) {
    if (ti && ti !== last.ti) await putStep(d, { ...last, ti: String(ti).slice(0, 200) });
    return last;
  }
  if (last && pageOf(last.u) === pageOf(u) && now - last.t < SAME_PAGE_MS) return putStep(d, { ...last, u: u.slice(0, 2000), ...(ti ? { ti: String(ti).slice(0, 200) } : {}), t: now });
  const s = { tid, i: last ? last.i + 1 : 0, u: u.slice(0, 2000), ti: String(ti || '').slice(0, 200), t: now };
  if (!last && from && from.tid) { s.otid = from.tid; s.oi = from.i; }
  const tx = d.transaction(ST, 'readwrite');
  const r = tx.objectStore(ST).add(s);
  await done(tx);
  return remember({ ...s, id: r.result });
}
/** The title arrived after the address: put it on the tab's last step (when it is still that address). */
export async function titleStep(tid, u, ti) {
  if (!ti || !keepable(u)) return;
  const d = await db();
  const last = await lastOf(d, tid);
  if (!last || !sameish(last.u, u) || last.ti === ti) return;
  await putStep(d, { ...last, ti: String(ti).slice(0, 200) });
}
/** Where a tab is now in its trail ({ tid, i, u }), for a tab opened from it. */
export async function stepOf(tid) {
  const last = await lastOf(await db(), tid);
  return last ? { tid, i: last.i, u: last.u } : null;
}

/** Older than `days`, and the oldest beyond TRAIL_MAX, go. */
export async function pruneTrails(days = TRAIL_DAYS, now = Date.now()) {
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  const st = tx.objectStore(ST);
  const n = await req(st.count());
  let over = Math.max(0, n - TRAIL_MAX);
  const edge = now - days * 86400e3;
  lastSeen.clear(); // (a remembered step may be among those deleted)
  await new Promise((res, rej) => {
    const c = st.index('t').openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return res();
      if (cur.value.t < edge || over > 0) { cur.delete(); over--; cur.continue(); } else res();
    };
    c.onerror = () => rej(c.error);
  });
  await done(tx);
}
export async function forgetTrails() {
  lastSeen.clear();
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  tx.objectStore(ST).clear();
  await done(tx);
}

/**
 * The trails with a step since `since`: [{ id, t0, t1, pages, tabs: [{ tid, steps: [{u, ti, t}], from: {tid, i}|null }] }],
 * newest first. A trail is a tab not opened from a recorded tab, with every tab opened from it (and from those).
 * Trails of a single page are left out (nothing led anywhere).
 */
export async function getTrails({ since = 0, min = 2 } = {}) {
  const d = await db();
  const steps = await req(d.transaction(ST).objectStore(ST).index('t').getAll(globalThis.IDBKeyRange.lowerBound(since)));
  return buildTrails(steps, { min });
}
export function buildTrails(steps, { min = 2 } = {}) {
  const tabs = new Map();
  for (const s of steps) {
    if (!tabs.has(s.tid)) tabs.set(s.tid, { tid: s.tid, steps: [], from: null, kids: [] });
    const tb = tabs.get(s.tid);
    tb.steps.push(s);
  }
  for (const tb of tabs.values()) {
    tb.steps.sort((a, b) => a.i - b.i);
    const f = tb.steps[0];
    if (f.otid && tabs.has(f.otid) && f.otid !== tb.tid) tb.from = { tid: f.otid, i: f.oi };
  }
  for (const tb of tabs.values()) if (tb.from) tabs.get(tb.from.tid).kids.push(tb);
  // A duplicated tab (Chrome's Duplicate, or the same page opened again from it) starts on the page its opener was on.
  for (const tb of tabs.values()) {
    if (!tb.from) continue;
    const at = tabs.get(tb.from.tid).steps.find((s) => s.i === tb.from.i);
    tb.dup = !!at && sameish(at.u, tb.steps[0].u);
  }
  const out = [];
  const seen = new Set();
  for (const root of tabs.values()) {
    if (root.from) continue;
    const list = [];
    const walk = (tb) => { if (seen.has(tb.tid)) return; seen.add(tb.tid); list.push(tb); tb.kids.sort((a, b) => a.steps[0].t - b.steps[0].t).forEach(walk); };
    walk(root);
    const all = list.flatMap((x) => x.steps);
    if (all.length < min) continue;
    out.push({ id: root.tid, t0: Math.min(...all.map((s) => s.t)), t1: Math.max(...all.map((s) => s.t)), pages: all.length,
      tabs: list.map((x) => ({ tid: x.tid, from: x.from, dup: !!x.dup, steps: x.steps.map((s) => ({ u: s.u, ti: s.ti, t: s.t, i: s.i })) })) });
  }
  return out.sort((a, b) => b.t1 - a.t1);
}
