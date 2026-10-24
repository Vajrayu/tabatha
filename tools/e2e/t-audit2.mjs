// 24 Oct audit (1.3.7): actions that must happen once however often they are asked for.
// - Enter twice, fast, on a web address in the search box opens one tab, not two.
// - Enter twice, fast, on a recently closed page (from Tabatha's own log) reopens it once.
// - Two requests to bring back the same closed window (two clicks, two switchers) open one window.
// - Closing many tabs at once writes the closed-tab log once (it used to read and write the whole log per tab), and
//   every tab is in it.
// - The duplicate note's memory of where each note pointed can't outgrow the list of notes shown.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [a] = await T.open(['alpha', 'beta']);
await T.skipFirstRun();
const count = (part) => T.sw.evaluate(async (p) => (await chrome.tabs.query({})).filter((x) => (x.url || x.pendingUrl || '').includes(p)).length, part);

// 1. A web address, Enter Enter.
await T.tap(a);
let f = T.frame(a);
const addr = `localhost:${T.port}/t9.html`;
await f.fill('#search', addr); await a.waitForTimeout(300);
await a.keyboard.press('Enter'); await a.keyboard.press('Enter');
await sleep(1500);
T.log('Enter twice on an address opens one tab', (await count('/t9.html')) === 1, String(await count('/t9.html')));
// …and a held Enter (key repeats ~30 ms apart, as a fast keyboard sends them) while the first is still opening.
await a.bringToFront();
await T.tap(a);
f = T.frame(a);
await f.fill('#search', `localhost:${T.port}/t5.html`); await a.waitForTimeout(300);
await Promise.race([f.evaluate(() => {
  const press = (repeat) => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat, bubbles: true }));
  press(false); setTimeout(() => press(true), 25); setTimeout(() => press(true), 50);
}).catch(() => {}), sleep(500)]);
await sleep(1500);
T.log('a held Enter on an address opens one tab', (await count('/t5.html')) === 1, String(await count('/t5.html')));

// 2. A page from Tabatha's own closed-tab log (not Chrome's list), Enter Enter.
await T.sw.evaluate(async (u) => {
  const log = (await chrome.storage.local.get('closedlog')).closedlog || [];
  await chrome.storage.local.set({ closedlog: [{ url: u, title: 'Zebra closed page', favIconUrl: '', closedAt: Date.now() - 60000 }, ...log] });
}, T.url('t8'));
await a.bringToFront();
await T.tap(a);
f = T.frame(a);
await f.fill('#search', 'zebra'); await a.waitForTimeout(400);
const hasIt = await f.evaluate(() => document.body.textContent.includes('Zebra closed page'));
await a.keyboard.press('Enter'); await a.keyboard.press('Enter');
await sleep(1500);
T.log('the log entry is listed', hasIt);
T.log('Enter twice on a closed page reopens it once', (await count('/t8.html')) === 1, String(await count('/t8.html')));

// 3. The same closed window asked for twice at once.
const win = { wid: 4242, b: 1, t: Date.now() - 5000, k: 2, tabs: [{ u: T.url('t7'), ti: 't7' }, { u: T.url('t6'), ti: 't6' }], active: 0, closedAt: Date.now() - 4000 };
await T.sw.evaluate(async (w) => { self.__disc = []; chrome.tabs.discard = async (id) => { self.__disc.push(id); return chrome.tabs.get(id); }; await chrome.storage.local.set({ closedwins: [w] }); }, win);
const pg = T.ctx.pages().find((p) => !p.isClosed() && p.url().includes('alpha')) || a;
await pg.bringToFront();
await T.tap(pg);
f = T.frame(pg);
const before = await T.sw.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['normal'] })).length);
const rs = await f.evaluate(() => {
  const ask = () => chrome.runtime.sendMessage({ type: 'tabatha:restore', wins: [{ key: '1:4242' }] });
  return Promise.all([ask(), ask()]);
}).catch((e) => String(e));
await sleep(2500);
const after = await T.sw.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['normal'] })).length);
T.log('two asks for one closed window open it once', after - before === 1, `windows +${after - before}, t7 tabs ${await count('/t7.html')}, answers ${JSON.stringify(rs)}`);
T.log('the window left the closed list', ((await T.sw.evaluate(() => chrome.storage.local.get('closedwins').then((o) => o.closedwins || []))).length === 0));

// 4. Close 30 tabs at once.
const ids = await T.sw.evaluate(async (u) => { const out = []; for (let i = 0; i < 30; i++) out.push((await chrome.tabs.create({ url: u + '?bulk' + i, active: false })).id); return out; }, T.url('beta'));
await sleep(2500);
const bulk = await T.sw.evaluate(async (ids) => {
  let writes = 0; const set = chrome.storage.local.set.bind(chrome.storage.local);
  chrome.storage.local.set = (o) => { if (o && o.closedlog) writes++; return set(o); };
  await chrome.tabs.remove(ids);
  await new Promise((r) => setTimeout(r, 1500));
  chrome.storage.local.set = set;
  const log = (await chrome.storage.local.get('closedlog')).closedlog || [];
  return { writes, logged: log.filter((e) => e.url.includes('?bulk')).length };
}, ids);
T.log('closing 30 tabs at once: all 30 in the closed-tab log', bulk.logged === 30, JSON.stringify(bulk));
T.log('…written in one go, not once a tab', bulk.writes >= 1 && bulk.writes <= 2, JSON.stringify(bulk));

// 5. The duplicate note's records stay bounded.
const own = await T.ctx.newPage();
await own.goto(T.sw.url().replace('background.js', 'sweep.html'));
const dn = await own.evaluate(async () => {
  const st = await import(chrome.runtime.getURL('lib/store.js'));
  const ids = Array.from({ length: 1500 }, (_, i) => i + 1);
  const d = await st.updateDupes(() => ({ shown: ids, pending: [], target: Object.fromEntries(ids.map((i) => [i, i + 5000])) }));
  return { shown: d.shown.length, target: Object.keys(d.target).length, stray: Object.keys(d.target).filter((k) => !d.shown.includes(+k)).length };
});
T.log('the duplicate note keeps at most 1000 records, each for a note it remembers', dn.shown === 1000 && dn.target === 1000 && dn.stray === 0, JSON.stringify(dn));
await T.close();
