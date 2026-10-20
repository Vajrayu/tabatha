// 1.3.7 part E: Alt+Q twice, fast. The first press opens the switcher, a second one within 400 ms flips to the previous tab and the
// switcher never shows (closed again if it had started). Slower taps cycle as before; in a switcher that has been open a while,
// fast taps cycle too; after a flip presses are ignored for 300 ms; Alt+Shift+Q (reverse) does not flip. The harness presses
// keys in the page, so the path is hotkey.js -> the worker's trigger(), the same one Chrome's command uses.
import { launch, siteAt } from './lib.mjs';
const T = await launch(process.env.EXT);
const [a, b, c] = await T.open(['alpha', 'beta', 'gamma']);
await T.skipFirstRun();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const active = () => T.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].title);
const switchers = () => T.ctx.pages().reduce((n, p) => n + (p.isClosed() ? 0 : p.url().includes('switcher.html') ? 1 : p.frames().filter((f) => f.url().includes('switcher.html')).length), 0);
const showTab = async (p) => { await p.bringToFront(); await sleep(500); };
const selTitle = (p) => T.frame(p).$eval('.card[aria-selected="true"] .title', (n) => n.textContent).catch(() => null);
const closeSw = async (p) => { await p.bringToFront(); if (await T.isOpen(p)) { await p.keyboard.press('Escape'); await sleep(400); } };
// MRU: a, b, c (c is current, b previous)
await showTab(a); await showTab(b); await showTab(c);
T.log('setup: gamma is showing, beta was the previous tab', (await active()) === 'gamma page');

// 1. Alt held, Q, Q at ~200 ms: straight to beta, the switcher never stays
await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(200); await c.keyboard.press('KeyQ'); await c.keyboard.up('Alt');
await sleep(1500);
T.log('Alt + Q Q (200 ms apart): the previous tab (beta) is showing', (await active()) === 'beta page', await active());
T.log('…and no switcher is left on screen (overlay or window)', switchers() === 0 && !(await T.isOpen(c)), `switchers: ${switchers()}`);

// 2. the same tap again flips back (the previous of beta is gamma)
await b.bringToFront(); await sleep(300);
await b.keyboard.down('Alt'); await b.keyboard.press('KeyQ'); await sleep(250); await b.keyboard.press('KeyQ'); await b.keyboard.up('Alt'); await sleep(1500);
T.log('another double tap goes back to gamma (always the previous tab)', (await active()) === 'gamma page', await active());

// 3. a very fast double tap (140 ms), the second one while the first is still loading
await c.bringToFront(); await sleep(300);
await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(140); await c.keyboard.press('KeyQ'); await c.keyboard.up('Alt'); await sleep(1500);
T.log('a 140 ms double tap flips too, with nothing left open', (await active()) === 'beta page' && switchers() === 0, `${await active()}, switchers ${switchers()}`);

// 4. slower taps (700 ms) cycle as today: the switcher is open and the selection moved on
await showTab(c);
await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(700); await c.keyboard.press('KeyQ'); await sleep(500);
const sel = await selTitle(c);
T.log('taps 700 ms apart cycle as before: the switcher shows and the selection moved to the 3rd tab', (await T.isOpen(c)) && sel === 'alpha page', `selected: ${sel}`);
await c.keyboard.up('Alt'); await sleep(900);
T.log('…releasing Alt then switches to it (the old hold-Alt behaviour is unchanged)', (await active()) === 'alpha page', await active());

// 5. three fast taps: the third one is ignored (300 ms quiet after the flip)
await showTab(c); await showTab(a); await showTab(c);
await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(180); await c.keyboard.press('KeyQ'); await sleep(180); await c.keyboard.press('KeyQ'); await c.keyboard.up('Alt'); await sleep(1500);
T.log('a third fast tap right after a flip is ignored: still on the flipped tab, no switcher', (await active()) === 'alpha page' && switchers() === 0, `${await active()}, switchers ${switchers()}`);

// 6. in a switcher that has been open for a while, fast taps cycle (no flip)
await showTab(c);
await T.tap(c);
const before = await selTitle(c);
await sleep(1500);
await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(180); await c.keyboard.press('KeyQ'); await sleep(300);
const after = await selTitle(c);
T.log('in a switcher that was already open, fast Q Q cycles twice and does not flip', (await T.isOpen(c)) && (await active()) === 'gamma page' && after !== before, `${before} → ${after}`);
await c.keyboard.up('Alt'); await sleep(300); await closeSw(c);

// 7. Alt+Shift+Q (reverse) twice: no flip, the switcher opens
await showTab(c);
await c.keyboard.down('Alt'); await c.keyboard.down('Shift'); await c.keyboard.press('KeyQ'); await sleep(200); await c.keyboard.press('KeyQ'); await sleep(900);
T.log('Alt+Shift+Q twice does not flip: the switcher opens', (await T.isOpen(c)) && (await active()) === 'gamma page', await active());
await c.keyboard.up('Shift'); await c.keyboard.up('Alt'); await sleep(300); await closeSw(c);

// 8. after the quiet 300 ms a single Alt+Q opens the switcher as usual
await showTab(c); await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(200); await c.keyboard.press('KeyQ'); await c.keyboard.up('Alt'); await sleep(1200);
await showTab(c);
await T.tap(c);
T.log('a single Alt+Q after a flip still just opens the switcher', await T.isOpen(c));
await closeSw(c);

// 9. the previous tab lives in another window: it comes to the front there
const w2 = await T.sw.evaluate(async (u) => { const w = await chrome.windows.create({ url: u, focused: true }); return { id: w.id, tab: w.tabs[0].id }; }, T.url('delta'));
await sleep(1200);
await c.bringToFront(); await sleep(500); // back to window 1 (gamma): the previous tab is delta in window 2
await c.keyboard.down('Alt'); await c.keyboard.press('KeyQ'); await sleep(200); await c.keyboard.press('KeyQ'); await c.keyboard.up('Alt'); await sleep(1500);
const where = await T.sw.evaluate(async (id) => { const t = await chrome.tabs.get(id); const w = await chrome.windows.get(t.windowId); return { active: t.active, focused: w.focused }; }, w2.tab);
T.log('the previous tab in another window comes to the front (its window gets focus)', where.active && where.focused, JSON.stringify(where));

await T.sw.evaluate((id) => chrome.windows.remove(id), w2.id); await sleep(500);

// 10. the welcome page hears "opened" and then "flipped" (events only)
await siteAt(T.ctx, 'https://viewtabatha.com');
const extId = new URL(T.sw.url()).host;
await showTab(c);
const wp = await T.ctx.newPage(); await wp.goto('https://viewtabatha.com/welcome'); await sleep(800);
await wp.evaluate((id) => { window.__ev = []; const p = chrome.runtime.connect(id, { name: 'welcome' }); p.onMessage.addListener((m) => window.__ev.push(m)); }, extId);
await sleep(300);
await wp.keyboard.down('Alt'); await wp.keyboard.press('KeyQ'); await sleep(200); await wp.keyboard.press('KeyQ'); await wp.keyboard.up('Alt'); await sleep(1500);
const ev = await wp.evaluate(() => window.__ev);
T.log('the welcome page hears { type: "opened" } then { type: "flipped" }, nothing else', ev.map((x) => x.type).join() === 'opened,flipped' && ev.every((x) => Object.keys(x).join() === 'type'), JSON.stringify(ev));
await T.close();
