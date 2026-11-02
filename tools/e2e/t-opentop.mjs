// 1.3.9 (1 Nov, hand test: "every time I trigger Alt+Q I am in the middle"): an open never scrolls. With Pro's insights
// above the cards, the tab selected on open (the one used before) sat below the fold and the open scrolled down to it.
// The list starts at the top; it follows the selection only once the user moves it.
import { launch, testKey, note, proBuild } from './lib.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();
const T = await launch(proBuild(process.env.EXT, K.jwk, 'ext-pro-top'));
await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
const [a] = await T.open(['alpha']);
await T.skipFirstRun();
for (let i = 0; i < 24; i++) { const p = await T.ctx.newPage(); await p.goto(T.url('beta') + '?i=' + i); }
const w2 = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: u + '?w=0', focused: false })).id, T.url('gamma'));
for (let i = 1; i < 16; i++) await T.sw.evaluate(async ([w, u]) => chrome.tabs.create({ windowId: w, url: u, active: false }), [w2, T.url('gamma') + '?w=' + i]);
await T.sw.evaluate(async () => { const v = (await chrome.storage.local.get('view')).view || {}; await chrome.storage.local.set({ view: { ...v, metrics: true } }); });
await sleep(2000);
await a.bringToFront(); await sleep(400);
await T.tap(a);
const f = () => T.frame(a);
const tops = [];
for (let k = 0; k < 10; k++) { tops.push(await f().evaluate(() => document.getElementById('scroller').scrollTop)); await sleep(250); }
const below = await f().evaluate(() => { const c = document.querySelector('.card[aria-selected="true"]'); return !!c && c.getBoundingClientRect().top > document.getElementById('scroller').getBoundingClientRect().bottom - 40; });
T.log('Pro with insights on: the open stays at the top the whole time (no scroll, no jump back)', tops.every((x) => x === 0), JSON.stringify({ tops, selectedBelowFold: below }));
for (let k = 0; k < 12; k++) { await a.keyboard.press('ArrowDown'); await sleep(60); }
const after = await f().evaluate(() => { const c = document.querySelector('.card[aria-selected="true"]').getBoundingClientRect(); const s = document.getElementById('scroller').getBoundingClientRect(); return { top: document.getElementById('scroller').scrollTop, inView: c.top >= s.top - 1 && c.bottom <= s.bottom + 1 }; });
T.log('…once the arrows move the selection, the list follows it', after.top > 0 && after.inView, JSON.stringify(after));
await T.close();
