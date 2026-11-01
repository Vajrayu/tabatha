// The map of your tabs (1.3.9, Pro). Every open tab is a dot with its site's icon, pulled toward a hub: its site, its
// window or its tab group (the user picks). Thin lines join a tab to the tab it was opened from (Chrome's openerTabId),
// so trails of reading show. The tab Tabatha is over glows, duplicates have a red ring, sleeping tabs are dim, a hub's
// size follows its tab count (and time spent, when known). Hover: the tab's preview and title; click: go to it.
// Drag a dot or the background, wheel to zoom, type to light up matches (Enter goes to the first).
// Drawn on a canvas with a small force simulation of its own (no library); it settles and stops, and starts again while
// something is dragged. Everything comes from what the switcher already has: nothing new is read or stored.

const TAU = Math.PI * 2;
const hueOf = (s) => { let x = 7; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x % 360; };
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Builds the graph: hubs (one per site / window / group) and tab nodes, links tab→hub and tab→opener.
 * `tabs`: chrome tabs; `keyOf(tab, mode)` → [hubKey, hubLabel]; `dupe(tab)`, `asleep(tab)`, `secs(tab)` describe a tab.
 */
export function buildGraph(tabs, { mode, keyOf, dupe = () => false, asleep = () => false, secs = () => 0, current = null }) {
  const hubs = new Map();
  const nodes = [];
  const links = [];
  for (const tab of tabs) {
    const [k, label] = keyOf(tab, mode);
    if (!hubs.has(k)) hubs.set(k, { id: 'h:' + k, hub: true, label, n: 0, secs: 0, hue: hueOf(label || k) });
    const hb = hubs.get(k);
    hb.n++; hb.secs += secs(tab);
    const nd = { id: 't' + tab.id, tab, hub: false, hb, dupe: dupe(tab), asleep: asleep(tab), current: tab.id === current };
    nodes.push(nd);
    links.push({ s: nd, t: hb, kind: 'hub' });
  }
  const byTab = new Map(nodes.map((n) => [n.tab.id, n]));
  for (const n of nodes) { const o = byTab.get(n.tab.openerTabId); if (o && o !== n) links.push({ s: n, t: o, kind: 'opener' }); }
  const hubList = [...hubs.values()];
  // hubs only one tab big are pulled less (they're single sites); big hubs repel more
  for (const hb of hubList) hb.r = 14 + Math.min(34, Math.sqrt(hb.n) * 7);
  return { nodes: [...hubList, ...nodes], hubs: hubList, tabs: nodes, links };
}

// One step of the simulation: repulsion between every pair (n is a few hundred at most), no two dots overlapping,
// springs on links, a weak pull to the middle. `alpha` cools from 1 to 0.
export function step(g, alpha, cx, cy) {
  const all = g.nodes;
  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    for (let j = i + 1; j < all.length; j++) {
      const b = all[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
      // never on top of each other, however cool the layout is: overlapping dots are pushed apart at once
      const minD = (a.hub ? a.r + 4 : 14) + (b.hub ? b.r + 4 : 14);
      if (d2 < minD * minD) {
        const d = Math.sqrt(d2), push = (minD - d) / d / 2;
        const px = dx * push, py = dy * push;
        if (!a.fixed && !b.fixed) { a.x -= px; a.y -= py; b.x += px; b.y += py; }
        else if (!a.fixed) { a.x -= px * 2; a.y -= py * 2; }
        else if (!b.fixed) { b.x += px * 2; b.y += py * 2; }
      }
      if (d2 > 160000) continue; // beyond 400 px: no push
      const ka = a.hub ? 3 : 1, kb = b.hub ? 3 : 1;
      const f = (a.hub && b.hub ? 2600 : 520) * alpha / d2;
      const fx = dx * f, fy = dy * f;
      if (!a.fixed) { a.vx -= fx * kb; a.vy -= fy * kb; }
      if (!b.fixed) { b.vx += fx * ka; b.vy += fy * ka; }
    }
  }
  for (const l of g.links) {
    const a = l.s, b = l.t;
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const want = l.kind === 'hub' ? b.r + 26 + Math.min(40, b.n * 1.5) : 60;
    const k = (l.kind === 'hub' ? 0.08 : 0.02) * alpha * (d - want) / d;
    if (!a.fixed) { a.vx += dx * k; a.vy += dy * k; }
    if (!b.fixed && l.kind === 'opener') { b.vx -= dx * k; b.vy -= dy * k; }
  }
  for (const n of all) {
    if (n.fixed) { n.vx = n.vy = 0; continue; }
    n.vx += (cx - n.x) * 0.004 * alpha * (n.hub ? 1.5 : 0.3);
    n.vy += (cy - n.y) * 0.004 * alpha * (n.hub ? 1.5 : 0.3);
    n.vx *= 0.82; n.vy *= 0.82;
    n.x += n.vx; n.y += n.vy;
  }
}

/**
 * Opens the map over the switcher. `o`: { root (element to put it in), tabs, previews (tab id → { img }), mode,
 * modes: [[value, label]...], keyOf, dupe, asleep, secs, dur, current, favicon, t (translator), onPick(tab), onClose() }.
 * Returns { close, el, graph } (graph for tests).
 */
export function openMap(o) {
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const box = h('div', 'map');
  box.id = 'map';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', o.t('mapTitle'));
  const top = h('div', 'maptop');
  const title = h('b', 'maptitle', o.t('mapTitle'));
  const seg = h('div', 'seg mapmode');
  const find = h('input', 'mapfind');
  find.placeholder = o.t('mapFind');
  find.setAttribute('aria-label', o.t('mapFind'));
  const stats = h('span', 'mapstats');
  const x = h('button', 'mapx', '×');
  x.type = 'button';
  x.title = o.t('mapClose');
  x.setAttribute('aria-label', o.t('mapClose'));
  top.append(title, seg, find, stats, x);
  const cv = h('canvas', 'mapcv');
  const tip = h('div', 'maptip');
  tip.hidden = true;
  const legend = h('div', 'maplegend');
  legend.append(...[['cur', o.t('mapLegCur')], ['dupe', o.t('mapLegDupe')], ['sleep', o.t('mapLegSleep')], ['open', o.t('mapLegOpener')]].map(([k, s]) => { const i = h('span', 'lg ' + k); i.append(h('i'), s); return i; }));
  box.append(top, cv, tip, legend);
  o.root.append(box);

  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  let view = { x: 0, y: 0, k: 1 };
  let g = null, alpha = 1, raf = 0, hover = null, drag = null, query = '';
  let touched = false; // the user panned or zoomed: stop framing the map for them
  const icons = new Map();
  const icon = (url) => {
    if (!icons.has(url)) { const im = new window.Image(); im.src = o.favicon(url); im.onload = () => kick(0); icons.set(url, im); }
    return icons.get(url);
  };
  const size = () => {
    const r = cv.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  };
  const urlOf = (tab) => tab.url || tab.pendingUrl || '';
  const matches = (n) => !query || (!n.hub && ((n.tab.title || '').toLowerCase().includes(query) || urlOf(n.tab).toLowerCase().includes(query))) || (n.hub && (n.label || '').toLowerCase().includes(query));

  function build(mode) {
    o.mode = mode;
    touched = false; // a new layout is framed again
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
    const old = g ? new Map(g.nodes.map((n) => [n.id, n])) : null;
    g = buildGraph(o.tabs, { mode, keyOf: o.keyOf, dupe: o.dupe, asleep: o.asleep, secs: o.secs, current: o.current });
    // a burst from the middle on first open; switching modes keeps the tabs where they were
    g.nodes.forEach((n, i) => {
      const p = old && old.get(n.id);
      if (p) { n.x = p.x; n.y = p.y; } else { const a = i * 2.4, r = 8 + (i % 13); n.x = W / 2 + Math.cos(a) * r; n.y = H / 2 + Math.sin(a) * r; }
      n.vx = 0; n.vy = 0;
    });
    const dupes = g.tabs.filter((n) => n.dupe).length;
    stats.textContent = o.t('mapStats', g.tabs.length, g.hubs.length, dupes);
    if (reduced()) { for (let i = 0; i < 300; i++) step(g, Math.max(0.02, 1 - i / 300), W / 2, H / 2); alpha = 0; draw(); }
    else kick(1);
  }
  function kick(a) { alpha = Math.max(alpha, a); if (!raf) raf = requestAnimationFrame(tick); }
  function tick() {
    raf = 0;
    if (!box.isConnected) return;
    if (alpha > 0.004) { step(g, alpha, W / 2, H / 2); alpha *= 0.985; }
    draw();
    if (alpha > 0.004 || drag) raf = requestAnimationFrame(tick);
  }
  const toScreen = (n) => [(n.x - W / 2) * view.k + W / 2 + view.x, (n.y - H / 2) * view.k + H / 2 + view.y];
  const toWorld = (sx, sy) => [(sx - W / 2 - view.x) / view.k + W / 2, (sy - H / 2 - view.y) / view.k + H / 2];

  // Keeps the whole map in view (centred, zoomed to fit, never above 1.6x) until the user pans or zooms.
  function frame() {
    if (touched || !g || !g.nodes.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of g.nodes) { const r = n.hub ? n.r + 30 : 16; x0 = Math.min(x0, n.x - r); y0 = Math.min(y0, n.y - r); x1 = Math.max(x1, n.x + r); y1 = Math.max(y1, n.y + r); }
    const pad = 40, bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
    const k = Math.max(0.25, Math.min(1.6, (W - pad * 2) / bw, (H - pad * 2 - 30) / bh));
    view.k = k;
    view.x = -((x0 + x1) / 2 - W / 2) * k;
    view.y = -((y0 + y1) / 2 - H / 2) * k - 10;
  }
  function draw() {
    frame();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // a quiet dot grid
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    const step0 = 28 * view.k;
    if (step0 > 8) for (let gx = ((view.x % step0) + step0) % step0; gx < W; gx += step0) for (let gy = ((view.y % step0) + step0) % step0; gy < H; gy += step0) ctx.fillRect(gx, gy, 1.2, 1.2);
    ctx.save();
    ctx.translate(W / 2 + view.x, H / 2 + view.y);
    ctx.scale(view.k, view.k);
    ctx.translate(-W / 2, -H / 2);
    const lit = (n) => matches(n) && (!hover || hover === n || near(hover, n));
    // links
    for (const l of g.links) {
      const on = lit(l.s) && lit(l.t);
      ctx.beginPath();
      ctx.moveTo(l.s.x, l.s.y);
      if (l.kind === 'opener') {
        const mx = (l.s.x + l.t.x) / 2 + (l.t.y - l.s.y) * 0.15, my = (l.s.y + l.t.y) / 2 - (l.t.x - l.s.x) * 0.15;
        ctx.quadraticCurveTo(mx, my, l.t.x, l.t.y);
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = on ? 'rgba(255,209,102,.55)' : 'rgba(255,209,102,.1)';
        ctx.lineWidth = 1.2;
      } else {
        ctx.lineTo(l.t.x, l.t.y);
        ctx.setLineDash([]);
        ctx.strokeStyle = `hsla(${l.t.hue},70%,62%,${on ? 0.32 : 0.06})`;
        ctx.lineWidth = 1;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // hubs
    for (const hb of g.hubs) {
      const on = lit(hb);
      const grd = ctx.createRadialGradient(hb.x, hb.y, 2, hb.x, hb.y, hb.r * 1.9);
      grd.addColorStop(0, `hsla(${hb.hue},80%,62%,${on ? 0.45 : 0.08})`);
      grd.addColorStop(1, `hsla(${hb.hue},80%,62%,0)`);
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(hb.x, hb.y, hb.r * 1.9, 0, TAU); ctx.fill();
      ctx.fillStyle = `hsla(${hb.hue},55%,${on ? 22 : 14}%,1)`;
      ctx.strokeStyle = `hsla(${hb.hue},80%,65%,${on ? 0.9 : 0.25})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(hb.x, hb.y, hb.r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = on ? '#fff' : 'rgba(255,255,255,.35)';
      ctx.font = `700 ${Math.min(14, 9 + hb.r / 6)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(hb.n), hb.x, hb.y);
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillStyle = on ? `hsla(${hb.hue},90%,80%,1)` : 'rgba(255,255,255,.25)';
      const lab = hb.label.length > 26 ? hb.label.slice(0, 25) + '…' : hb.label;
      ctx.fillText(lab, hb.x, hb.y + hb.r + 13);
    }
    // tabs
    const now = performance.now();
    for (const n of g.tabs) {
      const on = lit(n);
      const r = n === hover ? 13 : 10;
      ctx.globalAlpha = on ? (n.asleep ? 0.45 : 1) : 0.12;
      if (n.current) { // a soft lime glow (it breathes while the map settles, then holds still: no drawing when idle)
        const p = 5 + 3 * Math.sin(now / 300);
        ctx.fillStyle = 'rgba(198,244,50,.25)';
        ctx.beginPath(); ctx.arc(n.x, n.y, r + p + 3, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = '#f4f1e8';
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, TAU); ctx.fill();
      const im = icon(urlOf(n.tab));
      if (im.complete && im.naturalWidth) { ctx.save(); ctx.beginPath(); ctx.arc(n.x, n.y, r - 2, 0, TAU); ctx.clip(); ctx.drawImage(im, n.x - (r - 3), n.y - (r - 3), (r - 3) * 2, (r - 3) * 2); ctx.restore(); }
      ctx.lineWidth = n.current ? 3 : n.dupe ? 2.5 : 1.5;
      ctx.strokeStyle = n.current ? '#C6F432' : n.dupe ? '#ff5c5c' : `hsla(${n.hb.hue},70%,60%,.9)`;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  // tabs sharing a hub or an opener link with `a` stay lit while `a` is hovered
  function near(a, b) {
    if (a.hub) return b.hub ? false : b.hb === a;
    if (b.hub) return a.hb === b;
    return a.hb === b.hb || g.links.some((l) => l.kind === 'opener' && ((l.s === a && l.t === b) || (l.s === b && l.t === a)));
  }
  function hit(sx, sy) {
    const [wx, wy] = toWorld(sx, sy);
    let best = null, bd = Infinity;
    for (const n of g.nodes) {
      const r = n.hub ? n.r : 12;
      const d = (n.x - wx) ** 2 + (n.y - wy) ** 2;
      if (d < (r + 3) ** 2 && d < bd) { best = n; bd = d; }
    }
    return best;
  }
  function showTip(n, sx, sy) {
    if (!n) { tip.hidden = true; return; }
    tip.replaceChildren();
    if (n.hub) {
      tip.append(h('b', '', n.label), h('span', '', o.t('mapHubTip', n.n) + (n.secs ? ' · ' + o.dur(n.secs) : '')));
    } else {
      const p = o.previews[n.tab.id];
      if (p && p.img) { const im = h('img'); im.src = p.img; im.alt = ''; tip.append(im); }
      const host = (() => { try { return new URL(urlOf(n.tab)).hostname.replace(/^www\./, ''); } catch { return ''; } })();
      tip.append(h('b', '', n.tab.title || host), h('span', '', host + (n.dupe ? ' · ' + o.t('mapLegDupe') : '') + (n.asleep ? ' · ' + o.t('mapLegSleep') : '')));
    }
    tip.hidden = false;
    const r = box.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(r.width - tw - 10, sx + 16) + 'px';
    tip.style.top = Math.min(r.height - th - 10, Math.max(50, sy + 16)) + 'px';
  }

  // mode buttons
  for (const [v, label] of o.modes) {
    const b = h('button', '', label);
    b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.mode = v;
    b.addEventListener('click', (e) => { e.stopPropagation(); build(v); });
    seg.append(b);
  }
  // pointer
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', (e) => {
    const [sx, sy] = pos(e);
    const n = hit(sx, sy);
    drag = { n, sx, sy, vx: view.x, vy: view.y, moved: false };
    if (n) { n.fixed = true; kick(0.3); }
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    const [sx, sy] = pos(e);
    if (drag) {
      if (Math.abs(sx - drag.sx) + Math.abs(sy - drag.sy) > 4) drag.moved = true;
      if (drag.n) { touched = true; const [wx, wy] = toWorld(sx, sy); drag.n.x = wx; drag.n.y = wy; kick(0.2); }
      else { touched = true; view.x = drag.vx + sx - drag.sx; view.y = drag.vy + sy - drag.sy; draw(); }
      return;
    }
    const n = hit(sx, sy);
    if (n !== hover) { hover = n; cv.style.cursor = n ? 'pointer' : 'grab'; draw(); }
    showTip(n, sx, sy);
  });
  cv.addEventListener('pointerup', (e) => {
    const d = drag; drag = null;
    if (!d) return;
    if (d.n) d.n.fixed = false;
    if (!d.moved && d.n && !d.n.hub) { e.stopPropagation(); o.onPick(d.n.tab); }
    else if (!d.moved && d.n && d.n.hub) { query = ''; find.value = ''; hover = d.n; draw(); }
  });
  cv.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; draw(); });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    touched = true;
    const [sx, sy] = pos(e);
    const k2 = Math.max(0.25, Math.min(4, view.k * Math.exp(-e.deltaY * 0.0015)));
    const [wx, wy] = toWorld(sx, sy);
    view.k = k2;
    const [nx, ny] = toScreen({ x: wx, y: wy });
    view.x += sx - nx; view.y += sy - ny;
    draw();
  }, { passive: false });
  find.addEventListener('input', () => { query = find.value.trim().toLowerCase(); draw(); });
  find.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const n = g.tabs.find(matches); if (n && query) o.onPick(n.tab); }
  });
  x.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  box.addEventListener('click', (e) => e.stopPropagation());
  const onResize = () => { size(); draw(); };
  window.addEventListener('resize', onResize);
  function close() {
    window.cancelAnimationFrame(raf); raf = 0;
    window.removeEventListener('resize', onResize);
    box.remove();
    o.onClose();
  }
  size();
  build(o.mode);
  setTimeout(() => find.focus({ preventScroll: true }), 0);
  const api = { close, el: box, get graph() { return g; }, get alpha() { return alpha; }, get mode() { return o.mode; }, toScreen: (n) => toScreen(n), canvas: cv };
  box._handle = api; // (for tests: where each dot is)
  return api;
}
