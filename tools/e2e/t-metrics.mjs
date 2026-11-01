// 1.3.7 (25 Oct): the metrics strip and the Time spent sort.
// - Free: the chart icon in the toolbar, off by default; on, the strip shows the tabs and windows open and what Pro adds
//   (a quiet lime link, no button); it stays on for the next open; off again hides it.
// - Pro: the day and the week from "Your week" (time on the web today and the top site, tabs opened and closed this week),
//   forgotten tabs and duplicates (each opens its view), tabs asleep; "Gathering data" until there is enough to say.
// - Pro: Sort → Time spent puts the tabs of the sites with the most time this week first; Free has no such option.
import { launch, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const K = await testKey();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (f) => f.evaluate(() => {
  const box = document.getElementById('metrics');
  return { hidden: box.hidden, pressed: document.getElementById('metrics-btn').getAttribute('aria-pressed'),
    cards: [...box.querySelectorAll('.mxcard')].map((c) => ({ k: c.querySelector('.mxk')?.textContent || '', v: c.querySelector('.mxv')?.textContent || '', sub: c.querySelector('.mxsite') ? [...c.querySelectorAll('.mxtopsite > *')].map((x) => x.classList.contains('mxsite') ? `${x.querySelector('b').textContent} (${x.querySelector('.mxsd').textContent})${x.querySelector('img') ? '' : ' NO ICON'}` : x.textContent).join(' ') : c.querySelector('.mxsub')?.textContent || '', act: c.classList.contains('mxgo'), pro: c.classList.contains('mxpro'), text: c.textContent, h: c.getBoundingClientRect().height })) };
});
const titles = (f) => f.$$eval('#open-grid .card .title', (n) => n.map((x) => x.textContent));
const closeIt = async (p) => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await sleep(250); } };

// ---------- Free
{
  const T = await launch(EXT);
  const [a] = await T.open(['alpha', 'beta', 'gamma']);
  await T.skipFirstRun();
  await T.tap(a);
  const f = () => T.frame(a);
  let s = await strip(f());
  T.log('Free: the chart icon is in the toolbar, off, and no strip by default', s.hidden && s.pressed === 'false', JSON.stringify(s));
  await f().evaluate(() => document.getElementById('metrics-btn').click()); await sleep(300);
  s = await strip(f());
  T.log('…a click shows the strip: TABS OPEN, 3, "in 1 window"', !s.hidden && s.pressed === 'true' && s.cards[0].k === 'Tabs open' && s.cards[0].v === '3' && s.cards[0].sub === 'in 1 window', JSON.stringify(s.cards[0]));
  const proCard = s.cards.find((c) => c.pro);
  T.log('…and what Pro adds: "Get more insights about your browsing" with a lime link, no button', !!proCard && /Get more insights about your browsing/.test(proCard.text) && /Get these insights with Pro →/.test(proCard.text) && s.cards.length === 2 && !(await f().$('#metrics .pixbtn')), JSON.stringify(proCard));
  const sortTime = await f().evaluate(() => document.querySelector('#sort [data-sort="time"]').hidden);
  T.log('Free has no "Time spent" sort', sortTime === true);
  await closeIt(a);
  await T.tap(a);
  s = await strip(T.frame(a));
  T.log('…the strip stays on for the next open (remembered)', !s.hidden && s.pressed === 'true');
  await T.frame(a).evaluate(() => document.getElementById('metrics-btn').click()); await sleep(300);
  s = await strip(T.frame(a));
  T.log('…another click hides it', s.hidden && s.pressed === 'false');
  await T.close();
}

// ---------- Pro
{
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-mx'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  const [a] = await T.open(['alpha']);
  await T.skipFirstRun();
  const port = T.port;
  for (const u of [`http://127.0.0.1:${port}/beta.html`, `http://127.0.0.1:${port}/gamma.html`, T.url('delta'), T.url('delta')]) await T.sw.evaluate(async (u) => { await chrome.tabs.create({ url: u, active: false }); }, u);
  await sleep(6500); // (first-seen times are written a few seconds after tabs change)
  // Nothing counted yet: the day and the week say "Gathering data".
  await T.sw.evaluate(() => chrome.storage.local.set({ week: {}, view: { metrics: true } }).then(() => chrome.storage.session.set({ weekPend: {} })));
  await a.bringToFront(); await T.tap(a);
  let s = await strip(T.frame(a));
  const C = (k) => s.cards.find((c) => c.k === k) || {};
  T.log('Pro (1.3.9 bento): five tiles: time online (big), clutter, tabs, the oldest tab, tidy up', !s.hidden && s.cards.map((c) => c.k).join('|') === 'Time online|Clutter score|Tabs open|Oldest open tab|Tidy up', JSON.stringify(s.cards.map((c) => c.k)));
  const icons = await T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxcard:not(.mxscore)')].every((c) => c.querySelector('.mxhd .mxi svg rect')));
  T.log('…each card has a pixel icon beside its heading', icons);
  const lay = await T.frame(a).evaluate(() => { const r = [...document.querySelectorAll('#metrics .mxcard')].map((c) => c.getBoundingClientRect()); const hits = []; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) hits.push([i, j]); return { hits, heights: r.map((x) => Math.round(x.height)) }; });
  T.log('…the cards sit side by side, none squashed or overlapping (the duplicates card once reused a toolbar class)', lay.hits.length === 0 && lay.heights.every((x) => x >= 80), JSON.stringify(lay));
  const facts = () => T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxfacts li')].map((l) => l.textContent));
  const tidy = () => T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxtrow')].map((r) => ({ t: r.textContent, go: r.tagName === 'BUTTON', title: r.title })));
  let fx = await facts();
  T.log('…with nothing counted yet, time online says "Gathering data" and what it waits for; tabs: opened today +0 / −0', C('Time online').v === 'Gathering data' && C('Time online').sub === 'Shows after a few minutes of browsing' && fx[0] === 'Opened today+0 / −0', JSON.stringify({ t: C('Time online'), fx }));
  const td = await tidy();
  T.log('…tidy up: 1 duplicate (delta twice), "extra copies, on 1 site", a click away; forgotten; asleep', td.length === 3 && td[0].t === '1Duplicates→' && td[0].go && td[0].title === 'extra copies, on 1 site' && /Forgotten tabs/.test(td[1].t) && /Asleep/.test(td[2].t), JSON.stringify(td));
  const chips = await T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxscore .mxchip')].map((c) => c.textContent));
  T.log('…clutter: what moves it, as chips ("1 duplicate", ungrouped)', chips[0] === '1 duplicate' && chips.some((c) => /ungrouped/.test(c)), JSON.stringify(chips));
  await closeIt(a);
  // A day of browsing: 40 min today (most on 127.0.0.1), 12 opened and 7 closed this week.
  const today = await T.sw.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
  await T.sw.evaluate(([k]) => chrome.storage.local.set({ week: { [k]: { o: 12, c: 7, s: { '127.0.0.1': 1800, localhost: 600 } } } }), [today]);
  await T.tap(a);
  s = await strip(T.frame(a));
  await sleep(200);
  await (async () => { if (process.env.SHOT) await a.screenshot({ path: process.env.SHOT }); })();
  const top0 = await T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxtime .mxtr')].map((r) => [r.querySelector('.mxth').textContent, r.querySelector('.mxtd').textContent, !!r.querySelector('img')]));
  T.log('…time online (7 days, the default): "40 min", the top sites with icons (127.0.0.1 30 min first), a bar per day', C('Time online').v === '40 min' && top0[0] && top0[0][0] === '127.0.0.1' && top0[0][1] === '30 min' && top0[0][2] && (await T.frame(a).evaluate(() => document.querySelectorAll('#metrics .mxdays i').length)) === 7, JSON.stringify({ t: C('Time online'), top0 }));
  fx = await facts();
  T.log('…tabs: this week +12 / −7', fx[1] === 'Opened this week+12 / −7', JSON.stringify(fx));
  // the Time spent sort
  const shown = await T.frame(a).evaluate(() => !document.querySelector('#sort [data-sort="time"]').hidden);
  await T.frame(a).evaluate(() => document.querySelector('#sort [data-sort="time"]').click()); await sleep(400);
  const order = await titles(T.frame(a));
  const firstTwo = order.slice(0, 2).sort().join();
  T.log('Pro: Sort → Time spent: the tabs of the site with the most time this week come first', shown && firstTwo === 'beta page,gamma page', JSON.stringify(order));
  const tags = await T.frame(a).evaluate(() => [...document.querySelectorAll('#open-grid .card')].map((c) => [c.querySelector('.title').textContent, c.querySelector('.tag.ts')?.textContent || '']));
  T.log('…each card shows its site\'s time this week (30 min for 127.0.0.1, 10 min for localhost)', tags.length >= 4 && tags.filter(([ti]) => /beta|gamma/.test(ti)).every(([, x]) => x === '30 min') && tags.filter(([ti]) => /alpha|delta/.test(ti)).every(([, x]) => x === '10 min'), JSON.stringify(tags));
  // the duplicates card opens the duplicates view
  await T.frame(a).evaluate(() => document.querySelector('#metrics .mxtrow.go').click()); await sleep(400);
  const dv = await T.frame(a).evaluate(() => document.getElementById('dupes-btn').getAttribute('aria-pressed'));
  T.log('…the duplicates row opens the duplicates view', dv === 'true');

  // ---- 1.3.9: time per site over Today / 7 days / 30 days, the tab being timed now counted live, and the top 10 sites
  await closeIt(a);
  const dayAgo = (n) => T.sw.evaluate((n) => { const d = new Date(Date.now() - n * 86400e3); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }, n);
  const [d0, d1, d20] = [await dayAgo(0), await dayAgo(1), await dayAgo(20)];
  await T.sw.evaluate(([d0, d1, d20]) => chrome.storage.local.set({ week: { [d0]: { o: 12, c: 7, s: { '127.0.0.1': 1800, localhost: 600 } }, [d1]: { o: 0, c: 0, s: { '127.0.0.1': 3600 } }, [d20]: { o: 0, c: 0, s: { localhost: 9000 } } } })
    .then(() => chrome.storage.session.set({ weekPend: {}, weekCur: { host: 'localhost', since: Date.now() - 600e3 } })), [d0, d1, d20]);
  await T.tap(a);
  const topRows = () => T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxtime .mxtr')].map((r) => [r.querySelector('.mxth').textContent, r.querySelector('.mxtd').textContent]));
  const rangeBtn = (label) => T.frame(a).evaluate((l) => [...document.querySelectorAll('#metrics .mxr')].find((b) => b.textContent === l).click(), label);
  s = await strip(T.frame(a));
  let rows = await topRows();
  T.log('7 days: each site\'s time adds up across days and all its tabs (127.0.0.1 1 h 30 min), plus the stretch being timed now (localhost 10 + 10 min)', JSON.stringify(rows) === JSON.stringify([['127.0.0.1', '1 h 30 min'], ['localhost', '20 min']]), JSON.stringify(rows));
  T.log('…the card says "Time online, 7 days", the total, and about how much a day', C('Time online').v === '1 h 50 min' && C('Time online').sub === 'about 16 min a day', JSON.stringify(C('Time online')));
  await rangeBtn('Today'); await sleep(300);
  s = await strip(T.frame(a)); rows = await topRows();
  T.log('Today: only today\'s time (127.0.0.1 30 min, localhost 20 min), card "Time online today"', JSON.stringify(rows) === JSON.stringify([['127.0.0.1', '30 min'], ['localhost', '20 min']]) && C('Time online').v === '50 min', JSON.stringify(rows));
  await rangeBtn('30 days'); await sleep(300);
  s = await strip(T.frame(a)); rows = await topRows();
  T.log('30 days: localhost comes first (2 h 50 min with 20 days ago)', rows[0] && rows[0][0] === 'localhost' && rows[0][1] === '2 h 50 min' && C('Time online').v === '4 h 20 min', JSON.stringify(rows));
  const kept = await T.sw.evaluate(async () => (await chrome.storage.local.get('view')).view.trange);
  T.log('…the range is remembered', kept === '30', String(kept));
  await T.frame(a).evaluate(() => document.querySelector('#metrics .mxtime .mxtr').click()); await sleep(400);
  const q = await T.frame(a).evaluate(() => document.getElementById('search').value);
  T.log('a top site, clicked, shows that site\'s tabs (a search for it)', q === 'localhost', q);
  await T.sw.evaluate(() => chrome.storage.local.get('view').then((o) => chrome.storage.local.set({ view: { ...o.view, trange: '7' } })));

  // ---- 25 Oct: record, today, growth, oldest tab, clutter, not in a group
  await closeIt(a);
  const rec = await T.sw.evaluate(() => chrome.storage.local.get(['tabstats', 'seen']));
  T.log('the worker keeps the day\'s high and the record, and when it first saw each open page', !!rec.tabstats && rec.tabstats.rec && rec.tabstats.rec.n >= 5 && Object.keys(rec.seen || {}).length >= 4, JSON.stringify({ rec: rec.tabstats && rec.tabstats.rec, seen: Object.keys(rec.seen || {}).length }));
  // yesterday ended with 2 tabs; the record is 247 (set on 3 Oct); the beta page was first seen 40 days ago, after counting began
  const yday = await T.sw.evaluate(() => { const d = new Date(Date.now() - 86400e3); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
  await T.sw.evaluate(([y, u]) => chrome.storage.local.get('seen').then((o) => chrome.storage.local.set({
    tabstats: { since: Date.now() - 60 * 86400e3, days: { [y]: { p: 9, n: 2 } }, rec: { n: 247, t: Date.now() - 20 * 86400e3 } },
    seen: { ...o.seen, [u]: Date.now() - 40 * 86400e3 - 3600e3 } })), [yday, `http://127.0.0.1:${port}/beta.html`]);
  await T.tap(a);
  s = await strip(T.frame(a));
  T.log('Tabs open says how that compares with yesterday ("3 more than yesterday")', /in 1 window · 3 more than yesterday$/.test(C('Tabs open').sub), C('Tabs open').sub);
  fx = await facts();
  T.log('Tabs: the record 247', fx[2] === 'Most tabs at once247', JSON.stringify(fx));
  T.log('Oldest open tab: "40 days", the beta page', C('Oldest open tab').v === '40 days' && C('Oldest open tab').sub === 'beta page', JSON.stringify(C('Oldest open tab')));
  T.log('Tabs: opened today +12 / −7', fx[0] === 'Opened today+12 / −7', JSON.stringify(fx));
  const chips2 = await T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxscore .mxchip')].map((c) => c.textContent));
  T.log('Clutter chips: 5 ungrouped', chips2.includes('5 ungrouped'), JSON.stringify(chips2));
  const sc = await T.frame(a).evaluate(async () => {
    const m = document.querySelector('#metrics .mxscore');
    if (!m) return null;
    const r = { first: document.getElementById('metrics').firstElementChild === m, role: m.getAttribute('role'), now: +m.getAttribute('aria-valuenow'), v: m.querySelector('.mxsv').textContent, word: m.querySelector('.mxsw').textContent, blocks: m.querySelectorAll('.mxbar i').length, on: m.querySelectorAll('.mxbar i.on').length, card: m.classList.contains('mxcard') || m.tagName === 'BUTTON', wide: Math.round(m.getBoundingClientRect().width) >= Math.round(document.getElementById('metrics').getBoundingClientRect().width) - 60 };
    m.click(); await new Promise((x) => setTimeout(x, 200)); r.pop = !!document.querySelector('.pop'); return r;
  });
  T.log('Clutter score: a navy tile beside time online, a number out of 100, a word, 20 blocks lit by the score', !!sc && !sc.first && sc.role === 'meter' && sc.v === sc.now + '/100' && ['Tidy', 'Lived-in', 'Busy', 'Gloriously chaotic'].includes(sc.word) && sc.blocks === 20 && sc.on === Math.round(sc.now / 5), JSON.stringify(sc));
  T.log('…a click shows no sum', !!sc && !sc.pop);
  // Live: closing a tab from Tabatha moves "Opened today" without reopening it
  const before = (await facts())[0];
  await T.frame(a).evaluate(() => { const c = [...document.querySelectorAll('#open-grid .card')].find((x) => /gamma/.test(x.textContent)); c.querySelector('.x').click(); });
  await sleep(1200);
  const after = (await facts())[0];
  T.log('…closing a tab in Tabatha updates "Opened today" at once (7 → 8 closed today)', before === 'Opened today+12 / −7' && after === 'Opened today+12 / −8', JSON.stringify([before, after]));
  // Oldest open tab: short values that fit the card ("59+ days" when it was open before counting began, "3 h" today)
  await T.sw.evaluate((u) => chrome.storage.local.get(['tabstats', 'seen']).then((o) => chrome.storage.local.set({ seen: { ...o.seen, [u]: o.tabstats.since + 3600e3 } })), `http://127.0.0.1:${port}/beta.html`);
  await closeIt(a); await T.tap(a);
  s = await strip(T.frame(a));
  const fits = await T.frame(a).evaluate(() => { const v = [...document.querySelectorAll('#metrics .mxcard')].find((c) => c.querySelector('.mxk').textContent === 'Oldest open tab').querySelector('.mxv'); return v.scrollWidth <= v.clientWidth; });
  T.log('Oldest open tab: "59+ days" when it was already open when counting began, and it fits', C('Oldest open tab').v === '59+ days' && fits, JSON.stringify(C('Oldest open tab')));
  await T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxcard')].find((c) => c.querySelector('.mxk').textContent === 'Oldest open tab').click()); await sleep(800);
  const act = await T.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].url);
  T.log('…clicking Oldest open tab goes to it', /beta\.html$/.test(act), act);
  // the rules on their own
  const own = await T.ctx.newPage(); await own.goto(T.sw.url().replace('background.js', 'sweep.html'));
  const u = await own.evaluate(async () => {
    const m = await import(chrome.runtime.getURL('lib/tabstats.js'));
    const day = (o) => new Date(Date.UTC(2026, 9, 20, 12) + o * 86400e3).getTime();
    let st = m.cleanStats(null, day(0));
    st = m.withCount(st, 10, day(0)); st = m.withCount(st, 30, day(0)); st = m.withCount(st, 20, day(0)); st = m.withCount(st, 25, day(1));
    const seen1 = m.withSeen({}, ['https://a.com/x', 'https://b.com/'], 1000);
    const seen2 = m.withSeen(seen1, ['https://a.com/x#top', 'https://c.com/'], 2000);
    const seen3 = m.withSeen(seen2, ['https://c.com/'], 3000, { prune: true });
    return { st, seen2, seen3, c0: m.clutter({ tabs: 0, dupes: 0, stale: 0, ungrouped: 0, windows: 1 }).score, c1: m.clutter({ tabs: 100, dupes: 100, stale: 100, ungrouped: 100, windows: 30 }).score, c2: m.clutter({ tabs: 100, dupes: 20, stale: 10, ungrouped: 100, windows: 3 }) };
  });
  // noteSeen with the same pages in another order (tabs moved) must not write again
  const writes = await own.evaluate(async () => {
    const m = await import(chrome.runtime.getURL('lib/tabstats.js'));
    await chrome.storage.local.set({ seen: {} });
    await m.noteSeen(['https://a.com/', 'https://b.com/'], { prune: true, now: 1000 });
    let n = 0; const on = (c) => { if (c.seen) n++; }; chrome.storage.onChanged.addListener(on);
    await m.noteSeen(['https://b.com/', 'https://a.com/'], { prune: true, now: 2000 });
    await new Promise((r) => setTimeout(r, 300)); chrome.storage.onChanged.removeListener(on); return n;
  });
  T.log('rules: the same open pages in another order are not written again', writes === 0, String(writes));
  const dk = Object.keys(u.st.days).sort();
  T.log('rules: a day keeps its high and its last count; the record is the highest ever', u.st.days[dk[0]].p === 30 && u.st.days[dk[0]].n === 20 && u.st.days[dk[1]].p === 25 && u.st.rec.n === 30, JSON.stringify(u.st));
  T.log('rules: a page keeps its first-seen time (#fragment ignored); pruning drops pages no longer open', u.seen2['https://a.com/x'] === 1000 && u.seen2['https://c.com/'] === 2000 && JSON.stringify(Object.keys(u.seen3)) === '["https://c.com/"]', JSON.stringify([u.seen2, u.seen3]));
  T.log('rules: clutter is 0 with no tabs, 100 at most, and adds up its parts (20% dupes → 7, 10% forgotten → 4, all ungrouped → 15, 3 windows → 3 = 29)', u.c0 === 0 && u.c1 === 100 && u.c2.score === 29, JSON.stringify(u.c2));
  await T.close();
}
