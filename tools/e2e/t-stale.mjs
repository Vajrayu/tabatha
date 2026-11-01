// 1.3.6: "after a cold boot Alt+Q and the icon do nothing". The start-up open could put Tabatha up without ever
// giving it focus; that copy never closed and answered every Alt+Q, so Alt+Q moved its hidden selection. Now:
// (a) a copy that never got focus doesn't answer Alt+Q, closes, and a fresh focused switcher opens on that press;
// (b) a focused switcher left idle still cycles (idle time never closes Tabatha);
// (c) a valid copy and a stale one: the valid one answers, no third switcher;
// (d) the start-up open waits for a Chrome window to get focus (storage.session `startupWait`, a top-level
//     windows.onFocusChanged listener that wakes a stopped worker), once, not after it expires.
// Also the safety net (a never-focused copy nobody can see closes after 10 s) and edge case 10 (the "Done: N
// previews." note survives a copy that closed unseen).
//
// Focus: Playwright makes every page report focus (focus emulation). A copy that "never got focus" is made for real:
// Tabatha's own popup window, created unfocused by the worker, with focus emulation turned off for that page over
// CDP, so document.hasFocus() is what Chrome says (false). The harness can't fire runtime.onStartup (the extension is
// loaded from the command line; see t-update), so (d) drives the waiting half: storage.session + real focus changes
// made by creating windows, including with the worker stopped.
import { launch } from './lib.mjs';

const within = (p, ms = 3000) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A Tabatha popup window that never gets focus, as the start-up open made after a cold boot.
async function unfocusedCopy(T, via = 'startup') {
  const extId = new URL(T.sw.url()).host;
  const info = await T.sw.evaluate(async () => { const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return { src: x.id, win: x.windowId }; });
  const token = crypto.randomUUID();
  await T.sw.evaluate(([tok, i, via]) => chrome.storage.session.set({ launch: { token: tok, t: Date.now(), ctx: { src: i.src, win: i.win, dir: 1, state: 'normal', mode: 'window', via } } }), [token, info, via]);
  const got = new Promise((res) => {
    const on = async (p) => {
      if (!p.url().includes(token)) return;
      T.ctx.off('page', on);
      try { const c = await T.ctx.newCDPSession(p); await c.send('Emulation.setFocusEmulationEnabled', { enabled: false }); } catch {}
      res(p);
    };
    T.ctx.on('page', on);
  });
  const winId = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: u, type: 'popup', focused: false, width: 900, height: 600 })).id, `chrome-extension://${extId}/switcher.html?t=${token}`);
  const page = await within(got, 5000);
  await sleep(1200);
  return { page, winId };
}
const shown = (p) => within(p.evaluate(() => !document.getElementById('app').hidden).catch(() => false));
const focused = (p) => within(p.evaluate(() => document.hasFocus()).catch(() => null));
const gone = (p) => !p || p.isClosed();
// Every switcher that exists: popup windows + overlays in pages.
const switchers = (T) => T.ctx.pages().reduce((n, p) => n + (p.isClosed() ? 0 : p.url().includes('switcher.html') ? 1 : p.frames().filter((f) => f.url().includes('switcher.html')).length), 0);
const cycle = (T, dir = 1) => within(T.sw.evaluate((dir) => chrome.runtime.sendMessage({ type: 'tabatha:cycle', dir }).then((r) => (r === undefined ? 'no answer' : r), (e) => 'error: ' + e.message), dir), 4000);
const selKey = (fr) => within(fr.evaluate(() => { const c = document.querySelector('.card[aria-selected="true"] .title'); return c ? c.textContent : null; }).catch(() => null));

// ---------- (a) a copy that never got focus ----------
{
  const T = await launch(process.env.EXT);
  const [a] = await T.open(['alpha', 'beta', 'gamma']);
  await T.skipFirstRun();
  let c = await unfocusedCopy(T);
  T.log('(a) setup: Tabatha\'s popup is up and has never had focus (as after a cold boot)', !!c.page && (await shown(c.page)) === true && (await focused(c.page)) === false);
  await sleep(2500); // past the 3 s "still opening" grace
  const ans = await cycle(T);
  await sleep(800);
  T.log('(a) 4: it gives no answer to Alt+Q (the worker\'s CYCLE message)', ans === 'no answer' || /^error/.test(String(ans)), JSON.stringify(ans));
  T.log('(a) 4: …and closes itself', gone(c.page), `closed: ${gone(c.page)}`);

  c = await unfocusedCopy(T);
  await sleep(2500);
  await T.tap(a);
  const fr = T.frame(a);
  T.log('(a) 4: Alt+Q with such a copy up: the copy closes…', gone(c.page));
  T.log('(a) 4: …and a fresh switcher opens on that one press, with focus', (await T.isOpen(a)) && !!fr && (await within(fr.evaluate(() => document.hasFocus()))) === true);
  T.log('(a) 4: exactly one switcher exists', switchers(T) === 1, String(switchers(T)));
  await a.keyboard.press('Escape'); await sleep(400);

  // 5: two stale copies at once.
  const c1 = await unfocusedCopy(T); const c2 = await unfocusedCopy(T);
  await sleep(2500);
  T.log('(a) 5: setup: two never-focused copies', switchers(T) === 2, String(switchers(T)));
  await T.tap(a);
  T.log('(a) 5: Alt+Q: both close, neither answers, one fresh switcher opens', gone(c1.page) && gone(c2.page) && (await T.isOpen(a)) && switchers(T) === 1, `${gone(c1.page)} ${gone(c2.page)} ${switchers(T)}`);
  await a.keyboard.press('Escape'); await sleep(400);

  // Safety net: a never-focused copy nobody can see closes by itself after 10 s; one that is on screen stays.
  const vis = await unfocusedCopy(T);
  await sleep(12000);
  T.log('safety net: a never-focused copy that is on screen stays (12 s later; the user may click it)', !gone(vis.page) && (await vis.page.evaluate(() => document.visibilityState)) === 'visible');
  await T.sw.evaluate((id) => chrome.windows.update(id, { state: 'minimized' }), vis.winId).catch(() => {});
  await sleep(600);
  const hid = gone(vis.page) ? 'closed' : await within(vis.page.evaluate(() => document.visibilityState).catch(() => 'closed'));
  if (hid === 'hidden') {
    await sleep(6000);
    const mid = !gone(vis.page);
    await sleep(7000);
    T.log('safety net: hidden (minimised), it is still there after 6 s and gone after 13 s', mid && gone(vis.page), `at 6 s open: ${mid}, at 13 s open: ${!gone(vis.page)}`);
  } else {
    console.log(`SKIP safety net, hidden copy: headless Chromium doesn't hide a minimised window (visibilityState: ${hid}). The rule is in the unit test (t-staleunit).`);
    await T.sw.evaluate((id) => chrome.windows.remove(id), vis.winId).catch(() => {});
  }
  await T.close();
}

// ---------- (b) a focused switcher left idle, (c) a valid copy and a stale one, 3, 9 ----------
{
  const T = await launch(process.env.EXT);
  const [a] = await T.open(['alpha', 'beta', 'gamma', 'delta']);
  await T.skipFirstRun();
  await T.tap(a);
  const fr = T.frame(a);
  const s0 = await selKey(fr);
  await sleep(20000);
  T.log('(b) 1: a focused switcher left idle for 20 s is still open (idle time never closes it)', await T.isOpen(a));
  const ans = await cycle(T);
  await sleep(300);
  const s1 = await selKey(fr);
  T.log('(b) 1: …and Alt+Q (the worker asking) still cycles it: answer ok, selection moved', ans && ans.ok === true && s1 && s1 !== s0, `${JSON.stringify(ans)} ${s0} → ${s1}`);
  await a.keyboard.down('Alt'); await a.keyboard.press('KeyQ'); await sleep(150); await a.keyboard.press('KeyQ'); await sleep(200);
  const s2 = await selKey(fr);
  await a.keyboard.up('Alt'); await sleep(500);
  T.log('(b) 2: hold Alt and tap Q: each press cycles, one switcher, then Alt up switches', s2 && s2 !== s1 && switchers(T) <= 1, `${s1} → ${s2}; switchers ${switchers(T)}`);
  await a.bringToFront(); await sleep(300);
  if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(400); }

  // 3: a second Alt+Q while the first is still loading.
  await a.bringToFront();
  await a.keyboard.down('Alt'); await a.keyboard.press('KeyQ'); await sleep(60); await a.keyboard.press('KeyQ'); await sleep(1300);
  const held = { open: await T.isOpen(a), n: switchers(T) };
  await a.keyboard.up('Alt'); await sleep(600); // releasing Alt after two presses switches, Alt+Tab style
  T.log('3: two quick presses while it loads: one switcher (nothing closed, no second one)', held.open && held.n === 1, JSON.stringify(held));
  await a.bringToFront(); if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(400); }

  // (c) 6: a valid copy (focused, in use) and a stale one at the same time.
  const extId = new URL(T.sw.url()).host;
  const info = await T.sw.evaluate(async () => { const [x] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return { src: x.id, win: x.windowId }; });
  const token = crypto.randomUUID();
  await T.sw.evaluate(([tok, i]) => chrome.storage.session.set({ launch: { token: tok, t: Date.now(), ctx: { src: i.src, win: i.win, dir: 1, state: 'normal', mode: 'window' } } }), [token, info]);
  const valid = await T.ctx.newPage();
  await valid.goto(`chrome-extension://${extId}/switcher.html?t=${token}`); await sleep(500);
  await valid.mouse.move(300, 300); await valid.mouse.move(340, 320); await sleep(600);
  const st = await unfocusedCopy(T);
  await sleep(2500);
  T.log('(c) 6: setup: one focused copy in use, one never-focused copy', switchers(T) === 2 && (await focused(valid)) === true && (await focused(st.page)) === false, String(switchers(T)));
  const v0 = await selKey(valid.mainFrame());
  await T.tap(a);
  const v1 = await selKey(valid.mainFrame());
  T.log('(c) 6: Alt+Q: the valid copy answers and cycles…', !valid.isClosed() && v1 && v1 !== v0, `${v0} → ${v1}`);
  T.log('(c) 6: …the stale one closes, and no new switcher opens', gone(st.page) && !(await T.isOpen(a)) && switchers(T) === 1, `stale closed: ${gone(st.page)}; overlay on the page: ${await T.isOpen(a)}; switchers ${switchers(T)}`);
  await valid.close(); await sleep(300);

  // 9: a page Tabatha opens as its own window for (a colour-filtered page, as with a dark-mode extension).
  await a.bringToFront();
  await a.evaluate(() => { document.documentElement.style.filter = 'invert(1)'; });
  await T.tap(a);
  const pop = T.ctx.pages().find((p) => !p.isClosed() && p.url().includes('switcher.html'));
  T.log('9: Alt+Q on a filtered page opens the popup window, which has focus', !!pop && (await focused(pop)) === true);
  const p0 = pop && await selKey(pop.mainFrame());
  const ans9 = await cycle(T);
  await sleep(300);
  T.log('9: …and behaves as a valid copy: Alt+Q cycles it, nothing new opens', ans9 && ans9.ok === true && (await selKey(pop.mainFrame())) !== p0 && switchers(T) === 1, `${JSON.stringify(ans9)} switchers ${switchers(T)}`);
  await T.close();
}

// ---------- 10: reopened after a capture run while the user was in another app ----------
{
  const T = await launch(process.env.EXT);
  const [a] = await T.open(['alpha', 'beta']);
  // A new install that pressed "Capture them" in the tour: the answer is saved, the tour goes on at the double tap.
  await T.sw.evaluate(async () => {
    await chrome.storage.local.set({ onb: { at: 1, flyout: true, tour: false, cap: chrome.runtime.getManifest().version, step: 'tap' } });
    await chrome.storage.session.set({ swept: { n: 5, t: Date.now() }, resume: { t: Date.now(), ttl: 600000, tour: { step: 'tap', replay: false }, query: '', scope: 'all' } });
  });
  const c = await unfocusedCopy(T, 'resume');
  await sleep(1500);
  const toastThere = await within(c.page.evaluate(() => !document.getElementById('toast').hidden && document.getElementById('toast').textContent));
  const kept = await T.sw.evaluate(() => chrome.storage.session.get('swept').then((o) => o.swept && o.swept.n));
  T.log('10: the reopened copy that never got focus doesn\'t use up the "Done: 5 previews." note', !toastThere && kept === 5, `toast: ${toastThere}, still stored: ${kept}`);
  await sleep(1500);
  await T.tap(a);
  const fr = T.frame(a);
  const toast = fr ? await within(fr.evaluate(() => { const x = document.getElementById('toast'); return x.hidden ? '' : x.textContent; })) : 'no fresh switcher opened';
  T.log('10: Alt+Q first: the unseen copy closes, the fresh one says "Done: 5 previews."', gone(c.page) && toast === 'Done: 5 previews.', String(toast));
  await sleep(700);
  const title = fr ? await within(fr.evaluate(() => (document.getElementById('modal').hidden ? null : document.getElementById('dlg-title').textContent))) : 'no fresh switcher opened';
  T.log('10: …and the tour goes on there, at the double tap (not lost with the closed copy)', String(title) === 'One more trick: back in a blink.', String(title));
  T.log('10: the note is used up once seen', (await T.sw.evaluate(() => chrome.storage.session.get('swept').then((o) => o.swept || null))) === null);
  await T.close();
}

// ---------- (d) the start-up open waits for Chrome to be in focus ----------
{
  const T = await launch(process.env.EXT);
  const [a] = await T.open(['alpha']);
  await T.skipFirstRun();
  const own = await T.ctx.newPage(); // one of Tabatha's own pages: reads storage and makes windows while the worker is stopped
  await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  // (new installs have "Open Tabatha when Chrome starts" off since 1 Nov: these checks are about the start-up open)
  await own.evaluate(async () => { const p = (await chrome.storage.local.get('prefs')).prefs || {}; await chrome.storage.local.set({ prefs: { ...p, startup: true } }); });
  await a.bringToFront();
  const S = (k) => own.evaluate((k) => chrome.storage.session.get(k).then((o) => o[k] ?? null), k);
  const setWait = (until) => own.evaluate((until) => chrome.storage.session.set({ startupWait: { until } }), until);
  const newWin = (name, type = 'normal') => own.evaluate(([u, type]) => chrome.windows.create({ url: u, focused: true, type }).then((w) => w.id), [T.url(name), type]);
  const pageOf = (name) => T.ctx.pages().filter((p) => !p.isClosed() && p.url().includes(name + '.html')).pop(); // the newest
  const openOn = async (name) => { const p = pageOf(name); return !!p && T.isOpen(p); };
  // Headless Chromium doesn't move real focus, so an overlay isn't closed by the next window: close it (Esc).
  const shut = async (name) => { const p = pageOf(name); if (p && await T.isOpen(p)) { await p.keyboard.press('Escape'); await sleep(400); } };
  const boot = await S('bootAt');

  // 12: waiting, then the user comes to Chrome (a normal window gets focus): Tabatha opens then, once.
  await setWait(Date.now() + 60000);
  await newWin('beta'); await sleep(2500);
  T.log('(d) 12: a normal Chrome window gets focus while it waits: Tabatha opens there', await openOn('beta'));
  T.log('(d) 12: …the wait is cleared', (await S('startupWait')) === null);
  await shut('beta');
  await newWin('gamma'); await sleep(2500);
  T.log('(d) 12: …once: the next focus change opens nothing', !(await openOn('gamma')) && switchers(T) === 0, String(switchers(T)));

  // A popup window getting focus is not the user coming to Chrome: keep waiting.
  await own.evaluate(() => chrome.storage.session.remove('lastOpen'));
  await setWait(Date.now() + 60000);
  await newWin('delta', 'popup'); await sleep(2000);
  T.log('(d) a popup window getting focus doesn\'t count: nothing opens, still waiting', !(await openOn('delta')) && (await S('startupWait')) !== null);
  await newWin('t1'); await sleep(2500);
  T.log('(d) …the next normal window does', await openOn('t1'));
  await shut('t1');

  // 11: Chrome never focused within the minute: nothing, and the wait is cleared.
  await own.evaluate(() => chrome.storage.session.remove('lastOpen'));
  await setWait(Date.now() - 1);
  await newWin('t2'); await sleep(2500);
  T.log('(d) 11: after the minute is up a focus change opens nothing, and the wait is cleared', !(await openOn('t2')) && (await S('startupWait')) === null && switchers(T) === 0);
  const t2 = pageOf('t2');
  await T.tap(t2);
  T.log('(d) 11: …and Alt+Q works when the user arrives', await T.isOpen(t2));
  await t2.keyboard.press('Escape'); await sleep(400);

  // 13: the user opened Tabatha themselves before the start-up open: none on top.
  await own.evaluate((b) => chrome.storage.session.set({ lastOpen: Math.max(Date.now(), (b || 0) + 1) }), boot);
  await setWait(Date.now() + 60000);
  await newWin('t3'); await sleep(2500);
  T.log('(d) 13: the user already opened Tabatha this session: no start-up open on top', !(await openOn('t3')) && (await S('startupWait')) === null);

  // 14: the worker is stopped by Chrome while it waits: the focus event wakes it and it reads the wait from storage.
  await own.evaluate(() => chrome.storage.session.remove('lastOpen'));
  await setWait(Date.now() + 60000);
  const cdp = await T.ctx.newCDPSession(a);
  const status = [];
  cdp.on('ServiceWorker.workerVersionUpdated', (e) => e.versions.forEach((v) => status.push(v.runningStatus)));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await sleep(1500);
  const stopped = status[status.length - 1] === 'stopped';
  const n0 = status.length;
  await newWin('delta'); await sleep(4000);
  T.log('(d) 14: with the worker stopped, the focus change wakes it and Tabatha opens', stopped && status.slice(n0).includes('running') && (await openOn('delta')), `stopped: ${stopped}, then: ${status.slice(n0).join(',')}`);
  await T.close();
}
