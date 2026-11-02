// 2 Nov (hand test): (1) tabs a site opens in new tabs (a link with target=_blank, with or without noopener, or a
// Ctrl/Cmd-click) are part of the trail they came from; (2) after Chrome restarts, a tab it brings back goes on with the
// trail its page was on (tab ids change with every start; it used to start a trail of its own, so a site's tabs came apart
// and an unloaded tab "went from" its page to itself); (3) a tab Chrome had unloaded, loading again, that lands on a longer
// address is the same page, not a new step.
import { launch, testKey, note, proBuild } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();
const T = await launch(proBuild(process.env.EXT, K.jwk, 'ext-pro-tj'));
await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
const [a, b] = await T.open(['alpha', 'links']); await T.skipFirstRun();
const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
const trails = () => own.evaluate(async () => (await import(chrome.runtime.getURL('lib/trails.js'))).getTrails({ min: 1 }).then((ts) => ts.map((t) => t.tabs.map((x) => x.steps.map((s) => s.u.split('/').pop()).join('>')).join(' + '))));
// (1) links into new tabs
await b.bringToFront();
await b.click('#blank'); await sleep(900);
await b.bringToFront(); await b.click('#noopener'); await sleep(900);
await b.bringToFront(); await b.click('#plain', { modifiers: ['ControlOrMeta'] }); await sleep(1200);
let ts = await trails();
const tr = ts.find((x) => x.startsWith('links.html'));
T.log('a site\'s links opened in new tabs (target=_blank, noopener, Ctrl/Cmd-click) stay in its trail', !!tr && ['t1.html', 't2.html', 't3.html'].every((u) => tr.includes(u)) && ts.filter((x) => /t[123]\.html/.test(x)).length === 1, JSON.stringify(ts));
// (2) a restart: steps from an earlier browser session; then a tab opens on the page one of them was last on
const old = 1000;
await own.evaluate(async ([old, base]) => { const m = await import(chrome.runtime.getURL('lib/trails.js')); await m.addStep(old + ':77', base + 'gamma.html', 'gamma page', { now: Date.now() - 3600e3 }); await m.addStep(old + ':77', base + 'delta.html', 'delta page', { now: Date.now() - 3500e3 }); }, [old, T.url('x').replace('x.html', '')]);
await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 20000 })); // Chrome started 20 s ago
const c = await T.ctx.newPage(); await c.goto(T.url('delta')); await sleep(1200);
await c.goto(T.url('t3')); await sleep(1000);
ts = await trails();
T.log('after a restart, a tab on the page an earlier trail ended on goes on with that trail (gamma > delta > t3), no new trail', ts.some((x) => x === 'gamma.html>delta.html>t3.html') && !ts.some((x) => x.startsWith('delta.html')), JSON.stringify(ts));
// …and the Trails view shows that trail as open (its tab is the restored one)
await a.bringToFront(); await T.tap(a); await sleep(500);
const f = () => T.frame(a);
await f().evaluate(() => document.querySelector('#mode button[data-mode="trails"]').click()); await sleep(1200);
const sec = await f().evaluate(() => { const s = [...document.querySelectorAll('#open-grid .gsec.trail')].find((x) => x.querySelector('.gname').textContent === 'gamma page'); return s ? [...s.querySelectorAll('.card')].map((x) => x.querySelector('.title').textContent + (x.classList.contains('closed') ? ':gone' : ':open')).join() : ''; });
T.log('…and the Trails view shows its tab as open on t3', sec === 'gamma page:gone,delta page:gone,t3 page:open', sec);
// (3) the same page still loading: a longer address is not a new step
const n = await own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/trails.js')); const tid = '1:999'; await m.addStep(tid, 'https://shop.example/dp/1', 'x'); await m.addStep(tid, 'https://shop.example/long-name/dp/1?ref=x', 'x', { replace: true }); return (await m.getTrails({ min: 1 })).find((t) => t.id === tid).pages; });
T.log('a tab loading again that lands on a longer address keeps one step', n === 1, String(n));
await T.close();
