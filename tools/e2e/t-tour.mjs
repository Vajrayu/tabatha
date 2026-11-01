// 1.3.7 part K: the first-run tour, in the switcher. Five tasks, each done by doing it, on a card that leaves the switcher
// working underneath: (1) press → twice; (2) type a word from one of your own tabs (its first 4 letters as keycaps);
// (3) click a window (only with 2+ windows); (4) capture the missing previews (only if some are missing); (5) the double
// tap as a round trip: Alt+Q Q really jumps to the previous tab, Tabatha opens itself again there, Alt+Q Q jumps back,
// and the last card says so. A switcher closed mid-tour picks up at the same task. "Skip the tour" ends it for good;
// "How it works" replays it without storing anything. With no other tab to jump to, the double tap plays in place.
// (What the welcome page hears, and the install itself, are in t-welcome.)
import { launch } from './lib.mjs';

const T = await launch(process.env.EXT, { proStep: true });
await T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => chrome.storage.local.set({ prefs: { ...(o.prefs || {}), pageText: true } }))); // the 'pages' task has its own test (t-pagestep)
const ev = (fn, arg) => T.sw.evaluate(fn, arg);
const ls = (k) => ev((k) => chrome.storage.local.get(k).then((o) => o[k]), k);
const within = (p, ms = 3000) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const [, b, c] = await T.open(['alpha', 'beta', 'gamma']);
let onb = await ls('onb');
T.log('install recorded first-run flags (no tour yet, no task)', !!onb && onb.at > 0 && !onb.tour && !onb.step, JSON.stringify(onb));
// A second window with a tab nobody has shown (t1, no preview): the window and capture tasks apply.
await ev(async (u) => { await chrome.windows.create({ url: u, focused: false }); }, [T.url('delta'), T.url('t1')]);
// beta, then gamma: the double tap's previous tab is beta, in the same window (so "in front" is plain tab.active).
await b.bringToFront(); await b.waitForTimeout(300); await c.bringToFront(); await c.waitForTimeout(800);

const card = (p) => within(T.frame(p).evaluate(() => {
  const d = document.getElementById('dialog');
  if (document.getElementById('modal').hidden) return null;
  const kbd = [...d.querySelectorAll('.onbkeys kbd')];
  return {
    at: d.dataset.at || '', title: (document.getElementById('dlg-title') || {}).textContent, body: (d.querySelector('p') || {}).textContent,
    keys: kbd.map((k) => k.textContent), down: kbd.map((k) => k.classList.contains('down')), say: (d.querySelector('.bubble') || {}).textContent,
    dots: [...d.querySelectorAll('.onbdots i')].map((i) => i.className).join(','), hl: [...document.querySelectorAll('.onb-hl')].map((n) => n.id || n.className),
    buttons: [...d.querySelectorAll('.row .btn')].map((b) => b.textContent), modal: d.getAttribute('aria-modal'), skip: !!d.querySelector('.skip'),
  };
}).catch(() => null));
const click = (p, label) => T.frame(p).evaluate((label) => { const b = [...document.querySelectorAll('#dialog .btn')].find((x) => x.textContent === label); if (b) b.click(); return !!b; }, label);
const doubleTap = async (p) => { await p.keyboard.down('Alt'); await p.keyboard.press('KeyQ'); await p.waitForTimeout(90); await p.keyboard.press('KeyQ'); await p.waitForTimeout(150); await p.keyboard.up('Alt'); };
const closeIt = async (p) => { for (let i = 0; i < 3 && (await T.isOpen(p)); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(350); } };
const ALT = /^(Alt|Option)$/;

// ---------- task 1: the arrows
await T.tap(c); await c.waitForTimeout(600);
let k = await card(c);
T.log('first open: task 1, "All your tabs…", keycaps → →, five progress marks, the grid highlighted', !!k && k.at === 'arrows' && k.title === 'All your tabs, with a picture of each.' && JSON.stringify(k.keys) === '["→","→"]' && k.dots === 'on,,,,' && k.hl.includes('open-grid') && k.skip, JSON.stringify(k));
T.log('…the card is not a modal (the switcher works underneath)', !!k && k.modal === 'false');
const selTitle = () => T.frame(c).evaluate(() => document.querySelector('.card[aria-selected="true"] .title').textContent);
const s0 = await selTitle();
await c.keyboard.press('ArrowRight'); await c.waitForTimeout(150);
const s1 = await selTitle();
T.log('…an arrow moves the selection as always', s0 !== s1, `${s0} → ${s1}`);
k = await card(c);
T.log('…one arrow is not enough, and its keycap is pushed in (the first only)', !!k && k.at === 'arrows' && JSON.stringify(k.down) === '[true,false]', JSON.stringify(k && k.down));
await c.keyboard.press('ArrowRight'); await c.waitForTimeout(1000);

// ---------- task 2: search, with suggested words (any search that finds a tab does it)
k = await card(c);
const words = await T.frame(c).evaluate(() => [...document.querySelectorAll('#dialog .onbwords .btn')].map((b) => b.textContent));
T.log('two arrows: task 2, "just type part of a tab’s name", up to three words from your own tabs (not the one Tabatha is over), no letter keycaps', !!k && k.at === 'type' && words.length >= 1 && words.length <= 3 && !words.includes('gamma') && words.every((w) => ['alpha', 'delta', 'beta'].includes(w)) && k.keys.length === 0 && k.dots === 'done,on,,,' && k.hl.some((x) => /search/.test(x)), JSON.stringify({ k, words }));
T.log('…the card sits beside the search box, not on it', await T.frame(c).evaluate(() => { const a = document.getElementById('dialog').getBoundingClientRect(), b = document.querySelector('.search').getBoundingClientRect(); return a.top >= b.bottom || a.bottom <= b.top || a.left >= b.right || a.right <= b.left; }));
await c.keyboard.type('zqx', { delay: 40 }); await c.waitForTimeout(1100);
T.log('…a search that finds no tab doesn’t count', (await card(c)).at === 'type');
await c.keyboard.press('Escape'); await c.waitForTimeout(200); // clears the search
await c.keyboard.type('t', { delay: 40 }); await c.waitForTimeout(1100);
T.log('…nor does a single letter', (await card(c)).at === 'type');
await c.keyboard.type('1', { delay: 40 }); await c.waitForTimeout(1000); // "t1": not a suggested word, but it finds a tab
k = await card(c);
const found = await T.frame(c).evaluate(() => { const hl = document.querySelector('.onb-hl'); return hl && hl.classList.contains('card') ? hl.querySelector('.title').textContent : null; });
T.log('any search that finds a tab ("t1", not a suggestion): "Found it…", the tab highlighted, still on this task for a moment', !!k && k.at === 'type' && k.say === 'Found it. Only the tabs that match are left.' && !!found && /t1/.test(found), JSON.stringify({ say: k && k.say, found }));
await c.waitForTimeout(2000);
// ---------- task 3: a window
k = await card(c);
const hlWin = await T.frame(c).evaluate(() => { const x = document.querySelector('.onb-hl'); return x ? { win: x.classList.contains('win'), text: x.textContent } : null; });
T.log('…then task 3, click a window: a real window row is highlighted (not the list, not "All windows"), the search cleared', !!k && k.at === 'window' && !!hlWin && hlWin.win && !/All windows/.test(hlWin.text) && (await T.frame(c).evaluate(() => document.getElementById('search').value)) === '', JSON.stringify(k));
await T.frame(c).evaluate(() => { const ws = [...document.querySelectorAll('#wins .win')]; ws[ws.length - 1].click(); }); await c.waitForTimeout(800);

// ---------- task 4: capture
k = await card(c);
T.log('a window clicked: task 4, the missing previews, "Your call.", Capture them · Later', !!k && k.at === 'capture' && k.say === 'Your call.' && JSON.stringify(k.buttons) === '["Capture them","Later"]', JSON.stringify(k));
await click(c, 'Later'); await c.waitForTimeout(800);

// ---------- task 5: the double tap, taught on the page itself
k = await card(c);
T.log('Later: task 5, "One more trick": it is done on the page, so "Show me" (no keycaps here)', !!k && k.at === 'tap' && k.title === 'One more trick: back in a blink.' && /on any page/.test(k.body) && JSON.stringify(k.buttons) === '["Show me"]' && k.keys.length === 0 && k.dots === 'done,done,done,done,on', JSON.stringify(k));
onb = await ls('onb');
T.log('…the task is kept (onb.step = tap), the tour is not done yet', onb.step === 'tap' && !onb.tour, JSON.stringify(onb));
await closeIt(c);
T.log('closing Tabatha mid-tour…', !(await T.isOpen(c)));
await T.tap(c); await c.waitForTimeout(700);
k = await card(c);
T.log('…the next Alt+Q picks up at the same task', !!k && k.at === 'tap', JSON.stringify(k));

const src = await ev(async () => (await chrome.tabs.query({ title: 'gamma page' }))[0].id);
const prev = await ev(async (src) => { const { mru } = await chrome.storage.session.get('mru'); for (const id of mru || []) { if (id === src) continue; const x = await chrome.tabs.get(id).catch(() => null); if (x && /^http/.test(x.url)) return { id, url: x.url }; } return null; }, src);
const prevPage = T.ctx.pages().find((p) => prev && p.url() === prev.url);
const lesson = () => ev(() => chrome.storage.session.get('tourLesson').then((o) => o.tourLesson || null));
const cardOn = (p) => within(p.evaluate(() => [...document.body.children].some((n) => n.tagName === 'DIV' && /2147483646/.test(n.getAttribute('style') || ''))).catch(() => false));
const activeOf = () => ev(async (ids) => { for (const id of ids) { const x = await chrome.tabs.get(id).catch(() => null); if (x && x.active) return id; } return null; }, [src, prev && prev.id]);
await click(c, 'Show me'); await c.waitForTimeout(900);
let L = await lesson();
T.log('"Show me": Tabatha steps aside and a card on this page says what to press', !(await T.isOpen(c)) && !!L && L.stage === 'tap' && L.home === src && (await cardOn(c)), JSON.stringify(L));
await doubleTap(c); await c.waitForTimeout(1200);
L = await lesson();
T.log('a real Alt+Q Q on the page jumps to the previous tab, and the card follows ("again")', (await activeOf()) === prev.id && !!L && L.stage === 'back' && !!prevPage && (await cardOn(prevPage)) && !(await cardOn(c)) && !(await T.isOpen(prevPage)), JSON.stringify(L));
await doubleTap(prevPage); await c.waitForTimeout(1200);
L = await lesson();
T.log('…Alt+Q Q again jumps back, where the card now says "press Alt+Q once to carry on"', (await activeOf()) === src && !!L && L.stage === 'open' && (await cardOn(c)) && !(await cardOn(prevPage)) && (await ls('onb')).step === 'end', JSON.stringify(L));
await T.tap(c); await c.waitForTimeout(1100);
let ke = await card(c);
T.log('Alt+Q once: Tabatha opens on the last card: "That’s the double tap.", Done, no Skip, no progress marks', !!ke && ke.at === 'end' && ke.title === 'That’s the double tap.' && ke.say === 'You’re set.' && JSON.stringify(ke.buttons) === '["Done"]' && !ke.skip && ke.dots === '', JSON.stringify(ke));
T.log('…the page card is gone and the lesson is over', !(await cardOn(c)) && (await lesson()) === null);
onb = await ls('onb');
T.log('…the tour is done (onb.tour), nothing left to pick up', onb.tour === true && onb.step === '', JSON.stringify(onb));
await c.bringToFront(); await c.waitForTimeout(300);
await ev(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: true, peekAt: 0 } })); // (the Pro step after Done is t-prostep's)
await click(c, 'Done'); await c.waitForTimeout(500);
T.log('Done closes Tabatha: back on the page the tour started on', !(await T.isOpen(c)));
await T.tap(c); await c.waitForTimeout(700);
T.log('the next open has no tour', (await card(c)) === null);
T.log('…and the Pro button is back', await T.frame(c).evaluate(() => !document.getElementById('pro').hidden));
await closeIt(c);

// The card's × leaves the lesson; the tour picks up at the double-tap task next time.
await ev(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: false, step: 'tap' } })));
await T.tap(c); await c.waitForTimeout(700);
await click(c, 'Show me'); await c.waitForTimeout(900);
const closed = await c.evaluate(() => { const host = [...document.body.children].find((n) => /2147483646/.test(n.getAttribute('style') || '')); if (!host) return false; const r = host.getBoundingClientRect(); return { x: r.right - 16, y: r.top + 16 }; });
if (closed) await c.mouse.click(closed.x, closed.y);
await c.waitForTimeout(600);
T.log('the card’s × closes it and ends the lesson', !!closed && !(await cardOn(c)) && (await lesson()) === null, JSON.stringify(closed));
await T.tap(c); await c.waitForTimeout(800);
T.log('…and the next Alt+Q picks up at the double-tap task', (await card(c) || {}).at === 'tap');
await ev(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: true, step: '' } })));
await closeIt(c);
await T.tap(c); await c.waitForTimeout(700);

// ---------- "How it works": a replay, nothing stored
await ev(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } })); // (the Pro step is due again, and a replay must not show it)
await T.frame(c).evaluate(() => document.getElementById('tour-btn').click()); await c.waitForTimeout(500);
k = await card(c);
T.log('"How it works" replays the tour from task 1', !!k && k.at === 'arrows', JSON.stringify(k));
T.log('…without touching what is stored', JSON.stringify(await ls('onb')) === JSON.stringify(onb));
await click(c, 'Skip the tour'); await c.waitForTimeout(400);
T.log('"Skip the tour": the card goes, Tabatha stays open', (await card(c)) === null && (await T.isOpen(c)));
T.log('…and a replay never shows the Pro step', !(await within(T.frame(c).evaluate(() => !!document.querySelector('#dialog.prostep')))) && (await ls('promo')).stepShown === false);
T.log('…and a replay\'s skip stores nothing either', JSON.stringify(await ls('onb')) === JSON.stringify(onb));
await closeIt(c);

// ---------- Skip on a first run: done for good, Tabatha stays open
await ev(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: false, step: 'type' } })));
await T.tap(c); await c.waitForTimeout(700);
k = await card(c);
T.log('a first run picked up at task 2', !!k && k.at === 'type', JSON.stringify(k));
await click(c, 'Skip the tour'); await c.waitForTimeout(400);
onb = await ls('onb');
T.log('"Skip the tour" on a first run: done for good, Tabatha stays open, and the Pro step follows (t-prostep)', onb.tour === true && onb.step === '' && (await T.isOpen(c)) && !!(await within(T.frame(c).evaluate(() => !!document.querySelector('#dialog.prostep')))), JSON.stringify(onb));
await c.keyboard.press('Escape'); await c.waitForTimeout(400);
await closeIt(c);

// ---------- Nothing to jump to (one tab): the double tap plays in Tabatha instead
await ev(async () => {
  const keep = (await chrome.tabs.query({ title: 'gamma page' }))[0];
  for (const x of await chrome.tabs.query({})) if (x.id !== keep.id && x.windowId !== keep.windowId) await chrome.windows.remove(x.windowId).catch(() => {});
  for (const x of await chrome.tabs.query({ windowId: keep.windowId })) if (x.id !== keep.id) await chrome.tabs.remove(x.id).catch(() => {});
  const o = (await chrome.storage.local.get('onb')).onb;
  await chrome.storage.local.set({ onb: { ...o, tour: false, step: 'tap' } });
});
await c.bringToFront(); await c.waitForTimeout(500);
await T.tap(c); await c.waitForTimeout(700);
k = await card(c);
T.log('one tab left: task 5 is played in Tabatha (keycaps Alt + Q Q)', !!k && k.at === 'tap' && k.keys.length === 3, JSON.stringify(k));
await doubleTap(c);
ke = null;
for (let i = 0; i < 20 && !(ke && ke.at === 'end'); i++) { await c.waitForTimeout(150); ke = (await T.isOpen(c)) && T.frame(c) ? await card(c) : null; }
T.log('…the double tap plays in place: the last card, on the same tab', !!ke && ke.at === 'end', JSON.stringify(ke));
T.log('…and the tour is done', (await ls('onb')).tour === true);
await T.close();
