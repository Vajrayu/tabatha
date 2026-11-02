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

import { MSG, KEY, FRAME_MSG, LIMITS, NUDGE, FLIP_TIP, SWITCHER_PAGE, WINDOW_STATES, CLOSE_REASONS, SPACES_ON, uninstallUrl, welcomeUrl } from './lib/constants.js';
import {
  touchMru, removeFromMru, replaceInMru, seedMru, getPreview, cleanupPreviews, markBoot,
  markDiscarded, moveDiscarded, ensureBoot,
  rememberTab, rememberTabs, forgetTabMeta, logClosedTab, cleanupClosedLog,
  setOverlayTab, clearOverlayTab, createLaunch, getOnboard, updateOnboard, isCovered, addCovered,
  updateNudge, getReview, getPrefs, updatePrefs, noteUpdatedFrom, setSwept,
  clearOverlayTabIf, getStartupWait, setStartupWait, clearStartupWait, openedSinceBoot,
  ownOpenNow, isOwnTab, getDupes, updateDupes, getWinNames, getMru, setMru, addOwnTabs, markOwnOpen,
} from './lib/store.js';
import { addressUrl, isEmptyTab } from './lib/websearch.js';
import { dayOf } from './lib/review.js';
import { t, loadLang, uiLang } from './lib/i18n.js';
import { syncGroups, hasGroupsApi } from './lib/groups.js';
import { runSweep, cancelSweep, skipSweepTab, isSweeping, sweepJobs } from './lib/sweep.js';
import { scheduleCapture, cancelCapture, captureWindow } from './lib/capture.js';
import { isOwnUrl, normalizeUrl, isCapturableUrl } from './lib/ext.js';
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
import { addStep, titleStep, stepOf, jumpTo, continuationFor, closedStepFor, pruneTrails, forgetTrails, forgetSteps, getTrails, sameish } from './lib/trails.js';
import { count, sendIfDue, getUsage, weekOf } from './lib/usage.js';
import { savePage, pageSavedAt, prunePages, isSensitive, searchPages, forgetPages, forgetPagesOn, countPages, PAGE_MAX, PAGE_READ_MS, PAGE_FRESH_MS } from './lib/pagetext.js';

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
  if (isOwnUrl(tab.url) || isOwnUrl(tab.pendingUrl)) return;
  touchMru(tabId);
  scheduleCapture(windowId);
  watchCycling(tab);
  watchFlips(tab);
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
  if (!(await getPrefs().catch(() => ({ dupeNote: true }))).dupeNote) return; // turned off ("Don't show again" or Settings)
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
  if (info.groupId !== undefined || (tab.groupId >= 0 && (info.url || info.title))) groupsChanged();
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
  tidOf(removedId).then((tid) => trailAlias.set(addedId, tid)).catch(() => {}); // the trail goes on in the new tab
});

// ------------------------------------------------------------- trails (1.3.9, Pro; lib/trails.js)
// Each new address a tab moves to is a step; a tab opened from another starts a branch from the step its opener was on.
// Kept for everyone while Settings → "Keep trails" is on (checked at most every 5 s): Free sees each trail's first and last
// page, Pro all of it; 7 days Free, 90 Pro. Steps of one tab are written in order.
const trailAlias = new Map(); // a tab Chrome replaced (prerendering) → the trail id it had
const trailFrom = new Map(); // a new tab → where it was opened from ({ tid, i }), until its first step is written
const trailQueue = new Map(); // tid → the last write, so a tab's steps never race each other
// Going to a trail's page from Tabatha (1 Nov): its tab moves there like the back button (no new step); a trail with no
// tab open gets a new tab that joins it as a copy of that page. Kept for TRAIL_JUMP_MS, used once.
const TRAIL_JUMP_MS = 8000;
const trailJumps = new Map(); // tid → { i, u, until } for a trail tab sent back to one of its pages
let trailJoin = null;         // { u, from: { tid, i }, until } for a new tab opened on a trail's page
let trailCheck = { at: 0, on: false };
async function trailing() {
  if (Date.now() - trailCheck.at > 5e3) trailCheck = { at: Date.now(), on: (await getPrefs().catch(() => ({}))).trails !== false };
  return trailCheck.on;
}
// After a restart (2 Nov): a tab Chrome brings back goes on with the trail its page was on (lib/trails.js
// continuationFor), in Chrome's first CONT_MS; kept in storage.session (`trailCont`, tab id → trail id) for this session.
const CONT_MS = 180000;
const trailCont = new Map();
const contLoaded = chrome.storage.session.get('trailCont').then((o) => { for (const [k, v] of Object.entries(o.trailCont || {})) if (typeof v === 'string') trailCont.set(+k, v); }).catch(() => {});
const saveCont = () => chrome.storage.session.set({ trailCont: Object.fromEntries(trailCont) }).catch(() => {});
const contAsked = new Map(); // tab → its answer (the first step can be written from onCreated and onUpdated at once)
// Any time (2 Nov): a tab whose first page is a page of a trail none of whose tabs is open goes on with that trail from
// that page (lib/trails.js closedStepFor; the page lights up in the trail instead of a new trail starting).
// Answers { tid, i? }: `i` = the step to go back to, taken by the first caller (`take`).
function continueTrail(tabId, u) {
  if (!/^https?:/.test(u || '')) return Promise.resolve(null); // (a new tab starts on about:blank: ask with its first real page)
  if (!contAsked.has(tabId)) contAsked.set(tabId, (async () => {
    const boot = await bootId();
    if (trailAlias.has(tabId) || trailCont.has(tabId) || (await stepOf(`${boot}:${tabId}`).catch(() => null))) return null;
    let c = null;
    if (Date.now() - boot <= CONT_MS) { const tid = await continuationFor(u, boot).catch(() => null); if (tid) c = { tid }; }
    if (!c) {
      const live = new Set(await Promise.all((await chrome.tabs.query({}).catch(() => [])).filter((x) => x.id !== tabId).map((x) => tidOf(x.id))));
      const hit = await closedStepFor(u, live).catch(() => null);
      if (hit) c = { tid: hit.tid, i: hit.i };
    }
    if (c) { trailCont.set(tabId, c.tid); saveCont(); }
    return c;
  })());
  return contAsked.get(tabId);
}
// Write a tab's page into the trail it continues: back to the matched step the first time, a step after that.
const take = (c) => { const i = c.i; delete c.i; return i; };
function contStep(c, tabId, u, fallback) {
  const i = take(c);
  return trailWrite(c.tid, async () => (Number.isInteger(i) ? jumpTo(c.tid, i, u, await titleNow(tabId, fallback)) : null) || addStep(c.tid, u, await titleNow(tabId, fallback)));
}
// The tab's title when a step is written, not when its address changed: the title event can be handled first (the step's
// write waits behind the restart check) and finds no step to put it on.
const titleNow = async (tabId, fallback) => (await chrome.tabs.get(tabId).catch(() => null))?.title ?? fallback;
// A tab Chrome had unloaded, loading again: address changes until it has loaded are the same page (no new step)
const WAKE_MS = 15000;
const waking = new Map(); // tab → until
const tidOf = async (tabId) => { await contLoaded; return trailAlias.get(tabId) || trailCont.get(tabId) || `${await bootId()}:${tabId}`; };
// Trails are pruned at start-up and every TRAIL_PRUNE_EVERY steps (Chrome can stay open for weeks: 90 days and TRAIL_MAX
// would otherwise wait for a restart).
const TRAIL_PRUNE_EVERY = 500;
let trailWrites = 0;
function trailWrite(tid, fn) {
  if (++trailWrites % TRAIL_PRUNE_EVERY === 0) limits().then((lim) => pruneTrails(lim.trailDays)).catch(() => {});
  const next = (trailQueue.get(tid) || Promise.resolve()).then(fn).catch(() => {});
  trailQueue.set(tid, next);
  next.then(() => { if (trailQueue.get(tid) === next) trailQueue.delete(tid); });
  return next;
}
chrome.tabs.onCreated.addListener(async (tab) => {
  // opened from a trail in Tabatha: noted before anything is awaited (Chrome's address change for this tab can be handled
  // first, and it reads trailFrom)
  if (trailJoin && Date.now() < trailJoin.until && sameish(trailJoin.u, tab.url || tab.pendingUrl)) { trailFrom.set(tab.id, Promise.resolve(trailJoin.from)); trailJoin = null; }
  if (tab.incognito || !(await trailing())) return;
  if (tab.openerTabId && !trailFrom.has(tab.id)) trailFrom.set(tab.id, tidOf(tab.openerTabId).then((tid) => stepOf(tid)).catch(() => null));
  // A tab that starts with its address (a duplicated tab, one opened with a link's address) gets its first step now:
  // Chrome may send no address change for it later.
  const u = tab.url || tab.pendingUrl;
  if (/^https?:/.test(u || '')) {
    const tid = await tidOf(tab.id);
    let from = trailFrom.has(tab.id) ? await trailFrom.get(tab.id) : null;
    trailFrom.delete(tab.id);
    // A copy of a tab (Chrome's Duplicate gives the active tab as the opener, not the source): link it to the open tab in
    // its window that shows the same page, so the trail draws it as a copy of that page. (A page opened from a trail
    // carries no address in `from`, and keeps its link.)
    if (!from || (from.u && !sameish(from.u, u))) {
      const twins = (await chrome.tabs.query({ windowId: tab.windowId }).catch(() => [])).filter((x) => x.id !== tab.id && sameish(x.url, u));
      const twin = twins.find((x) => x.id === tab.openerTabId) || twins[0];
      if (twin) from = (await stepOf(await tidOf(twin.id)).catch(() => null)) || from;
    }
    if (!from) { const c = await continueTrail(tab.id, u); if (c) { contStep(c, tab.id, u, tab.title); return; } } // a tab Chrome restored, or back on a closed trail's page
    trailWrite(tid, async () => addStep(tid, u, await titleNow(tab.id, tab.title), { from }));
  }
});
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.discarded === false) waking.set(tabId, Date.now() + WAKE_MS);
  if (info.status === 'complete') waking.delete(tabId);
  if ((!info.url && !info.title) || tab.incognito || isOwnUrl(tab.url || '') || !(await trailing())) return;
  let tid = await tidOf(tabId);
  if (info.url) {
    let from = trailFrom.has(tabId) ? await trailFrom.get(tabId) : null;
    trailFrom.delete(tabId);
    const jump = trailJumps.get(tid);
    if (jump && Date.now() < jump.until && sameish(jump.u, info.url)) { // sent back to one of its pages from Tabatha
      trailJumps.delete(tid);
      trailWrite(tid, () => jumpTo(tid, jump.i, info.url, tab.title));
      return;
    }
    if (!from && trailJoin && Date.now() < trailJoin.until && sameish(trailJoin.u, info.url)) { from = trailJoin.from; trailJoin = null; }
    if (!from) { const c = await continueTrail(tabId, info.url); if (c) { if (Number.isInteger(c.i)) return void contStep(c, tabId, info.url, tab.title); tid = c.tid; } } // a tab Chrome restored, or back on a closed trail's page
    const replace = (waking.get(tabId) || 0) > Date.now(); // still loading after being unloaded: the same page
    trailWrite(tid, async () => addStep(tid, info.url, await titleNow(tabId, tab.title), { from, replace }));
  } else trailWrite(tid, () => titleStep(tid, tab.url, info.title));
});
chrome.tabs.onRemoved.addListener((tabId) => { trailFrom.delete(tabId); trailAlias.delete(tabId); waking.delete(tabId); contAsked.delete(tabId); if (trailCont.delete(tabId)) saveCont(); });

// ------------------------------------------------------------- bringing windows back (1.3.7)
// The open windows are written down (lastSession) at most every 3 s after a change, so after a restart Tabatha knows
// what Chrome had. After a window closes the next write waits 10 s: when Chrome quits, its windows close one by one and
// the worker stops before that write, so the session on disk is the one Chrome had open. A write that finds no window
// at all keeps the old one (Chrome closing, or running without windows on a Mac).
const bootId = async () => { await ensureBoot().catch(() => {}); return (await chrome.storage.session.get(KEY.BOOT_AT))[KEY.BOOT_AT] || 1; };
let snapTimer = null;
let snapDue = 0;
function queueSnapshot(ms = LIMITS.SNAPSHOT_MS) {
  const due = Date.now() + ms;
  if (snapTimer && snapDue >= due) return; // one is coming anyway (a later one, after a window closed, stays later)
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
  await setLastSession(snap);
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
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.url || info.title || info.pinned !== undefined || info.groupId !== undefined) queueSnapshot(); });
chrome.tabs.onRemoved.addListener((tabId, info) => queueSnapshot(info && info.isWindowClosing ? LIMITS.SNAPSHOT_CLOSE_MS : LIMITS.SNAPSHOT_MS));
for (const ev of [chrome.tabs.onMoved, chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.tabs.onActivated, chrome.windows.onCreated]) ev.addListener(() => queueSnapshot());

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
    pref_nudge: +prefs.nudge, pref_flip: +prefs.flipTip, pref_pages: +prefs.pageText, groups_on: +hasGroupsApi(),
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
async function readTab(tab) {
  // (cut in the page: a huge page's whole text needn't cross over when only PAGE_MAX characters are kept)
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (max) => (document.body ? document.body.innerText.slice(0, max) : ''), args: [PAGE_MAX * 2] }).catch(() => []);
  const text = r && typeof r.result === 'string' ? r.result : '';
  if (text.trim().length < 40) return false;
  const still = await chrome.tabs.get(tab.id).catch(() => null);
  if (!still || still.url !== tab.url) return false; // moved on to another page meanwhile
  const now = await getPrefs(); // the switch or the site list may have changed while the page was read
  if (!now.pageText || isSensitive(tab.url, now.pageSkip)) return false;
  await savePage(tab.url, still.title || tab.title, text);
  return true;
}
// Open tabs that could be read but have no text yet (awake, loaded, web pages, not sensitive or on the user's list):
// "N open tabs haven't been read yet · Read them and search". Sleeping tabs are left out (reading them would reload them).
async function unreadTabs() {
  const prefs = await getPrefs();
  if (!prefs.pageText) return [];
  const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((x) => !x.incognito && !x.discarded && x.status === 'complete' && /^https?:/.test(x.url || '') && !isSensitive(x.url, prefs.pageSkip));
  const out = [];
  for (const x of tabs) if (!(await pageSavedAt(x.url))) out.push(x);
  return out;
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
  if (was.trails !== false && now.trails === false) { trailCheck = { at: 0, on: false }; forgetTrails().catch(() => {}); }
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
  // (back to the tab just left is going back and forth, not cycling: that is the Alt+Q Q tip's, watchFlips)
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
  if (!(await getPrefs().catch(() => ({ nudge: true }))).nudge) return; // turned off ("Don't show again" or Settings)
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

// ---- The Alt+Q Q tip (1.3.9): back and forth between the same two tabs (A, B, A, B) in one window, each switch within
// FLIP_TIP.STEP_MS of the last, however it was done. Not after Tabatha itself switched, opened or closed a tab (quietAt),
// not soon after Tabatha was opened or a real Alt+Q Q, never on the first day, once a day, three times ever.
const flips = new Map(); // windowId -> { a, b, n, t }: the last two tabs and how many switches between them
function watchFlips(tab) {
  const now = Date.now();
  const f = flips.get(tab.windowId);
  if (!f || tab.id !== f.b) clearTimeout(flipTimer); // any other switch: the tip waits until the switching stops again
  if (!f || now - f.t > FLIP_TIP.STEP_MS || now - quietAt < NUDGE.QUIET_AFTER_EVENT_MS) { flips.set(tab.windowId, { a: null, b: tab.id, n: 0, t: now }); return; }
  if (tab.id === f.b) return;
  const n = tab.id === f.a ? f.n + 1 : 1; // back to the one before: the back-and-forth goes on; else a new pair starts
  flips.set(tab.windowId, { a: f.b, b: tab.id, n, t: now });
  if (n >= FLIP_TIP.FLIPS) { // once the switching stops, on the tab the user landed on
    clearTimeout(flipTimer);
    const win = tab.windowId;
    flipTimer = setTimeout(async () => {
      const [cur] = await chrome.tabs.query({ active: true, windowId: win }).catch(() => []);
      if (cur) onFlipRun(cur.id).catch(() => {});
    }, NUDGE.SETTLE_MS);
  }
}
let flipTimer = null;
async function getFlipTip() {
  const v = (await chrome.storage.local.get(KEY.FLIP_NUDGE))[KEY.FLIP_NUDGE] || {};
  const n = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
  return { shown: n(v.shown), last: n(v.last), never: v.never === true };
}
const setFlipTip = async (patch) => chrome.storage.local.set({ [KEY.FLIP_NUDGE]: { ...(await getFlipTip()), ...patch } });
async function onFlipRun(tabId) {
  const now = Date.now();
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !tab.active || !INJECTABLE.test(tab.url || '') || tab.incognito) return;
  if (!(await getPrefs().catch(() => ({ flipTip: true }))).flipTip) return; // turned off ("Don't show again" or Settings)
  const ft = await getFlipTip();
  if (ft.never || ft.shown >= FLIP_TIP.MAX || now - ft.last < FLIP_TIP.GAP_MS) return;
  const [onb, lo] = await Promise.all([getOnboard(), chrome.storage.session.get(KEY.LAST_OPEN)]);
  if (onb.at && now - onb.at < FLIP_TIP.FIRST_DAY_MS) return;
  if (now - (lo[KEY.LAST_OPEN] || 0) < FLIP_TIP.AFTER_USE_MS || now - flipAt < FLIP_TIP.AFTER_USE_MS) return;
  const mac = await chrome.runtime.getPlatformInfo().then((p) => p.os === 'mac').catch(() => false);
  await loadLang();
  const key = mac ? 'Option+Q Q' : 'Alt+Q Q';
  const text = { title: t('flipTitle'), body: t('flipBody', key), tryIt: '', ok: t('nudgeOk'), never: t('nudgeNever'), close: t('dismiss') };
  await chrome.storage.session.set({ flipTipLast: { tab: tab.id, ...text } }); // what was shown (for tests; memory only)
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: injectNudge, args: [MSG.FLIP_TIP, FLIP_TIP.SHOW_MS, text, key] });
  await setFlipTip({ shown: ft.shown + 1, last: now });
  count('tip_flip');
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
  Promise.all([limits(), getPrefs()]).then(([lim, p]) => (p.trails ? pruneTrails(lim.trailDays) : forgetTrails())).catch(() => {}); // trails: 7 days Free, 90 Pro; none while "Keep trails" is off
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
  const prefs = await getPrefs().catch(() => ({ startup: false, restoreOffer: true }));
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

// Alt+Q twice, fast (1.3.7): the first press opened the switcher, a second one within DOUBLE_TAP_MS flips to the previous
// tab and the switcher never shows (it is closed if it already started). Only when the first press opened it: in a
// switcher that has been open for a while, fast taps cycle as always. Slower taps cycle too.
let tapOpen = null;   // { t, dir } while a press that opened the switcher is still young enough to be half of a double tap
let flipUntil = 0;    // right after a flip, presses are ignored (the second tap's key-up or a third tap)
let flipAt = 0;       // when the last flip happened

function trigger(dir, tab, via = 'key') {
  // Both Chrome's shortcut and the in-page listener may see the same press;
  // this also rate-limits a misbehaving sender.
  const now = Date.now();
  if (now - lastTrigger < 120) return;
  lastTrigger = now;
  setTimeout(() => usageSend().catch(() => {}), 2000); // (opt-in; after the switcher is up; at most once an hour, only when a week has ended)
  if (now < flipUntil) return;
  if (via === 'key' && dir === 1 && tapOpen && tapOpen.dir === 1 && now - tapOpen.t < LIMITS.DOUBLE_TAP_MS) {
    flip(tapOpen.src, tab).catch((e) => console.warn('[Tabatha] could not flip:', e && e.message));
    return;
  }
  // This press may be the first half of a double tap; openSwitcher withdraws that if it only cycled a switcher that was open already.
  const mine = via === 'key' && dir === 1 ? { t: now, dir, src: tab && tab.active ? tab.id : undefined } : null;
  tapOpen = mine;
  openSwitcher(dir, tab, via, mine).catch((e) => {
    opening = null; // a failed open must not swallow the next presses for OPENING_LOCK_MS
    console.warn('[Tabatha] could not open the switcher:', e && e.message);
  });
}

async function flip(srcId, fromTab) {
  tapOpen = null;
  flipAt = Date.now();
  count('double_taps');
  flipUntil = Date.now() + LIMITS.FLIP_QUIET_MS;
  if (opening) opening.flipped = true; // still loading: it closes the moment it reports READY
  chrome.runtime.sendMessage({ type: MSG.FLIP }).catch(() => {}); // already on screen: close it now
  const curId = Number.isInteger(srcId) ? srcId : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id; // the tab it flips away from
  const lesson = await getLesson();
  if (Number.isInteger(curId) && !lesson) welcomeEvent('flipped', curId); // (during the tour's lesson the page hears it when the tour ends)
  const tab = await prevTab(curId);
  if (tab) await goTo(tab);
  if (lesson && tab) lessonFlipped(lesson, curId, tab).catch(() => {});
}

// ---- The tour's double-tap lesson (1.3.7, round 3): taught on a page, with real presses. The switcher asks for it (MSG.TOUR_LESSON)
// and closes; a small card on that page ("home") says what to press. A real Alt+Q Q (flip) to the previous tab moves the card
// there ("again"), a second one back home ("now press Alt+Q once"), and the next switcher that really shows ends the lesson and
// the tour goes on at its last card. Closing the card (×) or pressing Alt+Q early leaves the lesson, and the tour picks up at the
// double-tap task next time (onb.step stays 'tap'). Kept in storage.session (memory only).
async function getLesson() {
  const v = (await chrome.storage.session.get(KEY.LESSON))[KEY.LESSON];
  return v && Number.isInteger(v.home) && ['tap', 'back', 'open'].includes(v.stage) && Date.now() - v.at < 30 * 60e3 ? v : null;
}
const setLesson = (v) => chrome.storage.session.set({ [KEY.LESSON]: { ...v, at: Date.now() } });
async function endLesson(v) {
  await chrome.storage.session.remove(KEY.LESSON);
  for (const id of new Set([v.home, ...(v.shown || [])])) chrome.scripting.executeScript({ target: { tabId: id }, func: removeLessonCard }).catch(() => {});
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
async function startLesson(tabId, replay) {
  const tab = await chrome.tabs.get(tabId);
  if (!INJECTABLE.test(tab.url || '')) return { ok: false };
  // The double tap goes to the most recently used other tab, and the card has to follow it there: that tab must be an
  // ordinary web page. Started from a Chrome page (New Tab, chrome://extensions), it would be that page, where no card can
  // be drawn and the lesson stalled. So the most recent ordinary page is lined up as the previous tab; with none, the
  // tour plays the double tap inside Tabatha instead ({ ok: false }).
  const away = await lessonAway(tab.id);
  if (!away) return { ok: false };
  const v = { home: tab.id, stage: 'tap', replay: replay === true, shown: [tab.id] };
  await setLesson(v);
  if (!tab.active) await goTo(tab);
  await lineUpPrevious(tab.id, away.id);
  await showLessonCard(tab.id, 'tap');
  return { ok: true };
}
const lessonable = (x) => !!x && !x.incognito && !x.discarded && !isOwnUrl(x.url) && (/^file:/.test(x.url || '') || isCapturableUrl(x.url || ''));
// The tab the lesson's double tap should land on: the previous tab if it can show the card, else the most recent ordinary page.
async function lessonAway(homeId) {
  const prev = await prevTab(homeId);
  if (lessonable(prev)) return prev;
  const mru = await getMru();
  const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((x) => x.id !== homeId && lessonable(x));
  const rank = (x) => { const i = mru.indexOf(x.id); return i < 0 ? mru.length + 1e6 - (x.lastAccessed || 0) / 1e9 : i; };
  return tabs.sort((a, b) => rank(a) - rank(b))[0] || null;
}
// Make `awayId` the tab a double tap from `homeId` goes to. Going to the home tab just put it first in the MRU (or will,
// once onActivated runs), so wait for that, then put `awayId` right after it.
async function lineUpPrevious(homeId, awayId) {
  for (let i = 0; i < 20 && (await getMru())[0] !== homeId; i++) await new Promise((r) => setTimeout(r, 50));
  const mru = await getMru();
  if (mru[1] === awayId) return;
  await setMru([homeId, awayId, ...mru.filter((id) => id !== homeId && id !== awayId)]);
}
async function lessonFlipped(v, fromId, to) {
  if (v.stage === 'tap' && fromId === v.home) {
    const next = { ...v, stage: 'back', shown: [...new Set([...(v.shown || []), to.id])] };
    await setLesson(next);
    chrome.scripting.executeScript({ target: { tabId: v.home }, func: removeLessonCard }).catch(() => {});
    await showLessonCard(to.id, 'back'); // on a page Chrome won't let us draw on, there is no card: the home card already said "do it again"
  } else if (v.stage === 'back' && to.id === v.home) {
    await setLesson({ ...v, stage: 'open' });
    chrome.scripting.executeScript({ target: { tabId: fromId }, func: removeLessonCard }).catch(() => {});
    if (!v.replay) await updateOnboard({ step: 'end' }).catch(() => {}); // the next Tabatha opens on the tour's last card
    await showLessonCard(v.home, 'open');
  }
}
async function showLessonCard(tabId, stage) {
  await loadLang();
  const k = /mac/i.test((await chrome.runtime.getPlatformInfo().catch(() => ({}))).os || '') ? 'Option' : 'Alt';
  const n = { tap: 1, back: 2, open: 3 }[stage];
  await chrome.scripting.executeScript({
    target: { tabId }, func: injectLessonCard,
    args: [MSG.LESSON_CLOSE, { title: t('lsnTitle' + n, k), body: t('lsnBody' + n, k), close: t('lsnClose'), keys: stage === 'open' ? [k, '+', 'Q'] : [k, '+', 'Q', 'Q'], step: n }],
  }).catch(() => {});
}
// Runs inside the page (isolated world), like the first-run flyout: a closed shadow root, text set with textContent only.
function injectLessonCard(closeType, text) {
  const old = window.__tabathaLesson;
  if (old) old.host.remove();
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;top:16px;right:16px;z-index:2147483646';
  const root = host.attachShadow({ mode: 'closed' });
  const css = `
    .c{font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1B2A4A;background:#EBFFA6;width:300px;padding:16px 18px 18px;position:relative;
       box-shadow:0 -3px 0 #1B2A4A,0 3px 0 #1B2A4A,-3px 0 0 #1B2A4A,3px 0 0 #1B2A4A,7px 7px 0 #1B2A4A;animation:in .25s steps(4) both}
    @keyframes in{from{transform:translateY(-10px);opacity:0}to{transform:none;opacity:1}}
    .d{display:flex;gap:5px;margin:0 0 10px}.d i{width:18px;height:5px;background:#1B2A4A33}.d i.on{background:#1B2A4A}.d i.done{background:#6E8C00}
    .t{font-weight:800;font-size:18px;margin:0 26px 6px 0;line-height:1.2}.p{margin:0 0 12px}
    .k{display:flex;align-items:center;gap:10px}
    kbd{font:700 15px ui-monospace,Menlo,monospace;background:#FFF8E7;color:#1B2A4A;padding:6px 11px;min-width:30px;text-align:center;
        box-shadow:0 -2px 0 #1B2A4A,0 2px 0 #1B2A4A,-2px 0 0 #1B2A4A,2px 0 0 #1B2A4A,3px 5px 0 #1B2A4A}
    .plus{font-weight:800}
    button{position:absolute;top:6px;right:8px;border:0;background:none;font-size:20px;line-height:1;cursor:pointer;color:#1B2A4A}`;
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'status');
  const d = document.createElement('div'); d.className = 'd';
  for (let i = 1; i <= 3; i++) { const x = document.createElement('i'); x.className = i < text.step ? 'done' : i === text.step ? 'on' : ''; d.append(x); }
  const tt = document.createElement('p'); tt.className = 't'; tt.textContent = text.title;
  const p = document.createElement('p'); p.className = 'p'; p.textContent = text.body;
  const k = document.createElement('div'); k.className = 'k';
  for (const x of text.keys) { const e = document.createElement(x === '+' ? 'span' : 'kbd'); if (x === '+') e.className = 'plus'; e.textContent = x; k.append(e); }
  const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', text.close); b.textContent = '\u00d7';
  b.addEventListener('click', () => { host.remove(); delete window.__tabathaLesson; chrome.runtime.sendMessage({ type: closeType }).catch(() => {}); });
  box.append(d, tt, p, k, b); root.append(box);
  window.__tabathaLesson = { host };
  (document.body || document.documentElement).append(host);
}
function removeLessonCard() {
  const old = window.__tabathaLesson;
  if (old) { old.host.remove(); delete window.__tabathaLesson; }
}
// The tab a double tap goes to: the most recently used one other than `curId`.
async function prevTab(curId) {
  for (const id of await getMru()) {
    if (id === curId) continue;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || tab.incognito || isOwnUrl(tab.url) || isOwnUrl(tab.pendingUrl)) continue;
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
  tapOpen = null;
  flipUntil = Date.now() + LIMITS.FLIP_QUIET_MS; // the second tap's key-up, a third tap
  chrome.runtime.sendMessage({ type: MSG.FLIP }).catch(() => {}); // the switcher that asked closes without a fuss
  await goTo(tab);
  opening = null;
  openSwitcher(1, await chrome.tabs.get(tab.id).catch(() => tab), 'tour', null, { tour: { step, replay } })
    .catch((e) => { opening = null; console.warn('[Tabatha] could not reopen for the tour:', e && e.message); });
  return { ok: true };
}

async function openSwitcher(dir, fromTab, via = 'key', mine = null, extra = {}) {
  // 1. Already open anywhere, and in use? Just move its selection. A copy nobody is using (it opened without ever
  //    getting focus) doesn't answer and closes itself (lib/stale.js), so a fresh one opens below. Not waited for
  //    long: an answer that never comes must not leave Alt+Q dead.
  try {
    const r = await Promise.race([
      chrome.runtime.sendMessage({ type: MSG.CYCLE, dir }),
      new Promise((res) => setTimeout(() => res(null), LIMITS.CYCLE_ANSWER_MS)),
    ]);
    if (r && r.ok) { if (tapOpen === mine) tapOpen = null; return; } // it only moved the selection of one that was open: not a first tap
  } catch { /* no switcher open */ }

  // 2. Still loading from a press a moment ago? Queue the move for it.
  if (opening && Date.now() - opening.t < LIMITS.OPENING_LOCK_MS) {
    opening.extra += dir;
    if (tapOpen === mine) tapOpen = null;
    return;
  }
  opening = { t: Date.now(), extra: 0 };
  if (fromTab && Number.isInteger(fromTab.id)) welcomeEvent('opened', fromTab.id); // the website's welcome page, if it is the page we open over
  chrome.storage.session.set({ [KEY.LAST_OPEN]: Date.now() }).catch(() => {});

  let tab = fromTab;
  if (!tab || !tab.active) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.incognito) { opening = null; return; }
  if (mine && tapOpen === mine) mine.src = tab.id; // the tab a double tap will flip away from

  let win = {};
  try { win = await chrome.windows.get(tab.windowId); } catch {}

  // 3. Refresh the current tab's screenshot before anything covers it.
  cancelCapture(tab.windowId);
  const prev = await getPreview(tab.url);
  if (!prev || Date.now() - prev.t > 1500) {
    await Promise.race([
      captureWindow(tab.windowId, { force: true }).catch(() => {}),
      new Promise((r) => setTimeout(r, LIMITS.PRE_CAPTURE_MS)),
    ]);
  }

  const ctx = {
    src: tab.id, win: tab.windowId, dir, via, at: mine ? mine.t : 0,
    state: WINDOW_STATES.includes(win.state) ? win.state : 'normal', ...extra,
  };

  // 4. Show it inside the page; fall back to a popup window where extensions
  //    can't inject (chrome://, New Tab, Web Store) or the overlay fails.
  //    A site that filtered or covered the overlay before (dark-mode extensions) goes straight to the window:
  //    drawing the overlay first, waiting for Chrome to call it visible and then moving costs a second or two.
  // The restore card is its own window: it must not vanish when the user goes to another tab before answering.
  if (via !== 'restore' && INJECTABLE.test(tab.url || '') && !(await isCovered(originOf(tab.url)))) {
    try {
      const token = await createLaunch({ ...ctx, mode: 'overlay' });
      await setOverlayTab(tab.id);
      armWatchdog(token, tab.id, win, ctx); // before injecting: READY can arrive very quickly
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: injectOverlay,
        args: [SWITCHER_URL, token, EXT_REAL_ORIGIN, FRAME_MSG],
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
function injectOverlay(src, token, extOrigin, FRAME) {
  const prev = window.__tabathaOverlay;
  if (prev) prev.cleanup();
  // A colour filter or transparency on the page (Dark Reader's filter mode, other dark-mode extensions) is a
  // visual effect on every element in it, so Chrome could never confirm the overlay as visible and its clicks
  // would stay blocked. Say so instead of drawing it: the worker opens Tabatha as its own window.
  for (const n of [document.documentElement, document.body]) {
    if (!n) continue;
    const cs = getComputedStyle(n);
    if (cs.filter !== 'none' || +cs.opacity < 1) return 'filtered';
  }

  const prevFocus = document.activeElement;
  // The blur sits on a separate element *behind* the iframe. Putting it on
  // the iframe itself would make Chrome report the frame as "not visible"
  // (a visual effect on an ancestor), which disables the switcher's
  // clickjacking guard.
  const base = [
    'all:initial', 'display:block', 'position:fixed', 'inset:0', 'width:100vw', 'height:100vh',
    'border:0', 'margin:0', 'padding:0', 'z-index:2147483647', 'opacity:0', 'pointer-events:none',
    'transition:opacity .12s ease',
  ];
  const shade = document.createElement('div');
  shade.style.cssText = [...base,
    'backdrop-filter:blur(18px) brightness(.45) saturate(1.2)',
    '-webkit-backdrop-filter:blur(18px) brightness(.45) saturate(1.2)',
  ].join(';');
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.setAttribute('allowtransparency', 'true');
  frame.setAttribute('allow', 'clipboard-write'); // "Copy links" (the page's own policy can still refuse; the switcher falls back)
  frame.setAttribute('aria-label', 'Tabatha tab switcher');
  // Invisible and click-through until the switcher reports it has rendered,
  // so a page that blocks it is never left covered by an empty frame.
  frame.style.cssText = [...base, 'background:transparent', 'color-scheme:normal'].join(';');

  const onMsg = (e) => {
    if (e.source !== frame.contentWindow || !e.data || typeof e.data.tabatha !== 'string') return;
    if (e.data.tabatha === FRAME.READY) {
      shade.style.opacity = '1';
      frame.style.opacity = '1';
      frame.style.pointerEvents = 'auto';
    } else if (e.data.tabatha === FRAME.CLOSE) {
      cleanup();
    }
  };
  const onVis = () => { if (document.hidden) cleanup(); };
  function cleanup() {
    window.removeEventListener('message', onMsg, true);
    document.removeEventListener('visibilitychange', onVis, true);
    frame.remove();
    shade.remove();
    if (window.__tabathaOverlay && window.__tabathaOverlay.frame === frame) delete window.__tabathaOverlay;
    try { if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true }); } catch {}
  }

  window.addEventListener('message', onMsg, true);
  document.addEventListener('visibilitychange', onVis, true);
  frame.addEventListener('load', () => {
    frame.focus();
    try { frame.contentWindow.postMessage({ tabatha: FRAME.LAUNCH, token }, extOrigin); } catch {}
  });
  (document.body || document.documentElement).append(shade, frame);
  frame.focus();
  window.__tabathaOverlay = { frame, cleanup };
}

function removeOverlay() {
  if (window.__tabathaOverlay) window.__tabathaOverlay.cleanup();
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
async function openWelcome() {
  await loadLang(); // the page's language is Tabatha's
  const [cur] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  const tab = await chrome.tabs.create({ url: welcomeUrl(), active: true, ...(cur && cur.windowId !== undefined && !cur.incognito ? { windowId: cur.windowId, index: cur.index + 1 } : {}) });
  addOwnTabs([tab.id]).catch(() => {}); // Tabatha opened it, not the user (only this tab: nothing else is hushed)
  setTimeout(async () => { // still no answer: the flyout, on whatever page is in front now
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
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'open-switcher') trigger(1, tab);
  else if (command === 'open-switcher-reverse') trigger(-1, tab);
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

const fromContentScript = (s) => !!s.tab && Number.isInteger(s.tab.id) && !isOwnUrl(s.url);
const fromSwitcher = (s) => isOwnUrl(s.url, SWITCHER_PAGE);

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
  switch (msg.type) {
    case MSG.HOTKEY:
      // The only thing a page's content script may ask for.
      if (fromContentScript(sender)) trigger(msg.dir === -1 ? -1 : 1, sender.tab);
      return;
    case MSG.DOUBLE_TAP:
      // The switcher itself saw Alt+Q come again right after it opened (Chrome's shortcut was not what delivered the keys).
      if (fromSwitcher(sender) && Date.now() >= flipUntil) flip(Number.isInteger(msg.src) ? msg.src : undefined).catch(() => {});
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
      const r = { extra: opening ? Math.max(-20, Math.min(20, opening.extra)) : 0, close: !!(opening && opening.flipped) };
      opening = null;
      if (r.close) { respond(r); return; } // the first half of a double tap: not a real open
      const pressed = tapOpen ? tapOpen.t : 0;
      getLesson().then(async (v) => { // a Tabatha that really shows ends the page lesson (done, or left half way)
        if (!v) return respond(r);
        // During the lesson this may be the first half of a double tap that is still coming: wait out the double-tap time.
        const left = pressed ? LIMITS.DOUBLE_TAP_MS - (Date.now() - pressed) : 0;
        if (left > 0) await new Promise((res) => setTimeout(res, left + 30));
        if (flipAt >= pressed && pressed) return respond({ ...r, close: true }); // it was: the flip has moved the lesson on
        await endLesson(v);
        respond({ ...r, lesson: { step: v.stage === 'open' ? 'end' : 'tap', replay: v.replay } });
      }, () => respond(r));
      return true;
    }
    case MSG.WEB_SEARCH:
      if (!fromSwitcher(sender) || typeof msg.q !== 'string' || !msg.q.trim()) return;
      webSearch(msg.q.trim().slice(0, 2000), msg.tabId, msg.windowId).then(() => respond({ ok: true }), (e) => respond({ ok: false, error: String(e && e.message) }));
      return true;
    case MSG.TOUR_LESSON:
      if (!fromSwitcher(sender) || !Number.isInteger(msg.tabId)) return;
      startLesson(msg.tabId, msg.replay).then(respond, () => respond({ ok: false }));
      return true;
    case MSG.LESSON_CLOSE:
      if (fromContentScript(sender)) getLesson().then((v) => v && endLesson(v)).catch(() => {});
      return;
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
    case MSG.TRAILS:
      // The map's trails, read here: the switcher drawn over a page may get a storage of its own (partitioned by that page).
      if (!fromSwitcher(sender)) return;
      getTrails({ since: Number(msg.since) || 0, min: msg.min === 1 ? 1 : 2 }).then(async (trails) => {
        await contLoaded;
        const live = new Map([...trailAlias, ...trailCont].map(([tabId, tid]) => [tid, tabId])); // trail tabs going on in a tab under an older id
        for (const tr of trails) for (const tb of tr.tabs) if (live.has(tb.tid)) tb.tab = live.get(tb.tid);
        respond({ ok: true, trails });
      }, () => respond({ ok: false, trails: [] }));
      return true;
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
    case MSG.TRAIL_JUMP: // the switcher is about to send a tab to a trail's page (or open one): see trailJumps
      if (!fromSwitcher(sender) || typeof msg.tid !== 'string' || !Number.isInteger(msg.i) || typeof msg.url !== 'string') return;
      if (Number.isInteger(msg.tabId)) tidOf(msg.tabId).then((tid) => { if (tid === msg.tid) trailJumps.set(tid, { i: msg.i, u: msg.url, until: Date.now() + TRAIL_JUMP_MS }); respond({ ok: tid === msg.tid }); });
      else { trailJoin = { u: msg.url, from: { tid: msg.tid, i: msg.i }, until: Date.now() + TRAIL_JUMP_MS }; respond({ ok: true }); }
      return true;
    case MSG.TRAILS_FORGET:
      if (!fromSwitcher(sender) || !Array.isArray(msg.steps)) return;
      forgetSteps(msg.steps.slice(0, 5000)).then((n) => respond({ ok: true, n }), () => respond({ ok: false }));
      return true;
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
    case MSG.FLIP_TIP:
      if (!fromContentScript(sender)) return;
      if (msg.act === 'never') { setFlipTip({ never: true }).catch(() => {}); updatePrefs({ flipTip: false }).catch(() => {}); }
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
      return;
  }
});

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
