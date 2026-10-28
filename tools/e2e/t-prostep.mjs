// 1.3.7 part L: the Pro step. Free users meet it once in their life, at the end of the first-run tour (Done) or of an update
// walkthrough gone through to its end (Done): the kicker, "Never lose a tab again.", four offer tiles with pixel icons, the lime
// "And it keeps growing →" tile, the price block with Get Pro, and the "Not ready yet?" note with "Not right now" inside it.
// "Not right now" (or Esc) closes it, points at the Pro button for three seconds and keeps Pro quiet for 14 days. Get Pro and the
// growing tile open the site's /pro. Skip and Esc (the tour, a walkthrough) show it too; a replay and Pro users never see it.
import { launch, testKey, note, proBuild, siteAt } from './lib.mjs';
const EXT = process.env.EXT;
const ls = (T, k) => T.sw.evaluate((k) => chrome.storage.local.get(k).then((o) => o[k]), k);
const within = (p, ms = 3000) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const DAY = 86400e3;

const stepCard = (T, p) => !T.frame(p) ? null : within(T.frame(p).evaluate(() => {
  if (document.getElementById('modal').hidden || !document.querySelector('#dialog.prostep')) return null;
  const d = document.getElementById('dialog');
  return {
    kicker: (d.querySelector('.kicker') || {}).textContent, title: (d.querySelector('h3') || {}).textContent, lead: (d.querySelector('.lead') || {}).textContent,
    offers: [...d.querySelectorAll('.offer:not(.more) b')].map((b) => b.textContent), icons: d.querySelectorAll('.offer .oic svg').length,
    more: (d.querySelector('.offer.more b') || {}).textContent, price: (d.querySelector('.pricetag') || {}).textContent, getPro: !!d.querySelector('.pricetag .pixbtn'),
    later: [...d.querySelectorAll('.freenote .btn')].map((b) => b.textContent), free: (d.querySelector('.freenote') || {}).textContent, yb: !!d.querySelector('.psyb svg'),
  };
}).catch(() => null));
const clickBtn = (T, p, sel, label) => !T.frame(p) ? Promise.resolve(false) : within(T.frame(p).evaluate(([sel, label]) => { const b = [...document.querySelectorAll(sel)].find((x) => !label || x.textContent.includes(label)); if (b) b.click(); return !!b; }, [sel, label]), 1500); // (a click that closes Tabatha can leave evaluate() waiting)
const pointer = (T, p) => within(T.frame(p).evaluate(() => { const x = document.querySelector('.pointer'); return x ? { text: x.textContent, ring: document.getElementById('pro').classList.contains('ring') } : null; }));
// (every wait on the page is bounded: a frame closing mid-call can otherwise leave a call waiting for ever)
const closeIt = async (p) => { for (let i = 0; i < 3 && (await within(p.$('iframe[aria-label="Tabatha tab switcher"]'), 1500)); i++) { await within(p.keyboard.press('Escape'), 1500); await p.waitForTimeout(350); } await p.waitForTimeout(600); };

// ---------- Free: the end of the first-run tour
{
  const T = await launch(EXT, { proStep: true });
  await siteAt(T.ctx, 'https://tabatha-vert.vercel.app'); await siteAt(T.ctx, 'https://viewtabatha.com');
  const [c] = await T.open(['alpha', 'beta']);
  // The tour picked up at its last card (the double tap is t-tour's business).
  const toEnd = () => T.sw.evaluate(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: false, step: 'end', cap: chrome.runtime.getManifest().version } })));
  await toEnd();
  await T.tap(c); await c.waitForTimeout(800);
  T.log('the tour\'s last card is up', (await within(T.frame(c).evaluate(() => document.getElementById('dialog').dataset.at))) === 'end');
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(700);
  let s = await stepCard(T, c);
  T.log('Done: the Pro step, over the switcher, which stays open', !!s && (await T.isOpen(c)), JSON.stringify(s));
  T.log('…kicker and title as in the prototype', !!s && s.kicker === 'TABATHA PRO' && s.title === 'Never lose a tab again.' && s.lead === 'Chrome forgets what you closed. Pro remembers it for 90 days, and keeps getting better.', JSON.stringify(s));
  T.log('…four offers with a pixel icon each, in order, then the lime growing tile', !!s && JSON.stringify(s.offers) === '["Find that tab from last month","Close Chrome without fear","Tidy up, guilt-free","One browser per project"]' && s.icons === 4 && s.more === 'And it keeps growing →', JSON.stringify(s));
  T.log('…the price block: EARLY BIRD · $12 · $19 · pay once, with Get Pro inside it', !!s && /EARLY BIRD/.test(s.price) && /\$12/.test(s.price) && /\$19/.test(s.price) && /Pay once, keep it forever\. For the first 100 people\./.test(s.price) && s.getPro, s && s.price);
  T.log('…"Not ready yet?" with Y-bit and "Not right now" inside it, and Y-bit peeking over the card', !!s && /Not ready yet\? That's fine\.\s*Everything Tabatha does today stays free, forever\. No limits sneak in later\./.test(s.free) && JSON.stringify(s.later) === '["Not right now"]' && s.yb, s && s.free);
  const gaps = await T.frame(c).evaluate(() => { const a = document.querySelector('#dialog .pricetag').getBoundingClientRect(), b = document.querySelector('#dialog .freenote').getBoundingClientRect(); return Math.round(b.top - a.bottom); });
  T.log('…the note sits 22 px below the price block', gaps === 22, String(gaps));
  const promo = await ls(T, 'promo');
  T.log('shown: promo.stepShown is set (once in a life)', promo && promo.stepShown === true, JSON.stringify(promo));
  await clickBtn(T, c, '#dialog .freenote .btn', 'Not right now'); await c.waitForTimeout(500);
  T.log('"Not right now": the step closes, Tabatha stays open', !(await stepCard(T, c)) && (await T.isOpen(c)));
  const pt = await pointer(T, c);
  T.log('…a pointer under the Pro button: "Whenever you\'re ready, Pro lives here."', !!pt && pt.text.includes('Whenever you’re ready, Pro lives here.') && pt.ring, JSON.stringify(pt));
  const q = (await ls(T, 'promo')).quietUntil - Date.now();
  T.log('…and Pro is quiet for 14 days', q > 13.9 * DAY && q < 14.1 * DAY, String(Math.round(q / DAY * 10) / 10));
  await c.waitForTimeout(3600);
  T.log('…the pointer goes by itself after about 3 seconds', !(await pointer(T, c)));
  await closeIt(c);

  // The × in the corner does what "Not right now" does.
  await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }));
  await toEnd();
  await T.tap(c); await c.waitForTimeout(800);
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(700);
  const hasX = await within(T.frame(c).evaluate(() => { const x = document.querySelector('#dialog.prostep .psx'); return x ? x.getAttribute('aria-label') : null; }));
  await clickBtn(T, c, '#dialog.prostep .psx'); await c.waitForTimeout(500);
  const qx = (await ls(T, 'promo')).quietUntil - Date.now();
  T.log('the × in the corner ("Close") does what "Not right now" does: closed, the pointer, 14 quiet days', hasX === 'Close' && !(await stepCard(T, c)) && (await T.isOpen(c)) && !!(await pointer(T, c)) && qx > 13.9 * DAY, JSON.stringify({ hasX, qx }));
  await c.waitForTimeout(3600);
  await closeIt(c);

  // Once: the next tour end (replayed from storage) closes Tabatha with no step.
  await toEnd();
  await T.tap(c); await c.waitForTimeout(800);
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(800);
  T.log('a second time: no step, Done closes Tabatha as before', !(await T.isOpen(c)));

  // Get Pro opens the site; so does the growing tile.
  await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }));
  await toEnd();
  await T.tap(c); await c.waitForTimeout(800);
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(700);
  T.log('with the promo record cleared, the step is back (the once is stored)', !!(await stepCard(T, c)));
  await clickBtn(T, c, '#dialog .pricetag .pixbtn'); await c.waitForTimeout(900);
  let urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl));
  T.log('Get Pro opens /pro with where it came from', urls.some((u) => /^https:\/\/(viewtabatha\.com|tabatha-vert\.vercel\.app)\/pro\?from=pro-step&v=/.test(u)), urls.join(' '));

  // Esc is "Not right now"; the growing tile opens /pro too.
  await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }));
  await c.bringToFront(); await toEnd();
  await T.tap(c); await c.waitForTimeout(800);
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(700);
  await c.keyboard.press('Escape'); await c.waitForTimeout(500);
  const q2 = (await ls(T, 'promo')).quietUntil - Date.now();
  T.log('Esc on the step is "Not right now": closed, Tabatha stays open, quiet for 14 days', !(await stepCard(T, c)) && (await T.isOpen(c)) && q2 > 13.9 * DAY, String(q2));
  await closeIt(c);
  await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }));
  await toEnd();
  await T.tap(c); await c.waitForTimeout(800);
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(700);
  const before = await T.sw.evaluate(async () => (await chrome.tabs.query({})).length);
  await clickBtn(T, c, '#dialog .offer.more'); await c.waitForTimeout(900);
  urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl));
  T.log('"And it keeps growing →" opens /pro', urls.length > before && urls.filter((u) => /\/pro\?from=pro-step/.test(u)).length >= 2, urls.join(' '));

  // Skip: no step, and it is still due.
  await c.bringToFront(); await closeIt(c);
  await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }));
  await T.sw.evaluate(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: false, step: 'arrows' } })));
  await T.tap(c); await c.waitForTimeout(800);
  await clickBtn(T, c, '#dialog .btn', 'Skip the tour'); await c.waitForTimeout(600);
  T.log('"Skip the tour" shows the Pro step too, and Tabatha stays open', !!(await stepCard(T, c)) && (await T.isOpen(c)) && (await ls(T, 'promo')).stepShown === true);
  await c.keyboard.press('Escape'); await c.waitForTimeout(400);
  // (A replay never shows it: t-tour checks that.)
  await T.close();
}

// ---------- Free: the end of an update walkthrough
{
  const T = await launch(EXT, { proStep: true });
  await siteAt(T.ctx, 'https://tabatha-vert.vercel.app'); await siteAt(T.ctx, 'https://viewtabatha.com');
  const [c] = await T.open(['alpha', 'beta']);
  const V = await T.sw.evaluate(() => chrome.runtime.getManifest().version);
  const walk = () => T.sw.evaluate((v) => chrome.storage.local.set({ onb: { at: 1, flyout: true, tour: true, cap: v }, wnFrom: '1.3.6', promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }), V);
  // From 1.3.6 the tour's search and double-tap tasks come first (1.3.8): Skip leads into the walkthrough.
  const skipTour = async () => { await within(T.frame(c).evaluate(() => { const b = document.querySelector('#dialog .skip'); if (b) b.click(); })); await c.waitForTimeout(700); };
  await walk();
  await T.tap(c); await c.waitForTimeout(800); await skipTour();
  // Esc in the middle: no step.
  await c.keyboard.press('Escape'); await c.waitForTimeout(400);
  T.log('Esc in the middle of the walkthrough ends it and shows the Pro step', !!(await stepCard(T, c)) && (await ls(T, 'promo')).stepShown === true);
  await closeIt(c);
  await walk();
  await T.tap(c); await c.waitForTimeout(800); await skipTour();
  // Through to the last card with →.
  for (let i = 0; i < 14; i++) {
    const last = await within(T.frame(c).evaluate(() => /^(\d+) \/ \1$/.test((document.querySelector('#dialog .stepof') || {}).textContent || '')));
    if (last) break;
    await c.keyboard.press('ArrowRight'); await c.waitForTimeout(150);
  }
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(700);
  const s = await stepCard(T, c);
  T.log('Done on the walkthrough\'s last card: the Pro step, last (after the fixes)', !!s && s.title === 'Never lose a tab again.', JSON.stringify(s && s.title));
  await closeIt(c);
  T.log('…and the update counts as seen', !(await ls(T, 'wnFrom')));
  await T.close();
}

// ---------- Pro: none of it
{
  const K = await testKey();
  const T = await launch(proBuild(EXT, K.jwk), { proStep: true });
  const [c] = await T.open(['alpha', 'beta']);
  const n = await K.sign(note());
  await T.sw.evaluate(async ([n]) => { await chrome.storage.local.set({ licence: n, onb: { at: 1, flyout: true, tour: false, step: 'end', cap: chrome.runtime.getManifest().version } }); }, [n]);
  await T.tap(c); await c.waitForTimeout(900);
  const isPro = await T.frame(c).evaluate(async () => (await (await import(chrome.runtime.getURL('lib/plan.js'))).isPro()));
  await clickBtn(T, c, '#dialog .btn', 'Done'); await c.waitForTimeout(800);
  T.log('a Pro user: Done ends the tour with no Pro step (Tabatha closes)', isPro === true && !(await stepCard(T, c)) && !(await T.isOpen(c)) && !(await ls(T, 'promo') || {}).stepShown, String(isPro));
  await T.close();
}
