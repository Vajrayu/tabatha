// Trails as a view of the switcher (1.3.9): "Tabs | Trails" in the toolbar. Each trail is a section, like a tab group: its
// pages in the order they were visited, the tabs it opened along the way included (a site that opens a page in a new tab
// stays in the same trail). A page a tab still shows is that tab's card (Enter goes to it); a page the tab moved on from is
// a card that opens it again. A search finds pages anywhere in any trail. Free sees each trail's first and last page (and the one you are on); the
// pages between are kept back ("N more pages · Get trails with Pro").
// Pure: the switcher hands in the trails (lib/trails.js getTrails) and the open tabs.

/**
 * Sections for the switcher: [{ key, trail: true, title, site, pages, t0, t1, open, locked, entries }], newest trail first.
 * An entry is { kind: 'tab', key, tab, preview, step, mark, you? } for a page a tab still shows (`you`: the tab Tabatha was opened over, `here`), else { kind: 'closed', key,
 * item: { id, url, title, ts, session: null, fields }, preview, step, mark }. `mark`: 'branch' (the first page of a tab
 * opened from the trail), 'copy' (a duplicated tab) or ''. `locked`: pages kept back (Free), or matching pages kept back.
 */
export function trailSections(trails, { tabs = [], boot = 0, q = '', matches = () => true, norm = (u) => u, urlOf = (x) => x.url, previews = {}, tabPreviews = {}, full = false, maxCards = 600, here = null } = {}) {
  const byTid = new Map(tabs.map((x) => [`${boot}:${x.id}`, x]));
  const out = [];
  let cards = 0;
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
      const step = { tid: s.tid, i: s.i, u: s.u, t: s.t };
      if (live) return { kind: 'tab', key: 't' + live.id, tab: live, preview: tabPreviews[live.id] || null, step, mark: s.mark, ...(live.id === here ? { you: true } : {}) };
      const id = 's' + s.tid + ':' + s.i;
      return { kind: 'closed', key: id, item: { id, url: s.u, title: s.ti, ts: s.t, session: null, fields: [[s.ti, s.u]], trail: true }, preview: previews[norm(s.u)] || null, step, mark: s.mark };
    };
    const hit = (s) => !q || matches(q, s.ti, s.u);
    let shown, locked = 0;
    if (full) shown = steps.filter(hit);
    else {
      // Free: the first and last page, and the page you are on now
      const isYou = (x) => x.last && here != null && byTid.get(x.tid) && byTid.get(x.tid).id === here && norm(urlOf(byTid.get(x.tid))) === norm(x.u);
      const keep = steps.filter((x, k) => k === 0 || k === steps.length - 1 || isYou(x));
      shown = keep.filter(hit);
      locked = steps.filter((x) => !keep.includes(x)).filter(hit).length;
    }
    if (!shown.length && !locked) continue;
    if (cards > maxCards && out.length) break; // the newest trails first; the rest wait for a search or a shorter range
    const first = steps[0];
    const open = new Set(steps.map((s) => s.last && byTid.get(s.tid) && norm(urlOf(byTid.get(s.tid))) === norm(s.u) ? s.tid : null).filter(Boolean)).size;
    const entries = shown.map(entry);
    cards += entries.length;
    out.push({ key: 'tr:' + tr.id, trail: true, id: tr.id, title: first.ti || hostOf(first.u) || first.u, site: first.u, pages: steps.length, t0: tr.t0, t1: tr.t1, open, locked, entries, steps });
  }
  return out;
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** The open tabs of a trail section (tabs still on a page of it), for "Close its tabs" and "Make a tab group". */
export const openTabsOf = (sec, { tabs = [], boot = 0, norm = (u) => u, urlOf = (x) => x.url }) => {
  const last = new Map();
  for (const s of sec.steps) if (s.last) last.set(s.tid, s);
  return tabs.filter((x) => { const s = last.get(`${boot}:${x.id}`); return s && norm(urlOf(x)) === norm(s.u); });
};
/** Its pages, oldest first, each address once: [{ u, ti }] (for opening as tabs, bookmarks, a workspace, copying). */
export const pagesOf = (sec, norm = (u) => u) => {
  const seen = new Set();
  return sec.steps.filter((s) => { const k = norm(s.u); if (seen.has(k)) return false; seen.add(k); return true; }).map((s) => ({ u: s.u, ti: s.ti }));
};
