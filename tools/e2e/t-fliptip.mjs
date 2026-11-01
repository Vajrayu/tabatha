// 1.3.9: the Alt+Q Q tip. Back and forth between the same two tabs (A, B, A, B), however it's done, shows a small note
// on the page: Alt+Q Q jumps back to the previous tab. Not the Alt+Q (cycling) tip for the same switching. Not on the
// first day, not soon after using Tabatha, once a day, "Don't show again" ends it and switches its Settings row off.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const ev = (fn, arg) => T.sw.evaluate(fn, arg);
await T.open(['alpha', 'beta', 'gamma', 't1']);
await T.skipFirstRun();
const flip = (ia, ib) => ev(async ([ia, ib]) => {
  const [w] = await chrome.windows.getAll({ populate: true });
  const tabs = w.tabs.sort((a, b) => a.index - b.index);
  for (const i of [ia, ib, ia, ib]) { await chrome.tabs.update(tabs[i].id, { active: true }); await new Promise((r) => setTimeout(r, 400)); }
  return tabs[ib].id;
}, [ia, ib]);
const note = (tabId) => ev(async (id) => (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => !!window.__tabathaNudge }))[0].result, tabId);
const clear = (tabId) => ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => { if (window.__tabathaNudge) window.__tabathaNudge.host.remove(); delete window.__tabathaNudge; } }), tabId);
const ft = () => ev(() => chrome.storage.local.get('flipTip').then((o) => o.flipTip || {}));
const last = () => ev(() => chrome.storage.session.get('flipTipLast').then((o) => o.flipTipLast || null));
const pause = () => ev(() => new Promise((r) => setTimeout(r, 1500)));

// first day: quiet
await ev(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, at: Date.now() - 3600e3 } })));
let tab = await flip(0, 2); await pause();
T.log('the first day after install: no tip', !(await note(tab)) && !(await ft()).shown);
await ev(() => chrome.storage.local.get('onb').then((o) => chrome.storage.local.set({ onb: { ...o.onb, at: Date.now() - 3 * 86400e3 } })));

// back and forth between two neighbours (looks like Ctrl+Tab / Ctrl+Shift+Tab)
tab = await flip(0, 1); await pause();
const l = await last();
T.log('A, B, A, B: "Going back and forth?" with Alt+Q Q, on the tab landed on', (await note(tab)) && l && l.tab === tab && l.title === 'Going back and forth?' && /^(Alt|Option)\+Q Q \(tap Q twice\) jumps straight back/.test(l.body), JSON.stringify(l));
T.log('…counted once', (await ft()).shown === 1);
const nd = await ev(() => chrome.storage.local.get('nudge').then((o) => o.nudge || {}));
T.log('…and the same switching is not a Ctrl+Tab "run" for the Alt+Q tip', !nd.runs, JSON.stringify(nd));
await clear(tab);
tab = await flip(0, 1); await pause();
T.log('not again the same day', !(await note(tab)) && (await ft()).shown === 1);

// a day later but Tabatha was just used: quiet
await ev(() => chrome.storage.local.get('flipTip').then((o) => chrome.storage.local.set({ flipTip: { ...o.flipTip, last: Date.now() - 2 * 86400e3 } })));
await ev(() => chrome.storage.session.set({ lastOpen: Date.now() }));
tab = await flip(1, 3); await pause();
T.log('quiet within 10 minutes of opening Tabatha', !(await note(tab)));
await ev(() => chrome.storage.session.set({ lastOpen: 0 }));
// switching through different tabs isn't back and forth
tab = await ev(async () => { const [w] = await chrome.windows.getAll({ populate: true }); const tabs = w.tabs.sort((a, b) => a.index - b.index); for (const i of [0, 1, 2, 3]) { await chrome.tabs.update(tabs[i].id, { active: true }); await new Promise((r) => setTimeout(r, 400)); } return tabs[3].id; });
await pause();
T.log('going through different tabs (A, B, C, D) is not back and forth: no tip', !(await note(tab)) || !(await last()) || (await last()).tab !== tab);
// "Don't show again" from the page
tab = await flip(1, 3); await pause();
T.log('the next day: shown again (2 of 3)', (await note(tab)) && (await ft()).shown === 2);
await ev((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => chrome.runtime.sendMessage({ type: 'tabatha:flip-tip', act: 'never' }) }), tab);
await pause();
T.log('"Don’t show again" is remembered and switches its Settings row off', (await ft()).never === true && (await ev(async () => ((await chrome.storage.local.get('prefs')).prefs || {}).flipTip)) === false);
await T.close();
