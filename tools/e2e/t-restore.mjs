// 1.3.7 part G: bringing windows back.
// - The rules on their own: the 60% rule, the snapshot's shape and limits (500 tabs a window with the active one kept,
//   1 MB in all, no popups / incognito / New Tab pages), and the start-up rotation lastSession → prevSession.
// - The snapshot in real Chrome (windows, pinned, active, tab groups), and a closed window going into `closedwins`
//   while the snapshot waits 10 s before dropping it.
// - The left list: "Closed windows". Free: the latest two + a quiet "N more closed windows" line (then a Pro link, no
//   blur); a window mostly open again is left out; a click brings it back asleep (pinned, its group, the tab it showed
//   awake) and the duplicate note leaves its pages alone. Pro: all of them.
// - The start-up card. The harness can't restart Chrome or fire runtime.onStartup (see t-update), so each "restart"
//   is set up by hand the way onStartup leaves things (a new bootAt, the snapshot hold, prevSession) and the real
//   entry point runs: the start-up focus wait (storage.session startupWait) and a real focus change. Chrome's 20 s
//   to restore its own windows is 3 s in this copy (RESTORE_WAIT_MS). Free: only the missing windows, the first two
//   offered with windows and tabs to tick, "You have N more windows" for the rest; the worker brings back no others
//   (25 Oct, the owner); the Pro line once a day. Settings off: no card. Pro: choose windows and tabs. The snapshot is held (not
//   written) until the check is done, and a hold that runs out without the check settles on the next snapshot.
// Chrome's real discard kills Playwright's page, so chrome.tabs.discard is stubbed in the worker and recorded.
import fs from 'node:fs';
import path from 'node:path';
import { launch, S, withTabGroups, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();

function fastWait(dir, name) {
  const d = name ? path.join(S, name) : dir;
  if (name) { fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(dir, d, { recursive: true }); }
  const p = path.join(d, 'lib', 'constants.js'); const s = fs.readFileSync(p, 'utf8');
  const o = s.replace('RESTORE_WAIT_MS: 20000,', 'RESTORE_WAIT_MS: 3000,'); if (o === s) throw new Error('RESTORE_WAIT_MS not found');
  fs.writeFileSync(p, o); return d;
}
const local = (T, k) => T.sw.evaluate((x) => chrome.storage.local.get(x).then((o) => o[x]), k);
const stubDiscard = (T) => T.sw.evaluate(() => { self.__disc = []; chrome.tabs.discard = async (id) => { self.__disc.push(id); return chrome.tabs.get(id); }; });
const discarded = (T) => T.sw.evaluate(() => self.__disc.slice());
// The switcher, wherever it is (an overlay frame in a page, or its own window).
const swFrame = (T) => { for (const p of T.ctx.pages()) { if (p.isClosed()) continue; if (p.url().includes('switcher.html')) return p.mainFrame(); const f = T.frame(p); if (f) return f; } return null; };
// …once it has been on screen long enough to take clicks (the overlay ignores clicks in its first moments: clickjacking guard).
async function waitFrame(T, ms = 12000) { const until = Date.now() + ms; while (Date.now() < until) { const f = swFrame(T); if (f && await f.evaluate(() => !document.getElementById('app').hidden).catch(() => false)) { await sleep(1500); return f; } await sleep(250); } return null; }
const card = (f) => f.evaluate(() => {
  const d = document.getElementById('dialog');
  if (document.getElementById('modal').hidden || !d.classList.contains('restore')) return null;
  const go = d.querySelector('.row .btn.primary');
  return {
    text: d.textContent, h3: d.querySelector('h3').textContent, p: d.querySelector('h3 + p').textContent,
    rows: [...d.querySelectorAll('.rcard')].map((r) => r.querySelector('.rname').textContent + ' · ' + r.querySelector('.rcount').textContent),
    go: go && { label: go.firstChild.textContent, meta: go.querySelector('.bmeta').textContent },
    boxes: d.querySelectorAll('input[type=checkbox]').length, pickpro: d.querySelector('.pickpro')?.textContent || '',
    earlier: d.querySelector('.earlier')?.textContent || '', solo: document.documentElement.classList.contains('solo'),
    blur: [...d.querySelectorAll('*')].some((x) => /blur/.test(getComputedStyle(x).filter)),
  };
});
// Set things up the way runtime.onStartup leaves them, with `prev` as the session before, then focus a new window.
// The focus change goes to a new window and straight back to the first one (headless Chromium never confirms an overlay
// in another window as visible, and the card would move into Tabatha's own window).
async function restart(T, prev, { restoreOffer = true, startup = true, page = 'alpha', home } = {}) { // (startup off means nothing at start, the card included: 1 Nov)
  await T.sw.evaluate(async ([p, ro, su]) => {
    const now = Date.now();
    await chrome.storage.session.set({ bootAt: now, snapHold: { until: now + 120000, settled: false }, startupWait: { until: now + 60000 } });
    await chrome.storage.session.remove('lastOpen');
    const prefs = (await chrome.storage.local.get('prefs')).prefs || {};
    await chrome.storage.local.set({ prevSession: p, closedwins: [], lastSession: [{ wid: 999, t: 1, b: 1, k: 1, tabs: [{ u: 'https://marker.example/', ti: 'marker' }], active: 0 }], prefs: { ...prefs, restoreOffer: ro, startup: su } });
  }, [prev, restoreOffer, startup]);
  await T.sw.evaluate(async ([u, w1]) => { await chrome.windows.create({ url: u, focused: true }); await chrome.windows.update(w1, { focused: true }); }, [T.url(page), home.win]); // the focus change runs the start-up check
  await home.page.bringToFront();
}
const win = (T, wid, urls, o = {}) => ({ wid, t: Date.now() - 3600e3, b: 111, k: wid, tabs: urls.map((u, i) => ({ u: u.startsWith('http') ? u : T.url(u), ti: 'Page ' + u + i })), active: 0, ...o });

// ---------- the rules on their own
{
  const T = await launch(EXT);
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const r = await own.evaluate(async () => {
    const m = await import(chrome.runtime.getURL('lib/session.js'));
    const u = (i) => `https://s${i}.example/p`;
    const w = (n) => ({ wid: 1, b: 5, t: 5, k: 1, active: 0, tabs: Array.from({ length: n }, (_, i) => ({ u: u(i), ti: 't' })) });
    const open = (n) => new Set(Array.from({ length: n }, (_, i) => u(i)));
    const big = { id: 7, type: 'normal', incognito: false, tabs: Array.from({ length: 600 }, (_, i) => ({ id: i, url: u(i), title: 'x', active: i === 550 })) };
    const snap = m.snapshotOf([
      big,
      { id: 8, type: 'popup', incognito: false, tabs: [{ id: 1, url: u(1), active: true }] },
      { id: 9, type: 'normal', incognito: true, tabs: [{ id: 2, url: u(2), active: true }] },
      { id: 10, type: 'normal', incognito: false, tabs: [{ id: 3, url: 'chrome://newtab/', active: true }, { id: 4, url: 'about:blank' }, { id: 5, url: u(5), pinned: true, groupId: 3 }] },
    ], { boot: 42, groups: new Map([[3, { title: 'G', color: 'red' }]]) });
    const huge = Array.from({ length: 20 }, (_, k) => ({ id: k, type: 'normal', incognito: false, tabs: Array.from({ length: 500 }, (_, i) => ({ id: i, url: u(i) + '?' + 'q'.repeat(150), title: 'T'.repeat(200), active: i === 0 })) }));
    const fit = m.snapshotOf(huge, { boot: 1 });
    // rotation: last session (another boot) → prevSession, once
    await chrome.storage.local.set({ lastSession: [w(2)] });
    await m.rotateSession(6);
    const a = await chrome.storage.local.get(['lastSession', 'prevSession']);
    await chrome.storage.local.set({ lastSession: [{ ...w(3), b: 6 }] });
    await m.rotateSession(6);
    const b = await chrome.storage.local.get(['lastSession', 'prevSession']);
    return {
      r6: m.isBack(w(10), open(6)), r5: m.isBack(w(10), open(5)), miss: m.missingWindows([w(10), { ...w(4), wid: 2 }], open(3)).map((x) => x.wid),
      n: snap.length, bigTabs: snap[0].tabs.length, bigActive: snap[0].tabs[snap[0].active].u === u(550), b: snap[0].b,
      small: snap[1] && { tabs: snap[1].tabs, gs: snap[1].gs },
      fitBytes: JSON.stringify(fit).length, fitWins: fit.length,
      rotA: { last: a.lastSession || null, prev: (a.prevSession || []).map((x) => x.b) }, rotB: { last: (b.lastSession || []).length, prev: (b.prevSession || []).map((x) => x.b) },
      junk: m.cleanWin({ wid: 'x' }) === null && m.cleanWin({ wid: 1, b: 2, tabs: [{ u: 'javascript:alert(1)' }] }) === null,
    };
  });
  T.log('60% rule: 6 of 10 pages open = back, 5 of 10 = missing', r.r6 === true && r.r5 === false, JSON.stringify(r));
  T.log('missingWindows() keeps only the windows not back', JSON.stringify(r.miss) === '[1]', JSON.stringify(r.miss));
  T.log('snapshot: no popup, no incognito window', r.n === 2);
  T.log('snapshot: at most 500 tabs a window, and the tab it showed is kept', r.bigTabs === 500 && r.bigActive, `${r.bigTabs} ${r.bigActive}`);
  T.log('snapshot: no New Tab or blank pages; pinned and group kept; boot id on each window', r.small && r.small.tabs.length === 1 && r.small.tabs[0].pin === 1 && r.small.tabs[0].g === 0 && r.small.gs[0].ti === 'G' && r.small.gs[0].c === 'red' && r.b === 42, JSON.stringify(r.small));
  T.log('snapshot: under 1 MB in all (windows dropped from the end)', r.fitBytes <= 1000000 && r.fitWins > 0 && r.fitWins < 20, `${r.fitBytes} bytes, ${r.fitWins} windows`);
  T.log('start-up: the last session (another boot) becomes prevSession and lastSession is cleared', r.rotA.last === null && JSON.stringify(r.rotA.prev) === '[5]', JSON.stringify(r.rotA));
  T.log('…and a snapshot of this same boot is never rotated over it', r.rotB.last === 1 && JSON.stringify(r.rotB.prev) === '[5]', JSON.stringify(r.rotB));
  T.log('a stored window that isn\'t one (or has only pages Chrome won\'t open) is dropped', r.junk);
  await T.close();
}

// ---------- Free: snapshot, closed windows, the left list, the start-up card
{
  const T = await launch(fastWait(withTabGroups(EXT), 'ext-restore'));
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await stubDiscard(T);
  const home = { page: a, win: await T.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id) };
  const w2 = await T.sw.evaluate(async (urls) => {
    const w = await chrome.windows.create({ url: urls, focused: false });
    const tabs = await chrome.tabs.query({ windowId: w.id });
    await chrome.tabs.update(tabs[0].id, { pinned: true });
    const gid = await chrome.tabs.group({ tabIds: [tabs[1].id, tabs[2].id], createProperties: { windowId: w.id } });
    await chrome.tabGroups.update(gid, { title: 'Work', color: 'blue' });
    await chrome.tabs.update(tabs[3].id, { active: true }); // it shows beta (open in the first window too)
    await chrome.windows.create({ url: urls[0], type: 'popup', focused: false });
    await chrome.tabs.create({ url: 'chrome://newtab/', windowId: w.id, active: false });
    return w.id;
  }, [T.url('gamma'), T.url('delta'), T.url('t1'), T.url('beta')]);
  await a.bringToFront();
  await sleep(5000);
  let last = await local(T, 'lastSession');
  const boot = await T.sw.evaluate(() => chrome.storage.session.get('bootAt').then((o) => o.bootAt));
  const s2 = last && last.find((x) => x.wid === w2);
  T.log('the open windows are written down (lastSession), the popup left out', Array.isArray(last) && last.length === 2 && last.every((x) => x.b === boot), JSON.stringify(last && last.map((x) => [x.wid, x.tabs.length])));
  T.log('…its pages in order, no New Tab page, pinned and the tab it showed', s2 && s2.tabs.map((x) => x.u.split('/').pop()).join() === 'gamma.html,delta.html,t1.html,beta.html' && s2.tabs[0].pin === 1 && s2.active === 3, JSON.stringify(s2));
  T.log('…and its tab group', s2 && s2.gs && s2.gs[0].ti === 'Work' && s2.gs[0].c === 'blue' && s2.tabs[1].g === 0 && s2.tabs[2].g === 0 && s2.tabs[3].g === undefined, JSON.stringify(s2 && s2.gs));

  // a window closes
  await T.sw.evaluate((id) => chrome.windows.remove(id), w2);
  await sleep(1500);
  let cw = await local(T, 'closedwins');
  T.log('a closed window goes into closedwins (as written down)', Array.isArray(cw) && cw.length === 1 && cw[0].wid === w2 && cw[0].tabs.length === 4 && cw[0].closedAt > Date.now() - 10000, JSON.stringify(cw && cw.map((x) => x.wid)));
  await sleep(3000);
  last = await local(T, 'lastSession');
  T.log('…and the snapshot waits 10 s before dropping it (Chrome quitting closes windows one by one)', last.some((x) => x.wid === w2));
  await sleep(8000);
  last = await local(T, 'lastSession');
  T.log('…then drops it', !last.some((x) => x.wid === w2) && last.length === 1, JSON.stringify(last.map((x) => x.wid)));

  // the left list (Free): the latest, a quiet line for the rest; one mostly open again is not listed
  await T.sw.evaluate(async ([older, back]) => { const cur = (await chrome.storage.local.get('closedwins')).closedwins; await chrome.storage.local.set({ closedwins: [...cur, ...older, back] }); },
    [[win(T, 901, ['t2', 't3'], { closedAt: Date.now() - 86400e3 }), win(T, 902, ['t3'], { closedAt: Date.now() - 2 * 86400e3 })], win(T, 903, ['alpha', 'beta', 't3'], { closedAt: Date.now() - 3600e3 })]);
  await T.sw.evaluate(() => chrome.storage.session.set({ bootAt: Date.now() - 600000 })); // the duplicate note is quiet just after a boot: not now
  await T.tap(a);
  const f = () => T.frame(a);
  const list = await f().evaluate(() => ({ head: document.querySelector('#wins .whead')?.textContent, rows: [...document.querySelectorAll('#wins .cwin')].map((b) => b.textContent), more: document.querySelector('#wins .cwmore')?.textContent, blur: [...document.querySelectorAll('#wins *')].some((x) => /blur/.test(getComputedStyle(x).filter)) }));
  T.log('left list: "Closed windows" under the open ones', list.head === 'Closed windows', JSON.stringify(list));
  T.log('…Free: the latest two (Window 2 · 4 tabs first)', list.rows.length === 2 && /^Window 2/.test(list.rows[0]) && /4 tabs/.test(list.rows[0]), JSON.stringify(list.rows));
  T.log('…a quiet "1 more closed window" (the one mostly open again is not counted), no blur', list.more === '1 more closed window' && !list.blur, list.more);
  await f().evaluate(() => document.querySelector('#wins .cwmore').click()); await sleep(200);
  const pl = await f().evaluate(() => ({ link: document.querySelector('#wins .more-pro .lnk')?.textContent, btn: !!document.querySelector('#wins .more-pro .pixbtn') }));
  T.log('…clicking it says "Bring back any closed window with Pro →" (a link, not a button)', pl.link === 'Bring back any closed window with Pro →' && !pl.btn, JSON.stringify(pl));
  const before = new Set(await T.sw.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id)));
  await f().evaluate(() => document.querySelector('#wins .cwin').click());
  await sleep(3500);
  const back = await T.sw.evaluate(async (old) => { const w = (await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })).find((x) => !old.includes(x.id)); return w && { id: w.id, focused: w.focused, tabs: w.tabs.map((x) => ({ id: x.id, u: x.url.split('/').pop(), pin: x.pinned, g: x.groupId, active: x.active })) }; }, [...before]);
  T.log('a click on it brings the window back: its pages in order, the New Tab page gone', back && back.tabs.map((x) => x.u).join() === 'gamma.html,delta.html,t1.html,beta.html', JSON.stringify(back));
  T.log('…pinned tab pinned, the tab it showed active, the window not focused', back && back.tabs[0].pin && back.tabs[3].active && back.focused === false);
  const grp = back && await T.sw.evaluate((g) => (g >= 0 ? chrome.tabGroups.get(g).then((x) => ({ title: x.title, color: x.color })) : null), back.tabs[1].g);
  T.log('…its tab group regrouped (Work, blue)', grp && grp.title === 'Work' && grp.color === 'blue' && back.tabs[1].g === back.tabs[2].g && back.tabs[3].g === -1, JSON.stringify(grp));
  const disc = await discarded(T); const slept = await T.sw.evaluate(() => chrome.storage.session.get('slept').then((o) => o.slept || []));
  const ids = back ? back.tabs.map((x) => x.id) : [];
  T.log('…the other tabs put to sleep (and listed as sleeping), the one it showed awake', back && [ids[0], ids[1], ids[2]].every((id) => disc.includes(id) && slept.includes(id)) && !disc.includes(ids[3]), `discarded ${JSON.stringify(disc)}`);
  const own = await T.sw.evaluate(() => chrome.storage.session.get('ownTabs').then((o) => o.ownTabs || []));
  const betaPage = T.ctx.pages().find((p) => !p.isClosed() && p.url() === T.url('beta') && p !== T.ctx.pages()[1]);
  const noteOn = betaPage ? await betaPage.evaluate(() => !!document.querySelector('div[style*="2147483646"]')).catch(() => false) : false;
  T.log('…its pages are Tabatha\'s own: no duplicate note on the restored beta page', ids.every((id) => own.includes(id)) && !noteOn, `own ${own.length} note ${noteOn}`);
  cw = await local(T, 'closedwins');
  T.log('…and it leaves the closed-windows list', !cw.some((x) => x.wid === w2) && cw.length === 3, JSON.stringify(cw.map((x) => x.wid)));
  if (await T.isOpen(a)) await a.keyboard.press('Escape');

  // ---------- the start-up card (Free)
  const prev = [win(T, 1, ['alpha', 'beta']), win(T, 2, ['t2', 't3']), win(T, 3, [T.url('gamma') + '?s=1', T.url('gamma') + '?s=2', T.url('gamma') + '?s=3'], { active: 1 })];
  prev[2].tabs[0].pin = 1;
  await restart(T, prev, { home });
  await sleep(1200);
  last = await local(T, 'lastSession');
  T.log('start-up: while Chrome may still be restoring, nothing is written over the session', last.length === 1 && last[0].wid === 999, JSON.stringify(last.map((x) => x.wid)));
  let fr = await waitFrame(T);
  let c = fr && await card(fr);
  T.log('the restore card opens by itself, alone over the page', !!c && c.solo && c.h3 === 'Welcome back.', JSON.stringify(c));
  T.log('…"When Chrome closed you had 3 windows and 7 tabs. Pick what comes back:"', c && c.p === 'When Chrome closed you had 3 windows and 7 tabs. Pick what comes back:', c && c.p);
  T.log('…lists only the missing windows (Window 1 is back: its pages are open)', c && JSON.stringify(c.rows) === JSON.stringify(['Window 2 · 2 tabs', 'Window 3 · 3 tabs']), JSON.stringify(c && c.rows));
  T.log('…"Restore 2 windows" with "5 tabs" in small text; Free ticks windows and tabs too (2 windows + 5 tabs)', c && c.go.label === 'Restore 2 windows' && c.go.meta === '5 tabs' && c.boxes === 7, JSON.stringify(c && [c.go, c.boxes]));
  T.log('…two windows missing: no "more windows" line; the quiet "Earlier sessions · Go back further with Pro →"', c && c.pickpro === '' && c.earlier === 'Earlier sessions' + 'Go back further with Pro →' && !c.blur, `${c && c.pickpro} | ${c && c.earlier}`);
  cw = await local(T, 'closedwins');
  last = await local(T, 'lastSession');
  T.log('the missing windows went into the closed-windows list, and snapshots run again', cw.filter((x) => x.b === 111).map((x) => x.wid).sort().join() === '2,3' && !last.some((x) => x.wid === 999), JSON.stringify([cw.map((x) => x.wid), last.map((x) => x.wid)]));
  const promo = await local(T, 'promo');
  T.log('…the Pro mention is counted for today (once a day)', promo && promo.day && typeof promo.day.restore === 'string');
  const before2 = new Set(await T.sw.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id)));
  await T.sw.evaluate(() => { self.__disc.length = 0; });
  await fr.evaluate(() => document.querySelector('#dialog .row .btn.primary').click());
  await sleep(300);
  const prog = await fr.evaluate(() => !!document.querySelector('#dialog .prog') || document.getElementById('toast').textContent).catch(() => 'gone');
  let toastText = '';
  for (let i = 0; i < 40 && !/Restored|couldn/.test(toastText); i++) { await sleep(200); toastText = await fr.evaluate(() => { const x = document.getElementById('toast'); return x.hidden ? '' : x.textContent; }).catch(() => ''); }
  await sleep(1500);
  const made = await T.sw.evaluate(async (old) => (await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })).filter((x) => !old.includes(x.id)).map((w) => w.tabs.map((x) => ({ id: x.id, u: x.url.split('/').pop(), pin: x.pinned, active: x.active }))), [...before2]);
  T.log('Restore: a progress bar while it works', prog === true || /Restored/.test(String(prog)), String(prog));
  T.log('…both windows back, their pages in order', made.length === 2 && made.map((w) => w.map((x) => x.u).join()).sort().join(' | ') === 'gamma.html?s=1,gamma.html?s=2,gamma.html?s=3 | t2.html,t3.html', JSON.stringify(made));
  const w3 = made.find((w) => w.length === 3) || [];
  const d2 = await discarded(T);
  T.log('…pinned kept, the tab each window showed awake, the rest asleep', w3[0] && w3[0].pin && w3[1].active && !d2.includes(w3[1].id) && d2.includes(w3[0].id) && d2.includes(w3[2].id), JSON.stringify(d2));
  T.log('…the toast "Restored 2 windows (asleep)."', toastText === 'Restored 2 windows (asleep).', toastText);
  cw = await local(T, 'closedwins');
  T.log('…and they leave the closed-windows list', !cw.some((x) => x.b === 111 && (x.wid === 2 || x.wid === 3)), JSON.stringify(cw.map((x) => x.wid)));
  await sleep(2500);
  T.log('…then Tabatha closes', !swFrame(T));
  await T.sw.evaluate((ids) => Promise.all(ids.map((w) => chrome.windows.remove(w).catch(() => {}))), await T.sw.evaluate(async (old) => (await chrome.windows.getAll()).filter((x) => !old.includes(x.id)).map((x) => x.id), [...before2]));
  await sleep(500); // (closed again, so the next "restart" finds them missing)

  // Settings off: no card
  await restart(T, prev, { restoreOffer: false, startup: false, home });
  await sleep(6000);
  cw = await local(T, 'closedwins'); last = await local(T, 'lastSession');
  T.log('"Offer to bring back windows" off: no card', !swFrame(T));
  T.log('…the missing windows still go into the closed-windows list, and snapshots run again', cw.filter((x) => x.b === 111).length === 2 && !last.some((x) => x.wid === 999), JSON.stringify(cw.map((x) => x.wid)));
  await T.sw.evaluate(() => chrome.storage.local.set({ closedwins: [] }));
  // 1 Nov (uninstall answers: "it opens every time, though I turned it off"): "Open Tabatha when Chrome starts" off means
  // nothing opens at start, even with the restart offer on; the missing windows still go into the list
  await restart(T, prev, { restoreOffer: true, startup: false, home });
  await sleep(6000);
  cw = await local(T, 'closedwins');
  T.log('"Open Tabatha when Chrome starts" off: no card either, though the restart offer is on', !swFrame(T) && !T.ctx.pages().some((p) => !p.isClosed() && p.url().includes('switcher.html')));
  T.log('…the missing windows still go into the closed-windows list', cw.filter((x) => x.b === 111).length === 2, JSON.stringify(cw.map((x) => x.wid)));

  // the card again the same day: no Pro lines
  await restart(T, prev, { home });
  fr = await waitFrame(T);
  c = fr && await card(fr);
  T.log('a second card the same day: the same windows, no Pro lines (once a day)', c && c.rows.length === 2 && !c.pickpro && !c.earlier, JSON.stringify(c));
  if (fr) await fr.evaluate(() => [...document.querySelectorAll('#dialog .row .btn')].find((b) => b.textContent === 'Not now').click());
  await sleep(800);
  const closedNow = !swFrame(T);
  // (the card opens before Chrome is done: the missing windows are written down once the check settles, a moment later)
  for (let i = 0; i < 20 && (cw = await local(T, 'closedwins') || []).filter((x) => x.b === 111).length < 2; i++) await sleep(300);
  T.log('"Not now" closes; the windows stay in the closed-windows list', closedNow && cw.filter((x) => x.b === 111).length === 2, JSON.stringify(cw.map((x) => x.wid)));

  // Chrome never got focus: the hold runs out, and the next snapshot settles
  await T.sw.evaluate(async (p) => {
    const now = Date.now();
    await chrome.storage.session.set({ bootAt: now, snapHold: { until: now - 1, settled: false } });
    await chrome.storage.local.set({ prevSession: p, closedwins: [], lastSession: [{ wid: 999, t: 1, b: 1, k: 1, tabs: [{ u: 'https://marker.example/', ti: 'm' }], active: 0 }] });
    await chrome.tabs.create({ url: 'about:blank', active: false });
  }, prev);
  await sleep(4500);
  cw = await local(T, 'closedwins'); last = await local(T, 'lastSession');
  T.log('no focus at start-up: once the hold runs out, the next snapshot notes the missing windows, then writes', cw.filter((x) => x.b === 111).length === 2 && !last.some((x) => x.wid === 999), JSON.stringify([cw.map((x) => x.wid), last.map((x) => x.wid)]));
  // 1.3.9: "Don't show again" on the card turns the offer off (Settings' switch), says so, and closes
  await restart(T, prev, { home });
  fr = await waitFrame(T);
  const nev = fr && await fr.evaluate(async () => { const b = document.getElementById('rs-never'); const l = b && b.textContent; if (b) b.click(); await new Promise((r) => setTimeout(r, 300)); const x = document.getElementById('toast'); return { l, toast: x.hidden ? '' : x.textContent }; }).catch(() => null);
  await sleep(2600);
  T.log('"Don\'t show again" on the card: the offer goes off, a toast says Settings brings it back, the card closes', !!nev && nev.l === 'Don’t show again' && nev.toast === 'Turned off. Settings can turn it back on.' && (await local(T, 'prefs')).restoreOffer === false && !swFrame(T), JSON.stringify(nev));

  // Free with four windows missing: the first two are offered, "You have 2 more windows."; the worker brings back no other
  const B = { b: 222 }; // (its own boot: the worker remembers windows it brought back a minute ago by boot + id)
  const prev4 = [win(T, 1, ['alpha', 'beta'], B), ...[2, 3, 4, 5].map((k) => win(T, k, [T.url('t2') + '?w=' + k], B))];
  await restart(T, prev4, { home });
  fr = await waitFrame(T);
  c = fr && await card(fr);
  T.log('Free, 4 windows missing: two cards (Window 2, Window 3) and "You have 2 more windows. PRO Choose from all of them with Pro →"', c && JSON.stringify(c.rows) === JSON.stringify(['Window 2 · 1 tab', 'Window 3 · 1 tab']) && c.pickpro === 'You have 2 more windows.' + 'PRO' + 'Choose from all of them with Pro →', JSON.stringify(c && [c.rows, c.pickpro]));
  const tick = fr && await fr.evaluate(async () => { const box = document.querySelector('#dialog .rcard .rbox'); box.click(); await new Promise((r) => setTimeout(r, 100)); const g = document.querySelector('#dialog .row .btn.primary'); return g.firstChild.textContent; });
  T.log('…unticking one: "Restore 1 window"', tick === 'Restore 1 window', String(tick));
  for (let i = 0; i < 20 && ((await local(T, 'closedwins')) || []).filter((x) => x.b === 222).length < 4; i++) await sleep(300);
  const asked = fr && await fr.evaluate(async () => {
    const { MSG } = await import('./lib/constants.js'); const { winKey } = await import('./lib/session.js');
    const p = (await chrome.storage.local.get('prevSession')).prevSession;
    const n0 = (await chrome.windows.getAll()).length;
    const third = await chrome.runtime.sendMessage({ type: MSG.RESTORE, wins: [{ key: winKey(p[3]) }, { key: winKey(p[4]) }] });
    const n1 = (await chrome.windows.getAll()).length;
    const first = await chrome.runtime.sendMessage({ type: MSG.RESTORE, wins: [{ key: winKey(p[1]) }] });
    return { third, first, n0, n1 };
  });
  T.log('the worker: Free asking for the 3rd and 4th missing windows brings back nothing (also from the closed list)', asked && asked.third.windows === 0 && asked.n1 === asked.n0, JSON.stringify(asked));
  T.log('…asking for the first one brings it back', asked && asked.first.windows === 1, JSON.stringify(asked && asked.first));
  if (fr) await fr.evaluate(() => [...document.querySelectorAll('#dialog .row .btn')].find((b) => b.textContent === 'Not now')?.click()).catch(() => {});
  await sleep(800);
  await T.sw.evaluate(async () => { for (const w of await chrome.windows.getAll({ populate: true })) if (w.tabs.some((x) => /t2\.html\?w=/.test(x.url || x.pendingUrl || ''))) await chrome.windows.remove(w.id).catch(() => {}); });
  await sleep(4000); // (let the start-up check and the restore finish before the next set-up)

  await T.close();
}

// ---------- Pro: choose windows and tabs; every closed window in the left list
{
  const T = await launch(fastWait(proBuild(EXT, K.jwk)));
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  await stubDiscard(T);
  const home = { page: a, win: await T.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id) };
  const prev = [win(T, 1, ['alpha', 'beta']), win(T, 2, ['t2', 't3']), win(T, 3, [T.url('gamma') + '?s=1', T.url('gamma') + '?s=2'])];
  await restart(T, prev, { home });
  const fr = await waitFrame(T);
  const c = fr && await card(fr);
  T.log('Pro card: "…Pick what comes back:", a box per window, no Pro lines', c && /6 tabs\. Pick what comes back:$/.test(c.p) && c.boxes === 2 + 2 + 2 && !c.pickpro && !c.earlier, JSON.stringify(c));
  // untick Window 3, open Window 2's tabs and untick t3
  await fr.evaluate(() => {
    const rows = [...document.querySelectorAll('#dialog .rcard')];
    rows[1].querySelector('.rbox').click();
    rows[0].querySelector('.rexp').click();
    [...document.querySelectorAll('#dialog .rtab')].find((l) => /t3/.test(l.textContent)).querySelector('input').click();
  });
  const g = await fr.evaluate(() => { const b = document.querySelector('#dialog .row .btn.primary'); return { label: b.firstChild.textContent, meta: b.querySelector('.bmeta').textContent, half: document.querySelector('#dialog .rcard .rbox').indeterminate }; });
  T.log('…▸ lists a window\'s tabs; unticking changes the button ("Restore 1 window", "1 tab")', g.label === 'Restore 1 window' && g.meta === '1 tab' && g.half === true, JSON.stringify(g));
  const before = new Set(await T.sw.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id)));
  await fr.evaluate(() => document.querySelector('#dialog .row .btn.primary').click());
  await sleep(3500);
  const made = await T.sw.evaluate(async (old) => (await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })).filter((x) => !old.includes(x.id)).map((w) => w.tabs.map((x) => x.url.split('/').pop())), [...before]);
  T.log('…only what was ticked comes back (Window 2 with t2)', JSON.stringify(made) === '[["t2.html"]]', JSON.stringify(made));
  await sleep(2000);
  await T.sw.evaluate(async (more) => { await chrome.storage.local.set({ closedwins: more }); }, [win(T, 901, ['t3'], { closedAt: Date.now() - 1000 }), win(T, 902, ['t1'], { closedAt: Date.now() - 86400e3 }), win(T, 903, ['delta'], { closedAt: Date.now() - 30 * 86400e3 })]);
  await a.bringToFront(); await T.tap(a);
  const list = await T.frame(a).evaluate(() => ({ rows: document.querySelectorAll('#wins .cwin').length, more: !!document.querySelector('#wins .cwmore') }));
  T.log('Pro left list: every closed window (30 days old too), no "more" line', list.rows === 3 && !list.more, JSON.stringify(list));
  // 25 Oct (hand test): each row has a "bring back" arrow and a ⋯ menu; clicking several quickly shows progress on each
  // row (they stay put instead of jumping between the lists), and each window comes back once.
  const parts = await T.frame(a).evaluate(() => [...document.querySelectorAll('#wins .cwrow')].map((r) => ({ arrow: !!r.querySelector('.cwgo svg'), more: !!r.querySelector('.wmore') })));
  T.log('…each closed window has a bring-back arrow and a ⋯ menu', parts.length === 3 && parts.every((x) => x.arrow && x.more), JSON.stringify(parts));
  await T.frame(a).evaluate(() => document.querySelector('#wins .cwrow .wmore').click()); await sleep(300);
  const items = await T.frame(a).evaluate(() => [...document.querySelectorAll('.menu .mi, .menu button')].map((b) => b.textContent.trim()).filter(Boolean));
  T.log('…the ⋯ menu: Bring it back, Copy links, Copy as Markdown, Bookmark the window, Remove from this list', ['Bring it back', 'Copy links', 'Copy as Markdown', 'Bookmark the window', 'Remove from this list'].every((x) => items.includes(x)), JSON.stringify(items));
  await T.frame(a).evaluate(() => document.querySelectorAll('.menu').forEach((m) => m.remove()));
  const wb = new Set(await T.sw.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['normal'] })).map((w) => w.id)));
  const busy = await T.frame(a).evaluate(async () => {
    const rows = () => [...document.querySelectorAll('#wins .cwrow')];
    rows()[0].querySelector('.cwin').click(); rows()[1].querySelector('.cwin').click();
    await new Promise((r) => setTimeout(r, 60));
    return rows().map((r) => ({ busy: r.classList.contains('busy'), meta: r.querySelector('.meta').textContent }));
  });
  T.log('…two quick clicks: both rows stay and say they are on their way back', busy.length === 3 && busy[0].busy && busy[1].busy && /^Bringing back/.test(busy[0].meta) && /^Bringing back/.test(busy[1].meta) && !busy[2].busy, JSON.stringify(busy));
  await sleep(5000);
  const wa = await T.sw.evaluate(async (old) => (await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })).filter((x) => !old.includes(x.id)).map((w) => w.tabs.map((x) => x.url.split('/').pop()).join()), [...wb]);
  T.log('…each window came back once', wa.length === 2 && wa.includes('t3.html') && wa.includes('t1.html'), JSON.stringify(wa));
  const left = await T.frame(a).evaluate(() => ({ rows: document.querySelectorAll('#wins .cwrow').length, busy: document.querySelectorAll('#wins .cwrow.busy').length })).catch(() => null);
  T.log('…and the list then shows only the one still closed', !!left && left.rows === 1 && left.busy === 0, JSON.stringify(left));
  await T.close();
}

// ---------- 25 Oct (hand test): the card comes at once, in its own window, and says it is still checking
// Real timings here (no fastWait): Chrome gets up to 20 s, but Tabatha stops waiting once no new tab has appeared for
// 2.5 s. Before, nothing showed for the whole wait, and an overlay card vanished when the user went to another tab.
{
  const T = await launch(EXT);
  const [a] = await T.open(['alpha']);
  await T.skipFirstRun();
  await stubDiscard(T);
  const home = { page: a, win: await T.sw.evaluate(async () => (await chrome.windows.getLastFocused()).id) };
  const cardPage = () => T.ctx.pages().find((p) => !p.isClosed() && p.url().includes('switcher.html'));
  const shownCard = async (ms = 15000) => { const until = Date.now() + ms; while (Date.now() < until) { const p = cardPage(); if (p && await p.evaluate(() => document.getElementById('dialog').classList.contains('restore')).catch(() => false)) return p; await sleep(150); } return null; };
  const cardState = (p) => p.evaluate(() => ({ names: [...document.querySelectorAll('#dialog .rcard .rname')].map((x) => x.textContent), check: document.querySelector('#dialog .rcheck')?.textContent || '' })).catch(() => null);
  const prev = [win(T, 1, ['alpha']), win(T, 2, ['t2', 't3']), win(T, 3, ['t1', 'delta'])];

  let t0 = Date.now();
  await restart(T, prev, { home });
  let p = await shownCard();
  const took = Date.now() - t0;
  let s = p && await cardState(p);
  T.log('the card opens in its own window (not over a page), a few seconds after Chrome has focus', !!p && !(await T.isOpen(a)) && took < 9000, `${took} ms`);
  T.log('…while Chrome may still be restoring it says "Checking which windows Chrome brought back…", Windows 2 and 3 as cards', !!s && /Checking which windows Chrome brought back/.test(s.check) && JSON.stringify(s.names) === '["Window 2","Window 3"]', JSON.stringify(s));
  await T.sw.evaluate(async (urls) => { await chrome.windows.create({ url: urls, focused: false }); }, [T.url('t1'), T.url('delta')]); // Chrome brings Window 3 back
  await sleep(2000);
  s = p && await cardState(p);
  T.log('…a window Chrome brings back meanwhile drops off the card', !!s && JSON.stringify(s.names) === '["Window 2"]', JSON.stringify(s));
  await sleep(4500);
  s = p && await cardState(p);
  T.log('…once Chrome is done, the "Checking" line goes and the card stays with what is still missing', !!s && s.check === '' && JSON.stringify(s.names) === '["Window 2"]', JSON.stringify(s));
  await T.sw.evaluate((w) => chrome.windows.update(w, { focused: true }), home.win); await home.page.bringToFront(); await sleep(1200);
  T.log('…going to another window does not close it (it waits for an answer)', !!cardPage());
  // (headless Chromium doesn't move window focus for real: what can be checked is that the card answers Alt+Q, which makes
  // it focus its own window, and that no second switcher opens over the page)
  const answer = await T.sw.evaluate(() => chrome.runtime.sendMessage({ type: 'tabatha:cycle', dir: 1 }).catch((e) => String(e)));
  await home.page.keyboard.down('Alt'); await home.page.keyboard.press('KeyQ'); await home.page.keyboard.up('Alt'); await sleep(1200);
  const switchers = T.ctx.pages().filter((x) => !x.isClosed() && x.url().includes('switcher.html')).length;
  T.log('…and Alt+Q is answered by the card (it comes to the front) instead of opening a switcher over the page', JSON.stringify(answer) === '{"ok":true}' && switchers === 1 && !(await T.isOpen(a)) && !!cardPage(), JSON.stringify({ answer, switchers }));
  if (cardPage()) await cardPage().evaluate(() => [...document.querySelectorAll('#dialog .row .btn')].find((b) => b.textContent === 'Not now').click()).catch(() => {});
  await sleep(800);

  // everything comes back while it checks: it says so and goes
  const prev2 = [win(T, 11, ['alpha']), win(T, 12, ['t2', 't3'])].map((w) => ({ ...w, b: 222 }));
  await restart(T, prev2, { home });
  p = await shownCard();
  await T.sw.evaluate(async (urls) => { await chrome.windows.create({ url: urls, focused: false }); }, [T.url('t2'), T.url('t3')]);
  let said = '';
  for (let i = 0; i < 20 && p && !p.isClosed(); i++) { const x = await cardState(p); if (x && /brought all your windows back/.test(x.check)) { said = x.check; break; } await sleep(200); }
  await sleep(2500);
  T.log('if Chrome brings everything back while it checks: "Chrome brought all your windows back.", then the card goes', !!p && said === 'Chrome brought all your windows back.' && !cardPage(), JSON.stringify({ said, open: !!cardPage() }));
  await T.close();
}
