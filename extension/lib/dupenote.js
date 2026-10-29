// The duplicate note (1.3.7): a small card in the corner of a page that is already open in another tab, with Y-bit
// peeking over its top edge. "Go to it" (the other tab, then this one closes), "Keep both", or just wait: it leaves
// after 6 s, and hovering it pauses that. Injected into the page, so injectDupeNote must not use anything outside itself.
// Closed shadow root, trusted clicks only, like the other notes Tabatha shows in a page.

export function injectDupeNote(type, showMs, text, rows, pal) {
  if (window.__tabathaDupe) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;bottom:20px;right:20px;z-index:2147483646';
  const root = host.attachShadow({ mode: 'closed' });
  const css = `
    .c{font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1B2A4A;background:#EBFFA6;width:300px;padding:14px 16px 12px;
       border:3px solid #1B2A4A;border-radius:4px;box-shadow:4px 4px 0 #1B2A4A;position:relative;animation:in .25s steps(4) both}
    @keyframes in{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}
    .t{font-weight:700;font-size:15px;margin:0 22px 6px 0}.p{margin:0 0 10px}
    .r{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .b{font:inherit;font-weight:700;font-size:13px;border:2px solid #1B2A4A;background:#FFF8E7;color:#1B2A4A;padding:4px 10px;cursor:pointer}
    .b.p1{background:#FFD166}.b.q{border:0;background:none;text-decoration:underline;padding:4px 2px;font-weight:400;opacity:.75}
    .yb{position:absolute;right:34px;top:0;transform:translateY(-100%);line-height:0}
    .yb svg{image-rendering:pixelated}
    .x{position:absolute;top:6px;right:8px;border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#1B2A4A}
    .bar{height:3px;background:#1B2A4A;opacity:.35;margin:10px -16px -12px;transform-origin:left;animation:t ${showMs}ms linear forwards}
    .c:hover .bar{animation-play-state:paused}
    @keyframes t{to{transform:scaleX(0)}}
    @media (prefers-reduced-motion:reduce){.c{animation:none}}`;
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const NS = 'http://www.w3.org/2000/svg';
  const draw = (r) => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', `0 0 ${r[0].length} ${r.length}`); s.setAttribute('width', String(r[0].length * 2)); s.setAttribute('height', String(r.length * 2));
    s.setAttribute('shape-rendering', 'crispEdges'); s.setAttribute('aria-hidden', 'true');
    r.forEach((row, y) => {
      for (let x = 0; x < row.length;) {
        const ch = row[x];
        if (!pal[ch]) { x++; continue; }
        let x2 = x; while (x2 < row.length && row[x2] === ch) x2++;
        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('x', x); rect.setAttribute('y', y); rect.setAttribute('width', x2 - x); rect.setAttribute('height', 1); rect.setAttribute('fill', pal[ch]);
        s.append(rect); x = x2;
      }
    });
    return s;
  };
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'status');
  const yb = document.createElement('span'); yb.className = 'yb'; yb.append(draw(rows.open));
  const blinkTimer = setTimeout(() => { yb.replaceChildren(draw(rows.blink)); setTimeout(() => yb.replaceChildren(draw(rows.open)), 160); }, 900);
  const h = document.createElement('p'); h.className = 't'; h.textContent = text.title;
  const p = document.createElement('p'); p.className = 'p'; p.textContent = text.body;
  const row = document.createElement('div'); row.className = 'r';
  const btn = (label, cls, act) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label;
    b.addEventListener('click', (e) => { if (!e.isTrusted) return; done(); chrome.runtime.sendMessage({ type, act }).catch(() => {}); });
    return b;
  };
  row.append(btn(text.go, 'b p1', 'go'), btn(text.keep, 'b', 'keep'), btn(text.never, 'b q', 'never')); // never: Settings can turn it back on
  const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', text.close); x.textContent = '×';
  x.addEventListener('click', (e) => { if (e.isTrusted) done(); });
  const bar = document.createElement('div'); bar.className = 'bar';
  bar.addEventListener('animationend', () => done());
  box.append(yb, h, p, row, x, bar); root.append(box);
  function done() { clearTimeout(blinkTimer); host.remove(); delete window.__tabathaDupe; }
  window.__tabathaDupe = { host };
  (document.body || document.documentElement).append(host);
}
