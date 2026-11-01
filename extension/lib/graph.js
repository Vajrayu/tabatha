// The map of your tabs (1.3.9, Pro), in the website's look: a lime board, cream cards with ink frames and stepped shadows.
// Every tab is a card with its preview (or its site's icon on a colour from the site name).
// - Trails: how one page led to the next (lib/trails.js). As a graph (each trail a lane, its pages left to right, the tabs
//   it opened branching below, joined by lines; drag to pan, wheel to zoom) or as a list (a section per trail).
//   Pages still open are bright (a click goes to the tab), closed ones dashed (a click opens the page again).
// Type to light up matches (Enter goes to the first). Nothing new is read here: the switcher hands over what it has.

const hueOf = (s) => { let x = 7; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x % 360; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const MAX_CARDS = 600; // pages drawn at most (the newest trails first): 30 days of heavy browsing would be thousands of cards
const CARD_W = 168, CARD_H = 118, GAP_X = 44, GAP_Y = 30, LANE_HEAD = 34, LANE_GAP = 26;

export function openMap(o) {
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const t = o.t;
  const box = h('div', 'map');
  box.id = 'map';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t('mapTitle'));
  let tview = o.trailView === 'list' ? 'list' : 'graph';
  let range = ['7', '30'].includes(o.trailRange) ? o.trailRange : 'today';
  let query = '';
  let thumbs = {}; // normalized url → preview image (data URL)
  let trails = null;
  let shown = []; // the trails drawn (MAX_CARDS)

  // ---- the top bar
  const top = h('div', 'maptop');
  const title = h('div', 'maptitle');
  title.append(h('b', '', t('mapTitle')), h('span', 'mappro', 'PRO'));
  const seg = (items, cur, onPick, aria) => {
    const g = h('div', 'mseg');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', aria);
    for (const [v, label] of items) {
      const b = h('button', '', label);
      b.type = 'button';
      b.dataset.v = v;
      b.setAttribute('aria-pressed', String(v === cur()));
      b.addEventListener('click', (e) => { e.stopPropagation(); if (v === cur()) return; onPick(v); g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.v === v))); });
      g.append(b);
    }
    return g;
  };
  const tsub = h('div', 'msub');
  tsub.append(seg([['graph', t('mapGraph')], ['list', t('mapList')]], () => tview, (v) => { tview = v; draw(); }, t('mapViewAria')),
    seg([['today', t('mxRangeToday')], ['7', t('mxRange7')], ['30', t('mxRange30')]], () => range, (v) => { range = v; trails = null; draw(); }, t('mxRangeAria')));
  const find = h('input', 'mapfind');
  find.type = 'search';
  find.placeholder = t('mapFind');
  find.setAttribute('aria-label', t('mapFind'));
  find.addEventListener('input', () => { query = find.value.trim().toLowerCase(); light(); });
  find.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const c = body.querySelector('.mcard.hit'); if (c) c.click(); e.preventDefault(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (find.value) { find.value = ''; query = ''; light(); } else close(); }
  });
  const stats = h('span', 'mapstats');
  const x = h('button', 'mapx', '×');
  x.type = 'button';
  x.setAttribute('aria-label', t('mapClose'));
  x.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  top.append(title, tsub, find, stats, x);
  const body = h('div', 'mapbody');
  box.append(top, body);
  box.addEventListener('click', (e) => e.stopPropagation());
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  o.root.append(box);
  setTimeout(() => find.focus({ preventScroll: true }), 0);

  // ---- a card: a tab, or a trail's page
  const norm = (u) => o.norm(u) || u;
  function card({ u, ti, tab = null, gone = false, cur = false, meta = '' }) {
    const c = h('button', 'mcard' + (gone ? ' gone' : '') + (cur ? ' cur' : ''));
    c.type = 'button';
    c.title = (ti || u) + (gone ? ' · ' + t('mapClosedPage') : '');
    c.dataset.find = ((ti || '') + ' ' + u).toLowerCase();
    const th = h('span', 'mthumb');
    const img = thumbs[norm(u)] || (tab && o.thumb(tab));
    if (img) { const i = h('img'); i.src = img; i.alt = ''; i.decoding = 'async'; th.append(i); }
    else { th.classList.add('soft'); th.style.setProperty('--hue', String(hueOf(hostOf(u)))); const f = h('img', 'fav'); f.src = o.favicon(u); f.alt = ''; th.append(f); }
    const tx = h('span', 'mtext');
    const fv = h('img', 'mfav'); fv.src = o.favicon(u); fv.alt = '';
    tx.append(fv, h('span', 'mtitle', ti || hostOf(u) || u));
    c.append(th, tx);
    if (meta) c.append(h('span', 'mmeta', meta));
    c.addEventListener('click', (e) => { e.stopPropagation(); if (tab) o.onPick(tab); else o.onOpen(u); });
    return c;
  }

  // ---- trails
  const openByTid = new Map(o.tabs.map((y) => [`${o.boot}:${y.id}`, y]));
  // The page of a trail that its tab shows now (the tab's last step, while that tab is open).
  const stepCard = (tb, s, k) => {
    const tab = openByTid.get(tb.tid);
    const live = tab && k === tb.steps.length - 1 && norm(o.urlOf(tab)) === norm(s.u) ? tab : null;
    const c = card({ u: s.u, ti: s.ti, tab: live, gone: !live, cur: live && live.id === o.current, meta: o.time(s.t) });
    if (tb.dup && k === 0) { c.classList.add('copy'); c.querySelector('.mthumb').append(h('span', 'mbadge cp', t('mapCopy'))); }
    return c;
  };
  // A trail's tabs still open on its last page (a tab that has since moved to a page the trail doesn't have isn't one).
  const openTabs = (tr) => tr.tabs.map((tb) => { const tab = openByTid.get(tb.tid); return tab && norm(o.urlOf(tab)) === norm(tb.steps[tb.steps.length - 1].u) ? tab : null; }).filter(Boolean);
  const openCount = (tr) => openTabs(tr).length;
  const trailHead = (tr) => {
    const head = h('div', 'mthead');
    const first = tr.tabs[0].steps[0];
    const n = openCount(tr);
    head.append(h('b', '', first.ti || hostOf(first.u)), h('span', 'mtmeta', t('mapTrailMeta', tr.pages, o.span(tr.t0, tr.t1)) + (n ? ' · ' + t('mapTrailOpen', n) : '')));
    const acts = h('span', 'mtacts');
    if (n) {
      const cl = h('button', 'mtact', t('mapCloseTrail'));
      cl.type = 'button';
      cl.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (cl.dataset.sure !== '1') { cl.dataset.sure = '1'; cl.textContent = t('mapCloseSure', n); setTimeout(() => { cl.dataset.sure = ''; cl.textContent = t('mapCloseTrail'); }, 3500); return; }
        const ids = openTabs(tr).map((y) => y.id); // the ones the button counted, no others
        await o.onCloseTabs(ids);
        ids.forEach((id) => openByTid.forEach((v, k) => { if (v.id === id) openByTid.delete(k); }));
        draw();
      });
      acts.append(cl);
    }
    const cp = h('button', 'mtact', t('mapCopyTrail'));
    cp.type = 'button';
    cp.addEventListener('click', (e) => { e.stopPropagation(); o.onCopy(tr.tabs.flatMap((tb) => tb.steps).map((s) => (s.ti ? s.ti + ' — ' : '') + s.u).join('\n')); });
    acts.append(cp);
    head.append(acts);
    return head;
  };
  // Where each tab of a trail sits: column = where it branched off + 1, row = its own line.
  function layout(tr) {
    const pos = new Map();
    let row = 0;
    for (const tb of tr.tabs) {
      const p = tb.from && pos.get(tb.from.tid);
      const col0 = p ? p.col0 + Math.max(0, p.steps.findIndex((s) => s.i === tb.from.i)) + 1 : 0;
      pos.set(tb.tid, { col0, row: row++, steps: tb.steps });
    }
    return pos;
  }
  function drawTrailList(list) {
    const wrap = h('div', 'mtrails');
    for (const tr of list) {
      const sec = h('div', 'mtrail');
      sec.append(trailHead(tr));
      const pos = layout(tr);
      for (const tb of tr.tabs) {
        const p = pos.get(tb.tid);
        const line = h('div', 'mtline');
        line.style.setProperty('--indent', String(p.col0));
        if (tb.from) { const par = tr.tabs.find((y) => y.tid === tb.from.tid); const s = par && par.steps.find((y) => y.i === tb.from.i); line.append(h('span', 'mfrom' + (tb.dup ? ' dup' : ''), (tb.dup ? '⧉ ' + t('mapDupOf', '') : '↳ ' + t('mapOpenedFrom', '')) + ((s && (s.ti || hostOf(s.u))) || ''))); }
        const row = h('div', 'mtrow');
        tb.steps.forEach((s, k) => { if (k) row.append(h('span', 'marrow', '→')); row.append(stepCard(tb, s, k)); });
        line.append(row);
        sec.append(line);
      }
      wrap.append(sec);
    }
    body.replaceChildren(wrap);
  }
  function drawTrailGraph(list) {
    const stage = h('div', 'mstage');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('mlinks');
    stage.append(svg);
    let y0 = 0, width = 0;
    const paths = [];
    for (const tr of list) {
      const head = trailHead(tr);
      head.classList.add('lane');
      head.style.top = y0 + 'px';
      stage.append(head);
      y0 += LANE_HEAD;
      const pos = layout(tr);
      const at = new Map(); // tid:i → [x, y]
      for (const tb of tr.tabs) {
        const p = pos.get(tb.tid);
        tb.steps.forEach((s, k) => {
          const cx = (p.col0 + k) * (CARD_W + GAP_X), cy = y0 + p.row * (CARD_H + GAP_Y);
          const c = stepCard(tb, s, k);
          c.classList.add('node');
          c.style.left = cx + 'px'; c.style.top = cy + 'px';
          stage.append(c);
          at.set(tb.tid + ':' + s.i, [cx, cy]);
          width = Math.max(width, cx + CARD_W);
          if (k) { const [px, py] = at.get(tb.tid + ':' + tb.steps[k - 1].i); paths.push(['next', px + CARD_W, py + CARD_H / 2, cx, cy + CARD_H / 2]); }
        });
        if (tb.from && at.has(tb.from.tid + ':' + tb.from.i)) {
          const [px, py] = at.get(tb.from.tid + ':' + tb.from.i);
          const [cx, cy] = at.get(tb.tid + ':' + tb.steps[0].i);
          paths.push([tb.dup ? 'dup' : 'branch', px + CARD_W / 2, py + CARD_H, cx, cy + CARD_H / 2]);
        }
      }
      y0 += Math.max(...[...pos.values()].map((p) => p.row)) * (CARD_H + GAP_Y) + CARD_H + LANE_GAP;
    }
    svg.setAttribute('width', String(width + 20));
    svg.setAttribute('height', String(y0));
    for (const [kind, x1, y1, x2, y2] of paths) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', kind === 'next' ? `M${x1} ${y1} H${x2 - 8}` : `M${x1} ${y1} V${y2} H${x2 - 8}`);
      p.setAttribute('class', kind);
      svg.append(p);
      const a = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      a.setAttribute('d', `M${x2 - 10} ${y2 - 6} L${x2 - 2} ${y2} L${x2 - 10} ${y2 + 6} Z`);
      a.setAttribute('class', 'tip ' + kind);
      svg.append(a);
    }
    stage.style.width = (width + 20) + 'px';
    stage.style.height = y0 + 'px';
    const view = h('div', 'mview');
    view.append(stage);
    // pan (drag the background) and zoom (wheel / pinch)
    let sc = 1, tx = 16, ty = 16, drag = null;
    const apply = () => { stage.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`; };
    apply();
    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = view.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = Math.min(2, Math.max(0.35, sc * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      tx = mx - (mx - tx) * (k / sc); ty = my - (my - ty) * (k / sc); sc = k; apply();
    }, { passive: false });
    view.addEventListener('pointerdown', (e) => { if (e.target.closest('.mcard, .mtact')) return; drag = { x: e.clientX - tx, y: e.clientY - ty }; view.setPointerCapture(e.pointerId); view.classList.add('grab'); });
    view.addEventListener('pointermove', (e) => { if (!drag) return; tx = e.clientX - drag.x; ty = e.clientY - drag.y; apply(); });
    view.addEventListener('pointerup', () => { drag = null; view.classList.remove('grab'); });
    body.replaceChildren(view);
  }
  let loading = 0; // the latest load: an answer for a range the user has already left is dropped
  async function drawTrails() {
    if (!trails) {
      const my = ++loading;
      body.replaceChildren(h('p', 'mhint', t('mapLoading')));
      const since = range === 'today' ? new Date().setHours(0, 0, 0, 0) : Date.now() - Number(range) * 86400e3;
      const got = await o.loadTrails(since).catch(() => []);
      if (my !== loading) return; // a newer load (another range, or the other view while loading) draws instead
      let n = 0;
      shown = got.filter((tr) => (n += tr.pages) <= MAX_CARDS || tr === got[0]); // newest first; always at least one
      const urls = [...new Set(shown.flatMap((tr) => tr.tabs.flatMap((tb) => tb.steps.map((s) => s.u))))];
      const th = urls.length ? await o.thumbsFor(urls).catch(() => ({})) : {};
      if (my !== loading || !box.isConnected) return;
      trails = got; thumbs = th;
    }
    stats.textContent = t('mapStatsTrails', trails.length, trails.reduce((n, tr) => n + tr.pages, 0));
    if (!trails.length) {
      const p = h('div', 'mnone');
      p.append(h('b', '', t('mapNoTrails')), h('p', '', t('mapNoTrailsBody')));
      return body.replaceChildren(p);
    }
    if (tview === 'list') drawTrailList(shown); else drawTrailGraph(shown);
    if (shown.length < trails.length) body.prepend(h('p', 'mhint mmore', t('mapMore', shown.length, trails.length)));
    light();
  }

  function light() {
    const cards = body.querySelectorAll('.mcard');
    cards.forEach((c) => { const hit = !!query && c.dataset.find.includes(query); c.classList.toggle('hit', hit); c.classList.toggle('dim', !!query && !hit); });
  }
  function draw() { drawTrails(); }
  draw();

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    box.remove();
    o.onClose();
  }
  return { close, box, get trailView() { return tview; }, get trailRange() { return range; } };
}
