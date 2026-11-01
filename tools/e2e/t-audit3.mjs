// Audit, 1 Nov (1.3.9), each check fails on the code before it:
// 1. Deleting page text happens in the worker. The switcher drawn over a page may get IndexedDB partitioned by that page
//    (the reason trails and page search are read through the worker); its own deletes then emptied only that copy, so
//    "Forget all page text", the switch turned off and a site added in Settings → Sites left the real text in place, and
//    the "N pages kept" count read the copy. Simulated here by pointing the frame's indexedDB at other databases.
// 3. Usage reports: Alt+Q no longer gathers the report (every tab, every window, settings) on each press that wakes the
//    worker: nothing unless sharing is on and a week has ended, and at most once an hour, remembered in storage.session
//    (an in-memory time let every worker restart try again).
// 5. A page that rewrites its address as it is used (a map as you pan) is one trail step, not one per change; another
//    page is still a new step.
// 4. A workspace asked to open twice at once (a double click) opens one window, and the second ask focuses it.
// 2. The trails map: an answer for a range the user has already left is dropped (a slow "Today" no longer overwrites
//    "7 days"); "Close its tabs" closes only the tabs it counted (a tab that moved on to a page outside the trail stays);
//    at most 600 pages are drawn, newest trails first, with a line saying so.
import { launch, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const partition = (frame) => frame.evaluate(() => {
  const real = window.indexedDB;
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open: (n, v) => real.open('partitioned-' + n, v), deleteDatabase: (n) => real.deleteDatabase('partitioned-' + n), cmp: (a, b) => real.cmp(a, b) } });
});

{ // 1. page text
  const T = await launch(EXT);
  const [a] = await T.open(['alpha']); await T.skipFirstRun();
  const own = await T.ctx.newPage();
  await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const pt = (fn, arg) => own.evaluate(async ([fn, arg]) => { const m = await import(chrome.runtime.getURL('lib/pagetext.js')); return m[fn](...(arg || [])); }, [fn, arg]);
  const seed = async () => { await pt('savePage', ['https://docs.example.com/a', 'Docs A', 'zanzibar words '.repeat(10)]); await pt('savePage', ['https://news.example.org/b', 'News B', 'other words '.repeat(10)]); };
  const f = () => T.frame(a);
  const settings = async () => {
    if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300); }
    await T.tap(a); await sleep(500); await partition(f());
    await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(700);
  };
  await T.sw.evaluate(() => chrome.storage.local.set({ prefs: { pageText: true } }));
  await seed();
  await settings();
  const note1 = await f().evaluate(() => document.getElementById('set-pages').closest('label').dataset.note || '');
  T.log('the "pages kept" count comes from the worker (2), not the frame\'s copy', /2 pages/.test(note1), note1);
  await f().evaluate(() => { document.querySelector('.ptforget').click(); document.querySelector('.ptforget').click(); }); await sleep(800);
  T.log('"Forget all page text" deletes the worker\'s text', (await pt('countPages')) === 0, String(await pt('countPages')));

  await seed();
  await settings();
  await f().evaluate(() => document.getElementById('set-pages').click()); await sleep(800);
  T.log('turning "Search inside pages" off deletes the worker\'s text', (await pt('countPages')) === 0, String(await pt('countPages')));

  await T.sw.evaluate(() => chrome.storage.local.set({ prefs: { pageText: true } }));
  await seed();
  await settings();
  await f().evaluate(() => document.getElementById('set-sites').click()); await sleep(400);
  await f().evaluate(() => { const i = document.querySelector('.sitein'); i.value = 'example.com'; document.querySelector('.siteadd .pixbtn').click(); }); await sleep(800);
  const left = await own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/pagetext.js')); return (await m.searchPages('words')).map((x) => x.u); });
  T.log('adding a site in Settings → Sites deletes that site\'s text, and only its', left.length === 1 && left[0] === 'https://news.example.org/b', JSON.stringify(left));

  // the worker follows the settings by itself, whoever changes them
  await seed();
  await T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => chrome.storage.local.set({ prefs: { ...o.prefs, pageSkip: ['example.org'] } })));
  await sleep(600);
  const left2 = await own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/pagetext.js')); return (await m.searchPages('words')).map((x) => x.u); });
  T.log('…a site added to the list any other way loses its text too', left2.length === 1 && left2[0] === 'https://docs.example.com/a', JSON.stringify(left2));
  await T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => chrome.storage.local.set({ prefs: { ...o.prefs, pageText: false } })));
  await sleep(600);
  T.log('…and the switch turned off any other way deletes it all', (await pt('countPages')) === 0, String(await pt('countPages')));

  // 4. a workspace opened twice at once
  await T.sw.evaluate(() => { chrome.tabs.discard = async (id) => chrome.tabs.get(id); }); // (a real discard kills Playwright's page)
  await T.sw.evaluate((u) => chrome.storage.local.set({ spaces: [{ id: 'sdbl', name: 'Double', wid: 999999, b: 1, t: Date.now(), k: 1, tabs: [{ u, ti: 'gamma' }], active: 0 }] }), T.url('gamma'));
  const before = await T.sw.evaluate(() => chrome.windows.getAll().then((w) => w.length));
  if (!(await T.isOpen(a))) { await T.tap(a); await sleep(500); }
  const answers = await f().evaluate(() => Promise.all([chrome.runtime.sendMessage({ type: 'tabatha:space-open', id: 'sdbl' }), chrome.runtime.sendMessage({ type: 'tabatha:space-open', id: 'sdbl' })]));
  await sleep(1500);
  const after = await T.sw.evaluate(() => chrome.windows.getAll().then((w) => w.length));
  T.log('a workspace asked to open twice at once opens one window; the second ask focuses it', after === before + 1 && answers[1] && answers[1].focused === true, JSON.stringify({ before, after, answers }));

  // 3. usage reports from Alt+Q
  await T.sw.evaluate(() => { self.__sent = 0; globalThis.fetch = async () => { self.__sent++; return { ok: true }; }; });
  const press = async () => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); } await T.tap(a); await sleep(2600); };
  await T.sw.evaluate(() => chrome.storage.session.remove('usageTry'));
  await press();
  const off = await T.sw.evaluate(async () => ({ sent: self.__sent, tried: (await chrome.storage.session.get('usageTry')).usageTry || 0 }));
  T.log('usage sharing off: Alt+Q sends nothing and doesn\'t even look', off.sent === 0 && off.tried === 0, JSON.stringify(off));
  await T.sw.evaluate(() => chrome.storage.local.set({ usage: { on: true, asked: true, id: 'a'.repeat(32), week: '2026-W40', c: { opens: 3 } } }));
  await press(); await press();
  const on = await T.sw.evaluate(async () => ({ sent: self.__sent, tried: (await chrome.storage.session.get('usageTry')).usageTry || 0, pend: (await chrome.storage.local.get('usage')).usage.pend }));
  T.log('on, a week ended: sent once over two presses; the hour is kept in storage.session (a worker restart doesn\'t reset it)', on.sent === 1 && on.tried > 0 && !on.pend, JSON.stringify(on));
  await T.close();
}

{ // 2. the trails map (Pro)
  const K = await testKey();
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-audit3'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  await sleep(5500); // (the worker checks for Pro at most every 5 s)
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  const own = await T.ctx.newPage();
  await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const put = (steps) => own.evaluate((steps) => new Promise((res, rej) => {
    const r = indexedDB.open('tabatha-trails', 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore('steps', { keyPath: 'id', autoIncrement: true }); s.createIndex('tid', 'tid'); s.createIndex('t', 't'); };
    r.onsuccess = () => { const tx = r.result.transaction('steps', 'readwrite'); for (const s of steps) tx.objectStore('steps').add(s); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
  }), steps);
  const now = Date.now(), day = 86400e3;
  const trail = (tid, t, n, host = 'old.example.com') => Array.from({ length: n }, (_, i) => ({ tid, i, u: `https://${host}/p${i}`, ti: `${tid} page ${i}`, t: t + i * 1000 }));
  await put([...trail('1:900', now - 3 * day, 2), ...trail('1:901', now - 60e3, 2, 'today.example.com')]);
  const f = () => T.frame(a);
  const openMap = async (slowToday) => {
    if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300); }
    await a.bringToFront(); await T.tap(a); await sleep(600);
    if (slowToday) await f().evaluate(() => { // the worker's answer for "Today" comes late
      const orig = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (m, ...r) => (m && m.type === 'tabatha:trails' && m.since > Date.now() - 86400e3 ? new Promise((res) => setTimeout(() => res(orig(m, ...r)), 1500)) : orig(m, ...r));
    });
    await f().evaluate(() => document.getElementById('map-btn').click()); await sleep(200);
  };
  const pick = (label) => f().evaluate((label) => [...document.querySelectorAll('#map .msub button')].find((x) => x.textContent === label).click(), label);
  await openMap(true);
  await pick('7 days'); await sleep(2500);
  const st = await f().evaluate(() => ({ stats: document.querySelector('#map .mapstats').textContent, pressed: [...document.querySelectorAll('#map .msub button[aria-pressed="true"]')].map((x) => x.textContent) }));
  T.log('a slow "Today" answer no longer replaces "7 days" (2 trails shown, the button says 7 days)', /^2 trails/.test(st.stats) && st.pressed.includes('7 days'), JSON.stringify(st));

  // "Close its tabs": b goes beta → t1 and opens gamma (a branch), then moves to a page outside any trail
  await b.bringToFront(); await b.goto(T.url('t1')); await sleep(800);
  await b.evaluate((u) => window.open(u), T.url('gamma')); await sleep(1200);
  await b.goto('about:blank'); await sleep(600);
  await openMap(false);
  await pick('List'); await sleep(800);
  const head = await f().evaluate(() => { const s = [...document.querySelectorAll('#map .mtrail')].find((x) => x.querySelector('.mthead b').textContent === 'beta page'); return s ? s.querySelector('.mthead').textContent : [...document.querySelectorAll('#map .mthead')].map((x) => x.textContent).join(' | '); });
  await f().evaluate(() => { const s = [...document.querySelectorAll('#map .mtrail')].find((x) => x.querySelector('.mthead b').textContent === 'beta page'); const c = [...s.querySelectorAll('.mtact')].find((x) => /Close/.test(x.textContent)); c.click(); c.click(); });
  await sleep(1000);
  const urls = await T.sw.evaluate(() => chrome.tabs.query({}).then((x) => x.map((y) => y.url.split('/').pop())));
  T.log('"Close its tabs" closes the tab it counted (gamma) and not the one that moved to a page outside the trail', !!head && /1 open/.test(head) && !urls.includes('gamma.html') && urls.includes('about:blank'), JSON.stringify({ head, urls }));

  // 5. a page rewriting its address
  const tabSteps = (file) => own.evaluate((file) => new Promise((res) => { const r = indexedDB.open('tabatha-trails', 1); r.onsuccess = () => { const q = r.result.transaction('steps').objectStore('steps').getAll(); q.onsuccess = () => { const all = q.result; const mine = all.find((x) => x.u.includes(file)); res(mine ? all.filter((x) => x.tid === mine.tid).map((x) => x.u.split('/').pop()) : []); }; }; }), file);
  const c = await T.ctx.newPage(); await c.goto(T.url('t2')); await sleep(800);
  await c.evaluate(async () => { for (let i = 0; i < 120; i++) { history.replaceState(null, '', '?at=' + i); await new Promise((r) => setTimeout(r, 15)); } });
  await sleep(1500);
  await c.goto(T.url('t1')); await sleep(1000);
  const cs = await tabSteps('t2.html');
  T.log('120 address changes on one page are one step; going to another page is the next', cs.length === 2 && cs[0] === 't2.html?at=119' && cs[1] === 't1.html', JSON.stringify(cs));

  // at most 600 pages drawn
  const many = [];
  for (let k = 0; k < 70; k++) many.push(...trail('1:' + (2000 + k), now - 3600e3 + k * 20e3, 10, `s${k}.example.com`));
  await put(many);
  await openMap(false);
  await pick('Graph'); await sleep(1500);
  const g = await f().evaluate(() => ({ cards: document.querySelectorAll('#map .mstage .mcard.node').length, more: document.querySelector('#map .mmore')?.textContent || '', stats: document.querySelector('#map .mapstats').textContent }));
  T.log('70 trails of 10 pages: at most 600 drawn, newest first, with a line saying how many of how many', g.cards <= 600 && g.cards >= 550 && /^Showing the \d+ most recent trails of 7\d\./.test(g.more), JSON.stringify(g));
  await T.close();
}
