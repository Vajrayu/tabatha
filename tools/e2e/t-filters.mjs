// 1.3.7 part D: the Filters chip. Free: "Not used in 7+ days" (pinned and playing tabs left out; a bar with Close these N, two
// presses, and Cancel) and a showcase of the advanced filters (Site · Last used · Opened on / Closed on · and more…, on two
// lines, with the price block). Pro (Pro code + licence): Site (with Find a site) and Last used as ordinary menu items, combinable,
// pills in the bar, "soon" for Opened on / Closed on / Saved views; clicking the chip clears them.
// A real 7-day age can't be produced, so the real-Chrome flow runs on a copy where "7 days" is about 17 seconds (STALE_DAYS);
// the rule itself (exactly 7 days, pinned, audible, no time) is checked on its own with made-up tabs.
import fs from 'node:fs';
import path from 'node:path';
import { launch, S, testKey, note, proBuild, siteAt } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();

function fastStale(dir, name) {
  const d = path.join(S, name); fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(dir, d, { recursive: true });
  const p = path.join(d, 'lib', 'constants.js'); const s = fs.readFileSync(p, 'utf8');
  const o = s.replace('STALE_DAYS: 7,', 'STALE_DAYS: 0.0002,'); if (o === s) throw new Error('STALE_DAYS not found');
  fs.writeFileSync(p, o); return d;
}
const grid = (f) => f.$$eval('#open-grid .card .title', (n) => n.map((x) => x.textContent).sort());
const chip = (f) => f.evaluate(() => { const b = document.getElementById('filters-btn'); const n = document.getElementById('filters-n'); return { label: b.querySelector('.label').textContent, n: n.hidden ? '' : n.textContent, on: b.getAttribute('aria-pressed') }; });
const bar = (f) => f.evaluate(() => { const a = document.getElementById('acts'); return a.hidden ? null : { n: document.getElementById('acts-n').textContent, btns: [...document.querySelectorAll('#acts-btns button')].map((b) => b.textContent) }; });

// ---------- the rule on its own (the real 7 days)
{
  const T = await launch(EXT);
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const r = await own.evaluate(async () => {
    const m = await import(chrome.runtime.getURL('lib/filters.js')); const now = 1_800_000_000_000, D = 86400e3;
    const mk = (o) => ({ id: 1, pinned: false, audible: false, lastAccessed: now - 8 * D, ...o });
    return {
      old: m.isStale(mk({}), now), exact: m.isStale(mk({ lastAccessed: now - 7 * D }), now), justOver: m.isStale(mk({ lastAccessed: now - 7 * D - 1 }), now),
      recent: m.isStale(mk({ lastAccessed: now - 6 * D }), now), pinned: m.isStale(mk({ pinned: true }), now), audible: m.isStale(mk({ audible: true }), now),
      none: m.isStale(mk({ lastAccessed: undefined }), now), zero: m.isStale(mk({ lastAccessed: 0 }), now), list: m.staleTabs([mk({ id: 1 }), mk({ id: 2, pinned: true }), mk({ id: 3, lastAccessed: now })], now).map((x) => x.id),
    };
  });
  T.log('unused 8 days → stale; exactly 7 days is not (it has to be longer); 6 days is not', r.old === true && r.exact === false && r.justOver === true && r.recent === false, JSON.stringify(r));
  T.log('a pinned tab and a tab playing sound are left out', r.pinned === false && r.audible === false);
  T.log('a tab Chrome gives no time for is never counted as old', r.none === false && r.zero === false);
  T.log('staleTabs() keeps only the stale ones', JSON.stringify(r.list) === '[1]', JSON.stringify(r.list));
  await T.close();
}

// ---------- Free (open-source build): the free filter and the showcase
{
  const T = await launch(fastStale(EXT, 'ext-fast'));
  await siteAt(T.ctx, 'https://viewtabatha.com');
  const [a] = await T.open(['alpha']);
  await T.skipFirstRun();
  for (const n of ['beta', 'gamma', 'delta', 't1']) await T.sw.evaluate(async (u) => { const t = await chrome.tabs.create({ url: u, active: true }); await new Promise((r) => setTimeout(r, 500)); }, T.url(n));
  // pin gamma, then let everything age, then use alpha and t1
  await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => /gamma/.test(x.url)); await chrome.tabs.update(t.id, { pinned: true }); });
  await sleep(19000);
  const pageOf = (n) => T.ctx.pages().find((p) => !p.isClosed() && p.url().includes(n));
  // Chrome counts a tab as used when it is shown: show alpha, then t1, then alpha again (t1 was the last one created, so it is already showing)
  await a.bringToFront(); await sleep(400); await pageOf('t1').bringToFront(); await sleep(400); await a.bringToFront(); await sleep(400);
  await T.tap(a);
  const f = () => T.frame(a);
  T.log('the toolbar has one "Filters" chip, after Starred (Tabs | Trails comes first, 1.3.9)', await f().evaluate(() => { const c = [...document.querySelector('.view').children].map((x) => x.id); const k = c.indexOf('star-filter'); return c[0] === 'mode' && k >= 0 && c[k + 1] === 'filters-btn' && c.filter((x) => x === 'filters-btn').length === 1; }));
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(300);
  const menu = await f().evaluate(() => { const m = document.querySelector('.menu.pf'); return m ? { free: m.querySelector('.mrow.free').textContent, call: !!m.querySelector('.pfcall') } : null; });
  T.log('the menu: "Not used in 7+ days" with its count line (pinned and playing tabs left out)', !!menu && /Not used in 7\+ days/.test(menu.free) && /2 tabs · pinned and playing tabs left out/.test(menu.free), JSON.stringify(menu));
  // the showcase
  const call = await f().evaluate(() => {
    const c = document.querySelector('.pfcall'); if (!c) return null;
    const chips = [...c.querySelectorAll('.pfchip')]; const tops = [...new Set(chips.map((x) => Math.round(x.getBoundingClientRect().top)))];
    return { title: c.querySelector('.pchead').textContent, tag: !!c.querySelector('.protag'), yb: !!c.querySelector('.pcyb svg'), chips: chips.map((x) => x.textContent), rows: tops.length, lastRow: Math.round(chips[chips.length - 1].getBoundingClientRect().top) === tops[tops.length - 1],
      price: c.querySelector('.pricetag') ? c.querySelector('.pricetag').textContent : '', link: [...c.querySelectorAll('.lnk')].map((x) => x.textContent), buttons: c.querySelectorAll('.pixbtn').length };
  });
  T.log('Free sees the Advanced filters callout: Y-bit, PRO tag, the description', !!call && call.tag && call.yb && /Advanced filters/.test(call.title), JSON.stringify(call && { t: call.title, tag: call.tag, yb: call.yb }));
  T.log('…the chips in order, ending with "and more…"', !!call && call.chips.join('|') === 'Site|Last used|Opened on|Closed on|and more…', JSON.stringify(call && call.chips));
  T.log('…on exactly two lines, "and more…" last on the second', !!call && call.rows === 2 && call.lastRow, `rows ${call && call.rows}`);
  T.log('…the price block (EARLY BIRD · $12 · $19 · pay once) with a lime "Get Pro →" link, and no pixel button', !!call && /EARLY BIRD/.test(call.price) && /\$12/.test(call.price) && /\$19/.test(call.price) && /Pay once, keep it forever\. For the first 100 people\./.test(call.price) && call.link.includes('Get Pro →') && call.buttons === 0, JSON.stringify(call && { price: call.price, link: call.link, buttons: call.buttons }));
  await f().evaluate(() => document.querySelector('.menu.pf').remove()); // (the link is tried at the end)
  await T.tap(a); await sleep(300);
  // choose the free filter
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(300);
  const again = await f().evaluate(() => ({ call: !!document.querySelector('.menu.pf .pfcall'), quiet: document.querySelector('.menu.pf .pfquiet')?.textContent || '' }));
  T.log('the showcase shows once a day: opening the menu again shows one quiet line instead (Pro rules)', !again.call && /Advanced filters: Site, Last used, Opened on and more →/.test(again.quiet), JSON.stringify(again));
  await f().evaluate(() => document.querySelector('.menu.pf .mrow.free').click()); await sleep(500);
  const g = await grid(f()); const c1 = await chip(f()); const b1 = await bar(f());
  T.log('choosing it shows only the tabs unused for a while (not the pinned one, not the fresh ones)', g.join() === 'beta page,delta page', g.join());
  T.log('…the chip reads "Not used in 7+ days" with the count', c1.label === 'Not used in 7+ days' && c1.n === '2' && c1.on === 'true', JSON.stringify(c1));
  T.log('…the bar says "2 tabs not used in 7+ days" with Close these 2 and Cancel', !!b1 && b1.n === '2 tabs not used in 7+ days' && b1.btns.join('|') === 'Close these 2|Cancel', JSON.stringify(b1));
  await f().evaluate(() => [...document.querySelectorAll('#acts-btns button')].find((b) => /^Cancel/.test(b.textContent)).click()); await sleep(400);
  T.log('Cancel brings every tab back', (await grid(f())).length === 5 && (await bar(f())) === null, (await grid(f())).join());
  // the chip again = off
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(250);
  await f().evaluate(() => document.querySelector('.menu.pf .mrow.free').click()); await sleep(400);
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(400);
  T.log('clicking the chip again turns it off', (await grid(f())).length === 5 && (await chip(f())).label === 'Filters');
  // Close these N: two presses
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(250);
  await f().evaluate(() => document.querySelector('.menu.pf .mrow.free').click()); await sleep(400);
  const n0 = (await T.sw.evaluate(() => chrome.tabs.query({}))).length;
  await f().evaluate(() => [...document.querySelectorAll('#acts-btns button')].find((b) => /^Close these/.test(b.textContent)).click()); await sleep(500);
  const b2 = await bar(f()); const n1 = (await T.sw.evaluate(() => chrome.tabs.query({}))).length;
  T.log('Close these 2: the first press only asks ("Press again to close 2")', n1 === n0 && !!b2 && b2.btns[0] === 'Press again to close 2', JSON.stringify(b2));
  await f().evaluate(() => [...document.querySelectorAll('#acts-btns button')].find((b) => /^Press again/.test(b.textContent)).click()); await sleep(1500);
  const left = (await T.sw.evaluate(() => chrome.tabs.query({}))).map((x) => x.url);
  T.log('…the second closes them (2 tabs gone, the filter is off)', left.length === n1 - 2 && !left.some((u) => /beta|delta/.test(u)), `${n1} → ${left.length}`);
  // the callout's link, last (it opens a tab); the once-a-day record is cleared so the showcase shows again
  await T.sw.evaluate(() => chrome.storage.local.remove('promo'));
  await a.bringToFront(); await sleep(300); await T.tap(a); await sleep(300);
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(300);
  await f().evaluate(() => document.querySelector('.pfcall .lnk').click()); await sleep(1500);
  const opened = (await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => x.url || x.pendingUrl)));
  T.log('"Get Pro →" opens the site\'s /pro page', opened.some((u) => /\/pro\?from=filters/.test(u)), opened.filter((u) => /pro/.test(u)).join());
  await T.close();
}

// ---------- Pro (Pro code + a licence signed with a test key)
{
  const dir = fastStale(proBuild(EXT, K.jwk, 'ext-pro-f'), 'ext-pro-fast');
  const T = await launch(dir);
  const [a] = await T.open(['alpha']);
  await T.skipFirstRun();
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  // tabs on two hosts (localhost:P and 127.0.0.1:P) and a second window
  const port = T.port;
  for (const u of [`http://127.0.0.1:${port}/beta.html`, `http://127.0.0.1:${port}/gamma.html`, T.url('delta')]) await T.sw.evaluate(async (u) => { await chrome.tabs.create({ url: u, active: false }); }, u);
  const w2 = await T.sw.evaluate(async (u) => { const w = await chrome.windows.create({ url: u, focused: false }); return w.id; }, T.url('t1'));
  await sleep(1500); await a.bringToFront(); await sleep(400);
  await T.tap(a);
  const f = () => T.frame(a);
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(400);
  const m = await f().evaluate(() => { const x = document.querySelector('.menu.pf'); return { call: !!x.querySelector('.pfcall'), heads: [...x.querySelectorAll('.pfhead')].map((b) => b.textContent.replace('›', '').trim()), soon: [...x.querySelectorAll('.pfsoon')].map((b) => b.textContent), free: !!x.querySelector('.mrow.free') }; });
  T.log('Pro: no callout; Site, Last used, Opened on and Closed on as ordinary items (no Window: the window list does that), then Saved views as "soon"', !m.call && m.free && m.heads.join('|') === 'Site|Last used|Opened on|Closed on' && m.soon.join('|') === 'Saved viewssoon', JSON.stringify(m));
  // Site
  await f().evaluate(() => document.querySelectorAll('.menu.pf .pfhead')[0].click()); await sleep(200);
  const sites = await f().$$eval('.menu.pf .pfbody:not([hidden]) .pfopt span', (n) => n.map((x) => x.textContent));
  T.log('Site lists the sites of the open tabs with counts', sites.length === 2 && sites.some((s) => /^127\.0\.0\.1:\d+ · 2$/.test(s)) && sites.some((s) => /^localhost:\d+ · 3$/.test(s)), sites.join(' | '));
  await f().evaluate(() => [...document.querySelectorAll('.menu.pf .pfopt')].find((l) => /^127\.0\.0\.1/.test(l.textContent)).querySelector('input').click()); await sleep(600);
  let g = await grid(f()); let c = await chip(f()); let b = await bar(f());
  const kept = await f().evaluate(() => { const r = document.querySelectorAll('.menu.pf .pfrow')[0]; return !!r && !r.querySelector('.pfbody').hidden; });
  T.log('…the Site row stays open after the choice (the menu redraws, the open row is kept)', kept);
  // Find a site
  const findRes = await f().evaluate(async () => {
    const q = document.querySelector('.menu.pf .pffind'); if (!q) return null;
    const vis = () => [...document.querySelectorAll('.menu.pf .pfrow')[0].querySelectorAll('.pfopt')].filter((o) => !o.hidden).map((o) => o.textContent.split(' · ')[0]);
    q.value = 'localh'; q.dispatchEvent(new Event('input')); const one = vis();
    q.value = 'zzz'; q.dispatchEvent(new Event('input')); const none = vis(); const noneMsg = !document.querySelector('.menu.pf .pfrow .pfnone').hidden;
    q.value = ''; q.dispatchEvent(new Event('input')); const back = vis();
    return { one, none, noneMsg, back };
  });
  T.log('Find a site narrows the list as you type, says when nothing matches, and shows all again when cleared', !!findRes && findRes.one.length === 1 && /^localhost/.test(findRes.one[0]) && findRes.none.length === 0 && findRes.noneMsg && findRes.back.length === 2, JSON.stringify(findRes));
  T.log('picking a site filters the cards, the chip reads "Filters · 1", the bar has a pill', g.join() === 'beta page,gamma page' && c.label === 'Filters' && c.n === '1' && !!b && /2 tabs/.test(b.n) && b.btns.some((x) => /^Site: 127\.0\.0\.1:\d+×$/.test(x)), JSON.stringify({ g, c, b }));
  // add Last used → Today (combinable)
  await f().evaluate(() => document.querySelectorAll('.menu.pf .pfhead')[1].click()); await sleep(200);
  await f().evaluate(() => document.querySelectorAll('.menu.pf .pfrow')[1].querySelector('.pfopt input').click()); await sleep(600);
  g = await grid(f()); c = await chip(f());
  T.log('Site + Last used combine (the filters are ANDed): "Filters · 2"', c.n === '2' && g.length === 2, JSON.stringify({ g, c }));
  const fx = await f().evaluate(() => { const x = document.querySelector('#acts-btns .fpill .fx'); return x ? { op: getComputedStyle(x).opacity, vis: getComputedStyle(x).visibility } : null; });
  T.log('…each pill shows its × without hovering', !!fx && fx.op === '1' && fx.vis === 'visible', JSON.stringify(fx));
  // the bar's pieces sit side by side (the pills once reused the thumbnail badge's class and were stacked in a corner)
  const lap = await f().evaluate(() => {
    const parts = [document.getElementById('acts-n'), ...document.querySelectorAll('#acts-btns > *')].filter((n) => n && !n.hidden && n.offsetWidth);
    const r = parts.map((n) => n.getBoundingClientRect());
    const hits = [];
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) hits.push([parts[i].textContent, parts[j].textContent]);
    return { n: parts.length, hits };
  });
  T.log('…the count, both pills and "Clear filters" sit side by side, nothing overlaps', lap.n >= 4 && lap.hits.length === 0, JSON.stringify(lap));
  // remove one by its pill, then clear with the chip
  await f().evaluate(() => [...document.querySelectorAll('#acts-btns .fpill')].find((p) => /^Site/.test(p.textContent)).click()); await sleep(500);
  T.log('clicking a pill removes just that filter', (await chip(f())).n === '1', JSON.stringify(await chip(f())));
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(500);
  g = await grid(f());
  T.log('clicking the chip clears every filter (and closes the menu)', (await chip(f())).label === 'Filters' && (await chip(f())).n === '' && g.length === 5 && (await f().$('.menu.pf')) === null, g.join());
  // Last used
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(300);
  await f().evaluate(() => { const r = document.querySelectorAll('.menu.pf .pfrow')[1]; if (r.querySelector('.pfbody').hidden) r.querySelector('.pfhead').click(); }); await sleep(200);
  await f().evaluate(() => { const o = [...document.querySelectorAll('.menu.pf .pfrow')[1].querySelectorAll('.pfopt')]; o[0].querySelector('input').click(); }); await sleep(600);
  g = await grid(f());
  T.log('Last used → Today keeps the tabs used today (all of them, they are new)', g.length === 5, g.join());
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(400); // clear
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(300);
  await f().evaluate(() => { const r = document.querySelectorAll('.menu.pf .pfrow')[1]; if (r.querySelector('.pfbody').hidden) r.querySelector('.pfhead').click(); }); await sleep(200);
  await f().evaluate(() => { const o = [...document.querySelectorAll('.menu.pf .pfrow')[1].querySelectorAll('.pfopt')]; o[2].querySelector('input[type=number]').value = '1'; o[2].querySelector('input[type=radio]').click(); }); await sleep(600);
  g = await grid(f());
  T.log('Last used → Older than 1 day keeps none of them (nothing here is a day old)', g.length === 0, g.join());
  // Opened on / Closed on (1.3.9)
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(400); // clear
  await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => x.url.endsWith('delta.html')); await chrome.tabs.remove(t.id); }); await sleep(800);
  if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); }
  await T.tap(a); await sleep(400);
  const pickDay = (row, k) => f().evaluate(([row, k]) => { const r = [...document.querySelectorAll('.menu.pf .pfrow')].find((x) => x.querySelector('.pfhead').textContent.startsWith(row)); if (r.querySelector('.pfbody').hidden) r.querySelector('.pfhead').click(); r.querySelectorAll('.pfopt input[type=radio]')[k].click(); }, [row, k]);
  await f().evaluate(() => document.getElementById('filters-btn').click()); await sleep(300);
  await pickDay('Opened on', 0); await sleep(600); // Today
  g = await grid(f());
  const pill = await f().evaluate(() => [...document.querySelectorAll('#acts-btns .fpill')].map((x) => x.textContent));
  const closedG = await f().$$eval('#closed-grid .card .title', (n) => n.map((x) => x.textContent));
  T.log('Opened on → Today keeps the tabs first seen today (all of them), hides closed tabs, pill "Opened on: today"', g.length === 4 && closedG.length === 0 && pill.some((x) => /^Opened on: today×$/.test(x)), JSON.stringify({ g, closedG, pill }));
  await pickDay('Closed on', 0); await sleep(600); // Today (replaces Opened on)
  g = await grid(f());
  const closedT = await f().$$eval('#closed-grid .card .title', (n) => n.map((x) => x.textContent));
  const c2 = await chip(f());
  T.log('Closed on → Today: no open tabs, the tab closed today in the closed list; it replaces Opened on ("Filters · 1")', g.length === 0 && closedT.includes('delta page') && c2.n === '1', JSON.stringify({ g, closedT, c2 }));
  await pickDay('Closed on', 1); await sleep(600); // Yesterday
  const closedY = await f().$$eval('#closed-grid .card .title', (n) => n.map((x) => x.textContent));
  T.log('Closed on → Yesterday: nothing closed yesterday', closedY.length === 0, JSON.stringify(closedY));
  await T.close();
}

// ---------- the Pro filter rules on their own (made-up tabs, fixed clock)
{
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-g'));
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const r = await own.evaluate(async () => {
    const { pro } = await import(chrome.runtime.getURL('pro/index.js')); const F = pro.filters;
    const now = new Date(2026, 9, 21, 15, 0, 0).getTime(), D = 86400e3, mid = new Date(2026, 9, 21).getTime();
    const tab = (o) => ({ id: 1, windowId: 1, url: 'https://www.github.com/a', lastAccessed: now - 1000, ...o });
    const e = F.empty();
    return {
      none: F.count(e) === 0 && F.test(e, tab({}), now),
      site: F.test({ ...e, sites: ['github.com'] }, tab({}), now) && !F.test({ ...e, sites: ['gitlab.com'] }, tab({}), now),
      win: F.test({ ...e, win: 1 }, tab({}), now) && !F.test({ ...e, win: 2 }, tab({}), now),
      today: F.test({ ...e, last: { kind: 'today' } }, tab({ lastAccessed: mid + 1 }), now) && !F.test({ ...e, last: { kind: 'today' } }, tab({ lastAccessed: mid - 1 }), now),
      week: F.test({ ...e, last: { kind: 'week' } }, tab({ lastAccessed: now - 6 * D }), now) && !F.test({ ...e, last: { kind: 'week' } }, tab({ lastAccessed: now - 8 * D }), now),
      older: F.test({ ...e, last: { kind: 'older', days: 30 } }, tab({ lastAccessed: now - 31 * D }), now) && !F.test({ ...e, last: { kind: 'older', days: 30 } }, tab({ lastAccessed: now - 29 * D }), now),
      noTime: !F.test({ ...e, last: { kind: 'older', days: 1 } }, tab({ lastAccessed: undefined }), now),
      and: !F.test({ sites: ['github.com'], last: null, win: 2 }, tab({}), now),
      count: F.count({ sites: ['a'], last: { kind: 'week' }, win: 3 }) === 3,
      opened: F.test({ ...e, opened: { kind: 'today' } }, tab({}), now, { openedAt: () => mid + 5 }) && !F.test({ ...e, opened: { kind: 'today' } }, tab({}), now, { openedAt: () => mid - 5 }) && !F.test({ ...e, opened: { kind: 'today' } }, tab({}), now),
      yesterday: F.test({ ...e, opened: { kind: 'yesterday' } }, tab({}), now, { openedAt: () => mid - 5 }) && !F.test({ ...e, opened: { kind: 'yesterday' } }, tab({}), now, { openedAt: () => mid - D - 5 }),
      date: F.test({ ...e, opened: { kind: 'date', date: '2026-10-19' } }, tab({}), now, { openedAt: () => new Date(2026, 9, 19, 23, 59).getTime() }) && !F.test({ ...e, opened: { kind: 'date', date: '2026-10-19' } }, tab({}), now, { openedAt: () => new Date(2026, 9, 20, 0, 1).getTime() }),
      closedOn: F.testClosed({ ...e, closed: { kind: 'week' } }, { url: 'https://a.com', ts: now - 6 * D }, now) && !F.testClosed({ ...e, closed: { kind: 'week' } }, { url: 'https://a.com', ts: now - 8 * D }, now) && !F.test({ ...e, closed: { kind: 'today' } }, tab({}), now),
      openedHidesClosed: !F.testClosed({ ...e, opened: { kind: 'today' } }, { url: 'https://a.com', ts: now }, now),
      sites: JSON.stringify(F.sites([tab({}), tab({ url: 'https://github.com/b' }), tab({ url: 'https://example.org' })])),
    };
  });
  T.log('Pro filter rules: none, site (www ignored), window, today, this week, older than N days, no time, AND, count, opened today / yesterday / on a date, closed in the last 7 days', Object.entries(r).filter(([k]) => k !== 'sites').every(([, v]) => v === true), JSON.stringify(r));
  T.log('…sites are counted by host, most tabs first', r.sites === '[{"site":"github.com","n":2},{"site":"example.org","n":1}]', r.sites);
  await T.close();
}
