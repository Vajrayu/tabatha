// The switcher in its own popup window (used on chrome:// pages and the Web Store): tour, keys, sweep.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT, { proStep: true });
const [a] = await T.open(['alpha']);
for (const n of ['beta', 'gamma']) await T.sw.evaluate(async (u) => { await chrome.tabs.create({ url: u, active: false }); }, T.url(n));
await T.sw.evaluate(() => new Promise((r) => setTimeout(r, 1200)));
const extId = new URL(T.sw.url()).host;
const info = await T.sw.evaluate(async () => { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return { src: t.id, win: t.windowId }; });
async function openWindowMode() {
  const token = crypto.randomUUID();
  await T.sw.evaluate(([tok, i]) => chrome.storage.session.set({ launch: { token: tok, t: Date.now(), ctx: { src: i.src, win: i.win, dir: 1, state: 'normal', mode: 'window' } } }), [token, info]);
  const page = await T.ctx.newPage();
  await page.goto(`chrome-extension://${extId}/switcher.html?t=${token}`);
  await page.waitForTimeout(500);
  await page.mouse.move(300, 300); await page.mouse.move(340, 320); // a mouse move means nothing is being held
  await page.waitForTimeout(700);
  return page;
}
let page = await openWindowMode();
T.log('popup mode renders cards', (await page.$$eval('#open-grid .card', (x) => x.length)) === 3);
// 1.3.7: a new install gets the task tour (capturing previews is one of its tasks), in popup mode too.
T.log('first-run tour shows in popup mode too', !(await page.$eval('#modal', (n) => n.hidden)) && (await page.$eval('#dialog', (n) => n.dataset.at)) === 'arrows');
await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700);
T.log('the arrow keys do task 1', (await page.$eval('#dialog', (n) => n.dataset.at)) === 'type');
await page.evaluate(() => [...document.querySelectorAll('#dialog .btn')].find((b) => b.textContent === 'Skip the tour').click()); await page.waitForTimeout(250);
T.log('Skip ends the tour (a Free user then meets the Pro step, which Esc closes)', await page.$eval('#dialog', (n) => n.classList.contains('prostep')));
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
T.log('…and Esc closes that', await page.$eval('#modal', (n) => n.hidden));
T.log('health check ran: no alert', await page.$eval('#alert', (n) => n.hidden));
const label = await page.$eval('#sweep-btn', (n) => (n.hidden ? '' : n.textContent));
T.log('capture button offered', /\d+ without preview · Capture all/.test(label), label);
await page.click('#sweep-btn'); await page.waitForTimeout(300);
await page.evaluate(() => document.querySelector('#dialog .row.cap .btn').click()); // the capture card's first button
await T.sw.evaluate(() => new Promise((r) => setTimeout(r, 6000)));
const idx = await T.sw.evaluate(() => chrome.storage.local.get('pvidx').then((o) => Object.keys(o.pvidx || {}).map((u) => u.split('/').pop())));
T.log('sweep from popup mode captured the background tabs', idx.includes('beta.html') && idx.includes('gamma.html'), idx.join());

// 1.3.7: Tabatha over a page Chrome won't let it draw on: the tour's double-tap task points at an ordinary page and takes the lesson there.
const chromeTab = await T.sw.evaluate(async () => { const x = await chrome.tabs.create({ url: 'chrome://version', active: true }); return { src: x.id, win: x.windowId }; });
await T.sw.evaluate(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: false, step: 'tap' } })));
info.src = chromeTab.src; info.win = chromeTab.win;
page = await openWindowMode(); await page.waitForTimeout(500);
const tc = await page.evaluate(() => ({ at: document.getElementById('dialog').dataset.at, body: document.querySelector('#dialog p').textContent, btns: [...document.querySelectorAll('#dialog .row .btn')].map((b) => b.textContent), hl: (document.querySelector('.onb-hl .title') || {}).textContent }));
T.log('over a Chrome page the double-tap task says so, highlights an ordinary page and offers "Take me there"', tc.at === 'tap' && /Chrome doesn’t let Tabatha draw on its own pages/.test(tc.body) && JSON.stringify(tc.btns) === '["Take me there"]' && /page/.test(tc.hl || ''), JSON.stringify(tc));
await page.evaluate(() => [...document.querySelectorAll('#dialog .row .btn')].find((b) => b.textContent === 'Take me there').click()); await new Promise((r) => setTimeout(r, 1200)); // (Tabatha's window closes itself)
const L = await T.sw.evaluate(async () => { const v = (await chrome.storage.session.get('tourLesson')).tourLesson || null; const [act] = await chrome.tabs.query({ active: true, windowId: (await chrome.tabs.get(v ? v.home : 0).catch(() => ({}))).windowId }); return { v, active: act && act.id, url: act && act.url }; });
T.log('…"Take me there": that page comes to the front and the lesson starts on it', !!L.v && L.v.stage === 'tap' && L.active === L.v.home && /^http/.test(L.url || ''), JSON.stringify(L));
// The tab before it was the Chrome page (no card can be drawn there): the double tap must land on an ordinary page, where
// the card says "again" (the owner, 25 Oct: from chrome://extensions the jump went back to the Chrome page and nothing showed).
const home = T.ctx.pages().find((p) => !p.isClosed() && p.url() === L.url);
if (home) {
  await home.bringToFront(); await home.mouse.click(5, 5); await home.waitForTimeout(400);
  await home.keyboard.down('Alt'); await home.keyboard.press('KeyQ'); await home.waitForTimeout(90); await home.keyboard.press('KeyQ'); await home.waitForTimeout(150); await home.keyboard.up('Alt');
  await home.waitForTimeout(1300);
}
const L2 = await T.sw.evaluate(async () => {
  const v = (await chrome.storage.session.get('tourLesson')).tourLesson || null;
  const [act] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return { v, active: act && act.id, url: act && act.url };
});
const awayPage = T.ctx.pages().find((p) => !p.isClosed() && p.url() === L2.url);
const cardThere = awayPage ? await awayPage.evaluate(() => [...document.body.children].some((n) => n.tagName === 'DIV' && /2147483646/.test(n.getAttribute('style') || ''))).catch(() => false) : false;
T.log('…the double tap from there lands on an ordinary page (not the Chrome page) and the card says "again"', !!home && !!L2.v && L2.v.stage === 'back' && /^http/.test(L2.url || '') && L2.active !== chromeTab.src && cardThere, JSON.stringify({ L2, cardThere }));
await T.close();
