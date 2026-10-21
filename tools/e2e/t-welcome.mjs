// 1.3.7 part K: a new install opens the website's welcome page, which follows the tour over the `welcome` port.
// - Install opens https://viewtabatha.com/welcome?v=<version>&lang=<ui lang>&id=<extension id>, in front.
// - The page asks "is Tabatha there?"; that answer marks it as working (onb.wel), so the old "Press Alt+Q" notice stays away.
// - Offline (no answer within 15 s): the notice shows on the next ordinary page, as before 1.3.7; never in the first 15 s.
// - The page hears only events, never tab data: "opened" (Tabatha opened over it), then "tour-done" when the tour ends
//   (skipped too), and "flipped" after it only when the double tap was done in the tour. A replay ("How it works") says nothing.
// The page here is a stand-in served by the browser itself at the real address (the manifest's externally_connectable applies).
import { launch, siteAt } from './lib.mjs';

const T = await launch(process.env.EXT, { welcome: true });
const ev = (fn, arg) => T.sw.evaluate(fn, arg);
const ls = (k) => ev((k) => chrome.storage.local.get(k).then((o) => o[k]), k);
const STAND_IN = `<!doctype html><meta charset=utf-8><title>Welcome to Tabatha</title><body>welcome<script>
  const id = new URLSearchParams(location.search).get('id'); window.__ev = []; window.__ping = null;
  chrome.runtime.sendMessage(id, { type: 'tabatha-ping' }, (r) => { window.__ping = r || null; });
  const port = chrome.runtime.connect(id, { name: 'welcome' }); port.onMessage.addListener((m) => window.__ev.push(m));
</script>`;
await siteAt(T.ctx, 'https://viewtabatha.com', STAND_IN);

let W = null;
for (let i = 0; i < 50 && !W; i++) { W = T.ctx.pages().find((p) => p.url().startsWith('https://viewtabatha.com/welcome')); if (!W) await new Promise((r) => setTimeout(r, 100)); }
const info = await ev(async () => ({ id: chrome.runtime.id, v: chrome.runtime.getManifest().version, tabs: (await chrome.tabs.query({ url: 'https://viewtabatha.com/*' })).map((x) => ({ url: x.url || x.pendingUrl, active: x.active })) }));
const want = `https://viewtabatha.com/welcome?v=${info.v}&lang=en&id=${info.id}`;
T.log('install opens the welcome page with the version, the language and the extension id, in front', !!W && info.tabs.length === 1 && info.tabs[0].url === want && info.tabs[0].active, JSON.stringify(info.tabs));
await W.reload(); await W.waitForTimeout(800); // (the first load may have started before the stand-in was in place)
const ping = await W.evaluate(() => window.__ping);
T.log('the page\'s ping is answered (installed, version)', !!ping && ping.installed === true && ping.version === info.v, JSON.stringify(ping));
T.log('…and marks the welcome page as working (onb.wel)', (await ls('onb')).wel === true, JSON.stringify(await ls('onb')));

// The "Press Alt+Q" notice: a fixed box from Tabatha's content script (its insides are a closed shadow root).
const flyoutOn = (p) => p.evaluate(() => [...document.body.children].some((n) => n.tagName === 'DIV' && /2147483646/.test(n.getAttribute('style') || '')));
const page = await T.ctx.newPage();
await page.goto(T.url('alpha')); await page.waitForTimeout(1200);
T.log('a working welcome page: no notice on other pages', !(await flyoutOn(page)));
await page.close();

// What the page hears.
const heard = () => W.evaluate(() => window.__ev);
await W.bringToFront(); await W.waitForTimeout(300);
await T.tap(W); await W.waitForTimeout(700);
let got = await heard();
T.log('Tabatha opened over the page: it hears "opened"', got.some((m) => m.type === 'opened'), JSON.stringify(got));
const skip = await T.frame(W).evaluate(() => { const b = [...document.querySelectorAll('#dialog .btn')].find((x) => x.textContent === 'Skip the tour'); if (b) b.click(); return !!b; });
await W.waitForTimeout(500);
got = await heard();
T.log('"Skip the tour": it hears "tour-done", not "flipped"', skip && got.some((m) => m.type === 'tour-done') && !got.some((m) => m.type === 'flipped'), JSON.stringify(got));
// A replay says nothing.
const n0 = got.length;
await T.frame(W).evaluate(() => document.getElementById('tour-btn').click()); await W.waitForTimeout(400);
await T.frame(W).evaluate(() => { const b = [...document.querySelectorAll('#dialog .btn')].find((x) => x.textContent === 'Skip the tour'); if (b) b.click(); });
await W.waitForTimeout(400);
T.log('"How it works" and its Skip: nothing new reaches the page', (await heard()).length === n0, JSON.stringify(await heard()));
for (let i = 0; i < 3 && (await T.isOpen(W)); i++) { await W.keyboard.press('Escape'); await W.waitForTimeout(300); }
// A tour that ends with the double tap (picked up at its last card here): "tour-done", then "flipped".
await W.evaluate(() => { window.__ev = []; });
await ev(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, tour: false, step: 'end' } })));
await T.tap(W); await W.waitForTimeout(800);
got = (await heard()).map((m) => m.type).filter((x) => x !== 'opened');
T.log('a tour finished with the double tap: "tour-done", then "flipped"', JSON.stringify(got) === '["tour-done","flipped"]', JSON.stringify(got));
const all = await heard();
T.log('every message is just { type }: no tab data', all.length > 0 && all.every((m) => JSON.stringify(Object.keys(m)) === '["type"]'), JSON.stringify(all));
await T.close();

// Offline: a fresh install whose welcome page never answers (the harness's blank stand-in, closed at once).
const U = await launch(process.env.EXT);
const [p] = await U.open(['alpha']);
T.log('no answer yet, but within 15 s of install: no notice (the page may still answer)', !(await flyoutOn(p)) && (await U.sw.evaluate(() => chrome.storage.local.get('onb').then((o) => o.onb.wel))) === false);
await U.sw.evaluate(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, at: Date.now() - 16000 } })));
await p.goto(U.url('beta')); await p.waitForTimeout(1200);
T.log('no answer after 15 s (offline): the "Press Alt+Q" notice shows on the next ordinary page', await flyoutOn(p));
await U.close();
