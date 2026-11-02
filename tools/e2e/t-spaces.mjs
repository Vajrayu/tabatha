// 1.3.9: workspaces (lib/spaces.js). A window's ⋯ → "Save as workspace" → a name. The left list shows it under
// "Workspaces" (open: "N tabs · open"), and the window takes its name. While open it follows the window (pages added show
// up after the next snapshot). Closed: it keeps what it had, isn't listed again under "Closed windows", and a click brings
// the window back (asleep); the workspace then follows the new window. Free keeps 3 (the 4th: "Free keeps 3 workspaces."
// + Pro link). Remove leaves the window open.
import { launch } from './lib.mjs';
// Held back to 1.3.10 (SPACES_ON false in lib/constants.js): nothing to test until they are switched on again.
if (!/SPACES_ON = true/.test((await import('node:fs')).readFileSync(process.env.EXT + '/lib/constants.js', 'utf8'))) { console.log('SKIP workspaces are switched off (SPACES_ON)'); process.exit(0); }
const T = await launch(process.env.EXT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [a] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
await T.sw.evaluate(() => { chrome.tabs.discard = async (id) => chrome.tabs.get(id); }); // (a real discard kills Playwright's page)
const w2 = await T.sw.evaluate(async ([u1, u2]) => { const w = await chrome.windows.create({ url: [u1, u2], focused: false }); return w.id; }, [T.url('gamma'), T.url('t1')]);
await sleep(1500);
const f = () => T.frame(a);
const spaces = () => T.sw.evaluate(() => chrome.storage.local.get('spaces').then((o) => o.spaces || []));
const reopen = async () => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); } await a.bringToFront(); await T.tap(a); await sleep(700); };
const rows = () => f().evaluate(() => ({
  wins: [...document.querySelectorAll('#wins .winrow:not(.wsrow):not(.cwrow) .wlabel')].map((x) => x.textContent),
  spaces: [...document.querySelectorAll('#wins .wsrow')].map((r) => r.querySelector('.cwname').textContent + ' | ' + r.querySelector('.meta').textContent + (r.classList.contains('live') ? ' | live' : '')),
  head: [...document.querySelectorAll('#wins .whead')].map((x) => x.textContent),
  closed: [...document.querySelectorAll('#wins .cwrow .cwname')].map((x) => x.textContent),
}));
// ⋯ on the window row labelled `label`, then the menu item `item`
const winMenu = (label, item) => f().evaluate(async ([label, item]) => {
  const row = [...document.querySelectorAll('#wins .winrow')].find((r) => r.querySelector('.wlabel')?.textContent === label);
  if (!row) return 'no row';
  row.querySelector('.wmore').click();
  await new Promise((r) => setTimeout(r, 150));
  const mi = [...document.querySelectorAll('.menu .mi')].find((x) => x.textContent === item);
  if (!mi) return 'no item: ' + [...document.querySelectorAll('.menu .mi')].map((x) => x.textContent).join('|');
  mi.click();
  await new Promise((r) => setTimeout(r, 250));
  return 'ok';
}, [label, item]);
const nameIt = (n) => f().evaluate(async (n) => { const p = document.querySelector('.wspop'); if (!p) return null; const i = p.querySelector('input'); const text = p.textContent; if (!i) return { text }; i.value = n; p.requestSubmit(); await new Promise((r) => setTimeout(r, 400)); return { text }; }, n);

await reopen();
let r = await rows();
T.log('before: two windows, no Workspaces section', r.spaces.length === 0 && !r.head.includes('Workspaces') && r.wins.includes('Window 2'), JSON.stringify(r));
T.log('a window\'s ⋯ has "Save as workspace"', (await winMenu('Window 2', 'Save as workspace')) === 'ok');
const card = await nameIt('Research');
T.log('…a card asks for the name and says it keeps up with the window', !!card && /Save this window as a workspace/.test(card.text) && /keeps up with this window/.test(card.text), JSON.stringify(card));
await sleep(900);
let sp = await spaces();
T.log('saved: "Research" with that window\'s pages, tied to that window', sp.length === 1 && sp[0].name === 'Research' && sp[0].wid === w2 && sp[0].tabs.map((x) => x.u.split('/').pop()).join() === 'gamma.html,t1.html', JSON.stringify(sp));
r = await rows();
T.log('the list: "Workspaces" with "Research | 2 tabs · open", and the window is called Research', r.head.includes('Workspaces') && r.spaces[0] === 'Research | 2 tabs · open | live' && r.wins.includes('Research'), JSON.stringify(r));

// follows the window
await T.sw.evaluate(([w, u]) => chrome.tabs.create({ windowId: w, url: u, active: false }), [w2, T.url('t2')]);
await sleep(4500);
sp = await spaces();
T.log('while open it follows the window: a page added there is in the workspace', sp[0].tabs.map((x) => x.u.split('/').pop()).join() === 'gamma.html,t1.html,t2.html', JSON.stringify(sp[0].tabs.map((x) => x.u)));

// closed
await T.sw.evaluate((w) => chrome.windows.remove(w), w2);
await sleep(12000); // the snapshot after a window closes waits 10 s
sp = await spaces();
await reopen();
r = await rows();
T.log('closed: it keeps its 3 pages; listed under Workspaces (not open), not again under Closed windows', sp[0].tabs.length === 3 && r.spaces[0] === 'Research | 3 tabs' && r.closed.length === 0, JSON.stringify({ r, n: sp[0].tabs.length }));
const before = new Set(await T.sw.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id)));
await f().evaluate(() => document.querySelector('#wins .wsrow .wsbtn').click());
await sleep(6000);
const made = await T.sw.evaluate(async (old) => (await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] })).filter((w) => !old.includes(w.id)).map((w) => ({ id: w.id, u: w.tabs.map((x) => x.url.split('/').pop()) })), [...before]);
sp = await spaces();
T.log('a click brings the window back with its pages, and the workspace follows the new window', made.length === 1 && made[0].u.join() === 'gamma.html,t1.html,t2.html' && sp[0].wid === made[0].id, JSON.stringify({ made, wid: sp[0].wid }));

// Free's three
await reopen();
for (const n of ['Two', 'Three']) {
  const nw = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: u, focused: false })).id, T.url('delta') + '?' + n);
  await sleep(800); await reopen();
  const lbl = await f().evaluate((id) => [...document.querySelectorAll('#wins .winrow:not(.wsrow):not(.cwrow) .wlabel')].map((x) => x.textContent).filter((x) => /^Window \d/.test(x)).pop(), nw);
  await winMenu(lbl, 'Save as workspace'); await nameIt(n); await sleep(800);
}
sp = await spaces();
const extra = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: u, focused: false })).id, T.url('alpha') + '?four');
await sleep(800); await reopen();
const lbl4 = await f().evaluate(() => [...document.querySelectorAll('#wins .winrow:not(.wsrow):not(.cwrow) .wlabel')].map((x) => x.textContent).filter((x) => /^Window \d/.test(x)).pop());
await winMenu(lbl4, 'Save as workspace');
const full = await nameIt('Four');
T.log('Free: 3 workspaces; the 4th says "Free keeps 3 workspaces." with "As many as you like with Pro →", no name field', sp.length === 3 && !!full && /^Free keeps 3 workspaces\.PROAs many as you like with Pro →/.test(full.text) && (await spaces()).length === 3, JSON.stringify({ n: sp.length, full }));

// remove: the window stays
await f().evaluate(() => document.querySelectorAll('.pop').forEach((x) => x.remove()));
const keepW = (await spaces()).find((x) => x.name === 'Two').wid;
await f().evaluate(async () => {
  const row = [...document.querySelectorAll('#wins .wsrow')].find((r) => r.querySelector('.cwname').textContent === 'Two');
  row.querySelector('.wmore').click(); await new Promise((r) => setTimeout(r, 150));
  [...document.querySelectorAll('.menu .mi')].find((x) => /^Remove workspace/.test(x.textContent)).click();
});
await sleep(900);
const still = await T.sw.evaluate((id) => chrome.windows.get(id).then(() => true, () => false), keepW);
T.log('Remove workspace: gone from the list, its window stays open', !(await spaces()).some((x) => x.name === 'Two') && still);
await T.close();
