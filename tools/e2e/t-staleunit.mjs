// 1.3.6: lib/stale.js, the decision behind "Alt+Q and the icon go dead after a cold boot". Each Alt+Q asks the open
// switcher whether it is the one in use: 'valid' / 'opening' answer and cycle, 'stale' stays silent and closes.
// Pure function, run inside one of Tabatha's own pages; the rows are those of the 1.3.6 plan's edge-case table
// (the real flows are in t-stale).
import { launch } from './lib.mjs';

const T = await launch(process.env.EXT);
const own = await T.ctx.newPage();
await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
const run = (cases) => own.evaluate(async (cases) => {
  const m = await import(chrome.runtime.getURL('lib/stale.js'));
  return cases.map((c) => (c.hidden ? m.hiddenTooLong(c.f) : m.cycleVerdict(c.f)));
}, cases);
const MIN = 60 * 1000;
const base = { hasFocus: false, hadFocus: false, ageMs: 10 * MIN, overlay: false, visible: false, activeInFocusedWindow: false, asking: false };
const rows = [
  ['1: focused for 10+ minutes → valid (idle time never makes it stale)', { ...base, hasFocus: true, hadFocus: true, ageMs: 10 * MIN }, 'valid'],
  ['1: …and for 10 hours', { ...base, hasFocus: true, hadFocus: true, ageMs: 600 * MIN }, 'valid'],
  ['2: hold Alt, tap Q again a moment later → valid', { ...base, hasFocus: true, hadFocus: true, ageMs: 400 }, 'valid'],
  ['3: second Alt+Q while the first is still loading (no focus yet, 0.5 s) → opening', { ...base, ageMs: 500 }, 'opening'],
  ['3: …just inside the 3 s grace → opening', { ...base, ageMs: 2999 }, 'opening'],
  ['4: start-up popup that never got focus, 60 s old → stale', { ...base, ageMs: MIN }, 'stale'],
  ['4: …at exactly 3 s → stale (the grace is over)', { ...base, ageMs: 3000 }, 'stale'],
  ['5: two stale copies: each one on its own → stale', { ...base, ageMs: 5 * MIN, overlay: true, visible: false }, 'stale'],
  ['6: the valid one of two copies → valid', { ...base, hasFocus: true, hadFocus: true }, 'valid'],
  ['7: overlay on screen in the active tab of the focused window, the page took focus → valid', { ...base, overlay: true, visible: true, activeInFocusedWindow: true }, 'valid'],
  ['7: …also after it had focus once (the page took it back) → valid', { ...base, hadFocus: true, overlay: true, visible: true, activeInFocusedWindow: true }, 'valid'],
  ['8: overlay in a tab that isn\'t active / a window that isn\'t focused, never focused → stale', { ...base, overlay: true, visible: true, activeInFocusedWindow: false }, 'stale'],
  ['8: overlay in the active tab but not visible (covered) → stale', { ...base, overlay: true, visible: false, activeInFocusedWindow: true }, 'stale'],
  ['8: a popup window is never "valid" just by being in front: no focus → stale', { ...base, overlay: false, visible: true, activeInFocusedWindow: true }, 'stale'],
  ['16: a permission prompt is showing (asking), long unfocused → valid, never stale', { ...base, hadFocus: true, asking: true }, 'valid'],
  ['16: …even if it never had focus → valid', { ...base, asking: true }, 'valid'],
  ['17: a dialog (walkthrough, review question, settings) open and focused → valid', { ...base, hasFocus: true, hadFocus: true, ageMs: 30 * MIN }, 'valid'],
  ['an age that isn\'t a number never counts as "still opening"', { ...base, ageMs: NaN }, 'stale'],
  ['a copy that had focus, lost it and isn\'t on screen in front of the user → stale', { ...base, hadFocus: true, ageMs: 1000 }, 'stale'],
  ['safety net: hidden 10 s in a row, never focused → closes', { hidden: true, f: { hadFocus: false, asking: false, hiddenFor: 10000 } }, true],
  ['safety net: hidden 8 s → not yet', { hidden: true, f: { hadFocus: false, asking: false, hiddenFor: 8000 } }, false],
  ['safety net: visible (not hidden at all) → stays, the user may click it', { hidden: true, f: { hadFocus: false, asking: false, hiddenFor: 0 } }, false],
  ['safety net: once it had focus it never applies (the blur rule does)', { hidden: true, f: { hadFocus: true, asking: false, hiddenFor: 60000 } }, false],
  ['safety net: never while a permission prompt is showing', { hidden: true, f: { hadFocus: false, asking: true, hiddenFor: 60000 } }, false],
];
const got = await run(rows.map(([, c]) => (c.hidden ? c : { f: c })));
rows.forEach(([name, , want], i) => T.log(name, got[i] === want, `got ${got[i]}`));
await T.close();
