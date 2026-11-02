// 1.3.9: trails as a view of the switcher (lib/trailview.js; replaces the separate map, 1 Nov). "Tabs | Trails" in the
// toolbar, Tabs on every open. Trails are kept for everyone while Settings → "Keep trails" is on (7 days Free, 90 Pro).
// In the Trails view the tab-only tools (Starred, Filters, sort, Group, the metrics, Recently closed) step aside; each trail
// is a section, its pages in the order visited, the tabs it opened along the way inside it ("↳ new tab", a duplicate
// "⧉ COPY"); a single page is a trail too. Free: each trail's first and last page, the pages between kept back ("N more
// pages", Pro link), 30 days is Pro. Pro: every page; a search finds pages anywhere in any trail; × or Del removes a page
// the tab moved on from; the ⋯ menu opens the pages as tabs, saves a workspace, removes the trail. A slow answer for a
// range already left is dropped; at most ~600 pages are drawn. "Keep trails" off deletes them and records nothing.
import { launch, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stepsOf = (own) => own.evaluate(() => new Promise((res) => { const r = indexedDB.open('tabatha-trails', 1); r.onupgradeneeded = () => { const s = r.result.createObjectStore('steps', { keyPath: 'id', autoIncrement: true }); s.createIndex('tid', 'tid'); s.createIndex('t', 't'); }; r.onsuccess = () => { const q = r.result.transaction('steps').objectStore('steps').getAll(); q.onsuccess = () => { r.result.close(); res(q.result.map((s) => ({ tid: s.tid, i: s.i, u: s.u.split('/').pop(), from: s.otid ? s.oi : null }))); }; }; }));
const put = (own, steps) => own.evaluate((steps) => new Promise((res, rej) => {
  const r = indexedDB.open('tabatha-trails', 1);
  r.onupgradeneeded = () => { const s = r.result.createObjectStore('steps', { keyPath: 'id', autoIncrement: true }); s.createIndex('tid', 'tid'); s.createIndex('t', 't'); };
  r.onsuccess = () => { const tx = r.result.transaction('steps', 'readwrite'); for (const s of steps) tx.objectStore('steps').add(s); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
}), steps);
const sections = (f) => f.evaluate(() => [...document.querySelectorAll('#open-grid .gsec.trail')].map((s) => ({
  name: s.querySelector('.gname').textContent, n: s.querySelector('.ghead .n').textContent,
  cards: [...s.querySelectorAll('.card')].map((c) => c.querySelector('.title').textContent + (c.classList.contains('closed') ? ':gone' : ':open') + (c.querySelector('.trmark') ? ':' + c.querySelector('.trmark').textContent : '')),
  lock: s.querySelector('.trlock')?.textContent || '',
})));
const hiddenTools = (f) => f.evaluate(() => ['star-filter', 'filters-btn', 'sort', 'group-by', 'metrics-btn', 'closed-section'].filter((id) => { const e = document.getElementById(id); return e && getComputedStyle(e).display !== 'none' && !e.hidden; }));
const mode = (f, m) => f.evaluate((m) => document.querySelector(`#mode button[data-mode="${m}"]`).click(), m);

{ // Free
  const T = await launch(EXT);
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  await b.bringToFront(); await b.goto(T.url('t1')); await sleep(700); await b.goto(T.url('t2')); await sleep(900);
  const st = await stepsOf(own);
  T.log('Free: trails are kept (beta > t1 > t2 in one tab)', ['beta.html', 't1.html', 't2.html'].every((u) => st.some((x) => x.u === u)), JSON.stringify(st));
  await a.bringToFront(); await T.tap(a); await sleep(600);
  const f = () => T.frame(a);
  const m0 = await f().evaluate(() => [...document.querySelectorAll('#mode button')].map((x) => x.textContent + (x.getAttribute('aria-checked') === 'true' ? '*' : '')).join());
  T.log('the toolbar starts with "Tabs | Trails", on Tabs', m0 === 'Tabs*,Trails', m0);
  await mode(f(), 'trails'); await sleep(1200);
  const secs = await sections(f());
  const bs = secs.find((x) => x.name === 'beta page');
  T.log('Trails view: Starred, Filters, sort, Group, metrics and Recently closed step aside', (await hiddenTools(f())).length === 0, JSON.stringify(await hiddenTools(f())));
  T.log('Free: a trail shows its first and last page; the one between is kept back ("1 more page", Pro link)', !!bs && bs.n === '3' && bs.cards.join() === 'beta page:gone,t2 page:open' && /^1 more page/.test(bs.lock) && /Get trails with Pro/.test(bs.lock), JSON.stringify(secs));
  T.log('…a tab that stayed on one page is a trail too (alpha)', secs.some((x) => x.name === 'alpha page' && x.n === '1'), JSON.stringify(secs.map((x) => x.name)));
  const r30 = await f().evaluate(() => { const b = document.querySelector('#trange button[data-r="30"]'); return { locked: b.classList.contains('locked'), title: b.title }; });
  T.log('Free: 30 days is Pro', r30.locked && /Pro/.test(r30.title), JSON.stringify(r30));
  await f().evaluate(() => document.querySelector('#open-grid .gsec.trail .hrow .more').click()); await sleep(300);
  const pop = await f().evaluate(() => document.querySelector('.pop.trpro')?.textContent || '');
  T.log('Free: a trail\'s ⋯ says what Pro does with it', /Do more with a trail/.test(pop) && /Get trails with Pro/.test(pop), pop);
  await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300);
  if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); }
  await T.tap(a); await sleep(600);
  const m1 = await f().evaluate(() => document.querySelector('#mode button[aria-checked="true"]').dataset.mode);
  T.log('…and the next open is back on Tabs', m1 === 'tabs', m1);
  // Keep trails off: deleted, nothing recorded
  await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(500);
  await f().evaluate(() => document.getElementById('set-trails').click()); await sleep(800);
  const left = (await stepsOf(own)).length;
  await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300);
  await b.bringToFront(); await b.goto(T.url('t3')); await sleep(5600); await b.goto(T.url('delta')); await sleep(900);
  const after = (await stepsOf(own)).length;
  T.log('Settings → "Keep trails" off deletes them and records nothing', left === 0 && after === 0, JSON.stringify({ left, after }));
  await T.close();
}

{ // Pro
  const K = await testKey();
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-trails'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  await sleep(5500);
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  // beta → t1 → t2 in one tab; from t1, gamma opens in a new tab (a site opening a page in a new tab); t2 is duplicated
  await b.bringToFront(); await b.goto(T.url('t1')); await sleep(700);
  await b.evaluate((u) => window.open(u), T.url('gamma')); await sleep(900);
  await b.bringToFront(); await b.goto(T.url('t2')); await sleep(900);
  await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url.endsWith('t2.html')); await chrome.tabs.duplicate(t.id); });
  await sleep(1500);
  await a.bringToFront(); await T.tap(a); await sleep(600);
  const f = () => T.frame(a);
  await mode(f(), 'trails'); await sleep(1200);
  let secs = await sections(f());
  let bs = secs.find((x) => x.name === 'beta page');
  T.log('Pro: every page in the order visited; the tab opened along the way is in the same trail ("↳ new tab"), the duplicate is a COPY', !!bs && bs.cards.join() === 'beta page:gone,t1 page:gone,gamma page:open:↳ new tab,t2 page:open,t2 page:open:⧉ COPY' && !bs.lock, JSON.stringify(secs));
  // search finds a page anywhere
  await a.keyboard.type('gamma'); await sleep(500);
  secs = await sections(f());
  const lit = await f().evaluate(() => ({ hits: [...document.querySelectorAll('#open-grid .card.trhit .title')].map((x) => x.textContent), sel: document.querySelector('.card[aria-selected="true"] .title')?.textContent }));
  T.log('a search shows the whole trail with a matching page (1 Nov): gamma lit and selected, the rest of its path kept', secs.length === 1 && secs[0].cards.length === 5 && lit.hits.join() === 'gamma page' && lit.sel === 'gamma page', JSON.stringify({ secs, lit }));
  await f().evaluate(() => { const i = document.getElementById('search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(400);
  // reads as a path: an arrow before every page but the first, a line saying what the view is
  const look = await f().evaluate(() => {
    const cards = [...document.querySelectorAll('#open-grid .gsec.trail')].find((x) => x.querySelectorAll('.card').length > 1).querySelectorAll('.card');
    const arrow = (c) => getComputedStyle(c, '::after').borderLeftWidth;
    return { first: arrow(cards[0]), second: arrow(cards[1]), hint: document.querySelector('#open-h .trhint')?.textContent || '' };
  });
  T.log('Trails read as a path: an arrow into every page but the first, and a line saying what a row is', look.first === '0px' && look.second === '7px' && /Each row is one path/.test(look.hint), JSON.stringify(look));
  // sort: Longest puts the 5-page trail first, A–Z by name
  await f().evaluate(() => document.querySelector('#tsort button[data-s="name"]').click()); await sleep(400);
  const byName = (await sections(f())).map((x) => x.name);
  await f().evaluate(() => document.querySelector('#tsort button[data-s="longest"]').click()); await sleep(400);
  const byLen = (await sections(f())).map((x) => +x.n);
  T.log('trails sort: A–Z by name, Longest by pages', JSON.stringify(byName) === JSON.stringify([...byName].sort((x, y) => x.localeCompare(y))) && JSON.stringify(byLen) === JSON.stringify([...byLen].sort((x, y) => y - x)), JSON.stringify({ byName, byLen }));
  await f().evaluate(() => document.querySelector('#tsort button[data-s="recent"]').click()); await sleep(400);
  // a gone page opens again
  const before = await T.sw.evaluate(() => chrome.tabs.query({}).then((x) => x.length));
  await f().evaluate(() => [...document.querySelectorAll('#open-grid .gsec.trail .card.closed')].find((c) => c.querySelector('.title').textContent === 't1 page').click());
  await sleep(1000);
  const urls = await T.sw.evaluate(() => chrome.tabs.query({}).then((x) => x.map((y) => y.url.split('/').pop())));
  T.log('a page the tab moved on from: its tab goes back there (2 Nov: no new tab, no new page in the trail)', urls.length === before && urls.filter((u) => u === 't1.html').length === 1 && urls.filter((u) => u === 't2.html').length === 1, JSON.stringify(urls));
  // × removes a page
  await a.bringToFront(); await T.tap(a); await sleep(600); await mode(f(), 'trails'); await sleep(1200);
  const n0 = (await stepsOf(own)).filter((x) => x.u === 'beta.html').length;
  await f().evaluate(() => [...document.querySelectorAll('#open-grid .gsec.trail .card.closed')].find((c) => c.querySelector('.title').textContent === 'beta page').querySelector('.x').click());
  await sleep(800);
  const n1 = (await stepsOf(own)).filter((x) => x.u === 'beta.html').length;
  secs = await sections(f());
  T.log('× on a page the tab moved on from removes it from the trail', n0 === 1 && n1 === 0 && !secs.some((s) => s.cards.some((c) => c.startsWith('beta page'))), JSON.stringify({ n0, n1, secs }));
  // ⋯ → Save as a workspace
  const trailName = secs.find((s) => s.cards.some((c) => c.startsWith('gamma page')))?.name; // (the t1 reopened above is a trail of its own)
  await f().evaluate((name) => [...document.querySelectorAll('#open-grid .gsec.trail')].find((s) => s.querySelector('.gname').textContent === name).querySelector('.hrow .more').click(), trailName); await sleep(300);
  const items = await f().evaluate(() => [...document.querySelectorAll('.menu button')].map((x) => x.textContent));
  T.log('a trail\'s ⋯: open as tabs, tab group, bookmarks, workspace, copy, close its tabs, remove', ['Make it a tab group', 'Bookmark', 'Save as a workspace', 'Copy links', 'Remove this trail'].every((x) => items.some((y) => y.startsWith(x))) && items.some((x) => /^Open its \d+ pages as tabs$/.test(x)) && items.some((x) => /^Close its/.test(x)), JSON.stringify(items));
  await f().evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent === 'Save as a workspace').click()); await sleep(800);
  const sp = await T.sw.evaluate(() => chrome.storage.local.get('spaces').then((o) => (o.spaces || []).map((x) => [x.name, x.tabs.map((y) => y.u.split('/').pop()).join('>')])));
  T.log('…Save as a workspace keeps its pages, in order', sp.length === 1 && /t1\.html>gamma\.html>t2\.html/.test(sp[0][1]), JSON.stringify(sp));

  // a slow "Today" answer no longer replaces "7 days"
  const now = Date.now(), day = 86400e3;
  await put(own, [{ tid: '1:900', i: 0, u: 'https://old.example.com/a', ti: 'Old A', t: now - 3 * day }, { tid: '1:900', i: 1, u: 'https://old.example.com/b', ti: 'Old B', t: now - 3 * day + 1000 }]);
  if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); }
  await a.bringToFront(); await T.tap(a); await sleep(600);
  await f().evaluate(() => {
    const orig = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (m, ...r) => (m && m.type === 'tabatha:trails' && m.since > Date.now() - 86400e3 ? new Promise((res) => setTimeout(() => res(orig(m, ...r)), 1500)) : orig(m, ...r));
  });
  await f().evaluate(() => document.querySelector('#trange button[data-r="today"]').click()); await sleep(100);
  await mode(f(), 'trails'); await sleep(150);
  await f().evaluate(() => document.querySelector('#trange button[data-r="7"]').click()); await sleep(2500);
  secs = await sections(f());
  T.log('a slow answer for a range already left is dropped (Old A, 3 days ago, still shows under 7 days)', secs.some((x) => x.name === 'Old A'), JSON.stringify(secs.map((x) => x.name)));

  // at most ~600 pages drawn
  const many = [];
  for (let k = 0; k < 70; k++) for (let i = 0; i < 10; i++) many.push({ tid: '1:' + (2000 + k), i, u: `https://s${k}.example.com/p${i}`, ti: `s${k} page ${i}`, t: now - 3600e3 + k * 20e3 + i * 1000 });
  await put(own, many);
  await f().evaluate(() => document.querySelector('#trange button[data-r="today"]').click()); await sleep(4000); // (Today answers are still held 1.5 s by the stub above)
  const n = await f().evaluate(() => document.querySelectorAll('#open-grid .gsec.trail .card').length);
  T.log('70 trails of 10 pages: about 600 drawn (the newest trails)', n >= 550 && n <= 620, String(n));
  await T.close();
}

{ // Back and forward (1 Nov): the back button moves where the tab is in its trail, it doesn't add a page; the
  // Trails view marks the tab Tabatha opened over "You are here" and starts on it.
  const T = await launch(EXT);
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  await b.bringToFront(); await b.goto(T.url('t1')); await sleep(800); await b.goto(T.url('t2')); await sleep(900);
  await b.goBack(); await sleep(900);
  let st = (await stepsOf(own)).filter((x) => /^(beta|t\d)\.html$/.test(x.u));
  T.log('back from t2 to t1 adds no page (beta > t1 > t2)', st.map((x) => x.u).join() === 'beta.html,t1.html,t2.html', JSON.stringify(st));
  await T.tap(b); await sleep(600);
  const f = () => T.frame(b);
  await mode(f(), 'trails'); await sleep(1200);
  const secs = await sections(f());
  const bs = secs.find((x) => x.name === 'beta page');
  T.log('Trails: the tab is on t1 now: t1 is its open card, marked "You are here"; t2 is a page it moved on from', !!bs && bs.cards.join() === 'beta page:gone,t1 page:open:● You are here,t2 page:gone', JSON.stringify(secs));
  const sel = await f().evaluate(() => document.querySelector('.card[aria-selected="true"] .title')?.textContent);
  T.log('…and the view starts on it', sel === 't1 page', String(sel));
  await b.keyboard.press('Escape'); await sleep(200); await b.keyboard.press('Escape'); await sleep(300);
  if (await T.isOpen(b)) { await b.keyboard.press('Escape'); await sleep(300); }
  await b.goForward(); await sleep(900);
  st = (await stepsOf(own)).filter((x) => /^(beta|t\d)\.html$/.test(x.u));
  T.log('forward to t2 adds no page either', st.length === 3, JSON.stringify(st));
  await b.goBack(); await sleep(900); await b.goto(T.url('t3')); await sleep(900);
  const raw = await own.evaluate(() => new Promise((res) => { const r = indexedDB.open('tabatha-trails', 1); r.onsuccess = () => { const q = r.result.transaction('steps').objectStore('steps').getAll(); q.onsuccess = () => { r.result.close(); res(q.result); }; }; }));
  const t3 = raw.find((x) => /t3\.html$/.test(x.u));
  const t1 = raw.find((x) => /t1\.html$/.test(x.u));
  T.log('a new page after going back is a new step that continues from t1', !!t3 && !!t1 && t3.i === 3 && t3.pi === t1.i, JSON.stringify(raw.map((x) => ({ u: x.u.split('/').pop(), i: x.i, pi: x.pi }))));
  await T.close();
}

{ // Going to a trail's page from Tabatha (2 Nov): the trail stays as it is and its tab is there now ("You are here"); a
  // trail whose tab is closed opens the page in a new tab that joins the same trail; going there any other way is a new
  // step; reloading or clicking the same page again and again is one step
  const K2 = await testKey();
  const T = await launch(proBuild(EXT, K2.jwk, 'ext-pro-jump'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K2.sign(note()));
  const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  for (const n of ['t1', 't2', 't3']) { await b.bringToFront(); await b.goto(T.url(n)); await sleep(800); }
  const mine = async () => (await stepsOf(own)).filter((x) => /^(beta|t\d)\.html$/.test(x.u));
  const f = () => T.frame(a);
  const openTrails = async () => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); } await a.bringToFront(); await T.tap(a); await sleep(500); await mode(f(), 'trails'); await sleep(1200); };
  await openTrails();
  await f().evaluate(() => [...document.querySelectorAll('#open-grid .gsec.trail .card.closed')].find((c) => c.querySelector('.title').textContent === 't1 page').click());
  await sleep(1500);
  let st = await mine();
  T.log('clicking t1 in the trail sends its tab back there: no new page (beta > t1 > t2 > t3)', b.url().endsWith('t1.html') && st.map((x) => x.u).join() === 'beta.html,t1.html,t2.html,t3.html', JSON.stringify({ at: b.url(), st }));
  await openTrails();
  let secs = await sections(f());
  T.log('…the trail is unchanged and its tab is on t1 now', secs.some((x) => x.cards.join() === 'beta page:gone,t1 page:open,t2 page:gone,t3 page:gone'), JSON.stringify(secs));
  // the same page again and again (reloads, the same link clicked 10 times) is one step
  await a.keyboard.press('Escape'); await sleep(300);
  for (let k = 0; k < 10; k++) { await b.reload(); await sleep(150); }
  for (let k = 0; k < 5; k++) { await b.goto(T.url('t1')); await sleep(150); }
  await sleep(600);
  T.log('10 reloads and 5 more visits of the same page add nothing', (await mine()).length === 4, JSON.stringify(await mine()));
  // from t1, reaching t3 another way (a link, typed): a new step, as if 10 > 2 (t2 would be "forward", not new)
  await b.goto(T.url('t3')); await sleep(800);
  st = await mine();
  T.log('going to a page some other way is a new step (beta > t1 > t2 > t3 > t3)', st.length === 5 && st[4].u === 't3.html', JSON.stringify(st));
  // the tab closed: clicking a page opens it in a new tab that joins the trail
  await b.close(); await sleep(800);
  await openTrails();
  // Closed shows the trails none of whose tabs is open; Open the others
  await f().evaluate(() => document.querySelector('#tshow button[data-w="closed"]').click()); await sleep(400);
  const closedOnly = (await sections(f())).map((x) => x.name);
  await f().evaluate(() => document.querySelector('#tshow button[data-w="open"]').click()); await sleep(400);
  const openOnly = (await sections(f())).map((x) => x.name);
  await f().evaluate(() => document.querySelector('#tshow button[data-w="all"]').click()); await sleep(400);
  T.log('trails filter: Closed = the beta trail (its tab is closed), Open = alpha (still open)', closedOnly.includes('beta page') && !closedOnly.includes('alpha page') && openOnly.includes('alpha page') && !openOnly.includes('beta page'), JSON.stringify({ closedOnly, openOnly }));
  await f().evaluate(() => [...document.querySelectorAll('#open-grid .gsec.trail .card.closed')].find((c) => c.querySelector('.title').textContent === 't1 page').click());
  await sleep(1500);
  await openTrails();
  secs = await sections(f());
  const tr = secs.find((x) => x.cards.some((c) => c.startsWith('beta page')));
  T.log('with its tab closed, the page opens in a new tab that joins the same trail', !!tr && tr.cards.filter((c) => c.startsWith('t1 page')).length === 2 && tr.cards.some((c) => /^t1 page:open/.test(c)) && secs.filter((x) => x.cards.some((c) => c.startsWith('t1 page'))).length === 1, JSON.stringify(secs));
  // ⋯ → Remove this trail (2 Nov: it said "That didn't work. Chrome said no.": the redraw read a tab from a page card)
  await f().evaluate(() => [...document.querySelectorAll('#open-grid .gsec.trail')].find((s) => s.querySelector('.gname').textContent === 'beta page').querySelector('.hrow .more').click()); await sleep(300);
  for (let k = 0; k < 2; k++) { await f().evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => /Remove this trail|Click again/.test(x.textContent)).click()); await sleep(500); }
  const said = await f().evaluate(() => document.getElementById('toast')?.textContent || '');
  T.log('⋯ Remove this trail removes it and says so (no "Chrome said no")', /pages removed from your trails/.test(said) && !(await sections(f())).some((x) => x.name === 'beta page'), said);
  await T.close();
}
