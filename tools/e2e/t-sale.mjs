// 1.3.8: the early-bird strip and "Show recently closed".
// The strip: Free users see it under the toolbar on an ordinary open (not during the tour or a walkthrough) until
// EARLY_BIRD_UNTIL; "See Pro →" opens /pro?from=banner; × hides it and keeps Pro quiet for 14 days, so it stays away.
// Settings → "Show recently closed tabs" off: no Recently closed section without a search; a search still finds closed tabs.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
const f = () => T.frame(a);
const ls = (k) => T.sw.evaluate((k) => chrome.storage.local.get(k).then((o) => o[k]), k);
const reopen = async () => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await a.waitForTimeout(300); } await T.tap(a); await a.waitForTimeout(900); };
const strip = () => f().evaluate(() => { const s = document.getElementById('sale'); const r = s.getBoundingClientRect(); const t = document.getElementById('tools').getBoundingClientRect(); const g = document.getElementById('open-grid').getBoundingClientRect(); return { shown: !s.hidden, text: document.getElementById('sale-text').textContent, go: document.getElementById('sale-go').textContent, below: r.top >= t.bottom - 1, cardsBelow: g.top >= r.bottom }; });

await reopen();
let s = await strip();
T.log('a Free user sees the early-bird strip under the toolbar, cards below it', s.shown && /^Early bird: Tabatha Pro is \$12 instead of \$19/.test(s.text) && s.go === 'See Pro →' && s.below && s.cardsBelow, JSON.stringify(s));
await f().evaluate(() => document.getElementById('sale-go').click()); await a.waitForTimeout(900);
const urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((x) => x.url || x.pendingUrl));
T.log('"See Pro →" opens /pro?from=banner (source, version, language only)', urls.some((u) => /^https:\/\/viewtabatha\.com\/pro\?from=banner&v=[\d.]+&lang=en$/.test(u)), urls.join(' '));
await a.bringToFront();
await reopen();
await f().evaluate(() => document.getElementById('sale-x').click()); await a.waitForTimeout(300);
const p = await ls('promo');
T.log('× hides it and keeps Pro quiet for 14 days', (await f().evaluate(() => document.getElementById('sale').hidden)) && Math.abs(p.quietUntil - Date.now() - 14 * 864e5) < 60e3, JSON.stringify(p));
await reopen();
T.log('…and it stays away on the next open', !(await strip()).shown);
await T.sw.evaluate(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: true, peekAt: 0 } }));

// Recently closed, on and off
await b.close(); await a.waitForTimeout(800);
await reopen();
const closedCards = () => f().$$eval('#closed-grid .card .title', (n) => n.map((x) => x.textContent));
T.log('Recently closed shows the closed tab (the default)', (await closedCards()).some((x) => /beta/i.test(x)), (await closedCards()).join('|'));
const row = await f().evaluate(() => { document.getElementById('settings-btn').click(); return null; }).then(() => a.waitForTimeout(300)).then(() => f().evaluate(() => { const c = document.getElementById('set-closed'); const l = c && c.closest('label'); if (c) c.click(); return l && l.textContent; }));
await a.waitForTimeout(400);
T.log('Settings: "Show recently closed tabs" switched off hides the section at once', /^Show recently closed tabs/.test(row || '') && (await closedCards()).length === 0 && (await ls('prefs')).showClosed === false, String(row));
await a.keyboard.press('Escape'); await a.waitForTimeout(200);
await reopen();
T.log('…still off on the next open', (await closedCards()).length === 0);
await a.keyboard.type('beta'); await a.waitForTimeout(500);
T.log('…a search still finds the closed tab', (await closedCards()).some((x) => /beta/i.test(x)), (await closedCards()).join('|'));
await T.close();
