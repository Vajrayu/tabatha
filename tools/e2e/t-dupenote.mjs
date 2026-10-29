// 1.3.7 part C: the duplicate note. A tab commits a page another open tab already shows (#fragment ignored): a note in the
// page's corner offers "Go to it" / "Keep both"; 6 s, hover pauses. Not for Tabatha's own opens, not twice per tab, a
// background tab gets it when first shown, and only if the other copy is still there.
// The note lives in a closed shadow root, so the test reads what the worker injected (storage.session `dupeLast`) and
// drives the buttons with the keyboard (Tab to focus, Enter to press).
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha']);
await T.skipFirstRun();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Chrome is "not just started" for this test (the note stays quiet in the first minute, while Chrome restores tabs).
await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 10 * 60 * 1000 }));
const tabs = () => T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => ({ id: x.id, url: x.url || '', active: x.active, windowId: x.windowId })));
const last = () => T.sw.evaluate(async () => (await chrome.storage.session.get('dupeLast')).dupeLast || null);
const clearLast = () => T.sw.evaluate(() => chrome.storage.session.remove('dupeLast'));
const hasNote = (p) => p.evaluate(() => !!window.__tabathaDupe).catch(() => false); // isolated world: not visible to the page, so use the DOM
const hostBox = async (p) => { const h = await p.$('div[style*="2147483646"]'); return h ? h.boundingBox() : null; };
const open = async (name, extra = {}) => {
  const url = T.url(name) + (extra.hash || '');
  return T.sw.evaluate(async ([u, active, win]) => { const t = await chrome.tabs.create({ url: u, active, ...(win ? { windowId: win } : {}) }); return t.id; }, [url, extra.active !== false, extra.windowId || null]);
};
const pageOf = (id) => T.sw.evaluate(async (id) => (await chrome.tabs.get(id)).url, id).then(() => null);
const findPage = async (id) => { for (const p of T.ctx.pages()) { try { const u = await p.url(); const tid = await T.sw.evaluate(async (u) => (await chrome.tabs.query({ url: u + '*' }))[0]?.id, u); if (tid === id) return p; } catch {} } return null; };
const hosts = (p) => p.$$('div[style*="2147483646"]').then((x) => x.length);
const nowPage = async () => { const pages = T.ctx.pages().filter((p) => !p.isClosed()); return pages[pages.length - 1]; };

// ---- 1. a dup opened by the user, active: the note, in this window
const hosts0 = await hosts(a);
let id2 = await open('alpha');
await sleep(1500);
let n = await last();
let p2 = await nowPage();
T.log('a second copy of a page: the note shows on the new tab', !!n && n.tab === id2 && (await p2.$('div[style*="2147483646"]')) !== null, JSON.stringify(n));
T.log('…text: "Already open in another tab" / "This page is open in this window too."', !!n && n.title === 'Already open in another tab' && n.body === 'This page is open in this window too.' && n.go === 'Go to it' && n.keep === 'Keep both');
T.log('…not on the first tab', (await hosts(a)) === hosts0);
const box = await hostBox(p2);
T.log('…in the page\'s bottom-right corner', !!box && box.x + box.width > 1200 && box.y + box.height > 700, JSON.stringify(box));

// ---- 2. Go to it: the other tab, this one closes
await p2.bringToFront(); await p2.keyboard.press('Tab'); await p2.keyboard.press('Enter'); await sleep(900);
let ts = await tabs();
T.log('"Go to it" switches to the first tab and closes the new one', !ts.some((x) => x.id === id2) && ts.find((x) => x.url.includes('alpha')).active, JSON.stringify(ts.map((x) => [x.id, x.active])));

// ---- 3. Keep both
await clearLast();
id2 = await open('alpha'); await sleep(1500); p2 = await nowPage();
await p2.bringToFront(); await p2.keyboard.press('Tab'); await p2.keyboard.press('Tab'); await p2.keyboard.press('Enter'); await sleep(500);
ts = await tabs();
T.log('"Keep both" closes the note and keeps both tabs', ts.some((x) => x.id === id2) && ts.filter((x) => x.url.includes('alpha')).length === 2 && (await p2.$('div[style*="2147483646"]')) === null);
// not twice for the same tab
await clearLast(); await p2.reload(); await sleep(1500);
T.log('the same tab is not asked twice (a reload shows nothing)', (await last()) === null);
await T.sw.evaluate((id) => chrome.tabs.remove(id), id2); await sleep(300);

// ---- 4. #fragment ignored
await clearLast();
id2 = await open('alpha', { hash: '#section' }); await sleep(1500); n = await last();
T.log('a page that differs only by #fragment still counts', !!n && n.tab === id2, JSON.stringify(n));
p2 = await nowPage();
// ---- 5. 6 s, and hover pauses it
await sleep(3500);
T.log('the note is still there after about 5 s', await p2.$('div[style*="2147483646"]') !== null);
await sleep(3500);
T.log('…and gone after 6 s', (await p2.$('div[style*="2147483646"]')) === null);
await T.sw.evaluate((id) => chrome.tabs.remove(id), id2); await sleep(300);
await clearLast();
id2 = await open('alpha'); await sleep(1400); p2 = await nowPage(); await p2.bringToFront();
const b2 = await hostBox(p2); await p2.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
await sleep(8000);
T.log('hovering the note pauses its 6 s timer', await p2.$('div[style*="2147483646"]') !== null);
await p2.mouse.move(5, 5); await sleep(7500);
T.log('…and it leaves once the mouse moves away', (await p2.$('div[style*="2147483646"]')) === null);
await T.sw.evaluate((id) => chrome.tabs.remove(id), id2); await sleep(300);

// ---- 6. another window: "Window 2"
await clearLast();
const w2 = await T.sw.evaluate(async (u) => { const w = await chrome.windows.create({ url: u, focused: true }); return { id: w.id, tab: w.tabs[0].id }; }, T.url('alpha'));
await sleep(1800); n = await last();
T.log('a copy in a new window says "Window 2" for the first window', !!n && n.tab === w2.tab && n.body === 'This page is open in Window 2 too.', JSON.stringify(n));
await T.sw.evaluate((id) => chrome.windows.remove(id), w2.id); await sleep(500);
await a.bringToFront();

// ---- 7. Tabatha's own opens: nothing
await clearLast();
await T.tap(a);
await a.keyboard.type(T.url('beta').replace('http://', '')); await sleep(300);
// beta is not open: this is an address; open it and make it a dup: first open beta by the user, then open it again from Tabatha.
await a.keyboard.press('Escape'); await sleep(300); if (await T.isOpen(a)) await a.keyboard.press('Escape');
await sleep(300);
const idB = await open('beta'); await sleep(1500); await clearLast();
const pB = await nowPage(); await pB.bringToFront();
await T.tap(pB);
await T.frame(pB).evaluate((u) => { const i = document.getElementById('search'); i.focus(); i.value = u; i.dispatchEvent(new Event('input', { bubbles: true })); }, T.url('beta'));
await sleep(400);
await pB.keyboard.press('Shift+Enter'); await sleep(1800);
const betas = (await tabs()).filter((x) => x.url.includes('beta'));
T.log('a page Tabatha opens itself (Open <address>) is not met with the note', betas.length === 2 && (await last()) === null, `copies: ${betas.length}, note: ${JSON.stringify(await last())}`);
for (const x of betas) await T.sw.evaluate((id) => chrome.tabs.remove(id), x.id);
await sleep(400);

// ---- 8. opened in the background: shown when first activated, if the other copy is still there
await T.sw.evaluate(() => chrome.storage.session.remove('ownOpen')); // (the 10 s quiet after Tabatha opened a page)
await a.bringToFront(); await clearLast();
const idBg = await open('alpha', { active: false }); await sleep(1800);
T.log('a copy opened in the background shows nothing yet', (await last()) === null);
await T.sw.evaluate((id) => chrome.tabs.update(id, { active: true }), idBg); await sleep(1500);
n = await last();
T.log('…and the note shows when it is first activated', !!n && n.tab === idBg, JSON.stringify(n));
await T.sw.evaluate((id) => chrome.tabs.remove(id), idBg); await sleep(300);

// ---- 9. the other copy is gone by then: nothing
await clearLast();
const first = (await tabs()).find((x) => x.url.includes('alpha')).id;
const idBg2 = await open('alpha', { active: false }); await sleep(1800);
await T.sw.evaluate((id) => chrome.tabs.remove(id), first); await sleep(400);
await T.sw.evaluate((id) => chrome.tabs.update(id, { active: true }), idBg2); await sleep(1500);
T.log('if the other copy was closed meanwhile, nothing is shown', (await last()) === null);

// ---- 1.3.8: "Don't show again" turns the note off (Settings → "Note when a page is already open…" turns it back on)
await clearLast();
let idN = await open('alpha'); await sleep(1500); let pN = await nowPage();
T.log('the note has a third button, "Don’t show again"', ((await last()) || {}).never === 'Don’t show again', JSON.stringify(await last()));
await pN.bringToFront(); await pN.keyboard.press('Tab'); await pN.keyboard.press('Tab'); await pN.keyboard.press('Tab'); await pN.keyboard.press('Enter'); await sleep(500);
const prefsNow = () => T.sw.evaluate(async () => (await chrome.storage.local.get('prefs')).prefs || {});
T.log('…pressing it closes the note, keeps the tab and switches the note off', (await prefsNow()).dupeNote === false && (await tabs()).some((x) => x.id === idN) && (await pN.$('div[style*="2147483646"]')) === null, JSON.stringify(await prefsNow()));
await clearLast();
idN = await open('alpha'); await sleep(1500);
T.log('…the next duplicate gets no note', (await last()) === null);
await T.sw.evaluate(async () => { const o = (await chrome.storage.local.get('prefs')).prefs || {}; await chrome.storage.local.set({ prefs: { ...o, dupeNote: true } }); });
await clearLast();
idN = await open('alpha'); await sleep(1500);
T.log('…switched back on (as Settings does), the note comes again', !!(await last()));
await T.close();
