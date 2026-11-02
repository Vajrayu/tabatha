// 1.3.7 part I: Pro's memory.
// - Past sessions (pro/sessions.js, kept by lib/session.js): Pro keeps the sessions that ended while Pro was on, 90 days / 60
//   sessions / 1.5 MB, each capped like the snapshot (500 tabs a window); the same session twice is one; a failing archive
//   doesn't stop the start-up rotation. Free and the open-source build keep nothing (and delete what an earlier Pro left).
// - The closed-tab log: Pro 90 days / 2,000 entries, Free 7 days / 200; a real tab close is logged with the plan's limits.
// - Pro turning off: past sessions are deleted at the next start, the log is cut to Free's limits, and a window of a past
//   session can no longer be asked for.
// - The restore card lists the real earlier sessions for Pro (date, windows, tabs; a name when it has one); a row opens that
//   session's windows to pick from, with a way back; Free sees no rows.
// - The closed-tab memory line under "Recently closed": Free, only while searching (3+ letters), once a day, kept for the rest
//   of the open; Pro, a small PRO note that search reaches 90 days, and search finds a 40-day-old tab.
import fs from 'node:fs';
import path from 'node:path';
import { launch, S, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();
const DAY = 86400e3;

const local = (T, k) => T.sw.evaluate((x) => chrome.storage.local.get(x).then((o) => o[x]), k);
const ownPage = async (T) => { const p = await T.ctx.newPage(); await p.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html'))); return p; };
const licence = async (T) => T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
function fastWait(dir, name) {
  const d = path.join(S, name); fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(dir, d, { recursive: true });
  const p = path.join(d, 'lib', 'constants.js'); const s = fs.readFileSync(p, 'utf8');
  const o = s.replace('RESTORE_WAIT_MS: 20000,', 'RESTORE_WAIT_MS: 3000,'); if (o === s) throw new Error('RESTORE_WAIT_MS not found');
  fs.writeFileSync(p, o); return d;
}
const swFrame = (T) => { for (const p of T.ctx.pages()) { if (p.isClosed()) continue; if (p.url().includes('switcher.html')) return p.mainFrame(); const f = T.frame(p); if (f) return f; } return null; };
async function waitFrame(T, ms = 12000) { const until = Date.now() + ms; while (Date.now() < until) { const f = swFrame(T); if (f && await f.evaluate(() => !document.getElementById('app').hidden).catch(() => false)) { await sleep(1500); return f; } await sleep(250); } return null; }
const card = (f) => f.evaluate(() => {
  const d = document.getElementById('dialog');
  if (document.getElementById('modal').hidden || !d.classList.contains('restore')) return null;
  return {
    h3: d.querySelector('h3').textContent, p: d.querySelector('h3 + p').textContent, rows: [...d.querySelectorAll('.rcard')].map((r) => r.querySelector('.rname').textContent + ' · ' + r.querySelector('.rcount').textContent),
    go: d.querySelector('.row .btn.primary')?.textContent || '', back: [...d.querySelectorAll(':scope > .lnk')].map((x) => x.textContent),
    earlierH: d.querySelector('.earlier h4')?.textContent || '', srows: [...d.querySelectorAll('.earlier .srow')].map((r) => [r.querySelector('b').textContent, r.querySelector('span').textContent]),
    earlierLink: d.querySelector('.earlier .lnk')?.textContent || '', pickpro: d.querySelector('.pickpro')?.textContent || '',
  };
});
async function restart(T, prev, home) {
  await T.sw.evaluate(async (p) => {
    const now = Date.now();
    await chrome.storage.session.set({ bootAt: now, snapHold: { until: now + 120000, settled: false }, startupWait: { until: now + 60000 } });
    await chrome.storage.session.remove('lastOpen');
    const prefs = (await chrome.storage.local.get('prefs')).prefs || {};
    await chrome.storage.local.set({ prevSession: p, closedwins: [], lastSession: [{ wid: 999, t: 1, b: 1, k: 1, tabs: [{ u: 'https://marker.example/', ti: 'marker' }], active: 0 }], prefs: { ...prefs, restoreOffer: true, startup: true } }); // (startup off means no card: 1 Nov)
  }, prev);
  await T.sw.evaluate(async ([u, w1]) => { await chrome.windows.create({ url: u, focused: true }); await chrome.windows.update(w1, { focused: true }); }, [T.url('alpha'), home.win]);
  await home.page.bringToFront();
}
const win = (T, wid, urls, o = {}) => ({ wid, t: Date.now() - 3600e3, b: 111, k: wid, tabs: urls.map((u, i) => ({ u: u.startsWith('http') ? u : T.url(u), ti: 'Page ' + u + i })), active: 0, ...o });
const stubDiscard = (T) => T.sw.evaluate(() => { chrome.tabs.discard = async (id) => chrome.tabs.get(id); });

// ---------- the rules, in the Pro build
{
  const T = await launch(proBuild(EXT, K.jwk));
  await licence(T);
  const own = await ownPage(T);
  const r = await own.evaluate(async () => {
    const plan = await import(chrome.runtime.getURL('lib/plan.js'));
    const ses = await import(chrome.runtime.getURL('lib/session.js'));
    const DAY = 86400e3, now = Date.now();
    const w = (b, n, t, len = 1) => ({ wid: 1, b, t, k: 1, active: 0, tabs: Array.from({ length: n }, (_, i) => ({ u: `https://s${b}-${i}.example/p`, ti: 'x'.repeat(len) })) });
    const out = {};
    const L = chrome.storage.local;
    out.isPro = await plan.isPro(); out.lim = await plan.limits();
    await ses.archivePast([w(1, 3, now - DAY)]);
    await ses.archivePast([w(1, 5, now - DAY)]); // the same session again
    let list = await ses.getPastSessions();
    out.same = [list.length, list[0] && list[0].wins[0].tabs.length];
    await L.remove('sessions');
    await ses.archivePast([w(10, 2, now - 95 * DAY)]); await ses.archivePast([w(11, 2, now - 89 * DAY)]);
    list = await ses.getPastSessions();
    out.days = list.map((s) => s.b);
    await L.remove('sessions');
    for (let i = 0; i < 65; i++) await ses.archivePast([w(100 + i, 1, now - i * 3600e3)]);
    list = await ses.getPastSessions();
    out.max = [list.length, list[0].b, list[list.length - 1].b, list.every((s, i) => !i || list[i - 1].t >= s.t)];
    await L.remove('sessions');
    for (let i = 0; i < 20; i++) await ses.archivePast([w(200 + i, 500, now - i * 3600e3, 200)]);
    list = await ses.getPastSessions();
    const raw = (await L.get('sessions')).sessions;
    out.bytes = [list.length, list[0].b, JSON.stringify(raw).length];
    await L.remove('sessions');
    await ses.archivePast([w(300, 600, now - 1000)]);
    out.tabs = (await ses.getPastSessions())[0].wins[0].tabs.length;
    await L.remove('sessions');
    // prune drops what is past the limits
    await L.set({ sessions: [{ b: 400, t: now - 100 * DAY, wins: [w(400, 1, now - 100 * DAY)] }, { b: 401, t: now - DAY, wins: [w(401, 1, now - DAY)] }, { b: 'bad' }] });
    await ses.prunePast();
    out.pruned = (await L.get('sessions')).sessions.map((s) => s.b);
    await L.remove('sessions');
    // a name is kept when the same session is written again
    await L.set({ sessions: [{ b: 500, t: now - DAY, name: 'Trip planning', wins: [w(500, 1, now - DAY)] }] });
    await ses.archivePast([w(500, 4, now - 1000)]);
    out.name = (await ses.getPastSessions())[0].name;
    return out;
  });
  T.log('Pro limits: 90 days, 60 sessions, 2,000 log entries', r.isPro === true && r.lim.sessionDays === 90 && r.lim.sessions === 60 && r.lim.closedDays === 90 && r.lim.closedMax === 2000, JSON.stringify(r.lim));
  T.log('the same session written twice is kept once (the later write wins)', r.same[0] === 1 && r.same[1] === 5, JSON.stringify(r.same));
  T.log('90 days: a session 95 days old is not kept, one 89 days old is', JSON.stringify(r.days) === '[11]', JSON.stringify(r.days));
  T.log('at most 60 sessions, newest first, the oldest dropped', r.max[0] === 60 && r.max[1] === 100 && r.max[2] === 159 && r.max[3] === true, JSON.stringify(r.max));
  T.log('all together under 1.5 MB (the oldest go first, the newest stays)', r.bytes[0] > 5 && r.bytes[0] < 20 && r.bytes[1] === 200 && r.bytes[2] <= 1500000, JSON.stringify(r.bytes));
  T.log('a window is capped at 500 tabs', r.tabs === 500, String(r.tabs));
  T.log('prune drops the expired and the broken, keeps the rest', JSON.stringify(r.pruned) === '[401]', JSON.stringify(r.pruned));
  T.log('a name given to a session survives the session being written again', r.name === 'Trip planning', String(r.name));

  // ---------- start-up rotation: the session prevSession replaces is kept
  const q = await own.evaluate(async () => {
    const ses = await import(chrome.runtime.getURL('lib/session.js'));
    const L = chrome.storage.local, now = Date.now();
    const w = (b) => ({ wid: 1, b, t: now - 1000, k: 1, active: 0, tabs: [{ u: `https://r${b}.example/p`, ti: 'x' }] });
    const out = {};
    await L.remove(['sessions', 'prevSession', 'lastSession']);
    await L.set({ prevSession: [w(100)], lastSession: [w(200)] });
    await ses.rotateSession(300, { archive: ses.archivePast });
    out.first = [(await ses.getPrevSession())[0].b, (await ses.getPastSessions()).map((s) => s.b), (await L.get('lastSession')).lastSession === undefined];
    await ses.rotateSession(300, { archive: ses.archivePast }); // the worker started again
    out.again = [(await ses.getPrevSession())[0].b, (await ses.getPastSessions()).map((s) => s.b)];
    await L.set({ lastSession: [w(300)] });
    await ses.rotateSession(400, { archive: ses.archivePast });
    out.second = [(await ses.getPrevSession())[0].b, (await ses.getPastSessions()).map((s) => s.b)];
    await L.set({ lastSession: [w(400)] });
    await ses.rotateSession(500, { archive: async () => { throw new Error('disk full'); } });
    out.broken = [(await ses.getPrevSession())[0].b, (await ses.getPastSessions()).map((s) => s.b)];
    return out;
  });
  T.log('start-up: the last session becomes prevSession and the one before it is kept', JSON.stringify(q.first) === '[200,[100],true]', JSON.stringify(q.first));
  T.log('…a second rotation with the same boot changes nothing', JSON.stringify(q.again) === '[200,[100]]', JSON.stringify(q.again));
  T.log('…the next start keeps 200 as well, newest first', JSON.stringify(q.second) === '[300,[200,100]]', JSON.stringify(q.second));
  T.log('…an archive that fails does not stop the rotation', q.broken[0] === 400 && JSON.stringify(q.broken[1]) === '[200,100]', JSON.stringify(q.broken));

  // ---------- the closed-tab log
  const c = await own.evaluate(async () => {
    const st = await import(chrome.runtime.getURL('lib/store.js'));
    const plan = await import(chrome.runtime.getURL('lib/plan.js'));
    const L = chrome.storage.local, now = Date.now(), lim = await plan.limits(), DAY = 86400e3;
    const e = (i, age) => ({ url: `https://e${i}.example/p`, title: 'T' + i, favIconUrl: '', closedAt: now - age });
    const out = {};
    await L.set({ closedlog: [...Array.from({ length: 1500 }, (_, i) => e(i, i * 1000)), e(9999, 40 * DAY)] });
    out.pro1 = (await st.getClosedLog(lim)).length;
    out.free1 = (await st.getClosedLog()).length;
    await L.set({ closedlog: Array.from({ length: 2300 }, (_, i) => e(i, i * 1000)) });
    await st.cleanupClosedLog(lim);
    out.pro2 = (await L.get('closedlog')).closedlog.length;
    await L.set({ closedlog: [e(1, DAY), e(2, 100 * DAY)] });
    await st.cleanupClosedLog(lim);
    out.pro3 = (await L.get('closedlog')).closedlog.map((x) => x.url.slice(8, 10));
    // size: long titles still stay under 1 MB
    await L.set({ closedlog: Array.from({ length: 2000 }, (_, i) => ({ url: 'https://big.example/' + 'p'.repeat(1900) + i, title: 't'.repeat(280), favIconUrl: '', closedAt: now - i * 1000 })) });
    await st.cleanupClosedLog(lim);
    const raw = (await L.get('closedlog')).closedlog;
    out.size = [raw.length, JSON.stringify(raw).length];
    return out;
  });
  T.log('Pro log: 1,500 entries and one 40 days old are all kept; the same log is cut to the last 7 days for Free', c.pro1 === 1501 && c.free1 === 200, JSON.stringify([c.pro1, c.free1]));
  T.log('…at most 2,000 entries', c.pro2 === 2000, String(c.pro2));
  T.log('…nothing older than 90 days', JSON.stringify(c.pro3) === '["e1"]', JSON.stringify(c.pro3));
  T.log('…and under 1 MB however long the entries are', c.size[0] < 2000 && c.size[0] > 100 && c.size[1] <= 1000000, JSON.stringify(c.size));

  // ---------- a real tab close is logged with the plan's limits
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await T.sw.evaluate(() => chrome.storage.local.set({ closedlog: [{ url: 'https://old.example/p', title: 'old', favIconUrl: '', closedAt: Date.now() - 40 * 86400e3 }] }));
  const beta = await T.sw.evaluate(async () => (await chrome.tabs.query({})).find((x) => /beta/.test(x.url)).id);
  await a.bringToFront();
  await T.sw.evaluate((id) => chrome.tabs.remove(id), beta); await sleep(900);
  const log = await local(T, 'closedlog');
  T.log('Pro: closing a tab logs it and keeps the 40-day-old entry', log && log.length === 2 && /beta/.test(log[0].url) && log[1].url === 'https://old.example/p', JSON.stringify(log && log.map((x) => x.url)));
  await T.close();
}

// ---------- Free (the open-source build) keeps nothing extra
{
  const T = await launch(EXT);
  const own = await ownPage(T);
  const r = await own.evaluate(async () => {
    const ses = await import(chrome.runtime.getURL('lib/session.js'));
    const plan = await import(chrome.runtime.getURL('lib/plan.js'));
    const L = chrome.storage.local, now = Date.now();
    const w = (b) => ({ wid: 1, b, t: now - 1000, k: 1, active: 0, tabs: [{ u: `https://r${b}.example/p`, ti: 'x' }] });
    const out = { pro: await plan.isPro(), lim: await plan.limits() };
    await L.remove(['sessions', 'prevSession', 'lastSession']);
    await L.set({ prevSession: [w(100)], lastSession: [w(200)] });
    await ses.rotateSession(300, { archive: ses.archivePast });
    out.kept = [(await ses.getPrevSession())[0].b, (await L.get('sessions')).sessions === undefined, (await ses.getPastSessions()).length];
    await L.set({ sessions: [{ b: 1, t: now - 1000, wins: [w(1)] }] }); // left by an earlier Pro
    await ses.prunePast();
    out.left = (await L.get('sessions')).sessions === undefined;
    return out;
  });
  T.log('Free limits: 7 days, 200 entries, 1 session', r.pro === false && r.lim.closedDays === 7 && r.lim.closedMax === 200 && r.lim.sessions === 1, JSON.stringify(r.lim));
  T.log('Free: the rotation keeps only prevSession, no past sessions', r.kept[0] === 200 && r.kept[1] === true && r.kept[2] === 0, JSON.stringify(r.kept));
  T.log('…and what an earlier Pro left behind is deleted at the next start', r.left === true);
  const c = await own.evaluate(async () => {
    const st = await import(chrome.runtime.getURL('lib/store.js'));
    const L = chrome.storage.local, now = Date.now(), DAY = 86400e3;
    const e = (i, age) => ({ url: `https://e${i}.example/p`, title: 'T', favIconUrl: '', closedAt: now - age });
    await L.set({ closedlog: [...Array.from({ length: 250 }, (_, i) => e(i, i * 1000)), e(900, 3 * DAY), e(901, 8 * 86400e3)] });
    await st.cleanupClosedLog();
    return (await L.get('closedlog')).closedlog.length;
  });
  T.log('Free log: 200 entries at most, nothing older than 7 days', c === 200, String(c));
  await T.close();
}

// ---------- Pro turning off
{
  const T = await launch(proBuild(EXT, K.jwk));
  await licence(T);
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  const own = await ownPage(T);
  await own.evaluate(async () => {
    const ses = await import(chrome.runtime.getURL('lib/session.js'));
    const now = Date.now(), DAY = 86400e3;
    await ses.archivePast([{ wid: 77, b: 777, t: now - DAY, k: 1, active: 0, tabs: [{ u: 'http://localhost/past.html', ti: 'past' }] }]);
    await chrome.storage.local.set({ closedlog: [{ url: 'https://a.example/p', title: 'a', favIconUrl: '', closedAt: now - 2 * DAY }, { url: 'https://b.example/p', title: 'b', favIconUrl: '', closedAt: now - 30 * DAY }] });
  });
  const before = await local(T, 'sessions');
  await T.sw.evaluate(() => chrome.storage.local.remove('licence')); await sleep(300);
  const after = await own.evaluate(async () => {
    const ses = await import(chrome.runtime.getURL('lib/session.js'));
    const st = await import(chrome.runtime.getURL('lib/store.js'));
    const plan = await import(chrome.runtime.getURL('lib/plan.js'));
    await ses.prunePast(); await st.cleanupClosedLog(await plan.limits());
    return { sessions: (await chrome.storage.local.get('sessions')).sessions === undefined, past: (await ses.getPastSessions()).length, log: (await chrome.storage.local.get('closedlog')).closedlog.map((x) => x.url.slice(8, 9)) };
  });
  T.log('Pro off: the past sessions are deleted at the next start', before && before.length === 1 && after.sessions && after.past === 0, JSON.stringify(after));
  T.log('…the closed-tab log is cut to Free\'s last 7 days', JSON.stringify(after.log) === '["a"]', JSON.stringify(after.log));
  // a window of a past session can no longer be asked for. (The switcher's page is the only sender the worker answers;
  // the same message with Pro on is the control.)
  await stubDiscard(T);
  const put = () => own.evaluate(async () => {
    const t0 = Date.now() - 1000;
    await chrome.storage.local.set({ sessions: [{ b: 777, t: t0, wins: [{ wid: 77, b: 777, t: t0, k: 1, active: 0, tabs: [{ u: 'http://localhost/past.html', ti: 'past' }] }] }] });
  });
  // (Tabatha's page in a frame of one of its own pages: on its own, with no launch, it closes itself since 2 Nov)
  await own.evaluate(async (u) => { const f = document.createElement('iframe'); f.src = u; document.body.append(f); await new Promise((r) => { f.onload = r; }); }, await T.sw.evaluate(() => chrome.runtime.getURL('switcher.html')));
  const sw = own.frames().find((x) => x.url().includes('switcher.html'));
  const ask = () => sw.evaluate(() => chrome.runtime.sendMessage({ type: 'tabatha:restore', wins: [{ key: '777:77' }] }));
  const count = () => T.sw.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['normal'] })).length);
  await licence(T); await sleep(300); await put();
  const n0 = await count(); const withPro = await ask(); await sleep(1500); const n1 = await count();
  T.log('control: with Pro on, a window of a past session can be brought back', withPro && withPro.ok && n1 === n0 + 1, JSON.stringify([n0, n1, withPro]));
  await T.sw.evaluate(() => chrome.storage.local.remove('licence')); await sleep(300); await put();
  const noPro = await ask(); await sleep(1500); const n2 = await count();
  T.log('…and with Pro off it can no longer be asked for', n2 === n1 && noPro && noPro.windows === 0, JSON.stringify([n1, n2, noPro]));
  await T.close();
}

// ---------- the restore card: Earlier sessions
{
  const T = await launch(fastWait(proBuild(EXT, K.jwk), 'ext-pro-fast'));
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun(); await licence(T); await stubDiscard(T);
  const own = await ownPage(T);
  const labels = await own.evaluate(() => {
    const f = (d, o) => new Intl.DateTimeFormat('en', o).format(d);
    const y = new Date(); y.setDate(y.getDate() - 1); y.setHours(18, 40, 0, 0);
    const o = new Date(); o.setDate(o.getDate() - 4); o.setHours(10, 5, 0, 0);
    return { yTime: y.getTime(), yLabel: 'Yesterday, ' + f(y, { hour: '2-digit', minute: '2-digit' }), oTime: o.getTime(), oLabel: f(o, { weekday: 'short', day: 'numeric', month: 'short' }) };
  });
  await own.evaluate(async ([yT, oT, urls]) => {
    const ses = await import(chrome.runtime.getURL('lib/session.js'));
    const mk = (b, wid, t, us) => ({ wid, b, t, k: wid, active: 0, tabs: us.map((u, i) => ({ u, ti: 'Old ' + i })) });
    await ses.archivePast([mk(61, 1, oT, [urls[0], urls[1], urls[2], urls[3]])]);
    await chrome.storage.local.set({ sessions: [{ b: 62, t: yT, wins: [mk(62, 1, yT, [urls[4], urls[5]]), mk(62, 2, yT, [urls[0]])] }, ...(await chrome.storage.local.get('sessions')).sessions.map((s) => ({ ...s, name: 'Trip planning' }))] });
  }, [labels.yTime, labels.oTime, ['t1', 't2', 't3', 'gamma', 'delta', 'beta'].map((n) => T.url(n))]);
  const home = { page: a, win: await T.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id) };
  const prev = [win(T, 1, ['alpha', 'beta']), win(T, 2, ['t2', 't3'])];
  await restart(T, prev, home);
  const fr = await waitFrame(T);
  let c = fr && await card(fr);
  T.log('Pro card: "Earlier sessions" lists the real sessions, newest first, with date, windows and tabs; a name after its date', c && c.earlierH === 'Earlier sessions' && c.srows.length === 2
    && c.srows[0][0] === labels.yLabel && c.srows[0][1] === '2 windows · 3 tabs' && c.srows[1][0] === `${labels.oLabel} · “Trip planning”` && c.srows[1][1] === '1 window · 4 tabs', JSON.stringify(c && c.srows));
  T.log('…no Pro lines and no "Go back further" link', c && !c.pickpro && !c.earlierLink && /Pick what comes back/.test(c.p), JSON.stringify(c && [c.pickpro, c.earlierLink]));
  await fr.evaluate(() => document.querySelectorAll('.earlier .srow')[1].click()); await sleep(600);
  c = await card(fr);
  T.log('a row opens that session\'s windows to pick from, with a way back', c && c.p.startsWith(`${labels.oLabel} · “Trip planning”: you had 1 window and 4 tabs.`) && c.rows.length === 1 && c.back[0] === '‹ Back', JSON.stringify(c && [c.p, c.rows, c.back]));
  await fr.evaluate(() => document.querySelector('#dialog > .lnk').click()); await sleep(600);
  c = await card(fr);
  T.log('…Back returns to the last session (its window that is already open is not offered again)', c && c.rows.length === 1 && /Window 2/.test(c.rows[0]) && /When Chrome closed you had 2 windows and 4 tabs/.test(c.p) && !c.back.length, JSON.stringify(c && [c.rows, c.p]));
  await fr.evaluate(() => document.querySelectorAll('.earlier .srow')[1].click()); await sleep(600);
  const before = new Set(await T.sw.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id)));
  await fr.evaluate(() => document.querySelector('#dialog .row .btn.primary').click());
  await sleep(3500);
  const made = await T.sw.evaluate(async (old) => (await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })).filter((x) => !old.includes(x.id)).map((w) => w.tabs.map((x) => x.url.split('/').pop())), [...before]);
  T.log('…Restore brings that session\'s window back', JSON.stringify(made) === '[["t1.html","t2.html","t3.html","gamma.html"]]', JSON.stringify(made));
  await T.close();
}
{
  const T = await launch(fastWait(EXT, 'ext-free-fast'));
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun(); await stubDiscard(T);
  await T.sw.evaluate(() => chrome.storage.local.set({ sessions: [{ b: 62, t: Date.now() - 3600e3, wins: [{ wid: 1, b: 62, t: Date.now() - 3600e3, k: 1, active: 0, tabs: [{ u: 'http://localhost/x.html', ti: 'x' }] }] }] }));
  const home = { page: a, win: await T.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id) };
  await restart(T, [win(T, 1, ['alpha', 'beta']), win(T, 2, ['t2', 't3'])], home);
  const fr = await waitFrame(T);
  const c = fr && await card(fr);
  T.log('Free card: no session rows (even with some left in storage), the quiet "Go back further with Pro" link', c && c.srows.length === 0 && c.earlierLink === 'Go back further with Pro →', JSON.stringify(c && [c.srows, c.earlierLink]));
  await T.close();
}

// ---------- the closed-tab memory line under "Recently closed"
const crumb = (f) => f.evaluate(() => {
  const c = document.querySelector('#closed-section .crumb'), s = document.getElementById('closed-section');
  return { shown: !!c && !c.hidden && !s.hidden, text: c ? c.textContent : '', tag: !!(c && c.querySelector('.protag')), link: c && c.querySelector('.lnk') ? c.querySelector('.lnk').textContent : '', h: document.getElementById('closed-h').textContent,
    cards: document.querySelectorAll('#closed-grid .card').length, blur: [...(c ? c.querySelectorAll('*') : [])].some((x) => /blur/.test(getComputedStyle(x).filter)) };
});
const seedClosed = (T, extra = []) => T.sw.evaluate(async ([urls, more]) => {
  const now = Date.now();
  await chrome.storage.local.set({ closedlog: [...urls.map((u, i) => ({ url: u, title: 'Gamma ' + i, favIconUrl: '', closedAt: now - (i + 1) * 600e3 })), ...more.map(([u, ti, age]) => ({ url: u, title: ti, favIconUrl: '', closedAt: now - age }))] });
}, [[T.url('gamma')], extra]);
const closeSw = async (T, a) => { for (let i = 0; i < 4 && (await T.isOpen(a)); i++) { await a.keyboard.press('Escape'); await sleep(500); } };
const dayKey = (off = 0) => { const d = new Date(Date.now() + off); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
{
  const T = await launch(EXT);
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  const f = () => T.frame(a);
  await seedClosed(T);
  await T.tap(a);
  let c = await crumb(f());
  T.log('Free: not searching, no memory line', !c.shown, JSON.stringify(c));
  await a.keyboard.type('ga'); await sleep(400);
  c = await crumb(f());
  T.log('…two letters: still none', !c.shown, JSON.stringify(c));
  await a.keyboard.type('m'); await sleep(700);
  c = await crumb(f());
  T.log('…three letters: "Closed it more than a week ago? Pro remembers 90 days →", under Recently closed, quiet (no button, no blur)', c.shown && c.text === 'Closed it more than a week ago?Pro remembers 90 days →' && c.link === 'Pro remembers 90 days →' && !c.tag && !c.blur && c.cards === 1, JSON.stringify(c));
  T.log('…the heading says 7 days', c.h === 'Closed in the last 7 days', c.h);
  const promo = await local(T, 'promo');
  T.log('…it is counted for today (once a day)', promo && promo.day && promo.day.closedmem === dayKey(), JSON.stringify(promo && promo.day));
  await a.keyboard.press('Backspace'); await a.keyboard.press('Backspace'); await a.keyboard.press('Backspace'); await sleep(400);
  c = await crumb(f());
  T.log('…cleared: gone', !c.shown);
  await a.keyboard.type('gamm'); await sleep(600);
  c = await crumb(f());
  T.log('…typing again in the same open: it stays (it is not a second mention)', c.shown, JSON.stringify(c));
  await f().evaluate(() => document.querySelector('#closed-section .crumb .lnk').click()); await sleep(1500);
  const urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => x.url || x.pendingUrl));
  T.log('…the link opens the Pro page (from=closed-memory)', urls.some((u) => /viewtabatha\.com\/pro\?.*from=closed-memory/.test(u)), JSON.stringify(urls.filter((u) => /pro/.test(u))));
  // the same day, a new open: not again
  await a.bringToFront(); if (!(await T.isOpen(a))) await T.tap(a);
  await a.keyboard.type('gamm'); await sleep(700);
  c = await crumb(f());
  T.log('later the same day: not shown again', !c.shown, JSON.stringify(c));
  // yesterday's mention does not count; nothing closed matches: the line is still there
  await closeSw(T, a);
  await T.sw.evaluate((y) => chrome.storage.local.set({ promo: { day: { closedmem: y }, quietUntil: 0, stepShown: false, peekAt: 0 } }), dayKey(-DAY));
  await T.tap(a);
  await a.keyboard.type('qqqq'); await sleep(700);
  c = await crumb(f());
  T.log('next day, nothing closed matches: the line shows anyway (that is when it matters)', c.shown && c.cards === 0 && /Pro remembers 90 days/.test(c.text), JSON.stringify(c));
  // quiet after "Not right now"
  await closeSw(T, a);
  await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: Date.now() + 5 * 86400e3, stepShown: false, peekAt: 0 } }));
  await T.tap(a);
  await a.keyboard.type('gamm'); await sleep(700);
  c = await crumb(f());
  T.log('while Pro is quiet (14 days after "Not right now"): not shown', !c.shown, JSON.stringify(c));
  await T.close();
}
{
  const T = await launch(proBuild(EXT, K.jwk));
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun(); await licence(T);
  const f = () => T.frame(a);
  await sleep(300);
  await T.sw.evaluate(() => chrome.storage.local.set({ closedlog: [] }));
  await T.tap(a);
  let c = await crumb(f());
  T.log('Pro: nothing closed, no line', !c.shown, JSON.stringify(c));
  await closeSw(T, a);
  await seedClosed(T, [[T.url('delta'), 'Delta notes from last month', 40 * DAY]]);
  await T.tap(a);
  c = await crumb(f());
  T.log('Pro: a PRO mark and "Search reaches 90 days of closed tabs.", no link, no price', c.shown && c.tag && c.text === 'PROSearch reaches 90 days of closed tabs.' && !c.link, JSON.stringify(c));
  await a.keyboard.type('delta'); await sleep(700);
  c = await crumb(f());
  T.log('…search finds a tab closed 40 days ago, under "Closed in the last 90 days"', c.shown && c.cards === 1 && c.h === 'Closed in the last 90 days', JSON.stringify(c));
  const promo = await local(T, 'promo');
  T.log('…and nothing is counted as a Pro mention', !promo || !promo.day || !promo.day.closedmem, JSON.stringify(promo && promo.day));
  await a.keyboard.press('Escape'); await sleep(500);
  await T.close();
}
{
  // the open-source build with a licence in storage can't turn Pro on: still Free's 7 days, still the Free line
  const T = await launch(EXT);
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await T.sw.evaluate(async (n) => { await chrome.storage.local.set({ licence: n }); }, await K.sign(note()));
  await seedClosed(T, [[T.url('delta'), 'Delta notes from last month', 40 * DAY]]);
  await T.tap(a);
  await a.keyboard.type('delta'); await sleep(700);
  const c = await crumb(T.frame(a));
  T.log('open-source build with a licence in storage: the 40-day-old tab is not there and the Free line is', c.cards === 0 && /Pro remembers 90 days/.test(c.text), JSON.stringify(c));
  await T.close();
}
