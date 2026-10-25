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
    cards: [...box.querySelectorAll('.mxcard')].map((c) => ({ k: c.querySelector('.mxk')?.textContent || '', v: c.querySelector('.mxv')?.textContent || '', sub: c.querySelector('.mxsub')?.textContent || '', act: c.classList.contains('mxgo'), pro: c.classList.contains('mxpro'), text: c.textContent, h: c.getBoundingClientRect().height })) };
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
  T.log('…and what Pro adds: "Where did today go?" with a lime link, no button', !!proCard && /Where did today go\?/.test(proCard.text) && /See what Pro shows →/.test(proCard.text) && s.cards.length === 2 && !(await f().$('#metrics .pixbtn')), JSON.stringify(proCard));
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
  T.log('Pro: the cards, each headed by what it counts', !s.hidden && s.cards.map((c) => c.k).join('|') === 'Tabs open|Clutter score|Oldest open tab|Most tabs at once|Time online today|Today|Opened this week|Forgotten tabs|Duplicates|Not in a group|Asleep', JSON.stringify(s.cards.map((c) => c.k)));
  const lay = await T.frame(a).evaluate(() => { const r = [...document.querySelectorAll('#metrics .mxcard')].map((c) => c.getBoundingClientRect()); const hits = []; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) hits.push([i, j]); return { hits, heights: r.map((x) => Math.round(x.height)) }; });
  T.log('…the cards sit side by side, none squashed or overlapping (the duplicates card once reused a toolbar class)', lay.hits.length === 0 && lay.heights.every((x) => x >= 80), JSON.stringify(lay));
  T.log('…with nothing counted yet, today and this week say "Gathering data" and what they wait for', C('Time online today').v === 'Gathering data' && C('Time online today').sub === 'Shows after a few minutes of browsing' && C('Opened this week').v === 'Gathering data' && C('Opened this week').sub === 'Counts the tabs you open from now on', JSON.stringify([C('Time online today'), C('Opened this week')]));
  T.log('…duplicates: 1 (delta twice), "extra copies, on 1 site", and it can be clicked', C('Duplicates').v === '1' && C('Duplicates').sub === 'extra copies, on 1 site' && C('Duplicates').act, JSON.stringify(C('Duplicates')));
  await closeIt(a);
  // A day of browsing: 40 min today (most on 127.0.0.1), 12 opened and 7 closed this week.
  const today = await T.sw.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
  await T.sw.evaluate(([k]) => chrome.storage.local.set({ week: { [k]: { o: 12, c: 7, s: { '127.0.0.1': 1800, localhost: 600 } } } }), [today]);
  await T.tap(a);
  s = await strip(T.frame(a));
  T.log('…today: TIME ONLINE TODAY, "40 min", "most on 127.0.0.1 (30 min)"', C('Time online today').v === '40 min' && C('Time online today').sub === 'most on 127.0.0.1 (30 min)', JSON.stringify(C('Time online today')));
  T.log('…this week: "12", and since counting began today: "7 closed · since <today>"', C('Opened this week').v === '12' && /^7 closed · since /.test(C('Opened this week').sub), JSON.stringify(C('Opened this week')));
  // the Time spent sort
  const shown = await T.frame(a).evaluate(() => !document.querySelector('#sort [data-sort="time"]').hidden);
  await T.frame(a).evaluate(() => document.querySelector('#sort [data-sort="time"]').click()); await sleep(400);
  const order = await titles(T.frame(a));
  const firstTwo = order.slice(0, 2).sort().join();
  T.log('Pro: Sort → Time spent: the tabs of the site with the most time this week come first', shown && firstTwo === 'beta page,gamma page', JSON.stringify(order));
  const tags = await T.frame(a).evaluate(() => [...document.querySelectorAll('#open-grid .card')].map((c) => [c.querySelector('.title').textContent, c.querySelector('.tag.ts')?.textContent || '']));
  T.log('…each card shows its site\'s time this week (30 min for 127.0.0.1, 10 min for localhost)', tags.length >= 4 && tags.filter(([ti]) => /beta|gamma/.test(ti)).every(([, x]) => x === '30 min') && tags.filter(([ti]) => /alpha|delta/.test(ti)).every(([, x]) => x === '10 min'), JSON.stringify(tags));
  // the duplicates card opens the duplicates view
  await T.frame(a).evaluate(() => [...document.querySelectorAll('#metrics .mxcard')].find((c) => c.querySelector('.mxk').textContent === 'Duplicates').click()); await sleep(400);
  const dv = await T.frame(a).evaluate(() => document.getElementById('dupes-btn').getAttribute('aria-pressed'));
  T.log('…the duplicates card opens the duplicates view', dv === 'true');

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
  T.log('Most tabs at once: the record 247, with today\'s high', C('Most tabs at once').v === '247' && /^today’s high: 5 · record set /.test(C('Most tabs at once').sub), JSON.stringify(C('Most tabs at once')));
  T.log('Oldest open tab: "40 days", the beta page', C('Oldest open tab').v === '40 days' && C('Oldest open tab').sub === 'beta page', JSON.stringify(C('Oldest open tab')));
  T.log('Today: 12 opened, "7 closed"', C('Today').v === '12' && C('Today').sub === 'opened · 7 closed', JSON.stringify(C('Today')));
  T.log('Not in a group: 5 of 5', C('Not in a group').v === '5' && C('Not in a group').sub === 'of 5 open tabs', JSON.stringify(C('Not in a group')));
  T.log('Clutter score: a number out of 100 and a friendly word', /^\d+\/100$/.test(C('Clutter score').v) && ['Tidy', 'Lived-in', 'Busy', 'Gloriously chaotic'].includes(C('Clutter score').sub), JSON.stringify(C('Clutter score')));
  const how = await T.frame(a).evaluate(async () => { [...document.querySelectorAll('#metrics .mxcard')].find((c) => c.querySelector('.mxk').textContent === 'Clutter score').click(); await new Promise((r) => setTimeout(r, 200)); const p = document.querySelector('.pop.clhow'); return p ? [...p.querySelectorAll('p')].map((x) => x.textContent) : null; });
  T.log('…a click shows how it is worked out (each part, the sum, "just for fun")', !!how && how.some((x) => /^Duplicates: \d+% of tabs × 35 = \d+$/.test(x)) && how.some((x) => /^= \d+\/100$/.test(x)) && how.some((x) => /Just for fun/.test(x)), JSON.stringify(how));
  await T.frame(a).evaluate(() => document.querySelectorAll('.pop').forEach((x) => x.remove()));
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
  const dk = Object.keys(u.st.days).sort();
  T.log('rules: a day keeps its high and its last count; the record is the highest ever', u.st.days[dk[0]].p === 30 && u.st.days[dk[0]].n === 20 && u.st.days[dk[1]].p === 25 && u.st.rec.n === 30, JSON.stringify(u.st));
  T.log('rules: a page keeps its first-seen time (#fragment ignored); pruning drops pages no longer open', u.seen2['https://a.com/x'] === 1000 && u.seen2['https://c.com/'] === 2000 && JSON.stringify(Object.keys(u.seen3)) === '["https://c.com/"]', JSON.stringify([u.seen2, u.seen3]));
  T.log('rules: clutter is 0 with no tabs, 100 at most, and adds up its parts (20% dupes → 7, 10% forgotten → 4, all ungrouped → 15, 3 windows → 3 = 29)', u.c0 === 0 && u.c1 === 100 && u.c2.score === 29, JSON.stringify(u.c2));
  await T.close();
}
