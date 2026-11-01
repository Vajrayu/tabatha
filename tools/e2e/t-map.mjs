// 1.3.9: the map of your tabs (lib/graph.js), Pro. Free: the toolbar's map button shows a small card that it is Pro (with
// the link once a day), no map. Pro: a full view over the switcher; one dot per open tab around a hub per site (or window,
// or group: the buttons switch), lines from a tab to the tab it was opened from, the current tab marked, duplicates marked;
// it settles and stops drawing; typing lights up matches and Enter goes to the first; a click on a dot goes to that tab;
// Esc goes back to the switcher.
import { launch, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();

{ // Free
  const T = await launch(EXT);
  const [a] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  await T.tap(a); await sleep(600);
  await T.frame(a).evaluate(() => document.getElementById('map-btn').click()); await sleep(400);
  const r = await T.frame(a).evaluate(() => ({ map: !!document.getElementById('map'), pop: document.querySelector('.pop.mappro')?.textContent || '' }));
  T.log('Free: the map button says it is Pro ("Get the map with Pro →"), no map', !r.map && /^Map of your tabsSee all your tabs as a living map/.test(r.pop) && r.pop.includes('Get the map with Pro →'), JSON.stringify(r));
  await T.close();
}

{ // Pro
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-map'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  // beta opens gamma (an opener link), and alpha is open twice (a duplicate)
  await b.evaluate((u) => window.open(u), T.url('gamma')); await sleep(800);
  await T.sw.evaluate((u) => chrome.tabs.create({ url: u, active: false }), T.url('alpha')); await sleep(800);
  await a.bringToFront(); await T.tap(a); await sleep(700);
  const f = () => T.frame(a);
  await f().evaluate(() => document.getElementById('map-btn').click()); await sleep(2500);
  const g = await f().evaluate(() => {
    const m = document.getElementById('map');
    const cv = m && m.querySelector('canvas');
    return m && {
      title: m.querySelector('.maptitle').textContent, modes: [...m.querySelectorAll('.mapmode button')].map((x) => x.textContent + (x.getAttribute('aria-checked') === 'true' ? '*' : '')),
      stats: m.querySelector('.mapstats').textContent, w: cv.width, h: cv.height,
      // anything drawn? (a canvas of only background is uniform)
      drawn: (() => { const c = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 0; i < c.length; i += 4 * 97) if (c[i + 3] > 0) n++; return n; })(),
    };
  });
  T.log('Pro: the map opens over the switcher: "Map of your tabs", Sites / Windows / Groups (Sites chosen), "4 tabs · 1 hubs · 2 duplicates"', !!g && g.title === 'Map of your tabs' && g.modes.join() === 'Sites*,Windows,Groups' && g.stats === '4 tabs · 1 hubs · 2 duplicates' && g.drawn > 50, JSON.stringify(g));
  const gr = await f().evaluate(async () => {
    // the graph behind the picture (the test reaches it through the map element's owner: the module keeps it on the closure;
    // the switcher keeps the handle in state, which isn't global, so read it from the canvas's drawing instead: hit-test)
    return null;
  });
  void gr;
  // the structure, via the module itself on the same tabs
  const st = await f().evaluate(async () => {
    const m = await import(chrome.runtime.getURL('lib/graph.js'));
    const tabs = await chrome.tabs.query({});
    const g = m.buildGraph(tabs, { mode: 'site', keyOf: (x) => { const h = new URL(x.url).hostname; return ['s' + h, h]; }, current: tabs.find((x) => x.url.includes('alpha')).id });
    return { hubs: g.hubs.length, tabs: g.tabs.length, opener: g.links.filter((l) => l.kind === 'opener').map((l) => l.s.tab.url.split('/').pop() + '<-' + l.t.tab.url.split('/').pop()), cur: g.tabs.filter((n) => n.current).length };
  });
  T.log('…one hub per site, one dot per tab, a line from gamma to beta (opened from it), the current tab marked', st.hubs === 1 && st.tabs === 4 && st.opener.join() === 'gamma.html<-beta.html' && st.cur === 1, JSON.stringify(st));
  await sleep(4000);
  const still = await f().evaluate(async () => { const c = document.querySelector('#map canvas'); const a = c.toDataURL(); await new Promise((r) => setTimeout(r, 700)); return a === c.toDataURL(); });
  T.log('…it settles and stops drawing (no endless animation)', still);
  await f().evaluate(() => document.querySelectorAll('.mapmode button')[1].click()); await sleep(600);
  const mode2 = await f().evaluate(() => [document.querySelector('.mapmode [aria-checked="true"]').textContent, document.querySelector('.mapstats').textContent]);
  T.log('…"Windows" regroups the dots (one hub per window)', mode2[0] === 'Windows' && /^4 tabs · 1 hubs/.test(mode2[1]), JSON.stringify(mode2));
  // type to light up, Enter goes to the first match
  await a.keyboard.type('gamma'); await sleep(200); await a.keyboard.press('Enter'); await sleep(900);
  const act = await T.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].url.split('/').pop());
  T.log('…typing lights up matches and Enter goes to the first (gamma)', act === 'gamma.html' && !(await T.isOpen(a)), act);
  // Esc goes back to the list
  await a.bringToFront(); await T.tap(a); await sleep(700);
  await f().evaluate(() => document.getElementById('map-btn').click()); await sleep(600);
  await a.keyboard.press('Escape'); await sleep(400);
  const back = await f().evaluate(() => ({ map: !!document.getElementById('map'), open: !document.getElementById('app').hidden }));
  T.log('…Esc closes the map and leaves the switcher open', !back.map && back.open, JSON.stringify(back));
  // click on a dot: find where the beta dot is drawn by hit-testing the canvas centre region via the module's own layout
  await f().evaluate(() => document.getElementById('map-btn').click()); await sleep(3000);
  const clicked = await f().evaluate(async () => {
    const cv = document.querySelector('#map canvas');
    const r = cv.getBoundingClientRect();
    // scan for a pointer position whose tooltip names a tab, then click there
    for (let y = r.top + 20; y < r.bottom - 20; y += 9) for (let x = r.left + 20; x < r.right - 20; x += 9) {
      cv.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
      const tip = document.querySelector('.maptip');
      if (!tip.hidden && /beta page/.test(tip.textContent)) {
        cv.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));
        cv.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));
        return tip.textContent;
      }
    }
    const seen = new Set();
    for (let y = r.top + 20; y < r.bottom - 20; y += 9) for (let x = r.left + 20; x < r.right - 20; x += 9) { cv.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true })); const tip = document.querySelector('.maptip'); if (!tip.hidden) seen.add(tip.textContent.slice(0, 30)); }
    return 'NOT FOUND, saw: ' + [...seen].join(' | ') + ' rect ' + r.width + 'x' + r.height;
  });
  await sleep(900);
  const act2 = await T.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].url.split('/').pop());
  T.log('…hovering a dot shows its title; clicking it goes to that tab', !!clicked && !/^NOT FOUND/.test(clicked) && act2 === 'beta.html', `${clicked} -> ${act2}`);
  await T.close();
}
