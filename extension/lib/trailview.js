// Trails as a view of the switcher (1.3.9): "Tabs | Trails" in the toolbar. Each trail is a section, like a tab group: its
// pages in the order they were visited, the tabs it opened along the way included (a site that opens a page in a new tab
// stays in the same trail). A page a tab still shows is that tab's card (Enter goes to it); a page the tab moved on from is
// a card that opens it again. A search shows every trail with a matching page, whole, the matching pages marked `hit`
// (a page cut out of its path loses what the trail is for). `sort`: recent (last visit), longest (most pages), open (most
// tabs still open), name. `show`: all, open (a tab of it still open) or closed (all its tabs closed). Free sees each trail's first and last page (and the one you are on); the
// pages between are kept back ("N more pages · Get trails with Pro").
// Pure: the switcher hands in the trails (lib/trails.js getTrails) and the open tabs.

/**
 * Sections for the switcher: [{ key, trail: true, title, site, pages, t0, t1, open, locked, entries }], newest trail first.
 * An entry is { kind: 'tab', key, tab, preview, step, mark, you? } for a page a tab still shows (`you`: the tab Tabatha was opened over, `here`), else { kind: 'closed', key,
 * item: { id, url, title, ts, session: null, fields }, preview, step, mark }. `mark`: 'branch' (the first page of a tab
 * opened from the trail), 'copy' (a duplicated tab) or ''. `locked`: pages kept back (Free), or matching pages kept back.
 */
export function trailSections(trails, { tabs = [], boot = 0, q = '', matches = () => true, norm = (u) => u, urlOf = (x) => x.url, previews = {}, tabPreviews = {}, full = false, maxCards = 600, here = null, sort = 'recent', show = 'all' } = {}) {
  const byTid = new Map(tabs.map((x) => [`${boot}:${x.id}`, x]));
  // a trail that goes on in a tab of this browser session under its old id (a tab Chrome restored, or replaced): the worker
  // names that tab (`tb.tab`)
  const byId = new Map(tabs.map((x) => [x.id, x]));
  for (const tr of trails) for (const tb of tr.tabs) if (tb.tab != null && byId.has(tb.tab)) byTid.set(tb.tid, byId.get(tb.tab));
  const out = [];
  for (const tr of trails) {
    // every page of the trail, in the order it was visited
    // `last` = the step its tab is on now (after the back button that may be an earlier one; lib/trails.js marks it `here`)
    const steps = tr.tabs.flatMap((tb) => {
      const at = tb.steps.some((x) => x.here) ? tb.steps.findIndex((x) => x.here) : tb.steps.length - 1;
      return tb.steps.map((s, k) => ({ ...s, tid: tb.tid, last: k === at, mark: k === 0 && tb.from ? (tb.dup ? 'copy' : 'branch') : '' }));
    })
      .sort((a, b) => a.t - b.t);
    const entry = (s) => {
      const tab = s.last ? byTid.get(s.tid) : null;
      const live = tab && norm(urlOf(tab)) === norm(s.u) ? tab : null;
      const step = { tid: s.tid, i: s.i, u: s.u, t: s.t, tab: byTid.has(s.tid) ? byTid.get(s.tid).id : null }; // (tab: the open tab of this step's trail tab, if any)
      if (live) return { kind: 'tab', key: 't' + live.id, tab: live, preview: tabPreviews[live.id] || null, step, mark: s.mark, ...(live.id === here ? { you: true } : {}) };
      const id = 's' + s.tid + ':' + s.i;
      return { kind: 'closed', key: id, item: { id, url: s.u, title: s.ti, ts: s.t, session: null, fields: [[s.ti, s.u]], trail: true }, preview: previews[norm(s.u)] || null, step, mark: s.mark };
    };
    const hit = (s) => !!q && matches(q, s.ti, s.u);
    const hits = q ? steps.filter(hit) : [];
    if (q && !hits.length) continue;
    let shown, locked = 0;
    if (full) shown = steps;
    else {
      // Free: the first and last page, and the page you are on now
      const isYou = (x) => x.last && here != null && byTid.get(x.tid) && byTid.get(x.tid).id === here && norm(urlOf(byTid.get(x.tid))) === norm(x.u);
      shown = steps.filter((x, k) => k === 0 || k === steps.length - 1 || isYou(x));
      locked = steps.length - shown.length;
    }
    const first = steps[0];
    const open = new Set(steps.map((s) => s.last && byTid.get(s.tid) && norm(urlOf(byTid.get(s.tid))) === norm(s.u) ? s.tid : null).filter(Boolean)).size;
    if ((show === 'open' && !open) || (show === 'closed' && open)) continue; // Closed: trails none of whose tabs is open now
    const entries = shown.map((x) => (q && hit(x) ? { ...entry(x), hit: true } : entry(x)));
    const tabIds = [...new Set(steps.filter((x) => x.last && byTid.get(x.tid) && norm(urlOf(byTid.get(x.tid))) === norm(x.u)).map((x) => byTid.get(x.tid).id))];
    out.push({ key: 'tr:' + tr.id, trail: true, id: tr.id, tabIds, title: first.ti || hostOf(first.u) || first.u, site: first.u, pages: steps.length, t0: tr.t0, t1: tr.t1, open, locked, hits: hits.length, entries, steps });
  }
  const by = {
    longest: (a, b) => b.pages - a.pages || b.t1 - a.t1,
    open: (a, b) => b.open - a.open || b.t1 - a.t1,
    name: (a, b) => a.title.localeCompare(b.title) || b.t1 - a.t1,
  }[sort] || ((a, b) => b.t1 - a.t1);
  out.sort((a, b) => (b.open ? 1 : 0) - (a.open ? 1 : 0) || by(a, b)); // trails with a tab still open first, closed ones below (like Recently closed)
  // at most ~maxCards cards drawn, the first trails in this order; the rest wait for a search or a shorter range
  let cards = 0, keep = 0;
  while (keep < out.length && (keep === 0 || cards + out[keep].entries.length <= maxCards + 10)) cards += out[keep++].entries.length;
  return out.slice(0, keep);
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** The open tabs of a trail section (tabs still on a page of it), for "Close its tabs" and "Make a tab group". */
export const openTabsOf = (sec, { tabs = [] }) => tabs.filter((x) => (sec.tabIds || []).includes(x.id));
/** Its pages, oldest first, each address once: [{ u, ti }] (for opening as tabs, bookmarks, a workspace, copying). */
export const pagesOf = (sec, norm = (u) => u) => {
  const seen = new Set();
  return sec.steps.filter((s) => { const k = norm(s.u); if (seen.has(k)) return false; seen.add(k); return true; }).map((s) => ({ u: s.u, ti: s.ti }));
};
