// 1.3.9: the map of your tabs (lib/graph.js) and trails (lib/trails.js), Pro. Free: the toolbar's map button shows a small
// card that it is Pro (with the link once a day), no map, and nothing is recorded. Pro: the map opens over the switcher in
// the website's look, on Trails: each new address a tab moves to is a step, a tab opened from another starts a branch from
// the step its opener was on; as a graph (cards joined by lines, the branch dashed) and as a list (a section per trail,
// "opened from …"). Pages a tab moved on from are dashed ("gone") and a click opens them again; the page a tab shows now
// goes to the tab. Windows: a column per window; dragging a card to another window moves the tab. Groups: asks for the
// permission when it's off. Typing lights up matches; Esc goes back to the switcher.
import { launch, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();
const steps = (T) => T.sw.evaluate(() => new Promise((res) => { const r = indexedDB.open('tabatha-trails', 1); r.onupgradeneeded = () => r.result.createObjectStore('steps', { keyPath: 'id', autoIncrement: true }); r.onsuccess = () => { const d = r.result; if (!d.objectStoreNames.contains('steps')) return res([]); const q = d.transaction('steps').objectStore('steps').getAll(); q.onsuccess = () => res(q.result.map((s) => ({ tid: s.tid, i: s.i, u: s.u.split('/').pop(), from: s.otid ? s.oi : null }))); }; }));

{ // Free
  const T = await launch(EXT);
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  await b.goto(T.url('t1')); await sleep(800);
  await a.bringToFront(); await T.tap(a); await sleep(600);
  await T.frame(a).evaluate(() => document.getElementById('map-btn').click()); await sleep(400);
  const r = await T.frame(a).evaluate(() => ({ map: !!document.getElementById('map'), pop: document.querySelector('.pop.mappro')?.textContent || '' }));
  T.log('Free: the map button says it is Pro ("See how you got to every page…", "Get the map with Pro →"), no map', !r.map && /^Map of your tabsSee how you got to every page/.test(r.pop) && r.pop.includes('Get the map with Pro →'), JSON.stringify(r));
  T.log('Free: no trail steps are recorded', (await steps(T)).length === 0);
  await T.close();
}

{ // Pro
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-map'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  await sleep(5500); // (the worker checks for Pro at most every 5 s)
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  // beta → t1 → t2 in one tab; from t1, gamma opens in a new tab (a branch); alpha is open twice (a duplicate)
  await b.goto(T.url('t1')); await sleep(700);
  await b.evaluate((u) => window.open(u), T.url('gamma')); await sleep(900);
  await b.goto(T.url('t2')); await sleep(900);
  await T.sw.evaluate((u) => chrome.tabs.create({ url: u, active: false }), T.url('alpha')); await sleep(800);
  const st = await steps(T);
  const bt = st.find((s) => s.u === 'beta.html');
  const chain = bt ? st.filter((s) => s.tid === bt.tid).sort((x, y) => x.i - y.i).map((s) => s.u).join('>') : '';
  const g0 = st.find((s) => s.u === 'gamma.html');
  T.log('Pro: each new address is a step (beta > t1 > t2 in one tab), gamma starts a branch from the step its opener was on (t1)', chain === 'beta.html>t1.html>t2.html' && g0 && g0.from === 1, JSON.stringify(st));

  await a.bringToFront(); await T.tap(a); await sleep(700);
  const f = () => T.frame(a);
  await f().evaluate(() => document.getElementById('map-btn').click()); await sleep(1500);
  const g = await f().evaluate(() => {
    const m = document.getElementById('map');
    return m && { title: m.querySelector('.maptitle').textContent, modes: [...m.querySelectorAll('.mmodes button')].map((x) => x.textContent + (x.getAttribute('aria-pressed') === 'true' ? '*' : '')),
      stats: m.querySelector('.mapstats').textContent, bg: getComputedStyle(m).backgroundColor,
      nodes: [...m.querySelectorAll('.mstage .mcard.node')].map((c) => [c.querySelector('.mtitle').textContent, c.classList.contains('gone') ? 'gone' : 'open']),
      lines: m.querySelectorAll('.mlinks path.next').length, branch: m.querySelectorAll('.mlinks path.branch').length };
  });
  if (process.env.SHOT) await a.screenshot({ path: process.env.SHOT + '-graph.png' });
  T.log('…the map opens on Trails as a graph, in the website\'s lime: "Map of your tabs PRO", Trails / Windows / Groups', !!g && g.title === 'Map of your tabsPRO' && g.modes.join() === 'Trails*,Windows,Groups' && g.bg === 'rgb(210, 255, 60)', JSON.stringify(g));
  const names = g ? g.nodes.map(([n, s]) => n + ':' + s) : [];
  T.log('…beta → t1 → t2 as cards joined by lines (beta and t1 dashed: the tab moved on; t2 open), gamma on a dashed branch', ['beta page:gone', 't1 page:gone', 't2 page:open', 'gamma page:open'].every((x) => names.includes(x)) && g.lines >= 2 && g.branch >= 1, JSON.stringify(g));
  await f().evaluate(() => [...document.querySelectorAll('#map .msub button')].find((x) => x.textContent === 'List').click()); await sleep(500);
  const l = await f().evaluate(() => [...document.querySelectorAll('#map .mtrail')].map((s) => ({ head: s.querySelector('.mthead b').textContent, rows: [...s.querySelectorAll('.mtrow')].map((r) => [...r.querySelectorAll('.mtitle')].map((x) => x.textContent).join('>')), from: [...s.querySelectorAll('.mfrom')].map((x) => x.textContent) })));
  if (process.env.SHOT) await a.screenshot({ path: process.env.SHOT + '-list.png' });
  const bl = l.find((s) => s.head === 'beta page');
  T.log('…List: a section per trail ("beta page"), its pages in a row, the tab it opened below: "↳ opened from t1 page"', !!bl && bl.rows[0] === 'beta page>t1 page>t2 page' && bl.rows[1] === 'gamma page' && bl.from[0] === '↳ opened from t1 page', JSON.stringify(l));
  // a closed page opens again; the open one goes to its tab
  const before = await T.sw.evaluate(() => chrome.tabs.query({}).then((x) => x.length));
  await f().evaluate(() => [...document.querySelectorAll('#map .mtrow .mcard')].find((c) => c.querySelector('.mtitle').textContent === 'beta page').click()); await sleep(900);
  const after = await T.sw.evaluate(() => chrome.tabs.query({}).then((x) => x.map((y) => y.url.split('/').pop())));
  T.log('…a page the tab moved on from (dashed) opens again in a new tab', after.length === before + 1 && after.filter((u) => u === 'beta.html').length === 1, JSON.stringify(after));

  // windows: a column each; drag a card to another window
  const w2 = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: u, focused: false })).id, T.url('delta'));
  await sleep(800);
  await a.bringToFront(); await T.tap(a); await sleep(700);
  await f().evaluate(() => document.getElementById('map-btn').click()); await sleep(800);
  await f().evaluate(() => [...document.querySelectorAll('#map .mmodes button')].find((x) => x.textContent === 'Windows').click()); await sleep(500);
  const cols = await f().evaluate(() => [...document.querySelectorAll('#map .mcol')].map((c) => [c.querySelector('.mhead b').textContent, c.querySelectorAll('.mcard').length]));
  if (process.env.SHOT) await a.screenshot({ path: process.env.SHOT + '-windows.png' });
  T.log('Windows: a column per window with a card per tab', cols.length === 2 && cols.some(([, n]) => n === 1), JSON.stringify(cols));
  const moved = await f().evaluate(async () => {
    const card = [...document.querySelectorAll('#map .mcol .mcard')].find((c) => c.querySelector('.mtitle').textContent === 'gamma page');
    const target = [...document.querySelectorAll('#map .mcol')].find((c) => !c.contains(card));
    const dt = new DataTransfer();
    card.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 600));
    return [...document.querySelectorAll('#map .mcol')].map((c) => [...c.querySelectorAll('.mtitle')].map((x) => x.textContent).join(','));
  });
  const gw = await T.sw.evaluate(async () => (await chrome.tabs.query({})).find((x) => x.url.endsWith('gamma.html')).windowId);
  T.log('…dragging gamma onto the other window moves the tab there', gw === w2 && moved.some((c) => c.includes('gamma page') && c.includes('delta page')), JSON.stringify({ moved, gw, w2 }));
  await f().evaluate(() => [...document.querySelectorAll('#map .mmodes button')].find((x) => x.textContent === 'Groups').click()); await sleep(400);
  const gp = await f().evaluate(() => document.querySelector('#map .mnone')?.textContent || '');
  T.log('Groups, without the permission: says so, with "Turn on tab groups"', /Turn on tab groups to see your tabs by group/.test(gp) && /Turn on tab groups$/.test(gp), gp);
  // type to light up
  await f().evaluate(() => [...document.querySelectorAll('#map .mmodes button')].find((x) => x.textContent === 'Windows').click()); await sleep(300);
  await a.keyboard.type('delta'); await sleep(300);
  const lit = await f().evaluate(() => [document.querySelectorAll('#map .mcard.hit').length, document.querySelectorAll('#map .mcard.dim').length]);
  T.log('…typing lights up matches (delta) and dims the rest', lit[0] === 1 && lit[1] >= 3, JSON.stringify(lit));
  await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(400);
  const back = await f().evaluate(() => ({ map: !!document.getElementById('map'), open: !document.getElementById('app').hidden }));
  T.log('…Esc clears the search, then closes the map; the switcher stays open', !back.map && back.open, JSON.stringify(back));
  await T.close();
}
