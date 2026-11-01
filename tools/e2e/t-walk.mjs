// 1.3.5 (part D), 1.3.6, 1.3.7: one walkthrough for updaters, built from the current interface. An update from V shows only
// the steps newer than V, marked New / Moved / Changed, then "Also fixed since you last looked" (at most 6 lines + "and N
// more"), listing only fixes of bugs the user's version had (each fix knows the version its bug first shipped in). 1.3.7's
// first step is played: it waits for Alt+Q Q, then moves on by itself.
// 1.3.8: an update from before 1.3.7 first gets the first-run tour's real tasks for the search and the double tap (not the
// window or capture tasks), and the walkthrough that follows leaves those two steps out. The Pro step after it is centred
// (it used to open where the walkthrough's last card had been, cut off).
// Several updates before Tabatha is opened keep the oldest version they came from. A step whose when() is false
// is skipped; it shows once; it comes before (never on top of) the review question. ("How it works" replays the
// first-run tour now: t-tour.)
// (Chrome's real update event can't be produced here: in this harness the unpacked extension never comes back after
// chrome.runtime.reload(). The test calls the function onInstalled calls, from one of Tabatha's own pages.)
import { launch } from './lib.mjs';
import fs from 'node:fs';
import path from 'node:path';

const real = JSON.parse(fs.readFileSync(path.join(process.env.EXT, 'manifest.json'), 'utf8')).version;
const T = await launch(process.env.EXT);
await T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => chrome.storage.local.set({ prefs: { ...(o.prefs || {}), pageText: true } }))); // the 'pages' task has its own test (t-pagestep)
const sw = T.sw;
const ev = (fn, arg) => sw.evaluate(fn, arg);
const [a] = await T.open(['alpha', 'beta']);
await ev(() => chrome.storage.local.set({ onb: { at: 1, flyout: true, tour: true } }));
await ev(() => chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: true, peekAt: 0 } })); // (the Pro step that follows Done is t-prostep's)
// Updates arrive while Tabatha is never opened: from 1.3.3, then from 1.3.4.
const own = await T.ctx.newPage();
await own.goto(await ev(() => chrome.runtime.getURL('sweep.html')));
const noteFrom = (v) => own.evaluate(async (v) => { const m = await import(chrome.runtime.getURL('lib/store.js')); await m.noteUpdatedFrom(v); return (await chrome.storage.local.get('wnFrom')).wnFrom; }, v);
const from1 = await noteFrom('1.3.3');
const from2 = await noteFrom('1.3.4');
await own.close();
T.log('an update records the version it came from', from1 === '1.3.3', String(from1));
T.log('two updates before opening keep the oldest (1.3.3)', from2 === '1.3.3', String(from2));
// Previews are there for this user (the capture card has its own test), and a second window exists.
await ev((v) => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, cap: v } })), real);
await ev(async (u) => { await chrome.windows.create({ url: u, focused: false }); }, T.url('gamma'));
await a.waitForTimeout(800);

const f = () => T.frame(a);
// A frame that goes away mid-call can leave evaluate() waiting forever: give up after a moment.
const within = (p, ms = 3000) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
// Opens Tabatha and pages through the walkthrough with →, collecting each step's title, mark and list.
// An update from before 1.3.7: the tour's search task shows first; Skip leads into the walkthrough. Returns that task's title.
let tourSeen = '';
async function skipTour() {
  const card = await within(f().evaluate(() => (!document.getElementById('modal').hidden && document.getElementById('dialog').dataset.at) ? { at: document.getElementById('dialog').dataset.at, title: document.getElementById('dlg-title').textContent } : null).catch(() => null));
  tourSeen = card ? card.at + ': ' + card.title : '';
  if (card) { await f().evaluate(() => document.querySelector('#dialog .skip').click()); await a.waitForTimeout(600); }
}
async function walk(open = true) {
  if (open) { await T.tap(a); await a.waitForTimeout(700); await skipTour(); }
  const steps = [];
  for (let i = 0; i < 14; i++) {
    const fr = f();
    const s = !fr ? null : await within(fr.evaluate(() => {
      if (document.getElementById('modal').hidden) return null;
      const h = document.getElementById('dlg-title'); const m = h.querySelector('.mark');
      const of = document.querySelector('#dialog .stepof');
      const sp = document.querySelector('.pop.settings'); const dr = document.getElementById('dialog').getBoundingClientRect(); const pr = sp && sp.getBoundingClientRect();
      return { title: [...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''), mark: m ? m.textContent : '', items: [...document.querySelectorAll('#dialog .news li')].map((x) => x.textContent), of: of ? of.textContent : '',
        set: !!sp && sp.classList.contains('tour-hl') && !!sp.querySelector('#set-restore') && !!sp.querySelector('#set-dupe') && !(dr.left < pr.right && pr.left < dr.right && dr.top < pr.bottom && pr.top < dr.bottom) };
    }).catch(() => null));
    if (!s) break;
    steps.push(s);
    if (!s.of || /^(\d+) \/ \1$/.test(s.of)) break;
    await a.keyboard.press('ArrowRight'); await a.waitForTimeout(150);
  }
  return steps;
}
const show = (steps) => steps.map((s) => s.title + (s.mark ? ` [${s.mark}]` : '')).join(' · ');
const done = async () => { await a.keyboard.press('Escape'); await a.waitForTimeout(300); };

// 1.3.3 → now
let steps = await walk();
const TYPE_TASK = 'type: Find any tab by typing.';
T.log('1.3.3 → now: first the tour\'s search task (the way a new install learns it)', tourSeen === TYPE_TASK, tourSeen);
const ALL_137 = 'Search the web from here. [New] · Sort and group [New] · Filters, in one place. [New] · Your windows [Changed] · Chrome closed? Get your windows back. [New]';
T.log('…then, after Skip, the walkthrough without the double tap (taught by the tour): search the web, Group by, filters, window list (changed), bring back windows, actions bar (moved), panel tabs (changed), then the fixes',
  show(steps) === ALL_137 + ' · Many at once [Moved] · Groups and bookmarks [Changed] · Settings [Changed] · Also fixed since you last looked', show(steps));
const fixes = steps.length ? steps[steps.length - 1].items : [];
const contrast = await f().evaluate(() => { const rgb = (s) => s.match(/\d+/g).slice(0, 3).map(Number); const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }; const li = document.querySelector('#dialog .news li'); const bg = rgb(getComputedStyle(document.getElementById('dialog')).backgroundColor); const fg = rgb(getComputedStyle(li).color); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); return +((a + .05) / (b + .05)).toFixed(1); });
T.log('…and its text is readable on the card (contrast at least 4.5:1)', contrast >= 4.5, String(contrast));
T.log('…the fixes card lists only bugs 1.3.3 had (newest first): six lines and "and 1 more", without the dark-page, list and Pro-button fixes', fixes.length === 7 && fixes[0].startsWith('Alt+Q and the Tabatha icon no longer go dead') && fixes[1] === 'Tabs without a preview yet look clearer.' && fixes[6] === 'and 1 more' && !fixes.some((x) => /dark-mode|easy to read|Pro button/.test(x)), fixes.join(' | '));
await done();
T.log('Esc ends it, Tabatha stays open', (await T.isOpen(a)) && (await f().evaluate(() => document.getElementById('modal').hidden)));
T.log('…and the update counts as seen', !(await ev(() => chrome.storage.local.get('wnFrom').then((o) => o.wnFrom))));
await a.keyboard.press('Escape'); await a.waitForTimeout(400);
steps = await walk();
T.log('shown once: the next open has no walkthrough', steps.length === 0, show(steps));
await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// 1.3.4 → now
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.4' }));
steps = await walk();
const last = (st) => (st.length ? st[st.length - 1].items : []);
T.log('1.3.4 → now (after the tour\'s tasks): the same minus the actions bar; fixes: the cold boot, dark pages, previews, smooth (not the 1.3.5-only list and Pro button)',
  show(steps) === ALL_137 + ' · Groups and bookmarks [Changed] · Settings [Changed] · Also fixed since you last looked' && last(steps).length === 4 && last(steps)[1].startsWith('On dark-mode pages'), show(steps) + ' / ' + last(steps).join(' | '));
// The last step's Done (Enter on the focused button) also ends it.
await a.keyboard.press('Enter'); await a.waitForTimeout(300);
T.log('Done on the last card ends it and marks it seen', (await f().evaluate(() => document.getElementById('modal').hidden)) && !(await ev(() => chrome.storage.local.get('wnFrom').then((o) => o.wnFrom))));
await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// 1.3.5 → now: 1.3.7's four steps, then 1.3.6's three fixes (all bugs 1.3.5 had).
const ONLY_137 = 'Search the web from here. [New] · Filters, in one place. [New] · Chrome closed? Get your windows back. [New]';
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.5' }));
steps = await walk();
T.log('1.3.5 → now: 1.3.7\'s steps, then the cold-boot fix, the readable list and the Pro button',
  show(steps) === ONLY_137 + ' · Settings [Changed] · Also fixed since you last looked' && last(steps).length === 3 && last(steps)[0].startsWith('Alt+Q and the Tabatha icon no longer go dead') && last(steps)[1] === 'This list is easy to read now.' && last(steps)[2].startsWith('The Pro button stays'), show(steps) + ' / ' + last(steps).join(' | '));
await done();
T.log('…shown once, then seen', !(await ev(() => chrome.storage.local.get('wnFrom').then((o) => o.wnFrom))));
await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// 1.3.6 → now: no fix to list (none of 1.3.7's fixes reached a released version).
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.6' }));
steps = await walk();
T.log('1.3.6 → now: the tour\'s tasks, then search the web, filters, bring back windows; no fixes card', tourSeen === TYPE_TASK && show(steps) === ONLY_137 + ' · Settings [Changed]', tourSeen + ' / ' + show(steps));
const setStep = steps.find((x) => x.title === 'Settings');
T.log('1.3.9: the Settings step opens Settings (the restore offer and note switches in view), highlighted, the card beside it', !!setStep && setStep.set, JSON.stringify(setStep));
await done();
T.log('…Esc ends the walkthrough and closes Settings with it', !(await f().evaluate(() => !!document.querySelector('.pop.settings'))));
await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// The tour's tasks for an update from 1.3.6: a search that finds a tab does the first; the next is the double tap (the window
// and capture tasks are a new install's only, though there are two windows here).
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.6' }));
await T.tap(a); await a.waitForTimeout(700);
const at = () => within(f().evaluate(() => document.getElementById('modal').hidden ? '' : document.getElementById('dialog').dataset.at || 'walk').catch(() => null));
T.log('an update from 1.3.6 starts at the search task', (await at()) === 'type', String(await at()));
await a.keyboard.type('beta'); await a.waitForTimeout(3200);
T.log('…a search that finds a tab moves on to the double tap (not the window or capture task)', (await at()) === 'tap', String(await at()));
await skipTour();
steps = await walk(false);
T.log('…Skip: the walkthrough of what\'s new, without the double tap', show(steps) === ONLY_137 + ' · Settings [Changed]', show(steps));
await done(); await a.keyboard.press('Escape'); await a.waitForTimeout(400);
T.log('…and the update counts as seen', !(await ev(() => chrome.storage.local.get('wnFrom').then((o) => o.wnFrom))));

// The Pro step after the walkthrough's Done is centred and whole (1.3.7 opened it where the last card was, cut off).
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.6', promo: { day: {}, quietUntil: 0, stepShown: false, peekAt: 0 } }));
await T.tap(a); await a.waitForTimeout(700); await skipTour();
steps = await walk(false);
const lastBtn = await within(f().evaluate(() => { const b = document.querySelector('#dialog .btn.primary'); const t = b && b.textContent; if (b) b.click(); return t; }).catch((e) => 'ERR ' + e.message));
await a.waitForTimeout(900);
const ps = !f() ? null : await within(f().evaluate(() => { const d = document.getElementById('dialog'); const r = d.getBoundingClientRect(); return { pro: d.classList.contains('prostep'), side: d.dataset.side || '', left: d.style.left, inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, mid: Math.abs(r.left + r.width / 2 - innerWidth / 2) < 4 }; }).catch(() => null));
T.log('the Pro step after an update walkthrough: centred, no arrow, inside the window', !!ps && ps.pro && !ps.side && !ps.left && ps.inside && ps.mid, show(steps) + ' / ' + lastBtn + ' / ' + JSON.stringify(ps));
await a.keyboard.press('Escape'); await a.waitForTimeout(400); await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// 1.3.9: from 1.3.7, the Settings step (changed) and both fixes; from 1.3.8, only the web search fix (the Pro step's place
// was fixed in 1.3.8 itself).
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.7' }));
steps = await walk();
T.log('1.3.7 → now: Settings (changed), then "Also fixed": search the web and the Pro step', show(steps) === 'Settings [Changed] · Also fixed since you last looked' && JSON.stringify(last(steps)) === JSON.stringify(['Searching the web from Tabatha opens the results, not an empty tab.', 'The card after this walkthrough opens whole, in the middle.']), show(steps) + ' / ' + last(steps).join(' | '));
await done(); await a.keyboard.press('Escape'); await a.waitForTimeout(400);
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.8' }));
steps = await walk();
T.log('1.3.8 → now: Settings (changed), then only the search fix', show(steps) === 'Settings [Changed] · Also fixed since you last looked' && JSON.stringify(last(steps)) === JSON.stringify(['Searching the web from Tabatha opens the results, not an empty tab.']), show(steps) + ' / ' + last(steps).join(' | '));
await done(); await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// One window: the window step's when() is false.
await ev(async () => { const ws = await chrome.windows.getAll(); for (const w of ws.slice(1)) await chrome.windows.remove(w.id); });
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.4' }));
await a.waitForTimeout(500);
steps = await walk();
T.log('with one window the window step is left out', show(steps) === 'Search the web from here. [New] · Sort and group [New] · Filters, in one place. [New] · Chrome closed? Get your windows back. [New] · Groups and bookmarks [Changed] · Settings [Changed] · Also fixed since you last looked', show(steps));
await done(); await a.keyboard.press('Escape'); await a.waitForTimeout(400);

// The review question would be due: the walkthrough comes first, the question waits for a later open.
await ev(() => chrome.storage.local.set({ wnFrom: '1.3.4', rv: { since: 1, opens: 100, soft: 0, lastSoft: 0, asks: 0, lastAsk: 0, done: false, day: '' } }));
// (`day` is set to today by the first open, so the second open is not "the first of the day")
steps = await walk();
const rv = await ev(() => chrome.storage.local.get('rv').then((o) => o.rv));
T.log('the walkthrough comes before the review question (not both, not on top)', tourSeen === TYPE_TASK && steps[0] && steps[0].title === 'Search the web from here.' && rv.asks === 0, JSON.stringify({ first: steps[0] && steps[0].title, asks: rv.asks }));
await done(); await a.keyboard.press('Escape'); await a.waitForTimeout(400);
await T.tap(a); await a.waitForTimeout(800);
const ask = await f().evaluate(() => !document.getElementById('modal').hidden && document.getElementById('dlg-title').textContent);
T.log('…the question comes on a later open', /How is Tabatha working for you/.test(String(ask)), String(ask));
await T.close();
