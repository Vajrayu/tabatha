// 2 Nov (hand test: "the walkthrough shows twice"): once the update walkthrough has been on screen, leaving Tabatha any way
// (here: switching to another tab) counts as seen; it doesn't come back on the next open.
import { launch } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = await launch(process.env.EXT);
const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
await T.sw.evaluate(() => chrome.storage.local.set({ wnFrom: '1.3.7' }));
const f = () => T.frame(a);
const title = () => f().evaluate(() => (document.getElementById('modal').hidden ? '' : document.getElementById('dlg-title').textContent)).catch(() => '');
await a.bringToFront(); await T.tap(a); await sleep(900);
const t1 = await title();
T.log('an update from 1.3.7 shows the walkthrough', /^Search inside pages/.test(t1), t1);
// leave by switching to another tab (what a click on a card or the page does)
await b.bringToFront(); await sleep(800);
const left = await T.sw.evaluate(() => chrome.storage.local.get('wnFrom').then((o) => o.wnFrom));
T.log('…leaving Tabatha (another tab) marks it seen', left === undefined, String(left));
await a.bringToFront(); await sleep(300); await T.tap(a); await sleep(900);
const t2 = await title();
T.log('…and the next open has no walkthrough', t2 === '', t2);
await T.close();
