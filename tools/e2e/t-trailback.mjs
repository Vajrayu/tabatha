// 2 Nov (hand test, round 2): (1) going back to a page of a trail none of whose tabs is open (after closing Chrome, or
// closing the tab) goes on with that trail from that page instead of starting a new one, and the page lights up in it;
// (2) trails with a tab open come first, closed ones below; (3) the Groups & bookmarks button stays in the Trails view.
import { launch, testKey, note, proBuild } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();
const T = await launch(proBuild(process.env.EXT, K.jwk, 'ext-pro-tb'));
await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
const [a] = await T.open(['alpha']); await T.skipFirstRun();
await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 600e3 })); // Chrome started 10 min ago (past the restart window)
const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
const trails = () => own.evaluate(async () => (await import(chrome.runtime.getURL('lib/trails.js'))).getTrails({ min: 1 }).then((ts) => ts.map((t) => t.tabs.map((x) => x.steps.map((s) => s.u.split('/').pop()).join('>')).join(' + '))));
// a trail gamma > delta > t1, then its tab closes
const c = await T.ctx.newPage(); await c.goto(T.url('gamma')); await sleep(700); await c.goto(T.url('delta')); await sleep(700); await c.goto(T.url('t1')); await sleep(900);
await c.close(); await sleep(400);
// a new tab goes to delta again
const d = await T.ctx.newPage(); await d.goto(T.url('delta')); await sleep(1400);
let ts = await trails();
T.log('back on a closed trail\'s page: no new trail', ts.filter((x) => x.includes('delta.html')).length === 1 && ts.includes('gamma.html>delta.html>t1.html'), JSON.stringify(ts));
await d.goto(T.url('t3')); await sleep(1000);
ts = await trails();
T.log('…and the next page goes on from there in the same trail', ts.includes('gamma.html>delta.html>t1.html>t3.html') && ts.filter((x) => x.includes('t3.html')).length === 1, JSON.stringify(ts));
await d.goBack(); await sleep(1000);
// a newer trail, all closed
await own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/trails.js')); await m.addStep('1:555', 'https://zeta.example/a', 'zeta one'); await m.addStep('1:555', 'https://zeta.example/b', 'zeta two'); });
await d.bringToFront(); await T.tap(d); await sleep(500);
const f = () => T.frame(d);
await f().evaluate(() => document.querySelector('#mode button[data-mode="trails"]').click()); await sleep(1300);
const view = await f().evaluate(() => {
  const secs = [...document.querySelectorAll('#open-grid .gsec.trail')];
  const g = secs.find((x) => x.querySelector('.gname').textContent === 'gamma page');
  return { names: secs.map((x) => x.querySelector('.gname').textContent), cards: g ? [...g.querySelectorAll('.card')].map((x) => x.querySelector('.title').textContent + (x.classList.contains('tryou') ? ':you' : x.classList.contains('tropen') ? ':open' : '')) : [], panel: !!document.querySelector('#panel-btn') && getComputedStyle(document.querySelector('#panel-btn')).display !== 'none' && !document.querySelector('#panel-btn').hidden };
});
T.log('the page you went back to is lit as where you are (amber frame), and Back from the page after it is no new page', view.cards.join() === 'gamma page,delta page:you,t1 page,t3 page', JSON.stringify(view.cards));
T.log('the open trail comes before a newer closed one', view.names.indexOf('gamma page') >= 0 && view.names.indexOf('gamma page') < view.names.indexOf('zeta one'), JSON.stringify(view.names));
T.log('Groups & bookmarks button shown in Trails', view.panel);
await T.close();
