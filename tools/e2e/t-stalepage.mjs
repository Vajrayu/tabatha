// 2 Nov (hand test, on Brave): with Tabatha opened as a window, Ctrl+Shift+T brought Tabatha's own window back (Chrome lists
// it as the last closed thing). A Tabatha page loaded without a launch closes itself and the closed tab before it comes back;
// in Chrome's first 30 s only the closing happens (a start-up restore shouldn't reopen anything else).
import { launch } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha']); await T.skipFirstRun();
const urls = () => T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => x.url.split('/').pop()));
const b = await T.ctx.newPage(); await b.goto(T.url('t2')); await sleep(600); await b.close(); await sleep(800);
await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 120000 }));
const page = await T.sw.evaluate(() => chrome.runtime.getURL('switcher.html'));
await T.sw.evaluate((u) => chrome.windows.create({ url: u, type: 'popup', width: 600, height: 400 }), page); // as Ctrl+Shift+T brings it back: no launch
await sleep(2500);
let u = await urls();
T.log('Tabatha\'s window brought back without a launch closes, and the tab closed before it comes back', !u.some((x) => x.startsWith('switcher.html')) && u.includes('t2.html'), JSON.stringify(u));
// in Chrome's first 30 s: it only closes
const c = await T.ctx.newPage(); await c.goto(T.url('t3')); await sleep(600); await c.close(); await sleep(800);
await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 5000 }));
await T.sw.evaluate((u) => chrome.windows.create({ url: u, type: 'popup', width: 600, height: 400 }), page);
await sleep(2500);
u = await urls();
T.log('…in Chrome\'s first 30 s it only closes (nothing else reopens)', !u.some((x) => x.startsWith('switcher.html')) && !u.includes('t3.html'), JSON.stringify(u));
// reloaded by the user (Cmd/Ctrl+R) in a real Tabatha window: it closes, nothing else reopens
await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 120000 }));
const s2 = await T.ctx.newPage(); await s2.goto(T.url('t1')); await sleep(400); await s2.close(); await sleep(600);
const info = await T.sw.evaluate(async () => { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return { src: t.id, win: t.windowId }; });
const token = 'tok' + Date.now();
await T.sw.evaluate(([tok, i]) => chrome.storage.session.set({ launch: { token: tok, t: Date.now(), ctx: { src: i.src, win: i.win, dir: 1, state: 'normal', mode: 'window' } } }), [token, info]);
const rel = await T.ctx.newPage(); await rel.goto(page + '?t=' + token); await sleep(1200);
const opened = await rel.evaluate(() => !document.getElementById('app').hidden).catch(() => false);
await rel.reload().catch(() => {}); await sleep(2000);
u = await urls();
T.log('…a real Tabatha window reloaded by the user (Cmd/Ctrl+R) only closes: no earlier tab reopens', opened && !u.some((x) => x.startsWith('switcher.html')) && !u.includes('t1.html'), JSON.stringify({ opened, u }));
// a real open still works
await a.bringToFront(); await T.tap(a);
T.log('…and Alt+Q still opens Tabatha', await T.isOpen(a));
await T.close();
