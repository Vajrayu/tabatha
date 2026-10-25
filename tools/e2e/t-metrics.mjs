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
  await sleep(1200);
  // Nothing counted yet: the day and the week say "Gathering data".
  await T.sw.evaluate(() => chrome.storage.local.set({ week: {}, view: { metrics: true } }).then(() => chrome.storage.session.set({ weekPend: {} })));
  await a.bringToFront(); await T.tap(a);
  let s = await strip(T.frame(a));
  T.log('Pro: six cards, each headed by what it counts: Tabs open, Time online today, Opened this week, Forgotten tabs, Duplicates, Asleep', !s.hidden && s.cards.length === 6 && s.cards.map((c) => c.k).join('|') === 'Tabs open|Time online today|Opened this week|Forgotten tabs|Duplicates|Asleep', JSON.stringify(s.cards.map((c) => c.k)));
  const lay = await T.frame(a).evaluate(() => { const r = [...document.querySelectorAll('#metrics .mxcard')].map((c) => c.getBoundingClientRect()); const hits = []; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) hits.push([i, j]); return { hits, heights: r.map((x) => Math.round(x.height)) }; });
  T.log('…the cards sit side by side, none squashed or overlapping (the duplicates card once reused a toolbar class)', lay.hits.length === 0 && lay.heights.every((x) => x >= 90), JSON.stringify(lay));
  T.log('…with nothing counted yet, today and this week say "Gathering data" and what they wait for', s.cards[1].v === 'Gathering data' && s.cards[1].sub === 'Shows after a few minutes of browsing' && s.cards[2].v === 'Gathering data' && s.cards[2].sub === 'Counts the tabs you open from now on', JSON.stringify(s.cards.slice(1, 3)));
  T.log('…duplicates: 1 (delta twice), and it can be clicked', s.cards[4].v === '1' && s.cards[4].act, JSON.stringify(s.cards[4]));
  await closeIt(a);
  // A day of browsing: 40 min today (most on 127.0.0.1), 12 opened and 7 closed this week.
  const today = await T.sw.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
  await T.sw.evaluate(([k]) => chrome.storage.local.set({ week: { [k]: { o: 12, c: 7, s: { '127.0.0.1': 1800, localhost: 600 } } } }), [today]);
  await T.tap(a);
  s = await strip(T.frame(a));
  T.log('…today: TIME ONLINE TODAY, "40 min", "most on 127.0.0.1 (30 min)"', s.cards[1].v === '40 min' && s.cards[1].sub === 'most on 127.0.0.1 (30 min)', JSON.stringify(s.cards[1]));
  T.log('…this week: "12", and since counting began today: "7 closed · since <today>"', s.cards[2].v === '12' && /^7 closed · since /.test(s.cards[2].sub), JSON.stringify(s.cards[2]));
  // the Time spent sort
  const shown = await T.frame(a).evaluate(() => !document.querySelector('#sort [data-sort="time"]').hidden);
  await T.frame(a).evaluate(() => document.querySelector('#sort [data-sort="time"]').click()); await sleep(400);
  const order = await titles(T.frame(a));
  const firstTwo = order.slice(0, 2).sort().join();
  T.log('Pro: Sort → Time spent: the tabs of the site with the most time this week come first', shown && firstTwo === 'beta page,gamma page', JSON.stringify(order));
  const tags = await T.frame(a).evaluate(() => [...document.querySelectorAll('#open-grid .card')].map((c) => [c.querySelector('.title').textContent, c.querySelector('.tag.ts')?.textContent || '']));
  T.log('…each card shows its site\'s time this week (30 min for 127.0.0.1, 10 min for localhost)', tags.length >= 4 && tags.filter(([ti]) => /beta|gamma/.test(ti)).every(([, x]) => x === '30 min') && tags.filter(([ti]) => /alpha|delta/.test(ti)).every(([, x]) => x === '10 min'), JSON.stringify(tags));
  // the duplicates card opens the duplicates view
  await T.frame(a).evaluate(() => document.querySelectorAll('#metrics .mxcard')[4].click()); await sleep(400);
  const dv = await T.frame(a).evaluate(() => document.getElementById('dupes-btn').getAttribute('aria-pressed'));
  T.log('…the duplicates card opens the duplicates view', dv === 'true');
  await T.close();
}
