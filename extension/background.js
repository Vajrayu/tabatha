// Tabatha background service worker (ES module).
// Responsibilities:
//   1. Track tab usage order (MRU) and screenshots  -> lib/store.js, lib/capture.js
//   2. Open the switcher when the shortcut is pressed -> openSwitcher()
//   3. Put focus back where it belongs when the switcher closes
//
// Trust: messages can come from the content script on any page (untrusted
// page context, possibly a compromised renderer) or from our own switcher
// page. Every message is checked for sender and shape; content scripts can
// only ask "open the switcher", nothing else.
//
// Everything here must be safe to run more than once: the worker can be
// suspended and restarted at any moment, and install/reload re-runs setup.

import { injectOverlay, removeOverlay } from './lib/overlay.js';
import { MSG, KEY, FRAME_MSG, LIMITS, NUDGE, SWITCHER_PAGE, WINDOW_STATES, CLOSE_REASONS, SPACES_ON, WELCOME_PAGE, SHOW_PRO, uninstallUrl, siteUrl, priceNow } from './lib/constants.js';
import { nudgeDue, withNudge, withNudgeOff } from './lib/promo-rules.js';
import {
  touchMru, removeFromMru, replaceInMru, seedMru, getPreview, cleanupPreviews, markBoot,
  markDiscarded, moveDiscarded, ensureBoot,
  rememberTab, rememberTabs, forgetTabMeta, logClosedTab, cleanupClosedLog,
  setOverlayTab, clearOverlayTab, createLaunch, getOnboard, updateOnboard, isCovered, addCovered,
  updateNudge, getReview, updateReview, getPrefs, updatePrefs, forgetTrailSettings, noteUpdatedFrom, setSwept,
  clearOverlayTabIf, getStartupWait, setStartupWait, clearStartupWait, openedSinceBoot,
  ownOpenNow, isOwnTab, getDupes, updateDupes, getWinNames, getMru, addOwnTabs, markOwnOpen,
  getPromo, updatePromo, getWnFrom, clearWnFrom,
} from './lib/store.js';
import { addressUrl, isEmptyTab } from './lib/websearch.js';
import { dayOf } from './lib/review.js';
import { t, loadLang, uiLang } from './lib/i18n.js';
import { syncGroups, hasGroupsApi } from './lib/groups.js';
import { runSweep, cancelSweep, skipSweepTab, isSweeping, sweepJobs } from './lib/sweep.js';
import { scheduleCapture, cancelCapture, captureWindow } from './lib/capture.js';
import { isOwnUrl, normalizeUrl, cmpVersion } from './lib/ext.js';
import { injectDupeNote } from './lib/dupenote.js';
import { planInfo, saveLicence, clearLicence, limits } from './lib/plan.js';
import { snapshotOf, getLastSession, setLastSession, getPrevSession, rotateSession, holdSnapshots, releaseSnapshots, snapshotState,
  missingWindows, openKeysOf, getClosedWins, addClosedWins, removeClosedWins, winKey, archivePast, prunePast, getPastSessions } from './lib/session.js';
import { restoreWindows } from './lib/restore.js';
import { hostOf, track, bump, flushWeek } from './lib/week.js';
import { peekRows, PALETTE } from './lib/ybit.js';
import { noteCount, noteSeen } from './lib/tabstats.js';
import { getSpaces, followSpaces } from './lib/spaces.js';
import { followNames } from './lib/winnames.js';
import { count, sendIfDue, getUsage, weekOf } from './lib/usage.js';
import { savePage, pageSavedAt, pagesSavedAt, prunePages, isSensitive, searchPages, forgetPages, forgetPagesOn, countPages, MAIL_FIXED_1311, PAGE_MAX, PAGE_EXTRA_MAX, PAGE_READ_MS, PAGE_FRESH_MS } from './lib/pagetext.js';

// With use_dynamic_url this is a per-session random origin, so pages can't
// probe for the extension's permanent id.
const SWITCHER_URL = chrome.runtime.getURL(SWITCHER_PAGE);
// The origin extension frames actually run in (the real id). Used as the
// postMessage target so the launch token can only ever reach our own frame.
const EXT_REAL_ORIGIN = `chrome-extension://${chrome.runtime.id}`;
const INJECTABLE = /^(https?|file):/;
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };

// Only extension pages may read storage: content scripts run inside web pages, and a compromised page
// renderer could otherwise read every stored screenshot through one. Tabatha's page-side code never
// uses storage. (storage.session is like this by default; older Chrome versions may refuse it for local.)
for (const area of [chrome.storage.local, chrome.storage.session]) {
  Promise.resolve().then(() => area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })).catch(() => {});
}
// First worker start of a browser session: remember when it began (see maybeCleanup in store.js).
ensureBoot().catch(() => {});
// After someone removes Tabatha, Chrome opens this page (one optional question). The URL carries
// only the version and the interface language; the removal itself sends nothing.
const setUninstall = () => loadLang().then(() => chrome.runtime.setUninstallURL(uninstallUrl())).catch(() => {});
setUninstall();
// The language setting changed: the uninstall page follows it.
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c[KEY.PREFS]) setUninstall(); });

// ---------------------------------------------------------- tab count on the toolbar icon
let badgeTimer = null;
function updateBadge() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(async () => {
    try {
      const tabs = await chrome.tabs.query({ windowType: 'normal' });
      const n = tabs.length;
      await chrome.action.setBadgeText({ text: n > 999 ? '999+' : String(n) });
      noteCount(tabs.filter((x) => !x.incognito).length).catch(() => {}); // the metrics strip's record and growth (lib/tabstats.js)
      queueSeen();
    } catch {}
  }, 300);
}
// When Tabatha first saw each open page ("oldest open tab"): brought up to date a few seconds after tabs change. Pages no
// longer open are dropped, but not in the first minute after Chrome starts (it may still be putting tabs back).
let seenTimer = null;
function queueSeen() {
  if (seenTimer) return;
  seenTimer = setTimeout(async () => {
    seenTimer = null;
    try {
      const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((x) => !x.incognito);
      const boot = (await chrome.storage.session.get(KEY.BOOT_AT))[KEY.BOOT_AT] || 0;
      await noteSeen(tabs.map((x) => x.url || x.pendingUrl || '').filter((u) => /^(https?|file):/.test(u)), { prune: Date.now() - boot > LIMITS.CLEANUP_BOOT_DELAY_MS });
    } catch {}
  }, LIMITS.SEEN_EVERY_MS);
}
Promise.resolve().then(() => chrome.action.setBadgeBackgroundColor({ color: '#1B2A4A' })).catch(() => {});
Promise.resolve().then(() => chrome.action.setBadgeTextColor({ color: '#D2FF3C' })).catch(() => {});
updateBadge();

// A worker that has just started is not sweeping: clear a "running" flag a dead worker left behind.
chrome.storage.session.get(KEY.SWEEP).then((o) => {
  if (o[KEY.SWEEP] && o[KEY.SWEEP].running && !isSweeping()) chrome.storage.session.set({ [KEY.SWEEP]: { running: false, done: 0, total: 0 } });
}).catch(() => {});

// ------------------------------------------------------------- saved tab groups
// Events are batched: closing a window fires dozens, and by the time the batch
// settles the group is gone, so its saved copy keeps the tabs it had (see lib/groups.js).
// Only runs once the user has switched on the optional tabGroups permission.
let groupTimer = null;
function groupsChanged() {
  if (!hasGroupsApi()) return;
  clearTimeout(groupTimer);
  groupTimer = setTimeout(() => syncGroups().catch(() => {}), LIMITS.GROUP_SYNC_MS);
}
let groupListeners = false;
function listenToGroups() {
  if (groupListeners || !hasGroupsApi()) return;
  groupListeners = true;
  for (const ev of ['onCreated', 'onUpdated', 'onRemoved', 'onMoved']) chrome.tabGroups[ev].addListener(groupsChanged);
}
listenToGroups(); // top level, so a worker woken by a group event is already listening
chrome.permissions.onAdded.addListener((p) => {
  if (p.permissions && p.permissions.includes('tabGroups')) { listenToGroups(); syncGroups().catch(() => {}); }
  // The user just allowed site access they had withheld ("On click" in chrome://extensions):
  // put the shortcut listener into the tabs that are already open, and take a first preview.
  if (p.origins && p.origins.length) {
    chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'] }).then((tabs) => Promise.allSettled(tabs.map((t) =>
      chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['hotkey.js'] })))).catch(() => {});
    chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t && scheduleCapture(t.windowId, 300)).catch(() => {});
  }
});

// ---------------------------------------------------------------- tab events
chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  if (isSweeping()) return; // "Capture all previews" is visiting tabs: that is not the user's order of use
  clearOverlayTab();
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; }
  if (ownNotWelcome(tab)) return;
  touchMru(tabId);
  scheduleCapture(windowId, 350, { ifStale: true });
  watchCycling(tab);
  dupeOnActivate(tab).catch(() => {});
});

// ------------------------------------------------------------ duplicate note (1.3.7)
// A tab commits a page another open tab (in a normal window) already shows, #fragment ignored: a note in the page's
// corner offers "Go to it" or "Keep both". Not for pages Tabatha opened itself (restore, reopen, a star, a search),
// not for pages the note can't be drawn on, not twice for one tab, not for tabs Chrome restores right after it starts.
// A tab opened in the background gets it when it is first shown, if the other copy is still there.
async function windowLabel(otherWin, thisWin) {
  const names = await getWinNames().catch(() => ({}));
  if (names[otherWin]) return names[otherWin];
  if (otherWin === thisWin) return t('dupeThisWindow');
  const wins = (await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => [])).map((w) => w.id).filter((id) => id !== thisWin).sort((a, b) => a - b);
  return t('windowN', Math.max(0, wins.indexOf(otherWin)) + 2);
}
async function maybeDupeNote(tab, { activated = false } = {}) {
  if (!tab || !INJECTABLE.test(tab.url || '') || tab.incognito || isOwnUrl(tab.url)) return;
  if (!(await getPrefs().catch(() => ({ dupeNote: false }))).dupeNote) return; // turned off ("Don't show again" or Settings)
  const st = await getDupes();
  if (st.shown.includes(tab.id)) return;
  if (await ownOpenNow() || await isOwnTab(tab.id)) return void updateDupes((d) => ({ ...d, shown: [...d.shown, tab.id] }));
  const boot = (await chrome.storage.session.get(KEY.BOOT_AT))[KEY.BOOT_AT] || 0;
  if (Date.now() - boot < LIMITS.CLEANUP_BOOT_DELAY_MS) return void updateDupes((d) => ({ ...d, shown: [...d.shown, tab.id] })); // Chrome putting the tabs back
  const key = normalizeUrl(tab.url);
  if (!key) return;
  const all = await chrome.tabs.query({ windowType: 'normal' });
  if (!all.some((x) => x.id === tab.id)) return; // a popup or an app window
  const other = all.find((x) => x.id !== tab.id && normalizeUrl(x.url) === key);
  if (!other) { if (activated) updateDupes((d) => ({ ...d, pending: d.pending.filter((id) => id !== tab.id) })); return; }
  if (!tab.active && !activated) return void updateDupes((d) => (d.pending.includes(tab.id) ? d : { ...d, pending: [...d.pending, tab.id] })); // opened in the background
  await updateDupes((d) => ({ ...d, shown: [...d.shown, tab.id], pending: d.pending.filter((id) => id !== tab.id), target: { ...d.target, [tab.id]: other.id } }));
  await loadLang();
  const where = await windowLabel(other.windowId, tab.windowId);
  const text = { title: t('dupeTitle'), body: t('dupeBody', where), go: t('dupeGo'), keep: t('dupeKeep'), never: t('nudgeNever'), close: t('dismiss') };
  await chrome.storage.session.set({ dupeLast: { tab: tab.id, other: other.id, ...text } }); // what was shown (for tests; memory only)
  count('dupe_note');
  await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: injectDupeNote,
    args: [MSG.DUPE, LIMITS.DUPE_SHOW_MS, text, { open: peekRows(false), blink: peekRows(true) }, PALETTE],
  });
}
async function dupeOnActivate(tab) {
  const st = await getDupes();
  if (st.pending.includes(tab.id)) await maybeDupeNote(tab, { activated: true });
}
async function dupeAnswer(msg, sender) {
  const st = await getDupes();
  const here = sender.tab.id;
  const other = st.target[here];
  await updateDupes((d) => { const target = { ...d.target }; delete target[here]; return { ...d, target }; });
  if (msg.act === 'never') return void updatePrefs({ dupeNote: false }).catch(() => {});
  if (msg.act !== 'go' || !Number.isInteger(other)) return;
  const o = await chrome.tabs.get(other).catch(() => null);
  if (!o) return; // the other copy is gone: nothing to go to, keep this one
  await chrome.tabs.update(o.id, { active: true });
  await chrome.windows.update(o.windowId, { focused: true }).catch(() => {});
  await chrome.tabs.remove(here).catch(() => {});
}

chrome.tabs.onCreated.addListener((tab) => { rememberTab(tab).catch(() => {}); quietAt = Date.now(); updateBadge(); });

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url) queueSeen();
  if (info.url || info.title || info.favIconUrl) rememberTab(tab).catch(() => {});
  // Chrome unloaded (or reloaded) this tab while we were running: that's a real "Sleeping" tab.
  if (typeof info.discarded === 'boolean') markDiscarded(tabId, info.discarded).catch(() => {});
  if (info.status === 'complete' && tab.active && !isSweeping()) {
    scheduleCapture(tab.windowId, 450);
    offerFlyout(tab);
  }
  if ((info.status === 'complete' || (info.url && tab.status === 'complete')) && !isSweeping()) maybeDupeNote(tab).catch(() => {});
  if (info.groupId !== undefined || (tab.groupId >= 0 && info.url)) groupsChanged(); // (not on title changes: some pages change theirs every second)
});
chrome.tabs.onAttached.addListener(groupsChanged);
chrome.tabs.onDetached.addListener(groupsChanged);
chrome.windows.onRemoved.addListener((windowId) => { updateBadge(); steps.delete(windowId); windowClosed(windowId).catch(() => {}); });
chrome.tabs.onMoved.addListener(groupsChanged);

// Previews are keyed by URL, so a closed or replaced tab keeps its preview
// (it's what "Recently closed" shows); old ones expire in cleanupPreviews().
// Every closed tab goes into our own 7-day log, including tabs that close with
// their window (isWindowClosing): the switcher drops those from the list when
// Chrome still holds the whole window as one "Window" card.
chrome.tabs.onRemoved.addListener((tabId) => {
  quietAt = Date.now(); // Chrome now shows the closed tab's neighbour: not a Ctrl+Tab step
  updateBadge();
  removeFromMru(tabId);
  markDiscarded(tabId, false).catch(() => {});
  logClosedTab(tabId, limits).catch(() => {});
  groupsChanged();
});

chrome.tabs.onReplaced.addListener((addedId, removedId) => {
  replaceInMru(removedId, addedId);
  forgetTabMeta(removedId).catch(() => {});
  moveDiscarded(removedId, addedId).catch(() => {});
  chrome.tabs.get(addedId).then((t) => rememberTab(t)).catch(() => {});
});

// ------------------------------------------------------------- bringing windows back (1.3.7)
// The open windows are written down (lastSession) at most every 3 s after a change, so after a restart Tabatha knows
// what Chrome had. After a window closes the next write waits 10 s: when Chrome quits, its windows close one by one and
// the worker stops before that write, so the session on disk is the one Chrome had open. A write that finds no window
// at all keeps the old one (Chrome closing, or running without windows on a Mac).
const bootId = async () => { await ensureBoot().catch(() => {}); return (await chrome.storage.session.get(KEY.BOOT_AT))[KEY.BOOT_AT] || 1; };
let snapTimer = null;
let snapDue = 0;
let lastSnap = ''; // the last session written, without its times
function queueSnapshot(ms = LIMITS.SNAPSHOT_MS) {
  const due = Date.now() + ms;
  // One is coming anyway: a normal one is not put off by every new change (a busy page would put it off for ever), and a
  // later one, after a window closed, stays later.
  if (snapTimer && (ms <= LIMITS.SNAPSHOT_MS || snapDue >= due)) return;
  clearTimeout(snapTimer);
  snapDue = due;
  snapTimer = setTimeout(() => { snapTimer = null; writeSnapshot().catch(() => {}); }, ms);
}
// A worker that starts with no window names in memory (the extension was reloaded or updated: storage.session is wiped)
// while Pro has some written down: give them back now, not at the next tab change (2 Nov, hand test).
Promise.all([chrome.storage.session.get(KEY.WIN_NAMES), chrome.storage.local.get('wnkept')])
  .then(([s, l]) => { if (!s[KEY.WIN_NAMES] && (l.wnkept || []).length) queueSnapshot(500); }).catch(() => {});
async function writeSnapshot() {
  const st = await snapshotState();
  if (st === 'held') return queueSnapshot(LIMITS.SNAPSHOT_MS * 2); // Chrome is still putting the last session back
  if (st === 'due') { // the start-up check never ran (Chrome had no focus): note what didn't come back, then write
    const tabs = await chrome.tabs.query({ windowType: 'normal' }).catch(() => []);
    await settleStartup(missingWindows(await getPrevSession().catch(() => []), openKeysOf(tabs)));
    return;
  }
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  if (!wins.some((w) => !w.incognito)) return;
  const groups = new Map();
  if (hasGroupsApi()) for (const g of await chrome.tabGroups.query({}).catch(() => [])) groups.set(g.id, g);
  const focused = await chrome.windows.getLastFocused().then((w) => w.id).catch(() => null);
  const snap = snapshotOf(wins, { boot: await bootId(), groups, focused });
  const same = JSON.stringify(snap.map((w) => ({ ...w, t: 0 })));
  if (same === lastSnap) return; // nothing changed since the last write: no disk write
  await setLastSession(snap);
  lastSnap = same; // (only once written: a failed write, a full disk, must not make the next same snapshot skip)
  if (SPACES_ON) await followSpaces(snap).catch(() => {}); // workspaces follow their windows (lib/spaces.js)
  if ((await limits()).keepNames) await followNames(snap).catch(() => {}); // Pro: window names find their windows again
}
// A window closed: keep it (as last written down) in the closed-windows list. Not while the start-up check holds
// snapshots: then lastSession is not this session's yet.
async function windowClosed(id) {
  if ((await snapshotState()) !== 'free') return;
  const w = (await getLastSession()).find((x) => x.wid === id);
  if (w) await addClosedWins([w], (await limits()).closedDays);
  queueSnapshot(LIMITS.SNAPSHOT_CLOSE_MS);
}
chrome.tabs.onCreated.addListener(() => queueSnapshot());
// (Not on title changes: a page whose title ticks kept this writing every few seconds. Titles are written with the next
// real change.)
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.url || info.pinned !== undefined || info.groupId !== undefined) queueSnapshot(); });
chrome.tabs.onRemoved.addListener((tabId, info) => queueSnapshot(info && info.isWindowClosing ? LIMITS.SNAPSHOT_CLOSE_MS : LIMITS.SNAPSHOT_MS));
// (Not on tab switches: which tab is shown is written with the next real change. With hundreds of tabs every switch wrote
// the whole session again.)
for (const ev of [chrome.tabs.onMoved, chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.windows.onCreated]) ev.addListener(() => queueSnapshot());

// Usage reports (1.3.9, opt-in; lib/usage.js): a week that has ended is sent with the version, language, Free/Pro, the
// kind of computer, and counts read now: which settings are on, roughly how many tabs and windows, how many workspaces.
// Cheap checks first (this runs on Alt+Q): nothing unless the user turned it on and a week has ended; at most once an hour,
// remembered in storage.session (the worker restarts often, so a variable here would let every restart try again).
async function usageSend() {
  const u = await getUsage();
  if (u.on !== true || (!u.pend && u.week === weekOf())) return;
  const S = chrome.storage.session;
  if (Date.now() - ((await S.get('usageTry')).usageTry || 0) < 3600e3) return;
  await S.set({ usageTry: Date.now() });
  const [prefs, plan, os, tabs, wins, spaces] = await Promise.all([getPrefs(), planInfo(), chrome.runtime.getPlatformInfo().then((p) => p.os).catch(() => 'other'),
    chrome.tabs.query({ windowType: 'normal' }).catch(() => []), chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []), getSpaces().catch(() => [])]);
  await loadLang();
  const n = tabs.length;
  const extra = {
    pref_startup: +prefs.startup, pref_restore: +prefs.restoreOffer, pref_closed: +prefs.showClosed, pref_dupe: +prefs.dupeNote,
    pref_nudge: +prefs.nudge, pref_flip: 0, pref_pages: +prefs.pageText, groups_on: +hasGroupsApi(),
    history_on: +(await chrome.permissions.contains({ permissions: ['history'] }).catch(() => false)),
    [n <= 10 ? 'tabs_1_10' : n <= 50 ? 'tabs_11_50' : n <= 200 ? 'tabs_51_200' : 'tabs_201']: 1,
    ...(wins.length >= 5 ? { windows_5: 1 } : wins.length >= 2 ? { windows_2: 1 } : {}), spaces: spaces.length,
  };
  return sendIfDue({ v: chrome.runtime.getManifest().version, lang: uiLang(), plan: plan.pro ? 'pro' : 'free', os: os === 'win' ? 'win' : os, extra });
}

// Workspaces (1.3.9): open one from the switcher's list. Its window if Chrome still has it, else a new window with its
// pages (the tab it showed awake, the rest asleep); the next snapshot ties the workspace to that window.
// Once each: requests run one after another, and a workspace opened in the last minute (a double click, Enter twice)
// focuses the window that brought it back instead of opening it again (the snapshot that ties them may not have run yet).
let spaceChain = Promise.resolve();
const spaceOpened = new Map(); // workspace id → { at, wid }
function openSpace(id) {
  const run = spaceChain.then(() => openSpaceOnce(id));
  spaceChain = run.catch(() => {});
  return run;
}
async function openSpaceOnce(id) {
  const s = (await getSpaces()).find((x) => x.id === id);
  if (!s) return { windows: 0 };
  const boot = await bootId();
  const recent = spaceOpened.get(id);
  const wid = recent && Date.now() - recent.at < LIMITS.RESTORE_AGAIN_MS ? recent.wid : s.b === boot ? s.wid : null;
  const w = wid !== null ? await chrome.windows.get(wid).catch(() => null) : null;
  if (w) { await chrome.windows.update(w.id, { focused: true }); return { windows: 0, focused: true }; }
  const r = await restoreWindows([s]);
  if (r.ids && r.ids.length) spaceOpened.set(id, { at: Date.now(), wid: r.ids[0] });
  queueSnapshot(300);
  return { windows: r.windows, tabs: r.tabs };
}

// ------------------------------------------------------------ "Your week" (1.3.7): counting only
// Tabs opened and closed, and the seconds on each site while it is the active tab of the focused normal window (lib/week.js).
// Hosts only, on this computer only, and nothing shows it yet. Tabs Tabatha opens itself (restoring windows) and tabs Chrome
// puts back while Tabatha waits at start-up are not "opened".
async function weekWorld() {
  // (Not populate: true — that lists every tab of the window, and this runs on every switch and close.)
  const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!w || !w.focused || w.incognito) return { focused: false, host: '' };
  const [tab] = await chrome.tabs.query({ active: true, windowId: w.id }).catch(() => []);
  return { focused: true, host: tab ? hostOf(tab.url || tab.pendingUrl || '') : '' };
}
const weekLook = () => weekWorld().then((world) => track(world)).catch(() => {});
chrome.tabs.onActivated.addListener(() => { if (!isSweeping()) weekLook(); });
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.url && tab.active) weekLook(); });
chrome.windows.onFocusChanged.addListener((id) => (id === chrome.windows.WINDOW_ID_NONE ? track({ focused: false, host: '' }).catch(() => {}) : weekLook()));
chrome.tabs.onCreated.addListener(async (tab) => {
  if (tab.incognito || (await ownOpenNow().catch(() => false)) || (await isOwnTab(tab.id).catch(() => false))) return;
  if ((await snapshotState().catch(() => 'free')) === 'held') return; // Chrome is still putting the last session back
  bump({ o: 1 }).catch(() => {});
});
chrome.tabs.onRemoved.addListener(() => { bump({ c: 1 }).catch(() => {}); weekLook(); });
chrome.runtime.onSuspend.addListener(() => { flushWeek().catch(() => {}); }); // the worker is about to stop: write what waits

// ------------------------------------------------------------ search inside pages (1.3.9)
// With prefs.pageText on (off until the user turns it on), the tab the user is looking at is read once it has been the
// shown tab of the focused window for PAGE_READ_MS: its visible text, nothing else (lib/pagetext.js). Never while "Capture
// all previews" visits tabs, in incognito, on sensitive sites or the user's own list, or again within PAGE_FRESH_MS.
// Pages no tab has open are pruned at start and every 40 reads (7 days Free, 90 Pro).
let pageTimer = null, pageReads = 0;
function pageLook() {
  clearTimeout(pageTimer);
  pageTimer = setTimeout(() => readShownPage().catch(() => {}), PAGE_READ_MS);
}
async function readShownPage() {
  if (isSweeping()) return;
  const prefs = await getPrefs();
  if (!prefs.pageText) return;
  const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!w || !w.focused || w.incognito) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: w.id });
  if (!tab || tab.status !== 'complete' || tab.discarded || isOwnUrl(tab.url) || isSensitive(tab.url, prefs.pageSkip)) return;
  if (Date.now() - (await pageSavedAt(tab.url)) < PAGE_FRESH_MS) return;
  if (await readTab(tab)) if (++pageReads % 40 === 0) prunePagesNow().catch(() => {});
}
// Read one awake tab's visible text and keep it. True when kept.
// Pages that had nothing Tabatha could read (a PDF viewer, a page that blocks scripts, an empty or error page): left out
// of "N open tabs haven't been read yet" for PAGE_FRESH_MS, so "Read them and search" can bring the count to zero.
// storage.session (memory only): the worker may restart between reads.
const NOREAD_KEY = 'ptNoRead';
async function unreadableSince() {
  const v = (await chrome.storage.session.get(NOREAD_KEY).catch(() => ({})))[NOREAD_KEY];
  return v && typeof v === 'object' ? v : {};
}
async function noteUnreadable(url) {
  const k = normalizeUrl(url || '');
  if (!k) return;
  const now = Date.now(), all = await unreadableSince(), keep = {};
  for (const [u, at] of Object.entries(all)) if (now - at < PAGE_FRESH_MS) keep[u] = at;
  keep[k] = now;
  const keys = Object.keys(keep);
  if (keys.length > 500) for (const u of keys.slice(0, keys.length - 500)) delete keep[u];
  await chrome.storage.session.set({ [NOREAD_KEY]: keep }).catch(() => {});
}
async function readTab(tab) {
  // (cut in the page: a huge page's whole text needn't cross over when only PAGE_MAX characters are kept)
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageText, args: [PAGE_MAX * 2, PAGE_EXTRA_MAX] }).catch(() => []);
  const got = r && r.result && typeof r.result === 'object' ? r.result : {};
  const text = typeof got.text === 'string' ? got.text : '';
  const extra = typeof got.extra === 'string' ? got.extra : '';
  if (text.trim().length < 40) { noteUnreadable(tab.url); return false; } // nothing to read (a PDF, a blocked or empty page)
  const still = await chrome.tabs.get(tab.id).catch(() => null);
  if (!still || still.url !== tab.url) return false; // moved on to another page meanwhile
  const now = await getPrefs(); // the switch or the site list may have changed while the page was read
  if (!now.pageText || isSensitive(tab.url, now.pageSkip)) return false;
  await savePage(tab.url, still.title || tab.title, text, extra);
  return true;
}
// Runs in the page (self-contained). Its visible text, and (1.3.10) what the page says about itself without showing it as
// text: its description, its pictures' descriptions (alt text) and a shop's product details (name, colour, brand, kind),
// so a half-remembered "black shoe" finds the shop page whose photo was one. Nothing else: no form fields, no hidden text.
function readPageText(max, extraMax) {
  const text = document.body ? document.body.innerText.slice(0, max) : '';
  const bits = [], seen = new Set();
  const add = (v) => {
    const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    if (s.length < 3 || s.length > 400 || seen.has(s.toLowerCase()) || text.includes(s)) return;
    seen.add(s.toLowerCase()); bits.push(s);
  };
  try {
    for (const n of ['description', 'og:description', 'og:title', 'twitter:description', 'keywords']) {
      const m = document.querySelector(`meta[name="${n}"], meta[property="${n}"]`);
      if (m) add(m.getAttribute('content'));
    }
    let n = 0;
    for (const img of document.images) {
      if (++n > 300) break;
      if (img.width && img.width < 48) continue; // icons and spacers say nothing
      add(img.getAttribute('alt')); add(img.getAttribute('title'));
    }
    const wanted = ['name', 'color', 'colour', 'category', 'material', 'description'];
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 4) return;
      if (Array.isArray(o)) { o.slice(0, 20).forEach((x) => walk(x, depth + 1)); return; }
      const type = [].concat(o['@type'] || []).join(' ');
      if (/Product|Offer|Article|Recipe|Event|Place|Book|Movie|Course|Hotel|Restaurant/i.test(type)) {
        for (const k of wanted) add(o[k]);
        if (o.brand) add(typeof o.brand === 'string' ? o.brand : o.brand.name);
      }
      for (const k of ['@graph', 'itemListElement', 'item', 'hasVariant', 'isVariantOf', 'mainEntity']) walk(o[k], depth + 1);
    };
    let budget = 1000000; // characters of product data parsed at most (a page can carry hundreds of these blocks)
    for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) {
      if (bits.join(' ').length > extraMax || budget <= 0) break;
      budget -= Math.min(sc.textContent.length, 200000);
      try { walk(JSON.parse(sc.textContent.slice(0, 200000)), 0); } catch {}
    }
  } catch {}
  return { text, extra: bits.join(' · ').slice(0, extraMax) };
}
// Open tabs that could be read but have no text yet (awake, loaded, web pages, not sensitive or on the user's list):
// "N open tabs haven't been read yet · Read them and search". Sleeping tabs are left out (reading them would reload them).
async function unreadTabs() {
  const prefs = await getPrefs();
  if (!prefs.pageText) return [];
  const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((x) => !x.incognito && !x.discarded && x.status === 'complete' && /^https?:/.test(x.url || '') && !isSensitive(x.url, prefs.pageSkip));
  const skip = await unreadableSince(), now = Date.now();
  const left = tabs.filter((x) => { const at = skip[normalizeUrl(x.url)]; return !(at && now - at < PAGE_FRESH_MS); }); // tried, nothing to read
  const saved = await pagesSavedAt(left.map((x) => x.url));
  return left.filter((x, i) => !saved[i]);
}
let readingAll = null; // one "read them" at a time (a second ask waits for the first)
function readUnread() {
  if (!readingAll) readingAll = (async () => {
    let n = 0;
    for (const x of (await unreadTabs()).slice(0, 300)) if (await readTab(x).catch(() => false)) n++;
    return n;
  })().finally(() => { readingAll = null; });
  return readingAll;
}
async function prunePagesNow() {
  if (!(await getPrefs()).pageText) return;
  const open = new Set((await chrome.tabs.query({})).map((x) => normalizeUrl(x.url || '')).filter(Boolean));
  await prunePages(open, (await limits()).pageDays);
}
// Deleting follows the settings, here in the worker (whoever changed them; the switcher's own storage may be a copy
// partitioned by the page it is drawn over): the switch turned off → all page text goes; a site added to Settings →
// Sites → its text goes.
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local' || !c[KEY.PREFS]) return;
  const was = c[KEY.PREFS].oldValue || {}, now = c[KEY.PREFS].newValue || {};
  if (was.pageText === true && now.pageText !== true) return void forgetPages().catch(() => {});
  const before = new Set(Array.isArray(was.pageSkip) ? was.pageSkip : []);
  for (const site of Array.isArray(now.pageSkip) ? now.pageSkip : []) if (typeof site === 'string' && !before.has(site)) forgetPagesOn(site).catch(() => {});
});
chrome.tabs.onActivated.addListener(pageLook);
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (tab.active && (info.status === 'complete' || info.url)) pageLook(); });
chrome.windows.onFocusChanged.addListener(pageLook);

// Bring back windows the switcher asked for: from the last session (the restore card) or the closed-windows list. Only
// keys come from the switcher (and, with Pro, which tabs); the windows themselves are read here. Brought-back windows
// leave the closed-windows list. Once each: restores run one after another, and a window brought back in the last
// minute is not opened again (a second click, or a second switcher, asking while the first is still opening it). Such a
// repeat counts as brought back only if the window may still be asked for (or it left the closed list by being brought back).
let restoreChain = Promise.resolve();
const restoredAt = new Map(); // winKey -> { at, closed }: when it was brought back, and whether it came off the closed list
function restoreAsked(asks) {
  const run = restoreChain.then(() => restoreOnce(asks));
  restoreChain = run.catch(() => {});
  return run;
}
async function restoreOnce(asks) {
  const now = Date.now();
  for (const [k, v] of restoredAt) if (now - v.at > LIMITS.RESTORE_AGAIN_MS) restoredAt.delete(k);
  const lim = await limits();
  const days = lim.closedDays;
  const proOn = (await planInfo()).pro;
  const earlier = proOn ? (await getPastSessions()).flatMap((x) => x.wins) : [];
  const closed = await getClosedWins(days);
  const prev = await getPrevSession();
  // Free brings back at most lim.restoreWins windows from each list, the same ones the switcher offers: the first of the
  // last session's windows that are still missing, and the most recent closed windows.
  const missing = proOn ? prev : missingWindows(prev, openKeysOf(await chrome.tabs.query({ windowType: 'normal' }).catch(() => [])));
  const pool = new Map([...earlier, ...missing.slice(0, lim.restoreWins), ...closed.slice(0, lim.restoreWins)].map((w) => [winKey(w), w]));
  const fromClosed = new Set(closed.map(winKey));
  let again = 0;
  const wins = [];
  for (const a of asks.slice(0, 100)) {
    const key = a && typeof a.key === 'string' ? a.key : '';
    const w = key && pool.get(key);
    if (key && restoredAt.has(key)) { if (w || restoredAt.get(key).closed) again++; continue; }
    if (!w) continue;
    const pick = Array.isArray(a.pick) ? [...new Set(a.pick.filter((i) => Number.isInteger(i) && i >= 0 && i < w.tabs.length))] : null;
    wins.push(pick ? { ...w, pick } : w);
  }
  if (!wins.length) return { windows: again, tabs: 0 };
  const keys = wins.map(winKey); // which windows these are, so the closed-windows list can show progress on their rows
  const say = (done, total) => chrome.runtime.sendMessage({ type: MSG.RESTORE_PROGRESS, done, total, keys }).catch(() => {});
  const r = await restoreWindows(wins, { onProgress: say });
  if (r.windows) count('restores', r.windows);
  if (r.windows) for (const w of wins) restoredAt.set(winKey(w), { at: Date.now(), closed: fromClosed.has(winKey(w)) }); // (one ask at a time: none is in flight now)
  await removeClosedWins(wins.map(winKey), days).catch(() => {});
  queueSnapshot();
  return { windows: r.windows + again, tabs: r.tabs };
}

// ------------------------------------------------------------- the "use Alt+Q" nudge
// Chrome never tells extensions about Ctrl+Tab / Ctrl+PgDn. What it looks like from here: several
// switches in a row, each to the tab right next to the previous one, each within a moment. When
// that happens a second time in a day, a small note says Alt+Q shows every tab at once. Rare by
// design: once a day at most, three times ever, never soon after using Tabatha, never again once
// the habit is there (NUDGE in constants.js), and "Don't show again" ends it.
let quietAt = 0;   // a tab was just opened or closed, or Tabatha just switched: the next activation isn't the user cycling
const steps = new Map(); // windowId -> { index, t, n, id, back }: the tab now and the one before it
async function watchCycling(tab) {
  const now = Date.now();
  const prev = steps.get(tab.windowId);
  let n = 0;
  // (back to the tab just left is going back and forth, not cycling: Alt+Q's own job)
  if (prev && now - prev.t < NUDGE.STEP_MS && now - quietAt > NUDGE.QUIET_AFTER_EVENT_MS && tab.index !== prev.index && tab.id !== prev.back) {
    const d = Math.abs(tab.index - prev.index);
    let adjacent = d === 1;
    if (!adjacent && (tab.index === 0 || prev.index === 0)) { // Ctrl+Tab wraps from the last tab to the first
      const count = await chrome.tabs.query({ windowId: tab.windowId }).then((x) => x.length).catch(() => 0);
      adjacent = d === count - 1;
    }
    if (adjacent) n = prev.n + 1;
  }
  steps.set(tab.windowId, { index: tab.index, t: now, n, id: tab.id, back: prev ? prev.id : null });
  // A run: wait until the switching stops, then speak up on the tab the user landed on.
  if (n >= NUDGE.RUN_STEPS || (settleTimer && settleWin === tab.windowId)) {
    clearTimeout(settleTimer);
    settleWin = tab.windowId;
    settleTimer = setTimeout(async () => {
      settleTimer = null;
      const [t] = await chrome.tabs.query({ active: true, windowId: settleWin }).catch(() => []);
      if (t) onCyclingRun(t).catch(() => {});
    }, NUDGE.SETTLE_MS);
  }
}
let settleTimer = null, settleWin = null;
async function onCyclingRun(tab) {
  const now = Date.now();
  const today = dayOf(now);
  const nd = await updateNudge((x) => ({ ...x, day: today, runs: x.day === today ? x.runs + 1 : 1 }));
  if (!(await getPrefs().catch(() => ({ nudge: false }))).nudge) return; // turned off ("Don't show again" or Settings)
  if (nd.never || nd.shown >= NUDGE.MAX || now - nd.last < NUDGE.GAP_MS || nd.runs < NUDGE.RUNS_BEFORE) return;
  const [rv, onb, lo] = await Promise.all([getReview(), getOnboard(), chrome.storage.session.get(KEY.LAST_OPEN)]);
  if (rv.opens >= NUDGE.HABIT_OPENS) return updateNudge((x) => ({ ...x, never: true }));
  if (now - (lo[KEY.LAST_OPEN] || 0) < NUDGE.AFTER_USE_MS) return;
  if (onb.at && now - onb.at < LIMITS.FLYOUT_WINDOW_MS) return; // the first-run flyout is still doing this job
  if (!tab.active || !INJECTABLE.test(tab.url || '') || tab.incognito) return;
  const mac = await chrome.runtime.getPlatformInfo().then((p) => p.os === 'mac').catch(() => false);
  await loadLang();
  const key = mac ? 'Option+Q' : 'Alt+Q';
  const text = { title: t('nudgeTitle'), body: t('nudgeBody', key), tryIt: t('nudgeTry'), ok: t('nudgeOk'), never: t('nudgeNever'), close: t('dismiss') };
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: injectNudge, args: [MSG.NUDGE, NUDGE.SHOW_MS, text, key] });
  await updateNudge((x) => ({ ...x, shown: x.shown + 1, last: now }));
  count('tip_alt_q');
}

// Runs inside the page (isolated world), like the first-run flyout: closed shadow root, textContent only.
function injectNudge(type, showMs, text, key) {
  if (window.__tabathaNudge) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;bottom:20px;right:20px;z-index:2147483646';
  const root = host.attachShadow({ mode: 'closed' });
  const css = `
    .c{font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1B2A4A;background:#EBFFA6;width:300px;padding:14px 16px 12px;
       border:3px solid #1B2A4A;border-radius:4px;box-shadow:4px 4px 0 #1B2A4A;animation:in .25s steps(4) both}
    @keyframes in{from{transform:translateY(10px);opacity:0}to{transform:none;opacity:1}}
    .t{font-weight:700;font-size:15px;margin:0 22px 6px 0}.p{margin:0 0 10px}
    kbd{font:inherit;font-weight:700;background:#FFD166;border:2px solid #1B2A4A;border-radius:3px;padding:1px 7px}
    .r{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    .b{font:inherit;font-weight:700;font-size:13px;border:2px solid #1B2A4A;background:#FFF8E7;color:#1B2A4A;padding:4px 10px;cursor:pointer}
    .b.p1{background:#FFD166}.q{border:0;background:none;text-decoration:underline;padding:4px 2px;font-weight:400;opacity:.75}
    .x{position:absolute;top:6px;right:8px;border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#1B2A4A}`;
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'status');
  const h = document.createElement('p'); h.className = 't'; h.textContent = text.title;
  const p = document.createElement('p'); p.className = 'p';
  const [before, after] = text.body.split(key);
  const k = document.createElement('kbd'); k.textContent = key;
  p.append(before || '', k, after || '');
  const row = document.createElement('div'); row.className = 'r';
  const btn = (label, cls, act) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label;
    b.addEventListener('click', (e) => { if (!e.isTrusted) return; done(); chrome.runtime.sendMessage({ type, act }).catch(() => {}); });
    return b;
  };
  if (text.tryIt) row.append(btn(text.tryIt, 'b p1', 'try'));
  row.append(btn(text.ok, 'b' + (text.tryIt ? '' : ' p1'), 'ok'), btn(text.never, 'b q', 'never'));
  const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', text.close); x.textContent = '\u00d7';
  x.addEventListener('click', () => done());
  box.append(h, p, row, x); root.append(box);
  const timer = setTimeout(() => done(), showMs);
  function done() { clearTimeout(timer); host.remove(); delete window.__tabathaNudge; }
  window.__tabathaNudge = { host };
  (document.body || document.documentElement).append(host);
}

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE || isSweeping()) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab && !isOwnUrl(tab.url)) {
      touchMru(tab.id);
      scheduleCapture(windowId);
    }
  } catch {}
});

// ------------------------------------------------------------- setup (idempotent)
// If Chrome left the shortcut unassigned (another extension or app owns it, or a policy
// blocks it), say so in the worker console instead of failing silently.
async function checkShortcut() {
  try {
    const cmds = await chrome.commands.getAll();
    const main = cmds.find((c) => c.name === 'open-switcher');
    if (!main || !main.shortcut) console.warn('[Tabatha] The Alt+Q shortcut is not assigned. Set it at chrome://extensions/shortcuts (the in-page Alt+Q fallback still works on web pages).');
  } catch {}
}

// Trails (1.3.9 to 1.3.10) kept the pages each tab went through in a database of its own. Looked for after an update and at
// each browser start, so a delete that didn't finish is tried again; nothing waits for it, and no other data is touched.
async function dropTrails() {
  await forgetTrailSettings();
  if (!(await globalThis.indexedDB.databases()).some((x) => x.name === 'tabatha-trails')) return;
  globalThis.indexedDB.deleteDatabase('tabatha-trails');
}
async function setup({ fresh = false } = {}) {
  checkShortcut();
  // After an install/update every tab already exists, so it's safe to expire old previews now.
  // At browser start Chrome may still be restoring tabs (their previews must count as "in use"),
  // so there the cleanup is left to the save path, which waits a minute (maybeCleanup in store.js).
  if (fresh) cleanupPreviews().catch(() => {});
  limits().then((lim) => cleanupClosedLog(lim)).catch(() => {}); // ...and the closed-tab log (the plan's days and size)
  prunePast().catch(() => {}); // Pro's past sessions (none without Pro)
  // search inside pages: drop what is too old; while the switch is off, all of it (if there is a database at all)
  getPrefs().then(async (p) => (p.pageText ? prunePagesNow() : (await globalThis.indexedDB.databases()).some((x) => x.name === 'tabatha-pages') && forgetPages())).catch(() => {});
  dropTrails().catch(() => {}); // (Trails is gone since 1.3.11: what older versions stored goes too)
  usageSend().catch(() => {}); // usage reports (opt-in): a week that ended goes out
  flushWeek().catch(() => {}); weekLook(); // "Your week": write what waits (this also drops days past 56) and start timing
  chrome.tabs.query({ windowType: 'normal' }).then(rememberTabs).catch(() => {}); // what each open tab is, for the log
  groupsChanged(); // saved tab groups (if switched on)
  const active = await chrome.tabs.query({ active: true, windowType: 'normal' });
  await seedMru(active.map((t) => t.id));
  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (focused) scheduleCapture(focused.windowId, 200);
  queueSnapshot(); // held at start-up until Chrome has put the last session back
}

chrome.runtime.onStartup.addListener(() => browserStarted('onStartup'));
// Chrome doesn't always say it started: after a crash or a forced quit (when it shows its own "Restore pages?" bubble)
// Tabatha's restore card never came (the owner, 25 Oct). So a worker that finds storage.session empty (it is cleared only
// when Chrome starts, or when Tabatha is reloaded, updated or switched back on) and no onStartup/onInstalled within a few
// seconds checks for itself: windows written down last time and not open now → the same start-up as onStartup.
let startHandled = false, installedNow = false;
chrome.storage.session.get(KEY.START_RAN).then((o) => {
  if (o[KEY.START_RAN]) return;
  setTimeout(async () => {
    if (startHandled || installedNow) return;
    const tabs = await chrome.tabs.query({ windowType: 'normal' }).catch(() => []);
    const last = await getLastSession().catch(() => []);
    if (last.length && missingWindows(last, openKeysOf(tabs)).length) browserStarted('no onStartup');
    else chrome.storage.session.set({ [KEY.START_RAN]: Date.now() }).catch(() => {});
  }, LIMITS.START_FALLBACK_MS);
}).catch(() => {});
async function browserStarted(how) {
  if (startHandled) return;
  startHandled = true;
  console.info('[Tabatha] browser start (' + how + ')');
  await chrome.storage.session.set({ [KEY.START_RAN]: Date.now() }).catch(() => {});
  await markBoot().catch(() => {}); // start of a browser session: tab ids and the "slept" list are new
  // The windows written down last time become prevSession before anything of this session is written. Until the
  // start-up check below has seen what Chrome put back, no snapshot is written (a half-restored Chrome would overwrite
  // the real last session if Chrome quit again now).
  await holdSnapshots(Date.now() + LIMITS.SNAP_HOLD_MS).catch(() => {});
  await rotateSession(await bootId(), { archive: archivePast }).catch(() => {});
  await setup();
  // Once Chrome has put the tabs back: offer the windows it didn't, or (Settings) show them all.
  setTimeout(() => startupOpen().catch(() => {}), LIMITS.STARTUP_OPEN_MS);
}

// The start-up open (1.3.6). After a cold boot Chrome often starts without focus (the user is elsewhere): a switcher
// opened then never got focus, never closed, and answered every Alt+Q from behind other windows. So it opens only
// when a Chrome window has focus; otherwise it waits (in storage.session, the worker may stop meanwhile) for the
// first normal window to get focus within a minute. Not at all if the user has opened Tabatha already, or if Chrome
// runs with no window (macOS).
async function startupOpen() {
  await clearStartupWait().catch(() => {});
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
  if (!wins.length) return; // no window (macOS): the snapshot hold runs out and the next snapshot settles (writeSnapshot)
  const w = await chrome.windows.getLastFocused().catch(() => null);
  if (w && w.focused && w.type === 'normal') return startupGo();
  await setStartupWait(Date.now() + LIMITS.STARTUP_FOCUS_WAIT_MS);
}

// Chrome has focus. Give it up to 20 s to put its own windows back (a window counts as back at 60% of its pages), then:
// windows missing → the restore card, alone over the page (Settings → "Offer to bring back windows after a restart");
// nothing missing → the start-up switcher (Settings → "Open Tabatha when Chrome starts"). Not if the user opened
// Tabatha meanwhile. Either way the missing windows go into the closed-windows list, and snapshots start again.
let startupGoing = false;
async function startupGo() {
  if (startupGoing) return; // a second focus change while this one waits
  startupGoing = true;
  try { await startupDecide(); } finally { startupGoing = false; }
}
async function startupDecide() {
  const prefs = await getPrefs().catch(() => ({ startup: false, restoreOffer: false }));
  // "Open Tabatha when Chrome starts" off means nothing opens at start, the restore card included (uninstall answers,
  // 31 Oct and 1 Nov: Chrome set to open a New Tab page leaves every window "missing", so the card came at every start
  // with that switch off). Missing windows still go to the Closed windows list.
  if (!prefs.startup) prefs.restoreOffer = false;
  const prev = await getPrevSession().catch(() => []);
  const now = prefs.startup && (!prefs.restoreOffer || !prev.length) && !(await openedSinceBoot()); // no card can come: don't wait
  if (now) trigger(1, null, 'startup');
  // Windows missing at the first look: the restore card opens at once (its own window) and says it is still checking;
  // windows Chrome brings back meanwhile drop off it by themselves. Before 25 Oct the card came only after the whole
  // wait, up to 20 s of nothing on screen.
  let shown = false;
  if (!now && prefs.restoreOffer && prev.length && !(await openedSinceBoot())) {
    const tabs = await chrome.tabs.query({ windowType: 'normal' }).catch(() => []);
    if (missingWindows(prev, openKeysOf(tabs)).length) { shown = true; trigger(1, null, 'restore'); }
  }
  const missing = await waitForChrome(prev);
  await settleStartup(missing);
  if (now || shown || await openedSinceBoot()) return;
  if (missing.length && prefs.restoreOffer) return trigger(1, null, 'restore');
  if (prefs.startup) trigger(1, null, 'startup');
}
// The windows of `prev` that are still not back once Chrome is done putting its own windows back: all of them back, or no
// new tab for RESTORE_STABLE_MS (Chrome isn't restoring, or has finished), or RESTORE_WAIT_MS at most.
async function waitForChrome(prev) {
  const start = Date.now();
  const until = start + LIMITS.RESTORE_WAIT_MS;
  let missing = prev, seen = -1, stableFrom = start;
  while (prev.length) {
    const tabs = await chrome.tabs.query({ windowType: 'normal' }).catch(() => []);
    missing = missingWindows(prev, openKeysOf(tabs));
    if (tabs.length !== seen) { seen = tabs.length; stableFrom = Date.now(); }
    if (!missing.length || Date.now() >= until || Date.now() - stableFrom >= LIMITS.RESTORE_STABLE_MS) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return missing;
}
// Note the windows that didn't come back (they closed when Chrome did) and let snapshots be written again.
async function settleStartup(missing) {
  if (missing.length) await addClosedWins(missing.map((w) => ({ ...w, closedAt: w.t })), (await limits()).closedDays).catch(() => {});
  await releaseSnapshots().catch(() => {});
  clearTimeout(snapTimer); // the retry a held snapshot left behind: write now instead
  snapTimer = null;
  queueSnapshot(0);
}
// Top level, so the focus change wakes a stopped worker.
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  try {
    const wait = await getStartupWait();
    if (!wait) return;
    if (Date.now() > wait.until) return void (await clearStartupWait());
    const w = await chrome.windows.get(windowId);
    if (w.type !== 'normal') return; // a popup (Tabatha's own, an app): keep waiting for Chrome itself
    await clearStartupWait();
    startupGo().catch(() => {});
  } catch {}
});
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install' || details.reason === 'update') { installedNow = true; chrome.storage.session.set({ [KEY.START_RAN]: Date.now() }).catch(() => {}); }
  await setup({ fresh: true });
  if (details.reason === 'install') {
    await updateOnboard({ at: Date.now(), flyout: false, tour: false, step: '', wel: false }).catch(() => {});
    // New installs don't open Tabatha when Chrome starts (Settings can turn it on): uninstall answers on 1.3.7 and 1.3.8 said
    // it showed up too much (1 Nov). Updates keep whatever the user had.
    openWelcome().catch(() => {});
  }
  // An update: the next open walks through what changed since this version (see WALK in switcher.js).
  if (details.reason === 'update' && details.previousVersion && details.previousVersion !== chrome.runtime.getManifest().version)
    await noteUpdatedFrom(details.previousVersion).catch(() => {});
  // 1.3.10: the restore card after a restart and the notes Tabatha draws on pages are off unless turned on (Settings),
  // for everyone once: it was on by default,
  // so a stored "on" can't tell a choice from the old default. Closed windows stay in the left list either way.
  if (details.reason === 'update' && details.previousVersion && cmpVersion(details.previousVersion, '1.3.10') < 0)
    await updatePrefs({ restoreOffer: false, dupeNote: false, nudge: false }).catch(() => {}); // (and the notes on pages: "too many pop-ups")
  // Before 1.3.11, "Search inside pages" could save the text of Outlook mail on these two hosts: it goes now.
  if (details.reason === 'update' && details.previousVersion && cmpVersion(details.previousVersion, '1.3.11') < 0)
    for (const site of MAIL_FIXED_1311) forgetPagesOn(site).catch(() => {});
  if (details.reason === 'update') chrome.storage.local.remove('flipTip').catch(() => {}); // the Alt+Q Q tip's counters (tip gone in 1.3.10)
  // Tabs that were open before install/reload don't have the content script
  // yet. hotkey.js guards itself, so injecting twice is harmless.
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'] });
  await Promise.allSettled(tabs.map((t) =>
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['hotkey.js'] })));
});

// ------------------------------------------------------------ opening the switcher
let opening = null;   // { t, extra } while a switcher is loading (dedupes rapid presses)
let watchdog = null;  // { token, timer } for an overlay that hasn't reported READY yet
let lastTrigger = 0;
let quickChain = Promise.resolve();

function trigger(dir, tab, via = 'key', extra = {}) {
  // Both Chrome's shortcut and the in-page listener may see the same press;
  // this also rate-limits a misbehaving sender.
  const now = Date.now();
  if (now - lastTrigger < 120) return;
  lastTrigger = now;
  if (via === 'quick') {
    // One at a time: the next press must see the order of use this one left (A, B, A, B, however fast).
    quickChain = quickChain.then(() => quickSwitch(tab)).catch((e) => console.warn('[Tabatha] could not switch:', e && e.message));
    return;
  }
  setTimeout(() => usageSend().catch(() => {}), 2000); // (opt-in; after the switcher is up; at most once an hour, only when a week has ended)
  openSwitcher(dir, tab, via, extra).catch((e) => {
    opening = null; // a failed open must not swallow the next presses for OPENING_LOCK_MS
    console.warn('[Tabatha] could not open the switcher:', e && e.message);
  });
}

// ---- Search the web (1.3.7; moved here in 1.3.8). An address opens in a tab, anything else goes to the user's own Chrome
// search engine: next to the tab Tabatha was over, or in it when it is empty (a New Tab page or a blank page). It used to run
// in the switcher, which opened about:blank and then asked Chrome to search in it; in real Chrome the new tab hides the page
// the overlay sits on, the overlay closes, and the second call never came: Enter / Shift+Enter left an empty about:blank.
// Once each: the same search for the same tab asked again within WEB_AGAIN_MS (two switchers, a click and an Enter) is
// done once.
const WEB_AGAIN_MS = 2000;
let webLast = { key: '', at: 0 };
async function webSearch(q, tabId, windowId) {
  const key = q + '\u0000' + tabId;
  if (webLast.key === key && Date.now() - webLast.at < WEB_AGAIN_MS) return;
  webLast = { key, at: Date.now() };
  const url = addressUrl(q);
  await markOwnOpen();
  const cur = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  const win = cur ? cur.windowId : Number.isInteger(windowId) ? windowId : undefined;
  if (win !== undefined) await chrome.windows.update(win, { focused: true }).catch(() => {});
  if (cur && isEmptyTab(cur)) {
    if (url) await chrome.tabs.update(cur.id, { url, active: true });
    else { await chrome.tabs.update(cur.id, { active: true }).catch(() => {}); await chrome.search.query({ text: q, tabId: cur.id }); } // (a tabId alone: Chrome refuses it together with a disposition)
    return;
  }
  const tab = await chrome.tabs.create({ url: url || 'about:blank', active: true, ...(win !== undefined ? { windowId: win } : {}), ...(cur && cur.windowId === win ? { index: cur.index + 1 } : {}) });
  if (url) return;
  try { await chrome.search.query({ text: q, tabId: tab.id }); }
  catch (e) { chrome.tabs.remove(tab.id).catch(() => {}); throw e; } // no blank tab left behind
}
// Tabatha's own pages are not tabs to go back to, except the welcome page: Alt+Shift+Q's "try it here" comes back to it.
const ownNotWelcome = (tab) => [tab.url, tab.pendingUrl].some((u) => isOwnUrl(u) && !isOwnUrl(u, WELCOME_PAGE));
// The tab Alt+Shift+Q (and the tour's double tap) goes to: the most recently used one other than `curId`.
async function prevTab(curId) {
  for (const id of await getMru()) {
    if (id === curId) continue;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || tab.incognito || ownNotWelcome(tab)) continue;
    return tab;
  }
  return null;
}
async function goTo(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}
// The first-run tour's double tap (switcher.js): a real jump to the previous tab, then Tabatha opens again over it at
// the tour's next step (Chrome's own pages, like the Web Store, get the small window). Nothing is said to the welcome
// page here: it hears "tour-done" and "flipped" when the tour ends. No previous tab: { ok: false }, the tour carries on in place.
async function tourFlip(srcId, step, replay) {
  const tab = await prevTab(srcId);
  if (!tab) return { ok: false };
  chrome.runtime.sendMessage({ type: MSG.FLIP }).catch(() => {}); // the switcher that asked closes without a fuss
  await goTo(tab);
  opening = null;
  openSwitcher(1, await chrome.tabs.get(tab.id).catch(() => tab), 'tour', { tour: { step, replay } })
    .catch((e) => { opening = null; console.warn('[Tabatha] could not reopen for the tour:', e && e.message); });
  return { ok: true };
}

async function openSwitcher(dir, fromTab, via = 'key', extra = {}) {
  // 1. Already open anywhere, and in use? Just move its selection. A copy nobody is using (it opened without ever
  //    getting focus) doesn't answer and closes itself (lib/stale.js), so a fresh one opens below. Not waited for
  //    long: an answer that never comes must not leave Alt+Q dead.
  try {
    const r = await Promise.race([
      chrome.runtime.sendMessage({ type: MSG.CYCLE, dir, cmd: !!extra.cmd, search: via === 'search' }),
      new Promise((res) => setTimeout(() => res(null), LIMITS.CYCLE_ANSWER_MS)),
    ]);
    if (r && r.ok) return; // it only moved the selection of one that was open
  } catch { /* no switcher open */ }

  // 2. Still loading from a press a moment ago? Queue the move for it.
  if (opening && Date.now() - opening.t < LIMITS.OPENING_LOCK_MS) {
    if (via !== 'search') opening.extra += dir; // (Alt+S while it loads: it opens for searching anyway)
    return;
  }
  opening = { t: Date.now(), extra: 0 };
  if (fromTab && Number.isInteger(fromTab.id)) welcomeEvent('opened', fromTab.id); // the website's welcome page, if it is the page we open over
  chrome.storage.session.set({ [KEY.LAST_OPEN]: Date.now() }).catch(() => {});

  let tab = fromTab;
  if (!tab || !tab.active) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.incognito) { opening = null; return; }

  const keys = null; // (the overlay reads its own frame's key times: lib/overlay.js)

  let win = {};
  try { win = await chrome.windows.get(tab.windowId); } catch {}

  // 3. Refresh the current tab's screenshot before anything covers it.
  cancelCapture(tab.windowId);
  const prev = await getPreview(tab.url);
  if (!prev || Date.now() - prev.t > LIMITS.PRE_CAPTURE_STALE_MS) {
    await Promise.race([
      captureWindow(tab.windowId, { force: true }).catch(() => {}),
      new Promise((r) => setTimeout(r, LIMITS.PRE_CAPTURE_MS)),
    ]);
  }

  const ctx = {
    src: tab.id, win: tab.windowId, dir, via,
    state: WINDOW_STATES.includes(win.state) ? win.state : 'normal', ...extra,
  };

  // 4. Show it inside the page; fall back to a popup window where extensions
  //    can't inject (chrome://, New Tab, Web Store) or the overlay fails.
  //    A site that filtered or covered the overlay before (dark-mode extensions) goes straight to the window:
  //    drawing the overlay first, waiting for Chrome to call it visible and then moving costs a second or two.
  // The restore card is its own window: it must not vanish when the user goes to another tab before answering.
  // Tabatha's own welcome page: Chrome can't inject into an extension page, so the page draws the overlay itself when asked
  // (welcome.js). It teaches Alt+Q, and the first try shouldn't land in the small window.
  if (via !== 'restore' && isOwnUrl(tab.url || '', WELCOME_PAGE)) {
    try {
      const token = await createLaunch({ ...ctx, mode: 'overlay' });
      await setOverlayTab(tab.id);
      armWatchdog(token, tab.id, win, ctx);
      const res = await Promise.race([
        chrome.runtime.sendMessage({ type: MSG.WELCOME_OVERLAY, tabId: tab.id, token, src: SWITCHER_URL, origin: EXT_REAL_ORIGIN, frame: FRAME_MSG }),
        new Promise((r) => setTimeout(() => r(null), 1000)),
      ]);
      if (res && res.ok) return;
    } catch {}
    disarmWatchdog();
    await clearOverlayTab();
  } else if (via !== 'restore' && INJECTABLE.test(tab.url || '') && !(await isCovered(originOf(tab.url)))) {
    try {
      const token = await createLaunch({ ...ctx, mode: 'overlay' });
      await setOverlayTab(tab.id);
      armWatchdog(token, tab.id, win, ctx); // before injecting: READY can arrive very quickly
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: injectOverlay,
        args: [SWITCHER_URL, token, EXT_REAL_ORIGIN, FRAME_MSG, keys],
      });
      if (!res || res.result !== 'filtered') return;
      addCovered(originOf(tab.url)).catch(() => {});
      disarmWatchdog();
      await clearOverlayTab();
    } catch {
      disarmWatchdog();
      await clearOverlayTab();
    }
  }
  await openPopupWindow(win, await createLaunch({ ...ctx, mode: 'window' }), via === 'restore' ? { w: 1000, h: 720 } : undefined);
}

// Some pages block the overlay's scripts (e.g. a "Content-Security-Policy:
// sandbox" header) or never render it. If the switcher hasn't said READY in
// time, remove the overlay and use the popup window instead.
function armWatchdog(token, tabId, win, ctx) {
  disarmWatchdog();
  watchdog = {
    token,
    timer: setTimeout(async () => {
      if (!watchdog || watchdog.token !== token) return;
      watchdog = null;
      // Not awaited: a frozen page never answers, and waiting for it left Alt+Q and the toolbar icon doing
      // nothing until Chrome was restarted. The clean-up runs whenever the page comes back.
      chrome.scripting.executeScript({ target: { tabId }, func: removeOverlay }).catch(() => {});
      await clearOverlayTab();
      opening = null;
      await openPopupWindow(win, await createLaunch({ ...ctx, mode: 'window' })).catch(() => {});
    }, LIMITS.OVERLAY_WATCHDOG_MS),
  };
}

function disarmWatchdog() {
  if (watchdog) clearTimeout(watchdog.timer);
  watchdog = null;
}

async function openPopupWindow(win, token, max = { w: 1440, h: 900 }) {
  const url = SWITCHER_URL + '?t=' + token;
  const W = win.width || 1280, H = win.height || 800;
  const w = Math.round(Math.min(max.w, W - 40)); // most of the window: room for the panel and several cards a row
  const h = Math.round(Math.min(max.h, H - 40));
  try {
    await chrome.windows.create({
      url, type: 'popup', focused: true, width: w, height: h,
      left: Math.round((win.left || 0) + (W - w) / 2),
      top: Math.round((win.top || 0) + (H - h) / 2),
    });
  } catch {
    // Bounds rejected (window partly off-screen, odd multi-monitor layout):
    // let Chrome place it.
    await chrome.windows.create({ url, type: 'popup', focused: true });
  }
}

// Runs *inside the web page* (content-script isolated world). Page scripts
// can't see these variables, but they CAN see and restyle the iframe element,
// so: the iframe URL carries nothing sensitive - the one-time launch token is handed
// to the frame with postMessage, addressed to the extension's own origin (if
// the page swaps the frame for something else, the token isn't delivered);
// and the switcher refuses clicks while it's hidden or covered.
// Re-running it replaces the previous overlay cleanly.
// Is the first-run tour or an update's walkthrough waiting? Then a quick Alt+Q opens Tabatha after all: the switcher keeps
// those cards open when Alt is let go (switcher.js whenTapMode hold), and a straight switch would never show them.
// (1.3.11: an update no longer waits with a walkthrough, so only the first-run tour counts. Its news line and Pro ask
// wait for an open that stays.)
// Alt+Shift+Q (1.3.11): to the tab used before the one in front, at once. Tabatha open: the tour's played step takes the press
// (the tour teaches this key), otherwise Tabatha closes and the switch is made from the tab it was open over.
async function quickSwitch(fromTab) {
  const r = await Promise.race([
    chrome.runtime.sendMessage({ type: MSG.CYCLE, quick: true }),
    new Promise((res) => setTimeout(() => res(null), LIMITS.CYCLE_ANSWER_MS)),
  ]).catch(() => null);
  if (r && r.ok) return;
  // The tab in front; in Tabatha's own small window (Chrome's own pages), the tab that window was opened over.
  let [cur] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (cur && isOwnUrl(cur.url || '', SWITCHER_PAGE) && r && Number.isInteger(r.src)) cur = await chrome.tabs.get(r.src).catch(() => null);
  if (!cur && fromTab) cur = fromTab;
  if (!cur || cur.incognito) return;
  const to = await prevTab(cur.id);
  if (!to) return; // one tab: nothing to go to
  await touchMru(to.id); // now, not when Chrome says the tab changed: a press right after this one must come back here
  count('switches');
  await goTo(to);
  // A use of Tabatha too: it counts in the number the Pro card shows. (Only `opens`: the day stays for the switcher's own
  // first-open-today logic.)
  await updateReview((x) => ({ ...x, opens: x.opens + 1 })).catch(() => {});
  afterSwitch().catch(() => {});
}


// ------------------------------------------------------------ closing the switcher
// Windows treats Alt+Esc as "send this window to the back", so pressing Esc
// while still holding Alt made Chrome look minimised. After a cancel we put
// the window back in front (and un-minimise it if needed).
async function restoreWindow(windowId, state) {
  try {
    const w = await chrome.windows.get(windowId);
    if (w.state === 'minimized') {
      await chrome.windows.update(windowId, { state: WINDOW_STATES.includes(state) ? state : 'normal' });
    }
    await chrome.windows.update(windowId, { focused: true });
  } catch {}
}

// ------------------------------------------------------------ first run: the welcome page, or the flyout
// A new install opens the website's welcome page (1.3.7), which says "Hold Alt, press Q" and follows along as the tour
// in the switcher goes (the welcome port below). The page asks "is Tabatha there?" as soon as it loads; that answer
// marks it as working (onb.wel). If it hasn't answered after WELCOME_WAIT_MS (offline, or Chrome's error page), the old
// flyout takes over: a small "Press Alt+Q" card on the page. Pages extensions can't touch (the Web Store, chrome://)
// can't show it, so it is offered again on the next ordinary page the user loads, for a short while. It goes away
// when dismissed, after 20 s, or as soon as the switcher has been opened once.
// 1.3.11: a new install opens Tabatha's own welcome page (welcome.html, see WELCOME_PAGE) instead of the website's. It needs
// no network, so it always answers: onb.wel is set at once and the flyout stays for the case where the tab couldn't open.
async function openWelcome() {
  await loadLang(); // the page's language is Tabatha's
  const [cur] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(WELCOME_PAGE) + '?first=1', active: true, ...(cur && cur.windowId !== undefined && !cur.incognito ? { windowId: cur.windowId, index: cur.index + 1 } : {}) }).catch(() => null);
  if (tab) {
    addOwnTabs([tab.id]).catch(() => {}); // Tabatha opened it, not the user (only this tab: nothing else is hushed)
    await updateOnboard({ wel: true }).catch(() => {});
    return;
  }
  setTimeout(async () => { // no welcome tab: the flyout, on whatever page is in front now
    const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    if (t) offerFlyout(t);
  }, LIMITS.WELCOME_WAIT_MS + 500);
}
/** The welcome page answered (it pinged, or opened its port): the flyout isn't needed. */
let flyoutOver = false; // once true it stays true for this worker: no storage read per page load
async function welcomeAnswered() {
  if (flyoutOver) return;
  const o = await getOnboard();
  if (o.at && !o.wel && Date.now() - o.at < LIMITS.FLYOUT_WINDOW_MS) await updateOnboard({ wel: true });
}
async function offerFlyout(tab) {
  try {
    if (flyoutOver || !tab || !INJECTABLE.test(tab.url || '') || tab.incognito) return;
    const o = await getOnboard();
    if (!o.at || o.flyout || o.tour || o.wel || Date.now() - o.at > LIMITS.FLYOUT_WINDOW_MS) { if (o.at) flyoutOver = true; return; }
    if (Date.now() - o.at < LIMITS.WELCOME_WAIT_MS) return; // the welcome page may still answer
    await loadLang();
    await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: injectFlyout,
      args: [MSG.FLYOUT_DONE, LIMITS.FLYOUT_SHOW_MS, { title: t('flyoutTitle'), body: t('flyoutBody', '$KEY$'), sub: t('flyoutSub'), close: t('dismiss') }],
    });
  } catch {}
}

// Runs inside the page (isolated world). A closed shadow root keeps the page's CSS out and
// its scripts away from our nodes; text is set with textContent only.
function injectFlyout(doneType, showMs, text) {
  if (window.__tabathaFlyout) return;
  const mac = /mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;top:16px;right:16px;z-index:2147483646';
  const root = host.attachShadow({ mode: 'closed' });
  const css = `
    .c{font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1B2A4A;background:#FFF8E7;width:280px;padding:14px 16px 14px;
       border:3px solid #1B2A4A;border-radius:4px;box-shadow:4px 4px 0 #1B2A4A;animation:in .25s steps(4) both}
    @keyframes in{from{transform:translateY(-10px);opacity:0}to{transform:none;opacity:1}}
    .t{font-weight:700;font-size:15px;margin:0 22px 6px 0}.p{margin:0 0 10px}
    kbd{font:inherit;font-weight:700;background:#FFD166;border:2px solid #1B2A4A;border-radius:3px;padding:1px 7px}
    .s{font-size:12px;opacity:.75;margin:0}
    button{position:absolute;top:6px;right:8px;border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#1B2A4A}`;
  // A constructable stylesheet is not blocked by a page's Content-Security-Policy (an inline <style> can be).
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'status');
  const t = document.createElement('p'); t.className = 't'; t.textContent = text.title;
  const p = document.createElement('p'); p.className = 'p';
  const k = document.createElement('kbd'); k.textContent = mac ? 'Option+Q' : 'Alt+Q';
  const [before, after] = text.body.split('$KEY$');
  p.append(before || '', k, after || '');
  const s = document.createElement('p'); s.className = 's'; s.textContent = text.sub;
  const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', text.close); x.textContent = '\u00d7';
  box.append(t, p, s, x); root.append(box);
  const done = () => {
    clearTimeout(timer); host.remove(); delete window.__tabathaFlyout;
    chrome.runtime.sendMessage({ type: doneType }).catch(() => {});
  };
  x.addEventListener('click', done);
  const timer = setTimeout(() => { host.remove(); delete window.__tabathaFlyout; }, showMs); // left alone: offered again on the next page
  window.__tabathaFlyout = { host };
  (document.body || document.documentElement).append(host);
}

// --------------------------------------------------------------- entry points
// MV3 note: this worker is not persistent; Chrome stops it when idle and starts it again for
// an event. Keep every listener registered at the top level, synchronously (nothing awaited
// before it), or the event that woke the worker can be missed. If a user reports "Alt+Q
// does nothing until I click the toolbar icon": (1) is the shortcut assigned? (checkShortcut
// logs a warning, and chrome://extensions/shortcuts shows it); (2) managed browsers can
// restrict extension shortcuts by policy; (3) hotkey.js is the fallback and retries once
// (see send() there). A keep-alive alarm would need the `alarms` permission: last resort.
// The keys (1.3.11). Alt+Q opens Tabatha and it stays open; holding Alt and pressing Q again moves the selection, and letting
// go then goes there (as up to 1.3.9). Alt+Shift+Q goes straight to the tab used before this one, on the press itself, so
// pressing it again comes back (A, B, A, B); nothing is drawn and no let-go is waited for. (The command keeps its old id,
// open-switcher-reverse, so whatever key Chrome or the user gave it stays.) Alt+S opens Tabatha to search; with Tabatha
// already open it stars the selected card, as Alt+S always did inside it.
// `cmd`: the press came through Chrome's own shortcut (Chrome then keeps the key-up of Alt from the page, on a Mac at least:
// with Alt+Q that only means a move made by holding Alt and pressing Q again waits for Enter).
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'open-switcher') trigger(1, tab, 'key', { cmd: true });
  else if (command === 'open-switcher-reverse') trigger(1, tab, 'quick');
  else if (command === 'open-search') trigger(1, tab, 'search');
});

chrome.action.onClicked.addListener((tab) => trigger(1, tab, 'icon'));

async function captureOne(tabId, reopenTab) {
  const r = await runSweep({ only: [tabId], force: true, quiet: true, afterShot: readWhileShown });
  await reopenOver(reopenTab);
  return { ok: r.n > 0, why: r.busy ? 'busy' : r.failed[0] ? r.failed[0].why : '' };
}
// A capture run shows each tab anyway: read its text then too (search inside pages, when on), so "N open tabs haven't
// been read yet" doesn't follow a run that showed them all.
async function readWhileShown(tab) {
  const prefs = await getPrefs();
  if (!prefs.pageText || isSensitive(tab.url, prefs.pageSkip)) return;
  if (Date.now() - (await pageSavedAt(tab.url)) < PAGE_FRESH_MS) return;
  await readTab(tab);
}
// Open the switcher again over a tab (after Tabatha had to step aside to take screenshots).
async function reopenOver(tabId) {
  if (tabId === null) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    opening = null;
    await openSwitcher(1, tab, 'resume'); // no key is held: what comes next (the walkthrough) needn't wait for Alt
  } catch {}
}

const fromContentScript = (s) => !!s.tab && Number.isInteger(s.tab.id) && (!isOwnUrl(s.url) || isOwnUrl(s.url, WELCOME_PAGE)); // (the welcome page loads hotkey.js too)
const fromSwitcher = (s) => isOwnUrl(s.url, SWITCHER_PAGE);

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
  switch (msg.type) {
    case MSG.HOTKEY:
      // The only thing a page's content script may ask for.
      // (Alt+Shift+Q pressed inside Tabatha itself, when Chrome has no shortcut for it, comes from the switcher.)
      if (msg.quick === true && (fromContentScript(sender) || fromSwitcher(sender))) trigger(1, sender.tab, 'quick');
      else if (fromContentScript(sender)) msg.search === true ? trigger(1, sender.tab, 'search') : trigger(1, sender.tab);
      return;
    case MSG.TOUR_FLIP:
      if (!fromSwitcher(sender) || !Number.isInteger(msg.src) || !['tapback', 'end'].includes(msg.step)) return;
      tourFlip(msg.src, msg.step, msg.replay === true).then(respond, () => respond({ ok: false }));
      return true;
    case MSG.TOUR_DONE:
      // The first-run tour ended: the welcome page moves on ("tour-done"; "flipped" too when the double tap was done in it).
      if (!fromSwitcher(sender)) return;
      welcomeEvent('tour-done');
      if (msg.tapped === true) welcomeEvent('flipped');
      return;
    case MSG.READY: {
      if (!fromSwitcher(sender)) return;
      disarmWatchdog();
      respond({ extra: opening ? Math.max(-20, Math.min(20, opening.extra)) : 0 });
      opening = null;
      return;
    }
    case MSG.WEB_SEARCH:
      if (!fromSwitcher(sender) || typeof msg.q !== 'string' || !msg.q.trim()) return;
      webSearch(msg.q.trim().slice(0, 2000), msg.tabId, msg.windowId).then(() => respond({ ok: true }), (e) => respond({ ok: false, error: String(e && e.message) }));
      return true;
    case MSG.SWEEP: {
      // Answer first (how many tabs need a picture), so the switcher can say "nothing to capture"
      // instead of closing for nothing; then run, and open the switcher again over the tab it came from.
      if (!fromSwitcher(sender)) return;
      const only = Array.isArray(msg.tabIds) ? msg.tabIds.filter(Number.isInteger).slice(0, LIMITS.SWEEP_MAX_IDS) : null;
      sweepJobs({ only }).then((jobs) => {
        respond({ n: jobs.length });
        if (!jobs.length) return;
        setTimeout(() => runSweep({ only, afterShot: readWhileShown })
          .then((r) => setSwept(r.n, r.failed.length).catch(() => {}))
          .then(() => reopenOver(Number.isInteger(msg.reopen) ? msg.reopen : null))
          .catch((e) => console.warn('[Tabatha] preview sweep failed:', e && e.message)), 150);
      }, () => respond({ n: 0 }));
      return true;
    }
    case MSG.MOVE_WINDOW: {
      // 5 Nov: done here, not in the switcher. The new window takes focus, the switcher closes on that, and it never
      // got to move the rest: only the first ticked tab went to the new window. Created unfocused, filled, then focused.
      if (!fromSwitcher(sender) || !Array.isArray(msg.tabIds)) return;
      const ids = msg.tabIds.filter(Number.isInteger).slice(0, 500);
      if (!ids.length) return;
      (async () => {
        const [first, ...rest] = ids;
        const w = await chrome.windows.create({ tabId: first, focused: false });
        if (rest.length) await chrome.tabs.move(rest, { windowId: w.id, index: -1 }).catch(async () => {
          for (const id of rest) await chrome.tabs.move(id, { windowId: w.id, index: -1 }).catch(() => {});
        });
        await chrome.tabs.update(first, { active: true }).catch(() => {});
        await chrome.windows.update(w.id, { focused: true }).catch(() => {});
      })().catch((e) => console.warn('[Tabatha] move to new window failed:', e && e.message));
      respond({ ok: true });
      return;
    }
    case MSG.SLEEP: {
      // Tabs the user put to sleep in the switcher: unloaded once it has closed, so the switcher stays smooth.
      if (!fromSwitcher(sender) || !Array.isArray(msg.tabIds)) return;
      const ids = msg.tabIds.filter(Number.isInteger).slice(0, 500);
      setTimeout(async () => {
        for (const id of ids) {
          try { const t = await chrome.tabs.get(id); if (!t.active && !t.discarded) await chrome.tabs.discard(id); } catch {}
        }
      }, 400);
      return;
    }
    case MSG.TO_WINDOW: {
      // The page hides or covers the overlay: open Tabatha as its own window for the same tab and window.
      if (!fromSwitcher(sender) || !Number.isInteger(msg.src) || !Number.isInteger(msg.win)) return;
      disarmWatchdog();
      opening = null;
      clearOverlayTab();
      if (sender.tab && sender.tab.url) addCovered(originOf(sender.tab.url)).catch(() => {});
      const ctx = { src: msg.src, win: msg.win, dir: msg.dir === -1 ? -1 : 1, via: msg.via === 'restore' ? 'restore' : 'key', state: WINDOW_STATES.includes(msg.state) ? msg.state : 'normal' };
      (async () => {
        const w = await chrome.windows.get(msg.win).catch(() => ({}));
        await openPopupWindow(w, await createLaunch({ ...ctx, mode: 'window' }));
      })().catch(() => {});
      return;
    }
    case MSG.STALE_PAGE: // Tabatha's window came back with no launch (Ctrl+Shift+T): close it, reopen the closed tab before it
      if (!fromSwitcher(sender) || !sender.tab) return;
      (async () => {
        const boot = (await chrome.storage.session.get(KEY.BOOT_AT))[KEY.BOOT_AT] || 0;
        const list = await chrome.sessions.getRecentlyClosed({ maxResults: 10 }).catch(() => []);
        const own = (u) => isOwnUrl(u || '');
        const next = list.find((x) => (x.tab ? !own(x.tab.url) : !!x.window && (x.window.tabs || []).some((t) => !own(t.url))));
        const win = await chrome.windows.get(sender.tab.windowId, { populate: true }).catch(() => null);
        if (win && win.type === 'popup' && (win.tabs || []).length === 1) await chrome.windows.remove(win.id).catch(() => {});
        else await chrome.tabs.remove(sender.tab.id).catch(() => {});
        // not in Chrome's first half minute: a start-up restore of the window shouldn't reopen anything else
        if (next && !msg.reload && Date.now() - boot > 30000) await chrome.sessions.restore((next.tab || next.window).sessionId).catch(() => {});
      })();
      return;
    case MSG.PAGES:
      if (!fromSwitcher(sender) || typeof msg.q !== 'string') return;
      searchPages(msg.q.slice(0, 200), { exact: msg.exact === true }).then((found) => respond({ ok: true, found }), () => respond({ ok: false, found: [] }));
      return true;
    case MSG.PAGES_FORGET: {
      if (!fromSwitcher(sender)) return;
      const site = typeof msg.site === 'string' ? msg.site.slice(0, 260) : '';
      (site ? forgetPagesOn(site) : forgetPages()).then(() => respond({ ok: true }), () => respond({ ok: false }));
      return true;
    }
    case MSG.PAGES_COUNT:
      if (!fromSwitcher(sender)) return;
      countPages().then((n) => respond({ ok: true, n }), () => respond({ ok: false }));
      return true;
    case MSG.PAGES_UNREAD:
      if (!fromSwitcher(sender)) return;
      unreadTabs().then((x) => respond({ ok: true, n: x.length }), () => respond({ ok: false }));
      return true;
    case MSG.PAGES_READ:
      if (!fromSwitcher(sender)) return;
      readUnread().then((n) => respond({ ok: true, n }), () => respond({ ok: false }));
      return true;
    case MSG.SPACE_OPEN:
      // A workspace: its window if it is open (focused), else brought back like a closed window (asleep).
      if (!fromSwitcher(sender) || typeof msg.id !== 'string') return;
      openSpace(msg.id).then((r) => respond({ ok: true, ...r }), () => respond({ ok: false }));
      return true;
    case MSG.RESTORE:
      if (!fromSwitcher(sender) || !Array.isArray(msg.wins)) return;
      restoreAsked(msg.wins).then((r) => respond({ ok: true, windows: r.windows, tabs: r.tabs }), () => respond({ ok: false }));
      return true;
    case MSG.CLOSE_HERE: {
      // The switcher's own tab is being closed: close the tabs, show the tab next to it, open Tabatha there.
      if (!fromSwitcher(sender) || !Array.isArray(msg.tabIds)) return;
      const ids = msg.tabIds.filter(Number.isInteger).slice(0, 500);
      const next = Number.isInteger(msg.next) && !ids.includes(msg.next) ? msg.next : null;
      (async () => {
        if (next !== null) await chrome.tabs.update(next, { active: true }).catch(() => {});
        await chrome.tabs.remove(ids).catch(() => {});
        if (next !== null) await reopenOver(next);
      })().catch(() => {});
      return;
    }
    case MSG.CAPTURE_ONE:
      // One card's "Capture preview". If the tab is in the window the overlay sits in, showing it
      // closes the overlay; `reopen` then brings the switcher back over the original tab.
      if (!fromSwitcher(sender) || !Number.isInteger(msg.tabId)) return;
      captureOne(msg.tabId, Number.isInteger(msg.reopen) ? msg.reopen : null).then(respond, () => respond({ ok: false }));
      return true;
    case MSG.SWEEP_CANCEL:
      if (isOwnUrl(sender.url, 'sweep.html')) cancelSweep();
      return;
    case MSG.SWEEP_SKIP:
      if (isOwnUrl(sender.url, 'sweep.html')) skipSweepTab();
      return;
    case MSG.GROUPS:
      if (fromSwitcher(sender)) syncGroups().catch(() => {});
      return;
    case MSG.FLYOUT_DONE:
      if (fromContentScript(sender)) updateOnboard({ flyout: true }).catch(() => {});
      return;
    case MSG.DUPE:
      if (fromContentScript(sender)) dupeAnswer(msg, sender).catch(() => {});
      return;
    case MSG.NUDGE:
      if (!fromContentScript(sender)) return;
      if (msg.act === 'try') trigger(1, sender.tab);
      else if (msg.act === 'never') { updateNudge((x) => ({ ...x, never: true })).catch(() => {}); updatePrefs({ nudge: false }).catch(() => {}); }
      return;
    case MSG.CLOSED:
      if (!fromSwitcher(sender)) return;
      // A copy nobody was using stepped aside: a fresh switcher may be opening right now, so leave its lock, its
      // watchdog and its overlay record alone (only this copy's own overlay record goes), and restore nothing.
      if (msg.reason === 'stale') {
        if (sender.tab && Number.isInteger(sender.tab.id)) clearOverlayTabIf(sender.tab.id).catch(() => {});
        return;
      }
      disarmWatchdog();
      opening = null;
      clearOverlayTab();
      quietAt = Date.now(); // the switch Tabatha just made isn't the user cycling with Ctrl+Tab
      if (msg.reason === 'cancel' && Number.isInteger(msg.win)) {
        const state = WINDOW_STATES.includes(msg.state) ? msg.state : 'normal';
        restoreWindow(msg.win, state);
        setTimeout(() => restoreWindow(msg.win, state), 250); // after the OS acts on Alt+Esc
      } else if (!CLOSE_REASONS.includes(msg.reason)) {
        console.warn('[Tabatha] unexpected close reason');
      }
      if (msg.reason === 'switch') afterSwitch().catch(() => {});
      return;
    case MSG.PAGE_CARD:
      if (!fromContentScript(sender)) return;
      pageCardAnswer(msg, sender.tab).catch(() => {});
      return;
  }
});

// ------------------------------------------------------- cards on the page after a switch (1.3.11)
// Most people use Alt+Q as a quick switch and never stay in Tabatha, so what Tabatha has to say goes on the page they land on:
// a small card in the bottom-right corner that takes no focus (keys and clicks keep going to the page) and leaves after 20 s.
// One card per switch, at most: first the news of an update (Alt+S, once), then, for Free users, the occasional Pro card
// (promo-rules nudgeDue: 50+ opens, 14+ days of use, a month apart, never after "Don't mention this again").
// Not on pages extensions can't touch (chrome://, the Web Store), not in incognito, not during a new install's tour.
async function afterSwitch() {
  const VER = chrome.runtime.getManifest().version;
  const [plan, p, rv, onb, from] = await Promise.all([planInfo(), getPromo(), getReview(), getOnboard(), getWnFrom().catch(() => '')]);
  if (!onb.tour) return;
  let kind = '';
  if (from && cmpVersion(from, '1.3.11') < 0 && cmpVersion(from, VER) < 0 && onb.news !== VER) kind = 'news';
  else if (SHOW_PRO && !plan.pro && nudgeDue(p, rv)) kind = 'pro';
  if (!kind) return;
  await new Promise((r) => setTimeout(r, 700)); // the new tab first: the card comes in after the page is in front
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !INJECTABLE.test(tab.url || '') || tab.incognito || isOwnUrl(tab.url || '')) return;
  const mac = await chrome.runtime.getPlatformInfo().then((x) => x.os === 'mac').catch(() => false);
  await loadLang();
  const alt = mac ? 'Option' : 'Alt';
  let text;
  if (kind === 'news') {
    text = { title: t('pcNewsT', alt), lines: [t('pcNewsB', alt)], go: t('pcTry'), later: t('pcGotIt'), never: '', close: t('dismiss') };
  } else {
    const when = new Date(rv.since).toLocaleDateString(uiLang(), { day: 'numeric', month: 'long', ...(Date.now() - rv.since > 300 * 864e5 ? { year: 'numeric' } : {}) });
    text = { title: t('ucTitle'), lines: [t('ucUsed', rv.opens.toLocaleString(uiLang()), when), t('ucPro', priceNow())], go: t('getPro'), later: t('ucLater'), never: t('ucNever'), close: t('dismiss') };
  }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: injectPageCard, args: [MSG.PAGE_CARD, kind, LIMITS.PAGE_CARD_SHOW_MS, text] });
  // Shown: the news never again; the Pro card not for another month, whatever the answer.
  if (kind === 'news') await updateOnboard({ news: VER });
  else await updatePromo((x) => withNudge(x));
}
async function pageCardAnswer(msg, tab) {
  if (msg.kind === 'pro') {
    if (msg.act === 'go') await chrome.tabs.create({ url: siteUrl('/pro', 'page-card'), index: tab ? tab.index + 1 : undefined, windowId: tab ? tab.windowId : undefined });
    else if (msg.act === 'never') await updatePromo((x) => withNudgeOff(x));
  } else if (msg.kind === 'news') {
    await clearWnFrom(); // answered here: no news line inside Tabatha as well
    if (msg.act === 'go' && tab) trigger(1, tab); // Try it: Alt+Q's Tabatha, which now stays open
  }
}

// Runs inside the page (isolated world), like the first-run flyout: closed shadow root, textContent only, real clicks only.
function injectPageCard(type, kind, showMs, text) {
  if (window.__tabathaCard) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;bottom:20px;right:20px;z-index:2147483646';
  const root = host.attachShadow({ mode: 'closed' });
  const css = `
    .c{position:relative;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1B2A4A;background:#FFF8E7;width:330px;box-sizing:border-box;
       padding:16px 18px 12px;border:3px solid #1B2A4A;border-radius:4px;box-shadow:5px 5px 0 #6E8C00;animation:in .25s steps(4) both}
    @keyframes in{from{transform:translateY(10px);opacity:0}to{transform:none;opacity:1}}
    @media (prefers-reduced-motion: reduce){.c{animation:none}}
    .t{font-weight:800;font-size:15px;margin:0 22px 8px 0}.p{margin:0 0 8px}
    .r{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}
    .b{font:inherit;font-weight:700;font-size:13px;border:2px solid #1B2A4A;border-radius:3px;background:#fff;color:#1B2A4A;padding:5px 12px;cursor:pointer}
    .b.go{background:#D2FF3C;box-shadow:2px 2px 0 #1B2A4A}
    .n{display:block;margin:10px 0 0 auto;border:0;background:none;padding:2px 0;font:inherit;font-size:12px;color:#44506b;cursor:pointer}
    .n:hover{color:#1B2A4A}
    .x{position:absolute;top:6px;right:8px;border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#1B2A4A}`;
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'status');
  const h = document.createElement('p'); h.className = 't'; h.textContent = text.title;
  box.append(h);
  for (const line of text.lines) { const p = document.createElement('p'); p.className = 'p'; p.textContent = line; box.append(p); }
  const btn = (label, cls, act) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label;
    b.addEventListener('click', (e) => { if (!e.isTrusted) return; done(); chrome.runtime.sendMessage({ type, kind, act }).catch(() => {}); });
    return b;
  };
  const row = document.createElement('div'); row.className = 'r';
  row.append(btn(text.later, 'b', 'later'), btn(text.go, 'b go', 'go'));
  box.append(row);
  if (text.never) box.append(btn(text.never, 'n', 'never'));
  const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', text.close); x.textContent = '\u00d7';
  x.addEventListener('click', (e) => { if (!e.isTrusted) return; done(); chrome.runtime.sendMessage({ type, kind, act: 'later' }).catch(() => {}); });
  box.append(x); root.append(box);
  const esc = (e) => { if (e.key === 'Escape') done(); };
  const timer = setTimeout(() => done(), showMs);
  function done() { clearTimeout(timer); window.removeEventListener('keydown', esc, true); host.remove(); delete window.__tabathaCard; }
  window.addEventListener('keydown', esc, true);
  window.__tabathaCard = { host, root }; // (isolated world: the page can't see it)
  (document.body || document.documentElement).append(host);
}

// ------------------------------------------------------- the website <-> the extension (1.3.7)
// Only viewtabatha.com (and the old address) may talk to Tabatha, and only about three things: is it installed and
// is Pro on, here is a signed Pro note, forget it. The page starts every exchange; nothing about tabs ever goes out.
// (manifest "externally_connectable" already limits who can connect; the origin is checked here as well.)
const SITE_ORIGINS = ['https://viewtabatha.com', 'https://tabatha-vert.vercel.app'];
const originOfSender = (s) => { try { return s.origin || new URL(s.url).origin; } catch { return ''; } };
const fromSite = (s) => SITE_ORIGINS.includes(originOfSender(s));

chrome.runtime.onMessageExternal.addListener((msg, sender, respond) => {
  if (!fromSite(sender) || !msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'tabatha-ping':
      welcomeAnswered().catch(() => {});
      planInfo().then((p) => respond({ installed: true, version: chrome.runtime.getManifest().version, pro: p.pro, ...(p.pro ? { email: p.email } : {}) }), () => respond({ installed: true, version: chrome.runtime.getManifest().version, pro: false }));
      return true;
    case 'tabatha-pro':
      saveLicence(msg.note).then(respond, () => respond({ ok: false }));
      return true;
    case 'tabatha-signout':
      clearLicence().then(() => respond({ ok: true }), () => respond({ ok: false }));
      return true;
  }
});

// The welcome page keeps a port open so Tabatha can say "opened", "tour-done", "flipped" (events only, never tab data).
const welcomePorts = new Set();
chrome.runtime.onConnectExternal.addListener((port) => {
  if (port.name !== 'welcome' || !fromSite(port.sender || {})) return port.disconnect();
  welcomePorts.add(port);
  welcomeAnswered().catch(() => {});
  port.onDisconnect.addListener(() => welcomePorts.delete(port));
  port.onMessage.addListener(() => {}); // the page has nothing to tell us
});
/** Tell the welcome page (if one is connected, and, when `tabId` is given, is that tab) what just happened. */
function welcomeEvent(type, tabId) {
  for (const p of welcomePorts) {
    if (tabId !== undefined && !(p.sender && p.sender.tab && p.sender.tab.id === tabId)) continue;
    try { p.postMessage({ type }); } catch { welcomePorts.delete(p); }
  }
}
