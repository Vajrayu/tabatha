// The map of your tabs (1.3.9, Pro), in the website's look: a lime board, cream cards with ink frames and stepped shadows.
// Every tab is a card with its preview (or its site's icon on a colour from the site name).
// - Trails: how one page led to the next (lib/trails.js). As a graph (each trail a lane, its pages left to right, the tabs
//   it opened branching below, joined by lines; drag to pan, wheel to zoom) or as a list (a section per trail).
//   Pages still open are bright (a click goes to the tab), closed ones dashed (a click opens the page again).
// - Windows / Groups: a column per window or tab group. Drag a card to another column to move the tab there.
// Type to light up matches (Enter goes to the first). Nothing new is read here: the switcher hands over what it has.

const hueOf = (s) => { let x = 7; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x % 360; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const CARD_W = 168, CARD_H = 118, GAP_X = 44, GAP_Y = 30, LANE_HEAD = 34, LANE_GAP = 26;

export function openMap(o) {
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const t = o.t;
  const box = h('div', 'map');
  box.id = 'map';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t('mapTitle'));
  let mode = ['trails', 'window', 'group'].includes(o.mode) ? o.mode : 'trails';
  let tview = o.trailView === 'list' ? 'list' : 'graph';
  let range = o.trailRange === '7' ? '7' : 'today';
  let query = '';
  let thumbs = {}; // normalized url → preview image (data URL)
  let trails = null;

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
  const modes = seg([['trails', t('mapTrails')], ['window', t('mapByWindow')], ['group', t('mapByGroup')]], () => mode, (v) => { mode = v; draw(); }, t('mapModeAria'));
  modes.classList.add('mmodes');
  const tsub = h('div', 'msub');
  tsub.append(seg([['graph', t('mapGraph')], ['list', t('mapList')]], () => tview, (v) => { tview = v; draw(); }, t('mapViewAria')),
    seg([['today', t('mxRangeToday')], ['7', t('mxRange7')]], () => range, (v) => { range = v; trails = null; draw(); }, t('mxRangeAria')));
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
  top.append(title, modes, tsub, find, stats, x);
  const body = h('div', 'mapbody');
  box.append(top, body);
  box.addEventListener('click', (e) => e.stopPropagation());
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  o.root.append(box);
  setTimeout(() => find.focus({ preventScroll: true }), 0);

  // ---- a card: a tab, or a trail's page
  const norm = (u) => o.norm(u) || u;
  function card({ u, ti, tab = null, gone = false, cur = false, dupe = false, asleep = false, meta = '' }) {
    const c = h('button', 'mcard' + (gone ? ' gone' : '') + (cur ? ' cur' : '') + (dupe ? ' dupe' : '') + (asleep ? ' asleep' : ''));
    c.type = 'button';
    c.title = (ti || u) + (gone ? ' · ' + t('mapClosedPage') : '');
    c.dataset.find = ((ti || '') + ' ' + u).toLowerCase();
    const th = h('span', 'mthumb');
    const img = thumbs[norm(u)] || (tab && o.thumb(tab));
    if (img) { const i = h('img'); i.src = img; i.alt = ''; i.decoding = 'async'; th.append(i); }
    else { th.classList.add('soft'); th.style.setProperty('--hue', String(hueOf(hostOf(u)))); const f = h('img', 'fav'); f.src = o.favicon(u); f.alt = ''; th.append(f); }
    if (dupe) th.append(h('span', 'mbadge dupe', '2×'));
    if (asleep) th.append(h('span', 'mbadge zz', 'zZ'));
    const tx = h('span', 'mtext');
    const fv = h('img', 'mfav'); fv.src = o.favicon(u); fv.alt = '';
    tx.append(fv, h('span', 'mtitle', ti || hostOf(u) || u));
    c.append(th, tx);
    if (meta) c.append(h('span', 'mmeta', meta));
    c.addEventListener('click', (e) => { e.stopPropagation(); if (tab) o.onPick(tab); else o.onOpen(u); });
    if (tab) {
      c.draggable = mode !== 'trails';
      c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-tab', String(tab.id)); e.dataTransfer.effectAllowed = 'move'; c.classList.add('drag'); });
      c.addEventListener('dragend', () => c.classList.remove('drag'));
    }
    return c;
  }
  const tabCard = (tab) => card({ u: o.urlOf(tab), ti: tab.title, tab, cur: tab.id === o.current, dupe: o.dupe(tab), asleep: o.asleep(tab) });

  // ---- windows / groups: a column each; drop a card on a column to move the tab there
  function columns(cols, onDrop) {
    const wrap = h('div', 'mcols');
    for (const col of cols) {
      const c = h('div', 'mcol');
      if (col.color) c.style.setProperty('--gc', col.color);
      const head = h('div', 'mhead');
      head.append(h('b', '', col.label), h('span', 'mcount', String(col.tabs.length)));
      const list = h('div', 'mlist');
      col.tabs.forEach((tab) => list.append(tabCard(tab)));
      if (!col.tabs.length) list.append(h('p', 'mempty', t('mapDropHere')));
      c.append(head, list);
      c.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('text/x-tab')) { e.preventDefault(); c.classList.add('over'); } });
      c.addEventListener('dragleave', (e) => { if (!c.contains(e.relatedTarget)) c.classList.remove('over'); });
      c.addEventListener('drop', async (e) => {
        e.preventDefault(); c.classList.remove('over');
        const id = Number(e.dataTransfer.getData('text/x-tab'));
        const tab = o.tabs.find((y) => y.id === id);
        if (!tab || !(await onDrop(tab, col))) return;
        draw();
      });
      wrap.append(c);
    }
    return wrap;
  }
  function drawWindows() {
    const cols = o.windows.map((w) => ({ id: w.id, label: w.label, tabs: o.tabs.filter((y) => y.windowId === w.id) })).filter((c) => c.tabs.length);
    stats.textContent = t('mapStatsWin', o.tabs.length, cols.length);
    body.replaceChildren(h('p', 'mhint', t('mapDragHint')), columns(cols, async (tab, col) => {
      if (tab.windowId === col.id) return false;
      if (!(await o.onMove(tab, col.id))) return false;
      tab.windowId = col.id;
      return true;
    }));
  }
  function drawGroups() {
    if (!o.groupsOn) {
      const p = h('div', 'mnone');
      const b = h('button', 'pixbtn', t('groupsOn'));
      b.type = 'button';
      b.addEventListener('click', async (e) => { e.stopPropagation(); if (await o.onEnableGroups()) { o.groupsOn = true; draw(); } });
      p.append(h('p', '', t('mapGroupsOff')), b);
      stats.textContent = '';
      return body.replaceChildren(p);
    }
    const cols = o.groups.map((g) => ({ id: g.id, label: g.title || t('unnamedGroup'), color: g.hex, tabs: o.tabs.filter((y) => y.groupId === g.id) }));
    cols.push({ id: -1, label: t('ungrouped'), tabs: o.tabs.filter((y) => !(y.groupId >= 0)) });
    stats.textContent = t('mapStatsGroups', o.tabs.length, o.groups.length);
    body.replaceChildren(h('p', 'mhint', t('mapDragHintGroups')), columns(cols, async (tab, col) => {
      if ((tab.groupId >= 0 ? tab.groupId : -1) === col.id) return false;
      if (!(await o.onGroup(tab, col.id))) return false;
      tab.groupId = col.id;
      return true;
    }));
  }

  // ---- trails
  const openByTid = new Map(o.tabs.map((y) => [`${o.boot}:${y.id}`, y]));
  // The page of a trail that its tab shows now (the tab's last step, while that tab is open).
  const stepCard = (tb, s, k) => {
    const tab = openByTid.get(tb.tid);
    const live = tab && k === tb.steps.length - 1 && norm(o.urlOf(tab)) === norm(s.u) ? tab : null;
    return card({ u: s.u, ti: s.ti, tab: live, gone: !live, cur: live && live.id === o.current, meta: o.time(s.t) });
  };
  const openCount = (tr) => tr.tabs.filter((tb) => { const tab = openByTid.get(tb.tid); return tab && norm(o.urlOf(tab)) === norm(tb.steps[tb.steps.length - 1].u); }).length;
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
        const ids = tr.tabs.map((tb) => openByTid.get(tb.tid)).filter(Boolean).map((y) => y.id);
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
        if (tb.from) { const par = tr.tabs.find((y) => y.tid === tb.from.tid); const s = par && par.steps.find((y) => y.i === tb.from.i); line.append(h('span', 'mfrom', '↳ ' + t('mapOpenedFrom', (s && (s.ti || hostOf(s.u))) || ''))); }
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
          paths.push(['branch', px + CARD_W / 2, py + CARD_H, cx, cy + CARD_H / 2]);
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
  async function drawTrails() {
    if (!trails) {
      body.replaceChildren(h('p', 'mhint', t('mapLoading')));
      const since = range === '7' ? Date.now() - 7 * 86400e3 : new Date().setHours(0, 0, 0, 0);
      trails = await o.loadTrails(since).catch(() => []);
      const urls = [...new Set(trails.flatMap((tr) => tr.tabs.flatMap((tb) => tb.steps.map((s) => s.u))))];
      thumbs = urls.length ? await o.thumbsFor(urls).catch(() => ({})) : {};
      if (mode !== 'trails' || !box.isConnected) return;
    }
    stats.textContent = t('mapStatsTrails', trails.length, trails.reduce((n, tr) => n + tr.pages, 0));
    if (!trails.length) {
      const p = h('div', 'mnone');
      p.append(h('b', '', t('mapNoTrails')), h('p', '', t('mapNoTrailsBody')));
      return body.replaceChildren(p);
    }
    if (tview === 'list') drawTrailList(trails); else drawTrailGraph(trails);
    light();
  }

  function light() {
    const cards = body.querySelectorAll('.mcard');
    cards.forEach((c) => { const hit = !!query && c.dataset.find.includes(query); c.classList.toggle('hit', hit); c.classList.toggle('dim', !!query && !hit); });
  }
  function draw() {
    box.dataset.mode = mode;
    tsub.hidden = mode !== 'trails';
    if (mode === 'trails') drawTrails();
    else { if (mode === 'window') drawWindows(); else drawGroups(); light(); }
  }
  draw();

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    box.remove();
    o.onClose();
  }
  return { close, box, get mode() { return mode; }, get trailView() { return tview; }, get trailRange() { return range; } };
}
