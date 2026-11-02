// Trails (1.3.9, Pro): how one page led to the next. Every time a tab moves to a new address (a link, a menu, the back
// button) the worker writes a step: the address, its title and when. A tab opened from another tab (Chrome's
// openerTabId) starts a branch from the step its opener was on. A trail is a tab that wasn't opened from another one,
// with everything that grew from it. Kept on this computer only, in IndexedDB (`tabatha-trails`), like the page text:
// 7 days Free, 90 Pro (the plan's trailDays), at most TRAIL_MAX steps; Settings → "Keep trails" off deletes them all.
//
// A step: { id (auto), tid, i, u, ti, t, v?, pi?, otid?, oi? }. tid = "<browser session>:<tab id>" (tab ids restart with Chrome);
// i = the step's place in its tab; v = the last time the tab came back to it; pi = the step a new page continued from
// after going back; otid/oi (first step only) = the tab and step it was opened from.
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

// The browser's back and forward buttons are not new pages: when a tab moves to the page just before (or just after) the
// one it is on in its trail, the trail stays as it was and only the place the tab is at moves (`v` = the last time the tab
// was on that step; the step with the latest `v` is where it is now). A new page opened from a page it went back to gets
// a new step with `pi` = the step it continued from.
//
// A tab's steps: remembered here (the worker is the only writer), else read from the database (the worker may have
// restarted since). At most LAST_MAX tabs are remembered.
const LAST_MAX = 500;
const seenTabs = new Map(); // tid → its steps (with ids), by i
const remember = (tid, steps) => { seenTabs.delete(tid); seenTabs.set(tid, steps); if (seenTabs.size > LAST_MAX) seenTabs.delete(seenTabs.keys().next().value); return steps; };
async function stepsOf(d, tid) {
  if (seenTabs.has(tid)) return seenTabs.get(tid);
  const all = await req(d.transaction(ST).objectStore(ST).index('tid').getAll(tid));
  return remember(tid, all.sort((x, y) => x.i - y.i));
}
const visit = (s) => s.v || s.t;
export const hereOf = (steps) => steps.reduce((a, b) => (!a || visit(b) >= visit(a) ? b : a), null); // where the tab is now
const putStep = async (d, s) => {
  const tx = d.transaction(ST, 'readwrite');
  tx.objectStore(ST).put(s);
  await done(tx);
  const list = seenTabs.get(s.tid);
  if (list) { const k = list.findIndex((x) => x.id === s.id); if (k >= 0) list[k] = s; }
  return s;
};

/** A tab is at `u` now: a new step, unless it is the page it is on, or the one just before or after it (back, forward). `from` = { tid, i } for a new tab's first step. */
// Before a page has loaded, Chrome's tab title is its address: not a title (it would replace the page's real one).
const realTitle = (ti, u) => { const t = String(ti || ''); return t && (u || '').replace(/^https?:\/\//, '').startsWith(t) ? '' : t; };
export async function addStep(tid, u, ti, { from = null, now = Date.now(), replace = false } = {}) {
  if (!keepable(u)) return null;
  ti = realTitle(ti, u);
  const d = await db();
  const steps = await stepsOf(d, tid);
  const cur = hereOf(steps);
  const title = ti ? { ti: String(ti).slice(0, 200) } : {};
  if (cur && sameish(cur.u, u)) {
    if (ti && ti !== cur.ti) return putStep(d, { ...cur, ...title });
    return cur;
  }
  // `replace`: the same page still loading (a tab Chrome had unloaded, loading again, lands on a longer address): the
  // step it is on takes the address, no new step
  if (cur && replace) return putStep(d, { ...cur, u: u.slice(0, 2000), ...title, v: now });
  if (cur) {
    const k = steps.indexOf(cur);
    // (a page that continued from an earlier one, `pi`: back goes to that one, and forward from it to the newest page that continued from it)
    const back = Number.isInteger(cur.pi) ? steps.find((x) => x.i === cur.pi) : steps[k - 1];
    const fwd = [...steps].reverse().find((x) => x.pi === cur.i) || (steps[k + 1] && !Number.isInteger(steps[k + 1].pi) ? steps[k + 1] : null);
    const near = [back, fwd, steps[k + 1]].find((x) => x && sameish(x.u, u));
    if (near) return putStep(d, { ...near, ...title, v: now }); // back or forward
  }
  const last = steps[steps.length - 1];
  if (cur && cur === last && pageOf(cur.u) === pageOf(u) && now - cur.t < SAME_PAGE_MS) return putStep(d, { ...cur, u: u.slice(0, 2000), ...title, t: now, v: now });
  const s = { tid, i: last ? last.i + 1 : 0, u: u.slice(0, 2000), ti: String(ti || '').slice(0, 200), t: now };
  if (cur && cur !== last) s.pi = cur.i;
  if (!last && from && from.tid) { s.otid = from.tid; s.oi = from.i; }
  const tx = d.transaction(ST, 'readwrite');
  const r = tx.objectStore(ST).add(s);
  await done(tx);
  const saved = { ...s, id: r.result };
  steps.push(saved);
  return saved;
}
/** The user went to step `i` of tab `tid` from a trail in Tabatha: the tab is there now (like the back button), no new step. */
export async function jumpTo(tid, i, u, ti, now = Date.now()) {
  if (!keepable(u)) return null;
  const d = await db();
  const s = (await stepsOf(d, tid)).find((x) => x.i === i);
  if (!s || !sameish(s.u, u)) return null;
  return putStep(d, { ...s, ...(ti ? { ti: String(ti).slice(0, 200) } : {}), v: now });
}
// After Chrome restarts, every tab has a new id, so a tab Chrome brings back would start a trail of its own on the page it
// was on (and a site's tabs that opened each other would come apart). In Chrome's first minutes the worker asks here: the
// trail (of an earlier browser session) whose tab was last on this page, newest first, each handed out once.
let cont = null, contBoot = 0;
const pageKey = (u) => (u || '').split('#')[0];
export async function continuationFor(u, boot, since = Date.now() - TRAIL_DAYS * 86400e3) {
  if (!cont || contBoot !== boot) {
    contBoot = boot;
    cont = new Map();
    const d = await db();
    const all = await req(d.transaction(ST).objectStore(ST).index('t').getAll(globalThis.IDBKeyRange.lowerBound(since)));
    const byTid = new Map();
    for (const s of all) { if (s.tid.startsWith(boot + ':')) continue; if (!byTid.has(s.tid)) byTid.set(s.tid, []); byTid.get(s.tid).push(s); }
    for (const [tid, list] of byTid) {
      const h = hereOf(list);
      const k = pageKey(h.u);
      if (!cont.has(k)) cont.set(k, []);
      cont.get(k).push({ tid, at: visit(h) });
    }
    for (const l of cont.values()) l.sort((a, b) => b.at - a.at);
  }
  const l = cont.get(pageKey(u));
  return l && l.length ? l.shift().tid : null;
}
// Coming back to a page of a trail whose tabs are all closed (2 Nov hand test: after a restart, typing a trail's site again
// got a new trail): a tab's first page, when it is a page of such a trail from the last JOIN_DAYS, goes on with that trail
// from that page (the step it matched; the newest such step). `live` = the trail ids open tabs are on now.
export const JOIN_DAYS = 7;
export async function closedStepFor(u, live, now = Date.now()) {
  if (!keepable(u)) return null;
  const d = await db();
  const all = await req(d.transaction(ST).objectStore(ST).index('t').getAll(globalThis.IDBKeyRange.lowerBound(now - JOIN_DAYS * 86400e3)));
  const k = pageKey(u);
  for (let n = all.length - 1; n >= 0; n--) {
    const s = all[n];
    if (pageKey(s.u) === k && !live.has(s.tid)) return { tid: s.tid, i: s.i };
  }
  return null;
}
/** The title arrived after the address: put it on the step the tab is on (when it is still that address). */
export async function titleStep(tid, u, ti) {
  ti = realTitle(ti, u);
  if (!ti || !keepable(u)) return;
  const d = await db();
  const cur = hereOf(await stepsOf(d, tid));
  if (!cur || !sameish(cur.u, u) || cur.ti === ti) return;
  await putStep(d, { ...cur, ti: String(ti).slice(0, 200) });
}
/** Where a tab is now in its trail ({ tid, i, u }), for a tab opened from it. */
export async function stepOf(tid) {
  const cur = hereOf(await stepsOf(await db(), tid));
  return cur ? { tid, i: cur.i, u: cur.u } : null;
}

/** Older than `days`, and the oldest beyond TRAIL_MAX, go. */
export async function pruneTrails(days = TRAIL_DAYS, now = Date.now()) {
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  const st = tx.objectStore(ST);
  const n = await req(st.count());
  let over = Math.max(0, n - TRAIL_MAX);
  const edge = now - days * 86400e3;
  seenTabs.clear(); // (a remembered step may be among those deleted)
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
/** Settings and the trail view's ×: these pages ({ tid, i }) leave their trails. */
export async function forgetSteps(list) {
  const want = new Map();
  for (const x of list) if (x && typeof x.tid === 'string' && Number.isInteger(x.i)) { if (!want.has(x.tid)) want.set(x.tid, new Set()); want.get(x.tid).add(x.i); }
  if (!want.size) return 0;
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  const st = tx.objectStore(ST);
  let n = 0;
  for (const [tid, is] of want) {
    seenTabs.delete(tid); // (its steps may be among them)
    for (const s of await req(st.index('tid').getAll(tid))) if (is.has(s.i)) { st.delete(s.id); n++; }
  }
  await done(tx);
  return n;
}
export async function forgetTrails() {
  seenTabs.clear();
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
      tabs: list.map((x) => { const here = hereOf(x.steps); return { tid: x.tid, from: x.from, dup: !!x.dup, steps: x.steps.map((s) => ({ u: s.u, ti: s.ti, t: s.t, i: s.i, ...(s === here ? { here: true } : {}) })) }; }) });
  }
  return out.sort((a, b) => b.t1 - a.t1);
}
