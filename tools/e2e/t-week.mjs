// 1.3.7 part J: "Your week", counting only (nothing is shown in 1.3.7).
// Per local day: tabs opened (o), tabs closed (c), and seconds per site (s) while that site is the active tab of the focused
// Chrome window. Hosts only. Kept 56 days. Written to disk at most every 30 s (in between the counts wait in memory).
// - The rules on their own: what counts as a host, the 30-minute cap on a stretch, a stretch ending when the window loses
//   focus or the tab is not a web page, cleaning what is read from storage (56 days, 300 sites a day, no odd keys).
// - The storage: a stretch is counted when it ends; the first write is at once, the next within 30 s waits; flushing writes it;
//   old days are dropped when it writes.
// - In real Chrome: switching between two sites counts seconds for each, opening and closing tabs counts o and c, tabs
//   Tabatha opens itself (restore) and tabs Chrome restores while Tabatha waits at start-up are not "opened", and nothing
//   stored contains an address, only the host.
import { launch } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400e3;

const T = await launch(EXT);
const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));

// ---------- the rules
const r = await own.evaluate(async () => {
  const w = await import(chrome.runtime.getURL('lib/week.js'));
  const { dayKey } = await import(chrome.runtime.getURL('lib/promo-rules.js'));
  const now = Date.now(), DAY = 86400e3;
  const out = {};
  out.hosts = [
    'https://www.Example.com/a?b=1#c', 'http://localhost:3000/x', 'http://127.0.0.1:8080/', 'https://user:pw@sub.example.co.uk/p',
    'chrome://settings', 'file:///a/b', 'chrome-extension://abc/x.html', 'about:blank', 'javascript:alert(1)', 'not a url', 'http://__proto__/', '',
  ].map((u) => w.hostOf(u));
  out.stretch = [w.stretchSeconds(0, 90000), w.stretchSeconds(0, 7200e3), w.stretchSeconds(5000, 1000), w.stretchSeconds(NaN, 1000), w.stretchSeconds(1000, 1400)];
  out.steps = [
    w.step(null, { focused: true, host: 'a.com' }, 1000),
    w.step({ host: 'a.com', since: 1000 }, { focused: true, host: 'b.com' }, 91000),
    w.step({ host: 'a.com', since: 1000 }, { focused: false, host: '' }, 31000),
    w.step({ host: 'a.com', since: 1000 }, { focused: true, host: '' }, 21000),
    w.step({ host: 'a.com', since: 1000 }, { focused: true, host: 'a.com' }, 3 * 3600e3),
  ];
  const old = dayKey(now - 60 * DAY), fresh = dayKey(now - 55 * DAY), bad = '2026-13-45x';
  const many = {}; for (let i = 0; i < 400; i++) many['h' + i + '.com'] = i + 1;
  const week = w.cleanWeek({
    [old]: { o: 1, c: 1, s: {} }, [fresh]: { o: 2, c: 3, s: { 'a.com': 10, 'B.com': 5, '__proto__': 9, 'neg.com': -4, 'x/y': 3 } },
    [dayKey(now)]: { o: -1, c: 'x', s: many }, [bad]: { o: 1 }, __proto__x: 1,
  }, now);
  out.clean = { keys: Object.keys(week).length, fresh: week[fresh], hosts: Object.keys(week[dayKey(now)].s).length, top: week[dayKey(now)].s['h399.com'], low: week[dayKey(now)].s['h0.com'], o: week[dayKey(now)].o, c: week[dayKey(now)].c, old: week[old] };
  const m = w.addDelta(w.addDelta({}, { o: 1, host: 'a.com', secs: 5 }, now), { o: 1, c: 2, host: 'a.com', secs: 7 }, now)[dayKey(now)];
  out.add = [m.o, m.c, m.s['a.com']];
  return out;
});
const want = ['example.com', 'localhost', '127.0.0.1', 'sub.example.co.uk', '', '', '', '', '', '', '', ''];
T.log('hostOf: the site only (no www., port, path, user); web pages only', JSON.stringify(r.hosts) === JSON.stringify(want), JSON.stringify(r.hosts));
T.log('a stretch counts whole seconds, at most 30 minutes, never negative', JSON.stringify(r.stretch) === '[90,1800,0,0,0]', JSON.stringify(r.stretch));
const [s1, s2, s3, s4, s5] = r.steps;
T.log('step: the first look only starts a stretch', s1.secs === 0 && s1.cur && s1.cur.host === 'a.com' && s1.cur.since === 1000, JSON.stringify(s1));
T.log('…moving to another site counts the old one and starts the new', s2.secs === 90 && s2.host === 'a.com' && s2.cur.host === 'b.com', JSON.stringify(s2));
T.log('…losing focus counts the stretch and stops the clock', s3.secs === 30 && s3.cur === null, JSON.stringify(s3));
T.log('…a page that is not a web page counts the stretch and stops the clock', s4.secs === 20 && s4.cur === null, JSON.stringify(s4));
T.log('…three hours on one site counts 30 minutes', s5.secs === 1800, JSON.stringify(s5));
T.log('cleanWeek: nothing older than 56 days, no odd day keys, no odd site names', r.clean.keys === 2 && r.clean.old === undefined && JSON.stringify(r.clean.fresh) === '{"o":2,"c":3,"s":{"a.com":10}}', JSON.stringify(r.clean));
T.log('…300 sites a day at most (the longest kept), bad counts become 0', r.clean.hosts === 300 && r.clean.top === 400 && r.clean.low === undefined && r.clean.o === 0 && r.clean.c === 0, JSON.stringify([r.clean.hosts, r.clean.top, r.clean.low, r.clean.o, r.clean.c]));
T.log('addDelta adds counts and seconds for the day', JSON.stringify(r.add) === '[2,2,12]', JSON.stringify(r.add));

// ---------- the storage: the first write at once, the next within 30 s waits, a flush writes it
const reset = () => T.sw.evaluate(async () => { await chrome.storage.local.remove('week'); await chrome.storage.session.remove(['weekPend', 'weekWrote', 'weekCur']); });
// The steps below span 400 s of pretend time from now and must stay on one calendar day: close to midnight, wait it out.
{ const d = new Date(); const left = new Date(d).setHours(24, 0, 0, 0) - d; if (left < 8 * 60e3) { console.log(`(waiting ${Math.ceil(left / 1000) + 5} s for midnight to pass)`); await new Promise((r) => setTimeout(r, left + 5000)); } }
await reset();
const q = await own.evaluate(async () => {
  const w = await import(chrome.runtime.getURL('lib/week.js'));
  const { dayKey } = await import(chrome.runtime.getURL('lib/promo-rules.js'));
  const L = chrome.storage.local, base = Date.now(), day = dayKey(base);
  const local = async () => ((await L.get('week')).week || {})[day] || null;
  const out = {};
  await w.track({ focused: true, host: 'a.com' }, base);
  await w.track({ focused: true, host: 'b.com' }, base + 90000); // a.com: 90 s
  out.first = await local();
  await w.track({ focused: false, host: '' }, base + 100000); // b.com: 10 s, within 30 s of the write
  out.waiting = await local();
  out.merged = (await w.getWeek(base + 100000))[day];
  out.cur = (await chrome.storage.session.get('weekCur')).weekCur;
  await w.flushWeek(base + 100000);
  out.flushed = await local();
  await w.bump({ o: 2, c: 1 }, base + 200000); // 100 s later: due again, written at once
  out.due = await local();
  // old days go when it writes
  await L.set({ week: { [dayKey(base - 70 * 86400e3)]: { o: 1, c: 1, s: { 'old.com': 5 } }, [day]: out.due } });
  await w.bump({ o: 1 }, base + 400000);
  out.pruned = Object.keys((await L.get('week')).week);
  return out;
});
T.log('first write is at once: a.com 90 s', q.first && q.first.s['a.com'] === 90 && !q.first.s['b.com'], JSON.stringify(q.first));
T.log('…the next, 10 s later, waits in memory (disk unchanged) but getWeek already includes it', q.waiting && !q.waiting.s['b.com'] && q.merged.s['b.com'] === 10, JSON.stringify([q.waiting, q.merged]));
T.log('…an unfocused window stops the clock', q.cur === null || q.cur === undefined, JSON.stringify(q.cur));
T.log('…a flush writes it', q.flushed && q.flushed.s['b.com'] === 10 && q.flushed.s['a.com'] === 90, JSON.stringify(q.flushed));
T.log('…and 100 s after the last write the next one is written at once (o 2, c 1)', q.due && q.due.o === 2 && q.due.c === 1, JSON.stringify(q.due));
T.log('…days older than 56 are dropped when it writes', q.pruned.length === 1, JSON.stringify(q.pruned));

// ---------- in real Chrome
await reset();
const week = async () => { await own.evaluate(async () => (await import(chrome.runtime.getURL('lib/week.js'))).flushWeek()); const w = await T.sw.evaluate(() => chrome.storage.local.get('week').then((o) => o.week || {})); return Object.values(w).reduce((t, d) => { t.o += d.o; t.c += d.c; for (const [h, n] of Object.entries(d.s)) t.s[h] = (t.s[h] || 0) + n; return t; }, { o: 0, c: 0, s: {} }); };
const a = await T.ctx.newPage(); await a.goto(T.url('alpha'));
const b = await T.ctx.newPage(); await b.goto(`http://127.0.0.1:${T.port}/beta.html`);
await sleep(500);
await reset();
await a.bringToFront(); await sleep(3300);
await b.bringToFront(); await sleep(2300);
await a.bringToFront(); await sleep(400);
let c = await week();
T.log('switching between two sites counts seconds for each (localhost ≈ 3, 127.0.0.1 ≈ 2)', c.s['localhost'] >= 2 && c.s['localhost'] <= 5 && c.s['127.0.0.1'] >= 1 && c.s['127.0.0.1'] <= 4, JSON.stringify(c.s));
const stored = await T.sw.evaluate(() => chrome.storage.local.get('week').then((o) => o.week || {}));
const names = Object.values(stored).flatMap((d) => Object.keys(d.s));
T.log('…hosts only: every stored name is a bare host (no path, port or file name)', names.length >= 2 && names.every((n) => /^[a-z0-9.-]+$/.test(n)) && !/beta|alpha|html/.test(JSON.stringify(stored)), JSON.stringify(names));

await reset();
const x1 = await T.ctx.newPage(); const x2 = await T.ctx.newPage(); await sleep(500);
await x1.close(); await sleep(500);
c = await week();
T.log('two tabs opened and one closed count o 2, c 1', c.o === 2 && c.c === 1, JSON.stringify([c.o, c.c]));

await reset();
await T.sw.evaluate(() => chrome.storage.session.set({ ownOpen: { until: Date.now() + 60000 } }));
const y1 = await T.ctx.newPage(); await sleep(500);
await T.sw.evaluate(() => chrome.storage.session.remove('ownOpen'));
c = await week();
T.log('a tab Tabatha opens itself (restoring windows) is not counted as opened', c.o === 0, JSON.stringify([c.o]));
await reset();
await T.sw.evaluate(() => chrome.storage.session.set({ snapHold: { until: Date.now() + 60000, settled: false } }));
const y2 = await T.ctx.newPage(); await sleep(500);
await T.sw.evaluate(() => chrome.storage.session.set({ snapHold: { until: 0, settled: true } }));
c = await week();
T.log('…nor a tab Chrome restores while Tabatha waits at start-up', c.o === 0, JSON.stringify([c.o]));
await reset();
const y3 = await T.ctx.newPage(); await sleep(500);
c = await week();
T.log('…but an ordinary tab opened afterwards is', c.o === 1, JSON.stringify([c.o]));
await T.close();
