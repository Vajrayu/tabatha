// 1.3.7 part A: search the web from the search box. A strip slides out from behind the box ("Search the web for ..." or
// "Open ..." for an address); yellow + Enter when nothing else matches, Shift+Enter or a click otherwise. Runs
// chrome.search.query (stubbed here, to read its arguments; the stub refuses what Chrome refuses: disposition and tabId
// together) or tabs.create for an address; a New Tab/blank page is reused. One color, yellow, matches or not. The last
// part runs the real chrome.search.query.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const [a, b] = await T.open(['alpha', 'beta']);
await T.skipFirstRun();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = () => T.frame(a);
const tabs = () => T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => ({ id: x.id, url: x.url || x.pendingUrl || '', index: x.index, active: x.active })));
// (1.3.8: the worker runs the search, so the stub goes there; `unstub` puts Chrome's own call back)
const unstub = () => T.sw.evaluate(() => { if (self.__realQuery) chrome.search.query = self.__realQuery; });
const stub = (fr) => fr.evaluate(() => { self.__realQuery = self.__realQuery || chrome.search.query; chrome.search.query = async (o) => { if ('disposition' in o && 'tabId' in o) throw new Error("Cannot set both 'disposition' and 'tabId'."); const k = (await chrome.storage.session.get('webq')).webq || []; k.push(o); await chrome.storage.session.set({ webq: k }); }; });
const qlog = () => T.sw.evaluate(async () => (await chrome.storage.session.get('webq')).webq || []);
const qclear = () => T.sw.evaluate(() => chrome.storage.session.remove('webq'));
const strip = (fr) => fr.evaluate(() => { const s = document.getElementById('webstrip'); return s.hidden ? null : { text: document.getElementById('webstrip-text').textContent, key: document.getElementById('webstrip-key').textContent, sel: s.classList.contains('sel'), bg: getComputedStyle(s).backgroundColor }; });

// ---- the address rule, on its own
const own = await T.ctx.newPage();
await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
const rule = await own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/websearch.js'));
  const q = ['https://a.com/x', 'example.com', 'sub.example.co.uk/path?x=1', 'localhost', 'localhost:3000/app', 'design', 'two words.com', 'a.b', 'file:///tmp/x.html', 'javascript:alert(1)', 'v1.2', 'nope.c', '  github.com  '];
  return q.map((x) => [x, m.looksLikeAddress(x), m.addressUrl(x)]); });
const want = { 'https://a.com/x': 'https://a.com/x', 'example.com': 'https://example.com', 'sub.example.co.uk/path?x=1': 'https://sub.example.co.uk/path?x=1', 'localhost': 'http://localhost', 'localhost:3000/app': 'http://localhost:3000/app', 'design': '', 'two words.com': '', 'a.b': '', 'file:///tmp/x.html': 'file:///tmp/x.html', 'javascript:alert(1)': '', 'v1.2': '', 'nope.c': '', '  github.com  ': 'https://github.com' };
T.log('what counts as an address (13 cases, incl. "javascript:" and "v1.2" which are searches)', rule.every(([x, , u]) => u === want[x]), JSON.stringify(rule.filter(([x, , u]) => u !== want[x])));
await own.close();

// ---- nothing matches: yellow strip, Enter searches
await a.bringToFront();
await T.tap(a);
await stub(T.sw);
await a.keyboard.type('zebra crossing'); await sleep(300);
let s = await strip(f());
T.log('text with no match: the strip says "Search the web for “…”"', !!s && s.text === 'Search the web for “zebra crossing”', JSON.stringify(s));
T.log('…it is yellow and shows Shift+Enter (one key to learn; Enter works too)', !!s && s.sel && s.key === 'Shift+Enter' && s.bg === 'rgb(255, 209, 102)', JSON.stringify(s));
const behind = await f().evaluate(() => { const st = document.getElementById('webstrip').getBoundingClientRect(), se = document.querySelector('.search').getBoundingClientRect(); const bg = getComputedStyle(document.querySelector('.search')).backgroundColor; return { overlap: st.top < se.bottom, z: getComputedStyle(document.getElementById('webstrip')).zIndex, bg }; });
T.log('…and it sits behind the search box, which has a solid background', behind.overlap && behind.z === '-1' && /^rgb\(/.test(behind.bg), JSON.stringify(behind));
await f().evaluate(() => document.getElementById('search').focus()); await sleep(100);
const bgFocus = await f().evaluate(() => getComputedStyle(document.querySelector('.search')).backgroundColor);
T.log('…also while the box has focus (solid in every state)', /^rgb\(/.test(bgFocus), bgFocus);
const n0 = (await tabs()).length;
await a.keyboard.press('Enter'); await sleep(900);
const calls = await qlog(); const after = await tabs(); const newTab = after.find((x) => x.url === 'about:blank');
T.log('Enter opens a new tab and runs chrome.search.query { text, tabId of that tab } (no disposition: Chrome refuses both)',
  after.length === n0 + 1 && !!newTab && calls.length === 1 && calls[0].text === 'zebra crossing' && !('disposition' in calls[0]) && calls[0].tabId === newTab.id, JSON.stringify(calls));
await sleep(200);
T.log('…the switcher closed (and the new tab is where the user is)', !(await T.isOpen(a)) && !!newTab && newTab.active);
// the stub lived in the frame that closed: check the arguments with a second run that records them in the worker
// (see below), here we only check the effect.

// ---- a click on the strip runs it too
await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url.includes('alpha')); await chrome.tabs.update(t.id, { active: true }); });
await a.bringToFront(); await sleep(300); await qclear();
await T.tap(a); await stub(T.sw);
await a.keyboard.type('quiet cafes'); await sleep(250);
await f().evaluate(() => document.getElementById('webstrip').click()); await sleep(700);
T.log('a click on the strip runs the search and closes the switcher', !(await T.isOpen(a)) && (await qlog()).length === 1 && (await qlog())[0].text === 'quiet cafes');

// ---- with matches: Shift+Enter, Enter opens the card
await a.bringToFront(); await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url.includes('alpha')); await chrome.tabs.update(t.id, { active: true }); });
await a.bringToFront(); await sleep(300);
await T.tap(a); await stub(T.sw);
await a.keyboard.type('beta'); await sleep(300);
s = await strip(f());
T.log('with matches the strip shows Shift+Enter, in the same yellow', !!s && !s.sel && s.key === 'Shift+Enter' && s.text === 'Search the web for “beta”' && s.bg === 'rgb(255, 209, 102)', JSON.stringify(s));
await qclear();
const nBefore = (await tabs()).length;
await a.keyboard.press('Shift+Enter'); await sleep(900);
const t2 = await tabs();
T.log('Shift+Enter searches although a tab matches (a new tab, a search call, no switch to "beta")', t2.length === nBefore + 1 && (await qlog()).length === 1, `${nBefore}→${t2.length}`);

// ---- an address opens a tab (no search call)
await a.bringToFront(); await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url.includes('alpha')); await chrome.tabs.update(t.id, { active: true }); });
await a.bringToFront(); await sleep(300);
await qclear(); await T.tap(a); await stub(T.sw);
await a.keyboard.type('example.com/docs'); await sleep(300);
s = await strip(f());
T.log('an address: the strip says "Open example.com/docs"', !!s && s.text === 'Open example.com/docs' && s.sel, JSON.stringify(s));
const nb = await tabs(); const alphaIdx = nb.find((x) => x.url.includes('alpha')).index;
await a.keyboard.press('Enter'); await sleep(900);
const na = await tabs();
const opened = na.find((x) => /example\.com\/docs/.test(x.url));
T.log('Enter opens https://example.com/docs in a new tab next to the current one, without a search call', !!opened && opened.index === alphaIdx + 1 && (await qlog()).length === 0, JSON.stringify(opened));

// ---- an empty current tab is reused (a blank page; Tabatha opens as a window there)
const blank = await T.ctx.newPage(); await blank.goto('about:blank'); await blank.bringToFront(); await sleep(400);
const nBlank = (await tabs()).length;
// The harness can't press Alt+Q on about:blank (no content script there), so open Tabatha's window the way the worker does.
const extId = new URL(T.sw.url()).host;
const info = await T.sw.evaluate(async () => { const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return { src: x.id, win: x.windowId, url: x.url }; });
const token = crypto.randomUUID();
await T.sw.evaluate(([tok, i]) => chrome.storage.session.set({ launch: { token: tok, t: Date.now(), ctx: { src: i.src, win: i.win, dir: 1, state: 'normal', mode: 'window' } } }), [token, info]);
const popupP = T.ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null);
await T.sw.evaluate((u) => chrome.windows.create({ url: u, type: 'popup', width: 900, height: 600 }), `chrome-extension://${extId}/switcher.html?t=${token}`);
const popup = await popupP; if (popup) await popup.waitForTimeout(900);
T.log('the current tab is the blank page, Tabatha is up as a window', !!popup && /^about:blank|^$/.test(info.url || 'about:blank'), info.url);
if (popup) {
  await qclear(); await stub(T.sw);
  await popup.keyboard.type('quiet cafes'); await sleep(300);
  await popup.keyboard.press('Enter'); await sleep(800);
  const calls2 = await qlog(); const nNow = (await tabs()).length;
  const blankId = await T.sw.evaluate(async () => (await chrome.tabs.query({})).find((x) => x.url === 'about:blank')?.id);
  T.log('chrome.search.query gets { text, tabId } for the blank tab', calls2.length === 1 && calls2[0].text === 'quiet cafes' && !('disposition' in calls2[0]) && Number.isInteger(calls2[0].tabId), JSON.stringify(calls2));
  T.log('…and no extra tab is opened (the blank one is reused)', nNow === nBlank, `${nBlank}→${nNow}`);
  await popup.close().catch(() => {});
}

// ---- the real chrome.search.query (no stub): Shift+Enter really searches, and leaves no blank tab behind
// (1.3.7 before 25 Oct passed disposition and tabId together: Chrome refused, a blank tab stayed, nothing was searched).
await T.sw.evaluate(async () => { for (const x of await chrome.tabs.query({})) if (x.url === 'about:blank' || /google|example\.com/.test(x.url || x.pendingUrl || '')) await chrome.tabs.remove(x.id).catch(() => {}); });
await a.bringToFront(); await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url.includes('alpha')); await chrome.tabs.update(t.id, { active: true }); });
await a.bringToFront(); await sleep(300);
await unstub();
await T.tap(a);
await a.keyboard.type('beta'); await sleep(300);
const real0 = await tabs();
await a.keyboard.press('Shift+Enter'); await sleep(2500);
const real1 = await tabs();
const made = real1.filter((x) => !real0.some((y) => y.id === x.id));
T.log('real search: one new tab, and it left about:blank for the search engine', made.length === 1 && made[0].url !== 'about:blank' && made[0].url !== '', JSON.stringify(made));
await T.close();
