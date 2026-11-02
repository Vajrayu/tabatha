// 1.3.7 (25 Oct): "Show more" under Recently closed, and Pro's "Search my Chrome history too".
// - Without a search the section shows the last 4 hours (8 at most); "Show 12 more" adds older ones a few at a time, as far
//   back as the plan keeps; it goes away when there are no more. Searching still reaches everything.
// - Pro, with the optional history permission: while searching, pages from Chrome's history that match (and are neither
//   open nor already closed) come after the closed ones, labelled "In your history"; Enter opens one. Settings has the
//   switch for Pro only.
import { launch, testKey, note, proBuild, withPermissions } from './lib.mjs';
const EXT = process.env.EXT;
const K = await testKey();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const closedTitles = (f) => f.$$eval('#closed-grid .card .title', (n) => n.map((x) => x.textContent));
const moreBtn = (f) => f.evaluate(() => { const b = document.querySelector('.closedmore'); return b && !b.hidden ? b.textContent : null; });

// ---------- Free: Show more
{
  const T = await launch(EXT);
  const [a] = await T.open(['alpha']);
  await T.skipFirstRun();
  await T.sw.evaluate(() => {
    const now = Date.now();
    const e = (i, age) => ({ url: `https://old${i}.example/p`, title: `Closed page ${i}`, favIconUrl: '', closedAt: now - age });
    return chrome.storage.local.set({ closedlog: [...Array.from({ length: 5 }, (_, i) => e(i, (i + 1) * 60e3)), ...Array.from({ length: 25 }, (_, i) => e(5 + i, 2 * 86400e3 + i * 1000))] });
  });
  await T.tap(a);
  const f = () => T.frame(a);
  let n = (await closedTitles(f())).length;
  T.log('Recently closed shows the last 4 hours (5 here), and "Show 12 more"', n === 5 && (await moreBtn(f())) === 'Show 12 more', `${n} ${await moreBtn(f())}`);
  // 1.3.9 (1 Nov): Hide folds the section to its header (count + Show), remembered; a search still shows closed tabs
  const head = () => f().evaluate(() => ({ shown: !document.getElementById('closed-section').hidden, h: document.querySelector('#closed-section .section-h')?.textContent || '', cards: document.querySelectorAll('#closed-grid .card').length }));
  await f().evaluate(() => document.querySelector('#closed-section .sechide').click()); await sleep(300);
  let hd = await head();
  T.log('Hide folds Recently closed to its header: still there, with its count and "Show", no cards', hd.shown && /5Show$/.test(hd.h) && hd.cards === 0, JSON.stringify(hd));
  await a.keyboard.type('Closed page'); await sleep(400);
  T.log('…a search still shows closed tabs', (await closedTitles(f())).length > 0, String((await closedTitles(f())).length));
  await f().evaluate(() => { const i = document.getElementById('search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(300);
  await a.keyboard.press('Escape'); await sleep(300); if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); }
  await T.tap(a); await sleep(400);
  hd = await head();
  T.log('…stays folded next time', hd.shown && hd.cards === 0, JSON.stringify(hd));
  await f().evaluate(() => document.querySelector('#closed-section .sechide').click()); await sleep(300);
  hd = await head();
  T.log('…and Show opens it again', hd.cards === 5 && /Hide$/.test(hd.h), JSON.stringify(hd));
  n = (await closedTitles(f())).length;
  await f().evaluate(() => document.querySelector('.closedmore').click()); await sleep(300);
  n = (await closedTitles(f())).length;
  T.log('…a click adds 12 older ones (17), newest first', n === 17 && (await closedTitles(f()))[5] === 'Closed page 5', String(n));
  await f().evaluate(() => document.querySelector('.closedmore').click()); await sleep(300);
  T.log('…again: 29, and the button says "Show 1 more"', (await closedTitles(f())).length === 29 && (await moreBtn(f())) === 'Show 1 more');
  await f().evaluate(() => document.querySelector('.closedmore').click()); await sleep(300);
  T.log('…then all 30, and the button goes', (await closedTitles(f())).length === 30 && (await moreBtn(f())) === null);
  const endLine = await f().evaluate(() => { const e = document.querySelector('.closedend'); return e && !e.hidden ? e.textContent : null; });
  T.log('…and a line says that is everything Tabatha kept', endLine === 'That’s everything Tabatha kept.', String(endLine));
  await a.keyboard.type('page 2'); await sleep(400);
  T.log('searching still finds the old ones, with no "Show more"', (await closedTitles(f())).some((x) => /Closed page 2\d?/.test(x)) && (await moreBtn(f())) === null, JSON.stringify(await closedTitles(f())));
  await a.keyboard.press('Escape'); await sleep(200);
  await f().evaluate(() => document.getElementById('settings-btn')?.click()); await sleep(400);
  T.log('Free: Settings has no history switch', !(await f().$('#set-history')));
  await T.close();
}

// ---------- Pro: search Chrome's history too
{
  const T = await launch(withPermissions(proBuild(EXT, K.jwk, 'ext-pro-hist'), ['history']));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  const [a, b] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await b.goto(T.url('t2')); await sleep(400); await b.goto(T.url('beta')); await sleep(600); // t2 is now only in Chrome's history
  await a.bringToFront();
  await T.tap(a);
  const f = () => T.frame(a);
  await f().evaluate(() => document.getElementById('settings-btn')?.click()); await sleep(400);
  const sw = await f().evaluate(() => { const c = document.getElementById('set-history'); return c ? c.checked : null; });
  T.log('Pro: Settings has "Search my Chrome history too", on (the permission is there)', sw === true, String(sw));
  await a.keyboard.press('Escape'); await sleep(200);
  if (!(await T.isOpen(a))) await T.tap(a);
  await a.keyboard.type('t2'); await sleep(900);
  const cards = await f().$$eval('#closed-grid .card', (n) => n.map((c) => ({ title: c.querySelector('.title')?.textContent, label: c.textContent.includes('In your history') })));
  const hit = cards.find((c) => /t2/.test(c.title || ''));
  T.log('searching "t2" finds the page from Chrome\'s history, labelled "In your history"', !!hit && hit.label, JSON.stringify(cards));
  const n0 = await T.sw.evaluate(async () => (await chrome.tabs.query({})).length);
  await f().evaluate(() => { const c = [...document.querySelectorAll('#closed-grid .card')].find((x) => /t2/.test(x.textContent)); c && c.click(); }); await sleep(900);
  const reopened = await T.sw.evaluate(async () => (await chrome.tabs.query({})).some((x) => /t2\.html/.test(x.url || x.pendingUrl || '')));
  T.log('…opening it opens the page in a new tab', reopened && (await T.sw.evaluate(async () => (await chrome.tabs.query({})).length)) === n0 + 1);
  // Show more goes on into Chrome's history once Tabatha's own record runs out
  await a.bringToFront(); await T.tap(a);
  let guard = 0;
  while ((await moreBtn(f())) && guard++ < 6) { await f().evaluate(() => document.querySelector('.closedmore').click()); await sleep(700); }
  const histCards = await f().$$eval('#closed-grid .card', (n) => n.filter((c) => c.textContent.includes('In your history')).map((c) => c.querySelector('.title').textContent));
  T.log('Pro: "Show more" goes on into Chrome\'s history once Tabatha\'s own record runs out', histCards.length >= 1, JSON.stringify(histCards));
  await T.close();
}
