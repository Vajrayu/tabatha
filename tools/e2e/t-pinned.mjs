// 1.3.7 part B: pinned tabs first. A "Pinned" section (pin icon, ⋯ menu) first in every grouping; with no grouping the
// pinned tabs are simply first. Closing a pinned tab (Del, ×, the Close quick action) takes two presses.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha']);
await T.skipFirstRun();
for (const n of ['beta', 'gamma', 'delta', 't1']) await T.sw.evaluate(async (u) => { await chrome.tabs.create({ url: u, active: false }); }, T.url(n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(1200);
// Pin gamma and t1 (so they are neither first nor last in the strip).
await T.sw.evaluate(async () => { for (const t of await chrome.tabs.query({})) if (/gamma|t1/.test(t.url)) await chrome.tabs.update(t.id, { pinned: true }); });
await a.bringToFront(); await sleep(400);
const f = () => T.frame(a);
const setGroup = (g) => T.sw.evaluate(async (g) => { const v = (await chrome.storage.local.get('view')).view || {}; await chrome.storage.local.set({ view: { ...v, group: g } }); }, g);
const titles = () => f().$$eval('#open-grid .card .title', (n) => n.map((x) => x.textContent));
const heads = () => f().$$eval('#open-grid .gsec .gname', (n) => n.map((x) => x.textContent));
const toast = () => f().evaluate(() => { const x = document.getElementById('toast'); return x.hidden ? '' : x.textContent; });
const count = () => T.sw.evaluate(async () => (await chrome.tabs.query({})).length);
const reopen = async () => { await a.bringToFront(); if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(350); } await T.tap(a); };

for (const g of ['groups', 'site', 'recent']) {
  await setGroup(g); await reopen();
  const hs = await heads(); const ts = await titles();
  T.log(`Group: ${g}: the first section is "Pinned" with the two pinned tabs first`, hs[0] === 'Pinned' && ts.slice(0, 2).sort().join() === 'gamma page,t1 page' && (await f().$eval('#open-grid .gsec', (n) => n.classList.contains('pinned'))), `${hs.join(' | ')} / ${ts.join(', ')}`);
}
await setGroup('groups'); await reopen();
T.log('…the Pinned header has a pin icon and a ⋯ menu', await f().evaluate(() => { const s = document.querySelector('#open-grid .gsec.pinned'); return !!s.querySelector('.pinico svg') && !!s.querySelector('.hrow button.more, .hrow [aria-label]'); }));
T.log('…each pinned card shows its pin badge', (await f().$$eval('#open-grid .gsec.pinned .card .badge', (n) => n.length)) === 2);

await setGroup('none'); await reopen();
const hs2 = await heads(); const ts2 = await titles();
T.log('No grouping: pinned tabs are simply first (no "Pinned" header)', ts2.slice(0, 2).sort().join() === 'gamma page,t1 page' && !hs2.includes('Pinned'), `${hs2.join(' | ')} / ${ts2.join(', ')}`);

// ---- closing a pinned tab: two presses
await setGroup('groups'); await reopen();
const n0 = await count();
const sel = (title) => f().evaluate((title) => { const c = [...document.querySelectorAll('#open-grid .card')].find((x) => x.querySelector('.title').textContent === title); c.click(); return !!c; }, title);
await a.keyboard.press('ArrowDown'); // make sure the selection is on a card
// select the first pinned card with the keyboard: it is the first card
await f().evaluate(() => document.querySelector('#open-grid .card').scrollIntoView());
await a.keyboard.press('Home').catch(() => {});
// move to the first card: arrows up/left until the first card is selected
for (let i = 0; i < 8; i++) { const isFirst = await f().evaluate(() => document.querySelector('#open-grid .card') === document.querySelector('.card[aria-selected="true"]')); if (isFirst) break; await a.keyboard.press('ArrowLeft'); await a.keyboard.press('ArrowUp'); }
const firstTitle = (await titles())[0];
await a.keyboard.press('Delete'); await sleep(700);
T.log('Del on a pinned tab: it does not close, the toast says "Pinned: press again to close"', (await count()) === n0 && (await toast()) === 'Pinned: press again to close' && (await titles())[0] === firstTitle, `${n0}→${await count()} / ${await toast()}`);
await a.keyboard.press('Delete'); await sleep(900);
T.log('…the second Del closes it', (await count()) === n0 - 1, `${n0}→${await count()}`);

// the x button on the other pinned card
await reopen();
const pinnedLeft = await f().$$eval('#open-grid .gsec.pinned .card', (n) => n.length);
const n1 = await count();
await f().evaluate(() => document.querySelector('#open-grid .gsec.pinned .card .x').click()); await sleep(700);
T.log('× on a pinned card: first press only warns', (await count()) === n1 && (await toast()) === 'Pinned: press again to close', `${n1}→${await count()}`);
await f().evaluate(() => document.querySelector('#open-grid .gsec.pinned .card .x').click()); await sleep(900);
T.log('…the second × closes it', (await count()) === n1 - 1 && pinnedLeft === 1, `${n1}→${await count()}`);

// the Close quick action with one pinned tab ticked (one tab: not asked to confirm for a plain tab, but a pinned one is)
await T.sw.evaluate(async () => { const t = (await chrome.tabs.query({})).find((x) => /beta/.test(x.url)); await chrome.tabs.update(t.id, { pinned: true }); });
await sleep(400); await reopen();
await f().evaluate(() => { const c = [...document.querySelectorAll('#open-grid .card')].find((x) => x.querySelector('.title').textContent === 'beta page'); c.querySelector('.pick, input[type=checkbox], .check')?.click(); });
await sleep(300);
const hasBar = await f().evaluate(() => !document.getElementById('acts').hidden);
if (hasBar) {
  const n2 = await count();
  await f().evaluate(() => [...document.querySelectorAll('#acts-btns .qa')].find((b) => b.classList.contains('danger')).click()); await sleep(600);
  const armedNow = await f().evaluate(() => !!document.querySelector('#acts-btns .qa.armed'));
  T.log('the Close quick action on one pinned tab asks again first', (await count()) === n2 && armedNow, `${n2}→${await count()}, armed: ${armedNow}`);
  await f().evaluate(() => [...document.querySelectorAll('#acts-btns .qa')].find((b) => b.classList.contains('danger')).click()); await sleep(900);
  T.log('…and the second press closes it', (await count()) === n2 - 1, `${n2}→${await count()}`);
} else T.log('quick action bar appears after ticking a card', false, 'no actions bar');

// an unpinned tab still closes with one press
await reopen();
const n3 = await count();
await f().evaluate(() => { const c = [...document.querySelectorAll('#open-grid .card')].find((x) => x.querySelector('.title').textContent === 'delta page'); c.querySelector('.x').click(); }); await sleep(900);
T.log('a normal tab still closes with one press', (await count()) === n3 - 1, `${n3}→${await count()}`);
await T.close();
