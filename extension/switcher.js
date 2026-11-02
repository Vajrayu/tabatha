// Tabatha switcher UI. Runs as an extension page, either in an iframe on
// top of the current web page (mode "overlay") or in a small popup window on
// pages extensions can't touch (mode "window").
//
// Data flow: load() reads tabs/windows/sessions + stored previews once ->
// derive() builds the visible, selectable `entries` from state + filters ->
// render() draws them. Every user action updates state and calls refresh().
//
// Security: in overlay mode this page is embedded in an untrusted web page.
// The page can't read our DOM or storage, but it CAN see and restyle the
// <iframe> element (e.g. make it invisible and trick you into clicking). So:
//   - nothing runs until the one-time launch token checks out. In a popup
//     window it's in our URL; in an overlay it arrives by postMessage from
//     the content script, so the page never sees it;
//   - mouse clicks only count while the overlay is fully visible and
//     unobstructed (IntersectionObserver v2); if the page hides or covers it,
//     action keys close it instead of acting on something you can't see;
//   - all page-provided text (titles, URLs) is rendered with textContent.

import { MSG, KEY, FRAME_MSG, LIMITS, EARLY_BIRD_UNTIL, COFFEE_URL, REVIEW_URL, feedbackUrl, HELP_URL, SHOW_COFFEE, SHOW_PRO, SPACES_ON, siteUrl } from './lib/constants.js';
import { ybit, icon as offerIcon } from './lib/ybit.js';
import { getNoCapture, getMru, getPreviews, forgetPreviewsOn, getClosedLog, getSlept, consumeLaunch, updateReview, getOnboard, updateOnboard, getCaptureNote, getStars, toggleStar, getView, updateView, setResume, takeResume, getPrefs, updatePrefs, updateNudge, getWnFrom, clearWnFrom, peekSwept, clearSwept, getWinNames, setWinName, markOwnOpen, getPromo, updatePromo, TOUR_STEPS } from './lib/store.js';
import { cycleVerdict, hiddenTooLong } from './lib/stale.js';
import { reviewPrompt, dayOf } from './lib/review.js';
import { t, tn, timeAgo, localizePage, loadLang, setLang, uiLang } from './lib/i18n.js';
import * as marks from './lib/bookmarks.js';
import { hasGroupsApi, syncGroups, getSavedGroups, removeSavedGroup, reopenGroup, updateSavedGroup, recordFor, GROUP_COLORS } from './lib/groups.js';
import { isOwnUrl, normalizeUrl, isWorthReopening, isCapturableUrl, cmpVersion, onSites, siteHost } from './lib/ext.js';
import { looksLikeAddress } from './lib/websearch.js';
import { pro, planInfo, limits, LIMITS_FREE } from './lib/plan.js';
import { picker as pickerOf } from './lib/picker.js';
import { getPrevSession, getClosedWins, removeClosedWins, snapshotState, missingWindows, openKeysOf, isBack, tabCount, winKey, getPastSessions } from './lib/session.js';
import { staleTabs } from './lib/filters.js';
import { proTag, proLink, priceTag, peekIcon, upgradeBtn, freeNote } from './lib/promo.js';
import { mentionAllowed, withMention, withPeek, peekDue, stepDue, withStepShown, withQuiet, isQuiet, dayKey } from './lib/promo-rules.js';
import { getWeek, hostOf as weekHost, stretchSeconds } from './lib/week.js';
import { searchPages, forgetPages, countPages, forgetPagesOn } from './lib/pagetext.js';
import { getTrails } from './lib/trails.js';
import { trailSections, openTabsOf, pagesOf } from './lib/trailview.js';
import { count as countUse, getUsage, setUsageOn, markAsked, USAGE_ASK_DAYS, USAGE_ASK_OPENS, USAGE_ASK_GAP_MS } from './lib/usage.js';
import { getSpaces, addSpace, renameSpace, removeSpace, spaceOf, SPACES_FREE } from './lib/spaces.js';
import { getKeptNames, keepName, keptNameOf } from './lib/winnames.js';
import { getTabStats, getSeen, clutter } from './lib/tabstats.js';
import { peek as peekSprite } from './lib/ybit.js';

let CTX = null; // set once the launch token has been verified (see boot)

const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'), bar: document.querySelector('.bar'), search: $('search'), count: $('count'),
  wins: $('wins'), tools: $('tools'), scroller: $('scroller'), newtab: $('newtab'),
  starFilter: $('star-filter'), starN: $('star-n'), filtersBtn: $('filters-btn'), filtersN: $('filters-n'), sort: $('sort'), sweepText: $('sweep-text'), closedH: $('closed-h'),
  openGrid: $('open-grid'), openEmpty: $('open-empty'),
  closedSection: $('closed-section'), closedGrid: $('closed-grid'),
  winHint: $('hint-win'), coffee: $('coffee'), pro: $('pro'),
  feedbackBtn: $('feedback-btn'), helpBtn: $('help-btn'), tourBtn: $('tour-btn'), groupsBtn: $('groups-btn'), sweepBtn: $('sweep-btn'),
  dupesBtn: $('dupes-btn'), dupesText: $('dupes-text'),
  sale: $('sale'), saleText: $('sale-text'), saleGo: $('sale-go'), saleX: $('sale-x'),
  alert: $('alert'), alertText: $('alert-text'), alertBtn: $('alert-btn'), alertLater: $('alert-later'),
  acts: $('acts'), actsN: $('acts-n'), actsBtns: $('acts-btns'), selAll: $('sel-all'), selNone: $('sel-none'),
  body: $('body'), panel: $('panel'), panelBtn: $('panel-btn'), panelClose: $('panel-close'),
  paneGroups: $('pane-groups'), paneMarks: $('pane-marks'), ptabGroupsN: $('ptab-groups-n'),
  toast: $('toast'), clip: $('clip'), modal: $('modal'), dialog: $('dialog'),
};
const GROUP_HEX = { grey: '#9aa0a6', blue: '#8ab4f8', red: '#f28b82', yellow: '#fdd663', green: '#81c995', pink: '#ff8bcb', purple: '#c58af9', cyan: '#78d9ec', orange: '#fcad70' };

// Mac keyboards: Option instead of Alt, and the "delete" key is Backspace.
const IS_MAC = /mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');

// -------------------------------------------------------------------- state
const state = {
  restoring: new Map(), // closed windows on their way back: winKey -> { done, total } (their rows show it)
  capLater: () => {}, // what Esc does while the capture card is open (the same as its "Later")
  tabs: [],        // chrome.tabs.Tab[], most recently used first
  previews: {},    // tabId -> { img, url, t }
  closed: [],      // every closed tab/window we know of, newest first: [{ id, kind: 'tab'|'window', url, title, ts, count, session, fields, preview }]
  closedWins: [],  // windows that closed (lib/session.js), newest first, without the ones mostly open again
  restoreBar: null, // the restore card's progress bar while windows come back
  windows: [],     // [{ id, label, count, activeTitle }]
  scope: 'all',    // 'all' or a windowId
  query: '',
  entries: [],     // derived: [{ kind: 'tab'|'closed', key, tab?, item?, preview }]
  openCount: 0,
  sel: 0,
  holding: true,   // Alt still held since the shortcut that opened us?
  cycled: false,   // Q pressed again while holding: releasing Alt then switches
  done: false,
  mouseReady: false,
  cardW: 320,      // current open-card width (px), set by render()
  slept: new Set(), // ids of tabs we saw Chrome discard in this browser session
  groupsOn: false, // is the optional tabGroups permission granted?
  groupInfo: new Map(), // live Chrome tab groups: id -> { title, color }
  saved: [],       // saved tab groups that are closed right now, newest first
  sections: [],    // derived: [{ key, group: {title,color}|null, entries }] for the open tabs
  mruOrder: [],    // derived: open entries in most-recently-used order (what Alt+Q cycles through)
  savedCount: 0,
  hostOk: true,   // does Tabatha have access to all sites (not withheld by Chrome's Site access setting)?
  armed: null,     // key of a saved group waiting for a second Delete / click on x
  qSeen: false,    // Alt+Q has been pressed in this switcher already (only the first, soon after it opened, can be a double tap)
  modal: null,     // 'tour' | 'ask' while a dialog is open
  sort: 'recent',  // 'recent' | 'newest' | 'oldest' | 'name' | 'time' (Pro) (Alt+Q always cycles by recent use)
  metrics: false,  // the metrics strip is on (25 Oct; remembered in view)
  trange: '7',     // time spent over today, '7' or '30' days (1.3.9; remembered in view)
  showClosed: true, // Settings: show "Recently closed" without a search (1.3.8; a search always reaches closed tabs)
  closedMore: 0,   // "Show more" under Recently closed: how many older entries are shown on top of the recent ones
  histOn: false,   // Pro: "Search my Chrome history too" (the optional history permission is granted)
  histHits: [],    // pages from Chrome's history that match the search (Pro, when histOn)
  ptOn: false,     // 1.3.9: search inside pages is on (prefs.pageText)
  ptHits: [],      // pages not open whose text matches the search (like histHits)
  ptOpen: new Set(), // normalized URLs of open tabs whose text matches (they join the open results, after title matches)
  snips: new Map(),  // normalized URL -> [before, match, after] around the match, shown on the card
  ptCounted: false, // this open's page search was counted toward Free's daily searches
  ptLimited: false, // Free has used today's page searches
  spaces: [],      // 1.3.9: workspaces (lib/spaces.js)
  mode: 'tabs',    // 1.3.9: what the cards show: 'tabs' or 'trails' (lib/trailview.js); Tabs on every open
  trailSort: 'recent', // the Trails view's order: recent, longest (most pages), open (most tabs still open), name
  trailShow: 'all',    // which trails: all, open (a tab still open), closed (every tab closed)
  closedFold: false,   // "Recently closed" folded to its header (view.closedFold); closedFolded: folded this draw
  moved: false,        // the user has moved the selection since this open (until then a redraw doesn't scroll to it)
  trails: null,    // the trails loaded for the Trails view (null: not yet)
  trailThumbs: {}, // normalized url → preview, for trail pages no tab shows now
  trailRange: '7', // the Trails view's range: 'today', '7' or '30' days (remembered)
  usageOn: false,  // 1.3.9: the user shares usage counts (lib/usage.js)
  boot: 0,         // this browser session (bootAt): a workspace follows window wid of session b
  histRecent: null, // "Show more" past the closed-tab log: recent pages from Chrome's history (Pro, when histOn), read on demand
  stats: null,     // tab counts per day and the record (lib/tabstats.js), Pro's metrics
  seen: {},        // when Tabatha first saw each open page ("oldest open tab")
  week: {},        // "Your week" (lib/week.js): { 'YYYY-MM-DD': { o, c, s: { host: seconds } } }
  hostSecs: new Map(), // host -> seconds on it in the last 7 days (the Time spent sort, Pro)
  group: 'groups', // sections: 'groups' (Chrome tab groups) | 'site' | 'recent' (last used) | 'none'
  starOnly: false, // the Starred filter is on
  stale: false,    // "Not used in 7+ days" is on (free)
  pf: null,        // Pro's Site / Last used / Window filters (when Pro is on)
  proOn: false,    // this Chrome has Pro and the Pro code is in this build
  memAsk: false,   // Free: the closed-tab memory line has been asked about in this open (it is shown once a day)
  memShown: false, // ...and may be shown (kept for the rest of this open, so it doesn't vanish as the search goes on)
  stars: {},       // normalized URL -> { u, ti, t } starred pages
  collapsed: new Set(), // section keys the user collapsed (kept between opens)
  peek: new Set(),      // collapsed sections opened for this visit only (Alt+Q landed on a tab inside)
  capturing: null,      // tab id whose preview is being captured from its card
  starPreviews: {},     // normalized URL -> preview, for starred pages that aren't open
  matchCount: 0,        // open tabs that match the filters, collapsed or not
  picked: new Set(),    // tab ids ticked for a quick action (close, copy, bookmark, move...)
  lastPick: null,       // the last card ticked, for Shift+click ranges
  panel: false,         // the right panel (saved groups, bookmarks) is open
  ptab: 'groups',       // 'groups' | 'marks'
  folder: '',           // last bookmark folder used (id)
  marksOn: false,       // is the optional bookmarks permission granted?
  tree: null,           // bookmark folders and bookmarks (lib/bookmarks.js), when marksOn
  editing: null,        // bookmark id being edited in the panel
  openFolders: new Set(['1']), // bookmark folder ids expanded in the panel (the bookmarks bar starts open)
  newFolder: null,      // id of a folder just made with "New folder": Cancel removes it again
  nocap: new Set(),     // pages Chrome refused to screenshot: no "Capture preview" there
  toSleep: new Set(),   // tab ids to unload when the switcher closes
  dupesView: false,     // showing only the duplicate copies, before closing them
  gorder: [],           // order of saved groups in the panel (ids), as the user dragged them
  matches: [],          // derived: the open tabs the filters let through
};

// ---------------------------------------------------------------- icons
const ICON = {
  moon: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13.5 10.2A5.8 5.8 0 0 1 5.8 2.5a5.8 5.8 0 1 0 7.7 7.7Z" fill="currentColor"/></svg>',
  history: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.8h2.8M8 5v3.2l2.2 1.4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  speaker: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.3 3.8a6 6 0 0 1 0 8.4" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  camera: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 5.5h2.2l1.2-1.8h4.2l1.2 1.8h2.2v7h-11z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><circle cx="8" cy="8.8" r="2" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  window: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M2 6h12" stroke="currentColor" stroke-width="1.3"/></svg>',
  star: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" fill="var(--star-fill, none)"/></svg>',
  chevron: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  windows: '<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.3" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5.5 4V2.8a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v6.4a1 1 0 0 1-1 1h-3" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  restore: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 2.8 2.6 6.2 6 9.6M3 6.2h6.3a3.9 3.9 0 0 1 0 7.8H6.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  more: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="3.5" cy="8" r="1.4" fill="currentColor"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="12.5" cy="8" r="1.4" fill="currentColor"/></svg>',
  grip: '<svg viewBox="0 0 16 16" width="10" height="14" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="4" r="1.2"/><circle cx="11" cy="4" r="1.2"/><circle cx="5" cy="8" r="1.2"/><circle cx="11" cy="8" r="1.2"/><circle cx="5" cy="12" r="1.2"/><circle cx="11" cy="12" r="1.2"/></g></svg>',
  check: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  link: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.8.8M9.2 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.8-.8" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>',
  md: '<svg viewBox="0 0 16 16" width="15" height="13" aria-hidden="true"><rect x="1" y="3.5" width="14" height="9" rx="1.5" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M3.5 10V6l1.8 2 1.8-2v4M10.5 6v4M9 8.5l1.5 1.5L12 8.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
  bookmark: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M4 2.5h8v11l-4-3-4 3z" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linejoin="round"/></svg>',
  group: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10" rx="2" stroke="currentColor" stroke-width="1.3" fill="none" stroke-dasharray="2.5 1.6"/><rect x="4" y="6" width="8" height="4" rx="1" fill="currentColor"/></svg>',
  clock: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 4.6V8l2.4 1.6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  pin: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M6 2.5h4l-.6 4 2.6 2.5H4l2.6-2.5zM8 9v4.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  muted: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor"/><path d="M10.5 6l4 4M14.5 6l-4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  folder: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.3l1.5 1.5h6.2a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  edit: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  out: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  crown: '<svg viewBox="0 0 12 12" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><g fill="#1B2A4A"><rect x="5" y="0" width="2" height="2"/><rect x="4" y="2" width="4" height="2"/><rect x="0" y="4" width="12" height="2"/><rect x="2" y="6" width="8" height="2"/><rect x="2" y="8" width="3" height="2"/><rect x="7" y="8" width="3" height="2"/><rect x="1" y="10" width="2" height="2"/><rect x="9" y="10" width="2" height="2"/></g></svg>',
};

// ---------------------------------------------------------------- helpers
const urlOf = (tab) => (tab && (tab.url || tab.pendingUrl)) || '';
const favicon = (url) => chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32';
function hostOf(url) {
  try { const u = new URL(url); return u.host || u.protocol.replace(':', ''); } catch { return ''; }
}
function h(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

// ------------------------------------------------------------------- data
async function load() {
  const [allTabs, mru, slept] = await Promise.all([
    chrome.tabs.query({ windowType: 'normal' }),
    getMru(),
    getSlept().catch(() => []),
  ]);
  state.slept = new Set(slept);
  const plan = await planInfo().catch(() => ({ pro: false, email: '' }));
  state.proOn = !!pro && plan.pro;
  state.email = plan.email;
  if (state.proOn && !state.pf) state.pf = pro.filters.empty();
  state.histOn = state.proOn && await chrome.permissions.contains({ permissions: ['history'] }).catch(() => false);
  state.nocap = await getNoCapture().catch(() => new Set());
  const [stars, view, prefs0] = await Promise.all([getStars().catch(() => ({})), getView().catch(() => null), getPrefs().catch(() => null)]);
  state.stars = stars;
  if (prefs0) { state.showClosed = prefs0.showClosed; state.ptOn = prefs0.pageText; state.noPreview = prefs0.noPreview || []; }
  state.usageOn = (await getUsage().catch(() => ({ on: false }))).on === true;
  if (view) {
    state.sort = view.sort;
    state.metrics = view.metrics;
    state.trange = view.trange;
    state.ptExact = view.ptExact;
    state.trailRange = view.trailRange;
    state.trailSort = view.trailSort;
    state.trailShow = view.trailShow;
    state.closedFold = view.closedFold;
    state.group = view.group;
    state.collapsed = new Set(view.collapsed);
    state.folder = view.folder;
    state.gorder = view.gorder;
    state.ptab = view.ptab;
    // The panel opens by itself on wide screens until the user has chosen (closing it is remembered).
    state.panel = view.panel === null ? window.innerWidth >= 1280 : view.panel;
  }
  const tabs = allTabs.filter((t) => !isOwnUrl(urlOf(t)));

  const rank = new Map(mru.map((id, i) => [id, i]));
  const r = (t) => (t.id === CTX.srcTab ? -1 : rank.has(t.id) ? rank.get(t.id) : Infinity);
  const inSrc = (t) => (t.windowId === CTX.srcWin ? 0 : 1);
  tabs.sort((a, b) => r(a) - r(b) || inSrc(a) - inSrc(b) || a.windowId - b.windowId || a.index - b.index);
  state.tabs = tabs;

  // "Your week": the metrics strip (Pro) and the Time spent sort read it; nothing is counted here, only read.
  if (state.proOn) {
    [state.stats, state.seen] = await Promise.all([getTabStats().catch(() => null), getSeen().catch(() => ({}))]);
    state.week = await getWeek().catch(() => ({}));
    state.weekCur = (await chrome.storage.session.get(KEY.WEEK_CUR).catch(() => ({})))[KEY.WEEK_CUR] || null;
    sumHostSecs();
  }
  // Previews are stored by URL; hand each tab the one for its current URL.
  const byUrl = await getPreviews(tabs.map(urlOf));
  state.previews = {};
  for (const t of tabs) {
    const p = byUrl[normalizeUrl(urlOf(t))];
    if (p) state.previews[t.id] = p;
  }

  // Windows in "most recently used" order, the current one first. Numbers
  // follow the order the windows were opened in, so "Window 2" stays
  // "Window 2" however you move between them.
  const names = await getWinNames().catch(() => ({})); // names you gave windows (until Chrome quits)
  state.spaces = SPACES_ON ? await getSpaces().catch(() => []) : [];
  state.keptNames = await getKeptNames().catch(() => []); // Pro: names written down, for the closed windows' names
  state.boot = (await chrome.storage.session.get(KEY.BOOT_AT).catch(() => ({})))[KEY.BOOT_AT] || 0;
  const order = [CTX.srcWin];
  for (const t of tabs) if (!order.includes(t.windowId)) order.push(t.windowId);
  const byAge = order.filter((id) => id !== CTX.srcWin).sort((a, b) => a - b);
  state.windows = order
    .map((id) => {
      const wt = tabs.filter((t) => t.windowId === id);
      const active = wt.find((t) => t.active) || wt[0];
      const space = spaceOf(state.spaces, id, state.boot);
      return {
        id,
        space,
        label: names[id] || (space ? space.name : id === CTX.srcWin ? t('thisWindow') : t('windowN', byAge.indexOf(id) + 2)),
        named: !!names[id],
        count: wt.length,
        activeTitle: active ? active.title || '' : '',
        activeId: active ? active.id : null,
        activeUrl: active ? urlOf(active) : '',
      };
    })
    .filter((w) => w.count > 0);

  await loadGroups();
  await loadClosed();
  await loadClosedWins();
  await loadStarPreviews();
  await loadMarks();
}

// Windows that closed (the left list's "Closed windows"), newest first. One that is mostly open again is left out.
async function loadClosedWins() {
  const open = openKeysOf(state.tabs);
  const days = (await limits().catch(() => ({ closedDays: 7 }))).closedDays;
  const spaceKeys = new Set(state.spaces.map(winKey)); // a workspace's window is under Workspaces, not Closed windows
  state.closedWins = (await getClosedWins(days).catch(() => [])).filter((w) => !isBack(w, open) && !spaceKeys.has(winKey(w)));
}

// Previews of starred pages that no tab has open (shown under the Starred filter).
async function loadStarPreviews() {
  const open = new Set(state.tabs.map((t) => normalizeUrl(urlOf(t))));
  const urls = Object.entries(state.stars).filter(([k]) => !open.has(k)).map(([, st]) => st.u).slice(0, LIMITS.CLOSED_PREVIEW_LOOKUP);
  state.starPreviews = await getPreviews(urls).catch(() => ({}));
}

// Tab groups need the optional tabGroups permission (granted from the footer link or the tour).
async function loadGroups() {
  state.groupsOn = hasGroupsApi();
  state.groupInfo = new Map();
  state.saved = [];
  if (!state.groupsOn) return;
  try {
    await Promise.race([syncGroups(), new Promise((r) => setTimeout(r, 400))]); // make the saved copies current
    const [live, saved] = await Promise.all([chrome.tabGroups.query({}), getSavedGroups()]);
    live.forEach((g) => state.groupInfo.set(g.id, { id: g.id, title: g.title || '', color: g.color, windowId: g.windowId, collapsed: g.collapsed }));
    state.saved = saved.filter((g) => !g.open).sort((a, b) => b.t - a.t);
  } catch {}
}

// "Recently closed" merges Chrome's list (only the last 25, restores a tab with
// its history) with our own 7-day log (survives Chrome's cap and restarts).
const hashOf = (str) => { let x = 5381; for (let i = 0; i < str.length; i++) x = ((x << 5) + x + str.charCodeAt(i)) | 0; return (x >>> 0).toString(36); };

async function loadClosed() {
  let sessions = [];
  try { sessions = await chrome.sessions.getRecentlyClosed({ maxResults: 25 }); } catch {}
  const log = await getClosedLog(await limits().catch(() => undefined)).catch(() => []);
  const now = Date.now();
  const stamp = (s) => (s.lastModified > 0 ? s.lastModified * 1000 : 0); // 0 = Chrome gave no time (e.g. some closed windows)
  const rank = (c) => c.ts || now;                                         // ...which we treat as "just now" for sorting

  const inSaved = new Set(); // pages of a closed tab group: they are shown (as one card) under "Saved tab groups"
  state.saved.forEach((g) => g.tabs.forEach((t) => inSaved.add(normalizeUrl(t.u))));
  const items = [];
  const covered = new Set(); // pages inside a closed window that Chrome still lists as one "Window" card
  for (const s of sessions) {
    if (s.tab) {
      const url = urlOf(s.tab);
      if (!isWorthReopening(url) || inSaved.has(normalizeUrl(url))) continue;
      items.push({ id: 's' + s.tab.sessionId, kind: 'tab', url, title: s.tab.title || '', ts: stamp(s), count: 1, session: s, fields: [[s.tab.title, url]] });
    } else if (s.window && s.window.tabs && s.window.tabs.length) {
      const tabs = s.window.tabs;
      tabs.forEach((t) => covered.add(normalizeUrl(urlOf(t))));
      items.push({
        id: 's' + s.window.sessionId, kind: 'window', url: urlOf(tabs[0]), title: t('closedWindow', tn('tabs', tabs.length)),
        ts: stamp(s), count: tabs.length, session: s, fields: tabs.map((t) => [t.title, urlOf(t)]),
      });
    }
  }
  const open = new Set(state.tabs.map((t) => normalizeUrl(urlOf(t))));
  for (const e of log) {
    const key = normalizeUrl(e.url);
    // Already open again, or part of a closed window shown as one card: skip.
    if (!isWorthReopening(e.url) || covered.has(key) || open.has(key) || inSaved.has(key)) continue;
    items.push({ id: 'l' + e.closedAt + hashOf(e.url), kind: 'tab', url: e.url, title: e.title, ts: e.closedAt, count: 1, session: null, fields: [[e.title, e.url]] });
  }

  // One entry per page: the most recent wins; within 5 s it's the same closing, so keep Chrome's (restores history).
  const best = new Map();
  for (const it of items) {
    if (it.kind === 'window') continue;
    const k = normalizeUrl(it.url) || it.url;
    const cur = best.get(k);
    const d = cur ? rank(it) - rank(cur) : 1;
    if (!cur || d > 5000 || (d >= -5000 && it.session)) best.set(k, it);
  }
  const merged = [...items.filter((it) => it.kind === 'window'), ...best.values()].sort((a, b) => rank(b) - rank(a));

  const previews = await getPreviews(merged.slice(0, LIMITS.CLOSED_PREVIEW_LOOKUP).map((it) => it.url));
  for (const it of merged) it.preview = previews[normalizeUrl(it.url)] || null;
  state.closed = merged;
}

// What the "Recently closed" section shows. Normally the last few hours, a few
// entries, few whole windows; while searching, anything from the last 7 days.
function closedFor(q) {
  if (q) return [...state.closed.filter((c) => c.fields.some(([title, url]) => matches(q, title, url))).slice(0, LIMITS.RECENTLY_CLOSED_SEARCH), ...state.histHits, ...state.ptHits];
  const cutoff = Date.now() - LIMITS.RECENTLY_CLOSED_MAX_AGE_S * 1000;
  let windows = 0;
  const recent = state.closed
    .filter((c) => !c.ts || c.ts >= cutoff)
    .filter((c) => c.kind !== 'window' || ++windows <= LIMITS.RECENTLY_CLOSED_WINDOWS)
    .slice(0, LIMITS.RECENTLY_CLOSED);
  if (!state.closedMore) return recent;
  // "Show more": the recent ones, then older ones a few at a time, as far back as the plan keeps (7 days Free, 90 Pro);
  // then, for Pro with "Search my Chrome history too", pages from Chrome's history (state.histRecent).
  const seen = new Set(recent.map((c) => c.id));
  return [...recent, ...state.closed.filter((c) => !seen.has(c.id)), ...(state.histRecent || [])].slice(0, recent.length + state.closedMore);
}
const histMore = () => state.proOn && state.histOn && !!chrome.history;
// How many entries "Show more" can still add (none while searching or under the Starred filter). With history and not
// fetched yet: at least one more step (it is fetched on the click).
function closedLeft() {
  if (state.query.trim() || state.starOnly) return 0;
  const have = state.closed.length + (state.histRecent ? state.histRecent.length : 0);
  const left = Math.max(0, have - closedFor('').length);
  return left || (histMore() && !state.histRecent ? LIMITS.CLOSED_MORE_STEP : 0);
}
// Pages from Chrome's history (90 days, newest first) that are neither open nor already in the closed list.
async function loadHistRecent() {
  const found = await chrome.history.search({ text: '', startTime: Date.now() - 90 * 86400e3, maxResults: 500 }).catch(() => []);
  const have = new Set([...state.tabs.map((x) => normalizeUrl(urlOf(x))), ...state.closed.map((c) => normalizeUrl(c.url))]);
  const out = [];
  for (const v of found) {
    const k = normalizeUrl(v.url);
    if (!k || have.has(k) || !/^https?:/.test(v.url) || !isWorthReopening(v.url)) continue;
    have.add(k);
    out.push({ id: 'h' + v.id, kind: 'tab', url: v.url, title: v.title || hostOf(v.url), ts: v.lastVisitTime || 0, count: 1, session: null, fields: [[v.title, v.url]], preview: null, hist: true });
  }
  state.histRecent = out;
}

// Pro, "Search my Chrome history too": while the user types, pages from Chrome's history (90 days) that match and are
// neither open nor already in the closed list come after the closed ones. Read when asked, kept in this page only.
let histTimer = null;
function findInHistory() {
  clearTimeout(histTimer);
  const q = state.query.trim();
  if (!state.proOn || !state.histOn || q.length < 2 || !chrome.history) { if (state.histHits.length) { state.histHits = []; } return; }
  histTimer = setTimeout(async () => {
    const found = await chrome.history.search({ text: q, startTime: Date.now() - 90 * 86400e3, maxResults: 60 }).catch(() => []);
    if (state.done || state.query.trim() !== q) return;
    const have = new Set([...state.tabs.map((x) => normalizeUrl(urlOf(x))), ...state.closed.map((c) => normalizeUrl(c.url))]);
    const out = [];
    for (const v of found) {
      const k = normalizeUrl(v.url);
      if (!k || have.has(k) || !isWorthReopening(v.url) || !/^https?:/.test(v.url)) continue;
      have.add(k);
      out.push({ id: 'h' + v.id, kind: 'tab', url: v.url, title: v.title || hostOf(v.url), ts: v.lastVisitTime || 0, count: 1, session: null, fields: [[v.title, v.url]], preview: null, hist: true });
      if (out.length >= 16) break;
    }
    state.histHits = out;
    refresh({ keepKey: state.entries[state.sel] ? state.entries[state.sel].key : '-', follow: false });
  }, 200);
}

// Search inside pages (1.3.9; lib/pagetext.js). On (prefs.pageText) and three letters or more: the saved text of pages is
// searched as the user types. Open tabs found only by their text join the open results (after the title matches);
// pages not open come after the closed ones; each card shows the words around the match. Free: PAGE_SEARCHES a day, a day's
// search counted once per open, the first time it finds a page by its text; Pro: no limit.
let pageTimer = null;
function clearPageHits() { state.ptHits = []; state.ptOpen = new Set(); state.snips = new Map(); state.ptFound = null; }
function findInPages() {
  clearTimeout(pageTimer);
  const q = state.query.trim();
  if (!state.ptOn || q.length < 3 || state.mode === 'trails') return drawPageLine();
  drawPageLine();
  pageTimer = setTimeout(async () => {
    const lim = await limits().catch(() => LIMITS_FREE);
    if (!state.ptCounted) {
      const u = await getPageDay().catch(() => ({ n: 0 }));
      state.ptLimited = u.n >= lim.pageSearches;
    }
    state.ptLeft = Math.max(0, lim.pageSearches - ((await getPageDay().catch(() => ({ n: 0 }))).n || 0));
    if (state.ptLimited) return drawPageLine();
    // Free: a search inside pages is one of today's few, so it waits for a click ("Search inside pages · N left today"),
    // offered on every search. Once clicked, the rest of this open searches inside pages by itself.
    if (!state.proOn && !state.ptCounted && !state.ptGo) return drawPageLine();
    // "Searching inside pages…" shows for at least PT_BUSY_MS, even when the answer is instant: it says work was done.
    const started = Date.now();
    state.ptBusy = true;
    drawPageLine();
    const found = await askWorker({ type: MSG.PAGES, q, exact: state.ptExact }, 'found', () => searchPages(q, { exact: state.ptExact }));
    const wait = PT_BUSY_MS - (Date.now() - started);
    if (wait > 0) await new Promise((res) => setTimeout(res, wait));
    state.ptBusy = false;
    if (state.done || state.query.trim() !== q) return;
    const openKeys = new Set(state.tabs.map((x) => normalizeUrl(urlOf(x))));
    const titled = (k) => state.tabs.some((x) => normalizeUrl(urlOf(x)) === k && matches(q.toLowerCase(), x.title, urlOf(x)));
    const closedKeys = new Set(state.closed.filter((c) => c.fields.some(([ti, u]) => matches(q.toLowerCase(), ti, u))).map((c) => normalizeUrl(c.url)));
    clearPageHits();
    for (const p of found) {
      state.snips.set(p.k, p.snip);
      if (openKeys.has(p.k)) { if (!titled(p.k)) state.ptOpen.add(p.k); continue; }
      if (closedKeys.has(p.k) || !isWorthReopening(p.u)) continue;
      state.ptHits.push({ id: 'p' + hashOf(p.k), kind: 'tab', url: p.u, title: p.ti || hostOf(p.u), ts: p.t, count: 1, session: null, fields: [[p.ti, p.u]], preview: null, page: true });
      if (state.ptHits.length >= 24) break;
    }
    if (!state.ptCounted && (state.ptOpen.size || state.ptHits.length || state.ptGo)) { state.ptCounted = true; state.ptLeft = Math.max(0, (state.ptLeft ?? 1) - 1); bumpPageDay().catch(() => {}); useCount('page_searches'); }
    state.ptNone = !found.length;
    state.ptFound = found.length;
    if (state.ptUnread == null) state.ptUnread = (await chrome.runtime.sendMessage({ type: MSG.PAGES_UNREAD }).catch(() => null) || {}).n || 0;
    if (state.done || state.query.trim() !== q) return;
    refresh({ keepKey: state.entries[state.sel] ? state.entries[state.sel].key : '-', follow: false });
    drawPageLine();
  }, 220);
}
const PT_BUSY_MS = 650;
const PAGE_DAY = 'ptday'; // storage.local { day, n }: Free's page searches today
async function getPageDay() {
  const v = (await chrome.storage.local.get(PAGE_DAY))[PAGE_DAY];
  return v && v.day === dayOf() ? v : { day: dayOf(), n: 0 };
}
async function bumpPageDay() { const v = await getPageDay(); await chrome.storage.local.set({ [PAGE_DAY]: { day: v.day, n: v.n + 1 } }); }
// The bar over the results while searching (three letters or more): it belongs to the search, not to the closed tabs.
// Off → what it does + "Turn on search inside pages". Free → a "Search inside pages" button, today's searches left and
// "Get unlimited with Pro"; Pro → searched as you type. While it looks: "Finding it in your pages…" over skeleton cards.
// After: how many pages, and how many open tabs haven't been read yet ("Read them and search"). "Match case" sits in the
// search box (off: case, accents and punctuation don't matter).
function drawPageLine() {
  const q = state.mode === 'trails' ? '' : state.query.trim(); // (the Trails view searches its own pages)
  if (!el.ptBar) { el.ptBar = h('div', 'ptbar'); el.ptBar.hidden = true; $('metrics').after(el.ptBar); }
  const bar = el.ptBar;
  const mc = $('match-case');
  mc.hidden = !(state.ptOn && q.length >= 3);
  mc.setAttribute('aria-checked', String(!!state.ptExact));
  if (q.length < 3) { bar.hidden = true; bar.dataset.kind = ''; return; }
  const used = state.ptOn && state.ptLimited && !state.ptCounted;
  const offer = state.ptOn && !state.proOn && !used && !state.ptCounted && !state.ptGo;
  const busy = state.ptBusy || state.ptReading;
  const kind = !state.ptOn ? 'off' : used ? 'used' : offer ? 'offer:' + state.ptLeft : busy ? 'busy:' + !!state.ptReading : 'on:' + (state.ptFound ?? '-') + ':' + state.ptLeft + ':' + (state.ptUnread || 0);
  bar.hidden = false;
  if (bar.dataset.kind === kind) return;
  bar.dataset.kind = kind;
  bar.classList.toggle('busy', busy && !used && !offer && state.ptOn);
  const icon = h('span', 'pticon');
  icon.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2.5" y="1.5" width="9" height="12" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.5 4.5h5M4.5 7h5M4.5 9.5h3" stroke="currentColor" stroke-width="1.3"/><circle cx="11.5" cy="11.5" r="2.6" fill="#D2FF3C" stroke="currentColor" stroke-width="1.5"/><path d="M13.4 13.4l1.8 1.8" stroke="currentColor" stroke-width="1.6"/></svg>';
  const pro = () => [h('span', 'grow'), proTag(), proLink(t('ptUnlimited'), () => goPro('page-search'))];
  const go = (label, fn) => { const b = h('button', 'pixbtn small', label); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn(); }); return b; };
  const msg = (...x) => { const m = h('span', 'ptmsg'); m.append(...x); return m; };
  if (!state.ptOn) {
    bar.replaceChildren(icon, msg(t('ptBarOff')), go(t('ptTurnOnBtn'), async () => { await turnPagesOn(); state.ptGo = true; findInPages(); el.search.focus({ preventScroll: true }); }));
  } else if (used) {
    bar.replaceChildren(icon, msg(t('ptUsedLine', LIMITS_FREE.pageSearches)), ...pro());
  } else if (offer) {
    bar.replaceChildren(icon, go(t('ptGoBtn'), () => { state.ptGo = true; findInPages(); el.search.focus({ preventScroll: true }); }),
      h('span', 'ptleft', tn('ptLeft', state.ptLeft ?? LIMITS_FREE.pageSearches)), ...pro());
  } else if (busy) {
    const skel = h('div', 'ptskel');
    skel.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) { const c = h('span', 'sk'); c.append(h('i', 'skimg'), h('i', 'skline'), h('i', 'skline short')); skel.append(c); }
    const m = msg(h('b', '', state.ptReading ? t('ptReading') : t('ptFinding')));
    m.setAttribute('role', 'status');
    bar.replaceChildren(icon, m, h('i', 'ptspin'), skel);
  } else {
    const n = state.ptFound;
    const q = el.search.value.trim();
    const parts = [icon, n === 0 ? msg(t('ptNotFound', q.length > 40 ? q.slice(0, 40) + '…' : q)) : msg(h('b', '', t('ptBarIn')), ' ', n == null ? '…' : tn('ptFoundN', n))];
    if (state.ptUnread) parts.push(h('span', 'ptsep', '·'), msg(tn('ptUnread', state.ptUnread)), go(t('ptReadBtn'), readUnreadNow));
    if (!state.proOn) parts.push(...pro().slice(0, 1), h('span', 'ptleft', tn('ptLeft', state.ptLeft ?? 0)), ...pro().slice(1));
    bar.replaceChildren(...parts);
  }
}
// "Read them and search": the worker reads the open tabs that have no text yet (in the background, nothing is shown),
// then the search runs again.
async function readUnreadNow() {
  state.ptReading = true;
  drawPageLine();
  const started = Date.now();
  await chrome.runtime.sendMessage({ type: MSG.PAGES_READ }).catch(() => null);
  const wait = PT_BUSY_MS - (Date.now() - started);
  if (wait > 0) await new Promise((res) => setTimeout(res, wait));
  state.ptReading = false;
  state.ptUnread = 0;
  if (!state.done) findInPages();
}
$('match-case').addEventListener('click', (e) => {
  e.preventDefault(); e.stopPropagation();
  if (!pointerAllowed()) return;
  state.ptExact = !state.ptExact;
  updateView({ ptExact: state.ptExact }).catch(() => {});
  drawPageLine();
  findInPages();
  el.search.focus({ preventScroll: true });
});
// The walkthrough's "Turn it on" (the step stays, the button becomes a done line).
function pagesSwitch() {
  const box = h('div', 'row');
  const b = button(t('walkPagesBtn'), 'primary', async () => { await turnPagesOn(); box.replaceChildren(h('p', 'note', '✓ ' + t('walkPagesDone'))); });
  box.append(b);
  return box;
}
async function turnPagesOn() {
  await updatePrefs({ pageText: true }).catch(() => {});
  state.ptOn = true;
  if (el.ptBar) el.ptBar.dataset.kind = '';
  toast(t('ptOnToast'));
}

// ------------------------------------------------------------ derive/filter
function matches(q, ...fields) {
  return fields.some((f) => (f || '').toLowerCase().includes(q));
}

const isStarred = (url) => !!state.stars[normalizeUrl(url)];
const siteOf = (url) => hostOf(url).replace(/^www\./, '');
const byTitle = (a, b) => (a.tab.title || siteOf(urlOf(a.tab))).localeCompare(b.tab.title || siteOf(urlOf(b.tab)), undefined, { sensitivity: 'base', numeric: true });
// Tab ids grow as tabs are opened, so they stand in for "when was this opened" (Chrome gives no
// creation time). Tabs restored after a restart count as opened in the order Chrome restored them.
// Time spent per site (1.3.9): every tab on a site adds to that site's one total, over the chosen range (today, 7 or 30 days),
// with the stretch being timed right now added in (it is only written down when the user moves on).
const RANGE_DAYS = { today: 1, 7: 7, 30: 30 };
function sumHostSecs(now = Date.now()) {
  state.hostSecs = new Map();
  const since = dayKey(now - (RANGE_DAYS[state.trange] - 1) * 86400e3);
  for (const [d, v] of Object.entries(state.week || {})) if (d >= since) for (const [host, n] of Object.entries(v.s || {})) state.hostSecs.set(host, (state.hostSecs.get(host) || 0) + n);
  const cur = state.weekCur;
  if (cur && cur.host) state.hostSecs.set(cur.host, (state.hostSecs.get(cur.host) || 0) + stretchSeconds(cur.since, now));
  // How many days that covers (counting began with 1.3.7: a week that started three days ago is three days).
  const first = Object.keys(state.week || {}).sort()[0];
  state.rangeDays = first && first > since ? Math.max(1, Math.round((Date.parse(dayKey(now)) - Date.parse(first)) / 86400e3) + 1) : RANGE_DAYS[state.trange];
}
const rangeIn = () => t(state.trange === 'today' ? 'rangeInToday' : state.trange === '30' ? 'rangeIn30' : 'rangeIn7');
const secsOf = (tab) => state.hostSecs.get(weekHost(urlOf(tab))) || 0;
const SORTERS = {
  time: (a, b) => secsOf(b.tab) - secsOf(a.tab), // (stable: equal times keep their recent-use order)
  newest: (a, b) => b.tab.id - a.tab.id,
  oldest: (a, b) => a.tab.id - b.tab.id,
  name: byTitle,
};
// "Last used" sections, from Chrome's lastAccessed time (newest first). Tabs Chrome gives no time for go under "Older".
const RECENT = [['h', 3600e3, 'recentHour'], ['d', null, 'recentToday'], ['w', 7 * 86400e3, 'recentWeek'], ['o', Infinity, 'recentOlder']];
function recentBucket(tab, now = Date.now()) {
  const at = Number.isFinite(tab.lastAccessed) ? tab.lastAccessed : 0;
  if (!at) return RECENT[3];
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (now - at < RECENT[0][1]) return RECENT[0];
  if (at >= midnight) return RECENT[1];
  if (now - at < RECENT[2][1]) return RECENT[2];
  return RECENT[3];
}

// The sections the open tabs are shown in. Each has a stable `key` (what collapsing remembers).
function sectionsFor(open, noPins = false) {
  const secs = new Map();
  const add = (key, info, e) => {
    if (!secs.has(key)) secs.set(key, { key, ...info, entries: [] });
    e.sec = key;
    secs.get(key).entries.push(e);
  };
  if (state.dupesView) { // one section per page that is open more than once, the copy that stays first
    const close = new Set(duplicates().map((x) => x.id));
    for (const e of open) add('d:' + normalizeUrl(urlOf(e.tab)), { title: e.tab.title || siteOf(urlOf(e.tab)), site: urlOf(e.tab) }, e);
    const out = [...secs.values()];
    out.forEach((x) => x.entries.sort((a, b) => close.has(a.tab.id) - close.has(b.tab.id)));
    return out;
  }
  // Pinned tabs come first in every grouping (1.3.7): a "Pinned" section, or simply first when there is no grouping.
  const pins = noPins ? [] : open.filter((e) => e.tab.pinned);
  if (pins.length) {
    if (state.group === 'none') open = [...pins, ...open.filter((e) => !e.tab.pinned)];
    else {
      for (const e of pins) add('p', { title: t('pinned'), pin: true }, e);
      const rest = sectionsFor(open.filter((e) => !e.tab.pinned), true);
      return [secs.get('p'), ...rest];
    }
  }
  if (state.group === 'none') { for (const e of open) add('u', { title: t('ungrouped') }, e); return [...secs.values()]; }
  if (state.group === 'recent') { // "Last used": last hour, earlier today, this week, older (in that order, only the ones with tabs)
    const now = Date.now();
    for (const e of open) { const [k, , label] = recentBucket(e.tab, now); add('r:' + k, { title: t(label) }, e); }
    return RECENT.map(([k]) => secs.get('r:' + k)).filter(Boolean);
  }
  if (state.group === 'site') {
    // "Site": one section per site with two or more tabs (biggest first), the rest under "Other sites".
    const n = new Map();
    for (const e of open) { const s = siteOf(urlOf(e.tab)) || 'other'; n.set(s, (n.get(s) || 0) + 1); }
    for (const e of open) {
      const s = siteOf(urlOf(e.tab)) || 'other';
      if (n.get(s) > 1) add('s:' + s, { title: s, site: urlOf(e.tab) }, e);
      else add('s:', { title: t('otherSites') }, e);
    }
    const out = [...secs.values()];
    const rest = out.filter((x) => x.key === 's:');
    return [...out.filter((x) => x.key !== 's:').sort((x, y) => y.entries.length - x.entries.length || x.title.localeCompare(y.title)), ...rest];
  }
  // Otherwise: each Chrome tab group (in the order its first tab sorts), then the ungrouped tabs.
  for (const e of open) {
    const g = e.tab.groupId >= 0 && state.groupInfo.get(e.tab.groupId);
    if (g) add('g:' + (g.title || '') + '|' + g.color, { title: g.title || t('unnamedGroup'), group: g, gid: e.tab.groupId }, e);
    else add('u', { title: t('ungrouped') }, e);
  }
  const out = [...secs.values()];
  return [...out.filter((x) => x.group), ...out.filter((x) => !x.group)];
}

function derive() {
  const q = state.query.trim().toLowerCase();
  if (state.mode === 'trails') return deriveTrails(q);
  if (state.scope !== 'all' && !state.windows.some((w) => w.id === state.scope)) state.scope = 'all';

  const now = Date.now();
  const stale = state.stale ? new Set(staleNow(now).map((x) => x.id)) : null;
  const pf = state.proOn && state.pf && pro.filters.count(state.pf) ? state.pf : null;
  const dupeKeys = state.dupesView ? dupeUrls() : null;
  const open = state.tabs
    .filter((x) => !dupeKeys || dupeKeys.has(normalizeUrl(urlOf(x))))
    .filter((t) => state.scope === 'all' || t.windowId === state.scope)
    .filter((t) => !state.starOnly || isStarred(urlOf(t)))
    .filter((t) => !stale || stale.has(t.id))
    .filter((t) => !pf || pro.filters.test(pf, t, now, { openedAt: (x) => state.seen[normalizeUrl(urlOf(x))] || 0 }))
    .filter((t) => !q || matches(q, t.title, urlOf(t)) || state.ptOpen.has(normalizeUrl(urlOf(t))))
    .map((tab) => ({ kind: 'tab', key: 't' + tab.id, tab, preview: state.previews[tab.id] || null }));
  state.mruOrder = open.slice(); // what Alt+Q cycles through: always recent use, whatever the sort
  if (SORTERS[state.sort] && (state.sort !== 'time' || state.proOn)) open.sort(SORTERS[state.sort]); // (Time spent is Pro's; without Pro it falls back to recent)
  if (q && state.ptOpen.size) { // tabs found only by their page text come after the ones whose title or address matches
    const byText = (e) => !matches(q, e.tab.title, urlOf(e.tab));
    open.splice(0, open.length, ...open.filter((e) => !byText(e)), ...open.filter(byText));
  }

  const all = sectionsFor(open);
  // A collapsed section keeps its header and hides its cards, except while searching.
  for (const sec of all) sec.collapsed = !q && state.collapsed.has(sec.key) && !state.peek.has(sec.key);
  // One plain list (no headers) when there's nothing to group by.
  // Tab groups or no grouping with a single ungrouped section: one plain list, no header. Site and Last used keep their headers.
  const headed = state.group === 'site' || state.group === 'recent';
  state.sections = all.length === 1 && !all[0].group && !headed ? [{ ...all[0], plain: true, collapsed: false }] : all;
  const shown = state.sections.flatMap((x) => (x.collapsed ? [] : x.entries));

  let closed = [];
  if (state.starOnly) {
    // Starred pages no tab has open right now: reopen them from here.
    const openUrls = new Set(state.tabs.map((t) => normalizeUrl(urlOf(t))));
    closed = Object.entries(state.stars)
      .filter(([k, st]) => !openUrls.has(k) && (!q || matches(q, st.ti, st.u)))
      .sort((a, b) => b[1].t - a[1].t)
      .map(([k, st]) => ({ kind: 'star', key: 'st' + k, item: { id: k, url: st.u, title: st.ti, ts: st.t }, preview: state.starPreviews[k] || null }));
  } else {
    // Pro's Opened on hides closed tabs; Closed on reaches the whole closed-tab log (shown even with "Recently closed" hidden).
    let list = pf && pf.closed ? state.closed.filter((c) => !q || c.fields.some(([title, url]) => matches(q, title, url))) : !q && !state.showClosed ? [] : closedFor(q);
    // Hide folds the section to its header (a search, or Pro's Closed on, still shows the tabs)
    state.closedFolded = !q && state.closedFold && !(pf && pf.closed) && list.length > 0;
    if (state.closedFolded) { state.closedFoldN = list.length; list = []; }
    closed = (pf && (pf.closed || pf.opened) ? list.filter((c) => pro.filters.testClosed(pf, c, now)) : list).map((item) => ({ kind: 'closed', key: 'c' + item.id, item, preview: item.preview }));
  }

  state.entries = [...shown, ...closed];
  state.openCount = shown.length;
  state.matchCount = open.length;
  state.matches = open; // every open tab the filters let through (collapsed sections too): "Select all" takes these
  // Ticked tabs that closed, or that the filters now hide, stay ticked only if they still exist.
  const ids = new Set(state.tabs.map((x) => x.id));
  for (const id of state.picked) if (!ids.has(id)) state.picked.delete(id);
}

// The Trails view: a section per trail (lib/trailview.js), no closed section. Pro sees every page; Free each trail's first
// and last page. A search finds pages anywhere in any trail.
function deriveTrails(q) {
  const full = state.proOn;
  state.sections = trailSections(state.trails || [], { tabs: state.tabs, boot: state.boot, q, matches, norm: normalizeUrl, urlOf, previews: state.trailThumbs, tabPreviews: state.previews, full, here: CTX.srcTab, sort: state.trailSort, show: state.trailShow });
  for (const sec of state.sections) { for (const e of sec.entries) e.sec = sec.key; sec.collapsed = !q && state.collapsed.has(sec.key) && !state.peek.has(sec.key); }
  const shown = state.sections.flatMap((x) => (x.collapsed ? [] : x.entries));
  state.entries = shown;
  state.openCount = shown.length;
  state.matchCount = shown.length;
  state.matches = shown.filter((e) => e.kind === 'tab');
}
const TRAIL_SINCE = { today: () => new Date().setHours(0, 0, 0, 0), 7: () => Date.now() - 7 * 86400e3, 30: () => Date.now() - 30 * 86400e3 };
// Only the latest load counts: an answer for a range the user has already left is dropped. True when this one landed.
let trailLoad = 0;
async function loadTrails() {
  const my = ++trailLoad;
  const range = !state.proOn && state.trailRange === '30' ? '7' : state.trailRange; // Free keeps 7 days
  const got = await askWorker({ type: MSG.TRAILS, since: TRAIL_SINCE[range](), min: 1 }, 'trails', () => getTrails({ since: TRAIL_SINCE[range](), min: 1 }));
  const urls = [...new Set(got.flatMap((tr) => tr.tabs.flatMap((tb) => tb.steps.map((x) => x.u))))].slice(0, 2000);
  const thumbs = urls.length ? await getPreviews(urls).catch(() => ({})) : {};
  if (my !== trailLoad) return false;
  state.trailThumbs = thumbs;
  state.trails = got;
  return true;
}
async function setMode(mode) {
  if (mode === state.mode) return;
  state.mode = mode;
  document.body.classList.toggle('trails', mode === 'trails');
  for (const b of document.querySelectorAll('#mode button')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  $('trange').hidden = mode !== 'trails';
  $('tsort').hidden = mode !== 'trails';
  $('tshow').hidden = mode !== 'trails';
  drawRange();
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  state.picked.clear();
  if (mode === 'trails') {
    useCount('map');
    state.trails = null;
    refresh({ follow: false });
    if (!(await loadTrails()) || state.done || state.mode !== 'trails') return;
    refresh({ keepKey: 't' + CTX.srcTab }); // start on where you are (the first card when this tab has no trail)
    el.search.focus({ preventScroll: true });
    return;
  }
  refresh();
  el.search.focus({ preventScroll: true });
}
function drawTrailSort() {
  for (const b of document.querySelectorAll('#tsort button')) b.setAttribute('aria-checked', String(b.dataset.s === state.trailSort));
  for (const b of document.querySelectorAll('#tshow button')) b.setAttribute('aria-checked', String(b.dataset.w === state.trailShow));
}
for (const b of document.querySelectorAll('#tshow button')) b.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!pointerAllowed()) return;
  state.trailShow = b.dataset.w;
  updateView({ trailShow: state.trailShow }).catch(() => {});
  drawTrailSort();
  refresh({ keepKey: '-' });
  toTop();
});
for (const b of document.querySelectorAll('#tsort button')) b.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!pointerAllowed()) return;
  state.trailSort = b.dataset.s;
  updateView({ trailSort: state.trailSort }).catch(() => {});
  drawTrailSort();
  refresh({ keepKey: '-' });
  toTop();
});
function drawRange() {
  drawTrailSort();
  for (const b of document.querySelectorAll('#trange button')) {
    const locked = b.dataset.r === '30' && !state.proOn;
    b.setAttribute('aria-checked', String(b.dataset.r === state.trailRange && !locked));
    b.classList.toggle('locked', locked);
    b.title = locked ? t('trRangePro') : '';
  }
}
for (const b of document.querySelectorAll('#mode button')) b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) setMode(b.dataset.mode); });
for (const b of document.querySelectorAll('#trange button')) b.addEventListener('click', async (e) => {
  e.stopPropagation();
  if (!pointerAllowed()) return;
  if (b.dataset.r === '30' && !state.proOn) return goPro('trails-range');
  state.trailRange = b.dataset.r;
  updateView({ trailRange: state.trailRange }).catch(() => {});
  drawRange();
  state.trails = null;
  if (state.mode === 'trails') refresh({ follow: false });
  if ((await loadTrails()) && !state.done && state.mode === 'trails') refresh();
});
// Pages leave their trails (× on a page, Del, "Remove from trails"): in the worker, then the view redraws.
async function forgetTrailSteps(steps) {
  if (!steps.length) return;
  await chrome.runtime.sendMessage({ type: MSG.TRAILS_FORGET, steps }).catch(() => null);
  const gone = new Set(steps.map((x) => x.tid + ':' + x.i));
  for (const tr of state.trails || []) for (const tb of tr.tabs) tb.steps = tb.steps.filter((x) => !gone.has(tb.tid + ':' + x.i));
  for (const tr of state.trails || []) tr.tabs = tr.tabs.filter((tb) => tb.steps.length);
  state.trails = (state.trails || []).filter((tr) => tr.tabs.length);
  toast(tn('trForgot', steps.length));
  refresh({ keepKey: state.entries[state.sel] ? state.entries[state.sel].key : '-', follow: false });
}
// A trail's ⋯ (Pro): open its pages as tabs, make them a tab group, bookmark them, save them as a workspace, close its
// tabs, copy them as a list, or remove it. Free: what these are, and Pro.
function trailMenu(sec, anchor) {
  if (!state.proOn) {
    if (closeIfOpen(anchor)) return;
    document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
    const pop = h('div', 'pop trpro');
    pop._anchor = anchor;
    pop.append(h('b', '', t('trProTitle')), h('p', 'pfine', t('trProText')));
    const line = h('div', 'pickpro'); line.append(proTag(), proLink(t('mapProLink'), () => goPro('trails'))); pop.append(line);
    pop.addEventListener('click', (e) => e.stopPropagation());
    el.app.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 302, r.left - 240)) + 'px';
    pop.style.top = (r.bottom + 6) + 'px';
    return;
  }
  const pages = pagesOf(sec, normalizeUrl);
  const openTabs = openTabsOf(sec, { tabs: state.tabs, boot: state.boot, norm: normalizeUrl, urlOf });
  const asTabs = pages.map((x) => ({ url: x.u, title: x.ti }));
  menu(anchor, [
    { label: t('trOpenTabs', pages.length), fn: () => openTrailPages(pages, false) },
    { label: t('trMakeGroup'), fn: () => openTrailPages(pages, true, sec.title, openTabs) },
    { label: t('smBookmark'), fn: () => bookmarkTabs(asTabs, sec.title.slice(0, 60)) },
    ...(SPACES_ON ? [{ label: t('trWorkspace'), fn: () => trailWorkspace(sec, pages) }] : []),
    { label: t('actCopy'), fn: () => copyLinks(asTabs, 'plain') },
    null,
    ...(openTabs.length ? [{ label: tn('trCloseTabs', openTabs.length), danger: true, sure: tn('trCloseTabs', openTabs.length), fn: async () => { await chrome.tabs.remove(openTabs.map((x) => x.id)).catch(() => {}); toast(tn('closedN', openTabs.length)); reload(); } }] : []),
    { label: t('trForget'), danger: true, sure: t('trForgetSure'), fn: () => forgetTrailSteps(sec.steps.map((x) => ({ tid: x.tid, i: x.i }))) },
  ]);
}
// Its pages as tabs in this window: the ones not open now are opened (in the background), in the order visited. As a tab
// group: those, and the trail's open tabs (moved here), become one group named after the trail.
async function openTrailPages(pages, group, title = '', openTabs = []) {
  if (group && !state.groupsOn && !(await enableGroups())) return;
  const have = new Set(state.tabs.map((x) => normalizeUrl(urlOf(x))));
  asking = true;
  await markOwnOpen().catch(() => {});
  const made = [];
  for (const p of pages) {
    if (have.has(normalizeUrl(p.u))) continue;
    try { made.push((await chrome.tabs.create({ url: p.u, windowId: CTX.srcWin, active: false })).id); } catch {}
  }
  if (group) {
    const move = openTabs.filter((x) => x.windowId !== CTX.srcWin).map((x) => x.id);
    if (move.length) await chrome.tabs.move(move, { windowId: CTX.srcWin, index: -1 }).catch(() => {});
    const ids = [...openTabs.map((x) => x.id), ...made];
    try { const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: CTX.srcWin } }); await chrome.tabGroups.update(gid, { title: title.slice(0, 40), color: 'blue' }); } catch { toast(t('actFailed')); }
  }
  setTimeout(() => { asking = false; }, 400);
  toast(group ? t('trGrouped', title.slice(0, 40)) : tn('trOpened', made.length));
  reload();
}
// A workspace from a trail: its pages, not tied to a window (opening it brings them back in a new window).
async function trailWorkspace(sec, pages) {
  const max = (await limits().catch(() => LIMITS_FREE)).spaces || SPACES_FREE;
  const rec = { wid: Date.now() % 1e9, b: 1, t: Date.now(), k: 1, tabs: pages.slice(0, 500).map((x) => ({ u: x.u, ti: (x.ti || '').slice(0, 200) })), active: pages.length - 1 };
  const r = await addSpace(rec, sec.title.slice(0, 40), max).catch(() => null);
  if (!r || r.full) return toast(t('wsFull', max), true);
  toast(t('wsSaved', r.name));
  useCount('spaces_saved');
  reload();
}

// ------------------------------------------------------------------ render
// Cards are sized for the space the card area really has (measured, once the window list and the side
// panel are placed), and shrink to fit several to a row before they ever fall to one per row.
const CARD_MIN = 176; // px: small enough for three a row beside the panel on a laptop screen
function cardWidth(n) {
  const main = el.scroller;
  const cs = getComputedStyle(main);
  const indent = state.sections.some((x) => !x.plain) ? 24 : 0; // .gsec.grouped: border + padding
  const avail = Math.min(main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - indent - 4, 1640);
  const [cols, cap] = n <= 2 ? [2, 420] : n <= 6 ? [3, 340] : [5, 320];
  for (let c = cols; c > 1; c--) { const w = (avail - 20 * (c - 1)) / c; if (w >= CARD_MIN) return Math.min(cap, w); }
  return Math.max(180, Math.min(cap, avail));
}

// The window list on the left: "All windows", then each window with a small picture of the tab it shows.
function renderWindows() {
  const multi = state.windows.length > 1;
  const closed = state.closedWins.length > 0;
  const spaces = state.spaces.length > 0;
  el.wins.hidden = !multi && !closed && !spaces;
  el.winHint.hidden = !multi;
  el.body.classList.toggle('with-wins', multi || closed || spaces);
  if (!multi && !closed && !spaces) return el.wins.replaceChildren();
  const rows = multi ? [{ id: 'all', label: t('allWindows'), count: state.tabs.length, activeTitle: '' }, ...state.windows] : [];
  el.wins.replaceChildren(...rows.map((w) => {
    const row = h('div', 'winrow');
    const b = h('button', 'win');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(state.scope === w.id));
    b.title = w.label + (w.activeTitle ? '\n' + t('activeTab', w.activeTitle) : ''); // also the name when the list is icons only
    // A side navbar: the window's name and its tab count (the icon of the tab it shows, for a quick look).
    const ico = h('span', 'wico');
    if (w.id === 'all') ico.innerHTML = ICON.windows;
    else { const img = h('img'); img.src = favicon(w.activeUrl || ''); img.alt = ''; ico.append(img); }
    b.setAttribute('aria-label', w.label + ', ' + tn('tabs', w.count));
    b.append(ico, h('span', 'wlabel', w.label), h('span', 'wn', String(w.count)));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!pointerAllowed()) return;
      setScope(w.id);
      el.search.focus();
    });
    row.append(b);
    if (w.id !== 'all') row.append(panelBtn('more wmore', 'more', t('winMenu'), (ev) => windowMenu(w, ev.currentTarget)));
    return row;
  }));
  if (spaces) el.wins.append(...spaceRows());
  if (closed) el.wins.append(...closedWinRows());
}

// "Closed windows" under the open ones. A click brings the window back, asleep. Free: the latest two (LIMITS_FREE.restoreWins)
// and a quiet line "N more closed windows" (a click on it says Pro brings back any of them). Pro: all of them (90 days).
// A closed window's name: the one Pro wrote down for it (lib/winnames.js), else "Window k".
const winName = (w) => (state.proOn && keptNameOf(state.keptNames || [], w.b, w.wid)) || t('windowN', w.k);
function closedWinRows() {
  const list = state.proOn ? state.closedWins : state.closedWins.slice(0, LIMITS_FREE.restoreWins);
  const out = [h('div', 'whead', t('cwHead'))];
  for (const w of list) {
    // A row like an open window's: the button brings it back (the arrow says so), ⋯ has the rest. While it is coming
    // back the row stays where it is and counts the tabs, instead of vanishing and reappearing as the lists catch up.
    const busy = state.restoring.get(winKey(w));
    const row = h('div', 'winrow cwrow' + (busy ? ' busy' : ''));
    row.dataset.key = winKey(w);
    const b = h('button', 'cwin');
    b.type = 'button';
    b.disabled = !!busy;
    const ico = h('span', 'wico');
    const img = h('img'); img.src = favicon(w.tabs[w.active].u); img.alt = ''; ico.append(img);
    const txt = h('span', 'cwtx');
    const meta = h('span', 'meta', busy ? cwBusyText(busy) : t('rsRow', tn('tabs', w.tabs.length), timeAgo(w.closedAt / 1000)));
    txt.append(h('span', 'cwname', winName(w)), meta);
    const go = h('span', 'cwgo' + (busy ? ' spin' : ''));
    go.innerHTML = ICON.restore;
    b.append(ico, txt, go);
    b.title = t('cwTip', tn('tabs', w.tabs.length));
    b.setAttribute('aria-label', t('cwBring') + ': ' + winName(w) + ', ' + tn('tabs', w.tabs.length));
    b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) restoreClosedWin(w); });
    row.append(b);
    if (!busy) row.append(panelBtn('more wmore', 'more', t('cwMenu'), (ev) => closedWinMenu(w, ev.currentTarget)));
    out.push(row);
  }
  const more = state.closedWins.length - list.length;
  if (more > 0) {
    const m = h('button', 'cwmore', tn('cwMore', more));
    m.type = 'button';
    m.addEventListener('click', (e) => {
      e.stopPropagation();
      const line = h('div', 'more-pro');
      line.append(proLink(t('cwPro'), () => goPro('closed-windows')));
      m.replaceWith(line);
    });
    out.push(m);
  }
  return out;
}
const cwBusyText = (p) => (p.total ? t('cwBusy', p.done, p.total) : t('cwBusyStart'));
// Bring a closed window back. Several can be asked for in a row: each row shows its own progress, the worker brings
// them back one after another, and the lists are redrawn once, when the last one is back.
async function restoreClosedWin(w) {
  const key = winKey(w);
  if (state.restoring.has(key)) return;
  state.restoring.set(key, { done: 0, total: 0 });
  renderWindows();
  asking = true; // the new windows must not count as the user leaving Tabatha
  const r = await chrome.runtime.sendMessage({ type: MSG.RESTORE, wins: [{ key }] }).catch(() => null);
  state.restoring.delete(key);
  if (!r || !r.ok || !r.windows) toast(t('rsFailed'), true);
  else state.closedWins = state.closedWins.filter((x) => winKey(x) !== key);
  if (state.restoring.size) return renderWindows();
  setTimeout(() => { asking = false; }, 600);
  if (!state.done) reload();
}
// Its ⋯ menu: bring it back, copy or bookmark its links, or take it off the list.
function closedWinMenu(w, anchor) {
  const tabs = w.tabs.map((x) => ({ url: x.u, title: x.ti }));
  menu(anchor, [
    { label: t('cwBring'), fn: () => restoreClosedWin(w) },
    { label: t('actCopy'), fn: () => copyLinks(tabs, 'plain') },
    { label: t('actCopyMd'), fn: () => copyLinks(tabs, 'md') },
    { label: t('wmBookmark'), fn: () => bookmarkTabs(tabs, winName(w)) },
    null,
    { label: t('cwForget'), danger: true, fn: async () => {
      const days = (await limits().catch(() => ({ closedDays: 7 }))).closedDays;
      await removeClosedWins([winKey(w)], days).catch(() => {});
      state.closedWins = state.closedWins.filter((x) => winKey(x) !== winKey(w));
      renderWindows();
    } },
  ]);
}

// What you can do with a window: name it, tick its tabs, bookmark it, make a tab group of it, close it.
function windowMenu(w, anchor) {
  const tabs = state.tabs.filter((x) => x.windowId === w.id);
  menu(anchor, [
    { label: t('wmRename'), fn: () => renameWindow(w, anchor) },
    { label: t('gmSelect'), fn: () => { tabs.forEach((x) => state.picked.add(x.id)); refresh(); } },
    { label: t('wmBookmark'), fn: () => bookmarkTabs(tabs, w.label) },
    { label: t('wmGroup'), fn: () => groupPopover(tabs, anchor, w.named ? w.label : '') },
    ...(!SPACES_ON ? [] : [w.space ? { label: t('wsRename'), fn: () => spaceName(anchor, { space: w.space }) } : { label: t('wsSave'), fn: () => spaceName(anchor, { win: w }) }]),
    ...(w.space ? [{ label: t('wsRemove'), fn: () => dropSpace(w.space) }] : []),
    null,
    { label: t('wmDelete'), danger: true, sure: tn('wmDeleteSure', tabs.length), fn: async () => { await chrome.windows.remove(w.id); if (!state.done) setTimeout(() => reload(), 600); } },
  ]);
}
// ---- Workspaces (1.3.9; lib/spaces.js). Under the open windows: each workspace, open or not. A click opens it (its window
// if open, else brought back asleep, like a closed window); ⋯ renames, copies its links or removes it (the window stays).
function spaceRows() {
  const out = [h('div', 'whead', t('wsHead'))];
  for (const s of state.spaces) {
    const live = s.b === state.boot && state.windows.some((w) => w.id === s.wid);
    const row = h('div', 'winrow wsrow' + (live ? ' live' : ''));
    row.dataset.id = s.id;
    const b = h('button', 'cwin wsbtn');
    b.type = 'button';
    const ico = h('span', 'wico');
    const img = h('img'); img.src = favicon((s.tabs[s.active] || s.tabs[0]).u); img.alt = ''; ico.append(img);
    const txt = h('span', 'cwtx');
    txt.append(h('span', 'cwname', s.name), h('span', 'meta', live ? t('wsOpenMeta', tn('tabs', s.tabs.length)) : tn('tabs', s.tabs.length)));
    b.append(ico, txt);
    if (!live) { const go = h('span', 'cwgo'); go.innerHTML = ICON.restore; b.append(go); }
    b.title = live ? t('wsGoTip', s.name) : t('wsOpenTip', s.name, tn('tabs', s.tabs.length));
    b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) openSpaceRow(s); });
    row.append(b, panelBtn('more wmore', 'more', t('wsMenu'), (ev) => spaceMenu(s, ev.currentTarget)));
    out.push(row);
  }
  return out;
}
async function openSpaceRow(s) { // its window if open (the worker focuses it), else brought back
  useCount('spaces_opened');
  asking = true; // the window opening must not count as the user leaving Tabatha
  const r = await chrome.runtime.sendMessage({ type: MSG.SPACE_OPEN, id: s.id }).catch(() => null);
  setTimeout(() => { asking = false; }, 600);
  if (!r || !r.ok) return toast(t('rsFailed'), true);
  if (r.focused) return finish('switch');
  toast(t('wsOpened', s.name));
  if (!state.done) setTimeout(() => reload(), 700);
}
function spaceMenu(s, anchor) {
  const tabs = s.tabs.map((x) => ({ url: x.u, title: x.ti }));
  menu(anchor, [
    { label: t('wsOpen'), fn: () => openSpaceRow(s) },
    { label: t('wsRename'), fn: () => spaceName(anchor, { space: s }) },
    { label: t('actCopy'), fn: () => copyLinks(tabs, 'plain') },
    { label: t('actCopyMd'), fn: () => copyLinks(tabs, 'md') },
    null,
    { label: t('wsRemove'), danger: true, fn: () => dropSpace(s) },
  ]);
}
async function dropSpace(s) {
  await removeSpace(s.id).catch(() => {});
  toast(t('wsRemoved', s.name));
  reload();
}
// The name card: save window `win` as a workspace, or rename `space`. Free with SPACES_FREE workspaces: the card says
// so, with the way to Pro, instead of a name field.
async function spaceName(anchor, { win = null, space = null }) {
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  const pop = h('form', 'pop wspop');
  pop.addEventListener('click', (e) => e.stopPropagation());
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.remove(); el.search.focus(); } });
  const place = () => {
    el.app.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 302, r.left)) + 'px';
    const ph = pop.offsetHeight;
    pop.style.top = (r.bottom + 6 + ph > window.innerHeight - 8 ? Math.max(8, r.top - ph - 8) : r.bottom + 6) + 'px';
  };
  const max = (await limits().catch(() => LIMITS_FREE)).spaces || SPACES_FREE;
  if (win && state.spaces.length >= max) {
    const row = h('div', 'row');
    row.append(h('span', 'grow'), button(t('nudgeOk'), 'quiet small', () => pop.remove()));
    const line = h('div', 'pickpro');
    line.append(proTag(), proLink(t('wsProLink'), () => goPro('workspaces')));
    pop.append(h('label', '', t('wsFull', max)), line, row);
    return place();
  }
  const name = h('input');
  name.value = space ? space.name : win && win.named ? win.label : '';
  name.placeholder = t('wsNamePh');
  name.maxLength = 40;
  name.setAttribute('aria-label', t('wsName'));
  const row = h('div', 'row');
  const ok = h('button', 'btn primary small', t(space ? 'save' : 'wsSaveBtn'));
  ok.type = 'submit';
  row.append(h('span', 'grow'), button(t('cancel'), 'quiet small', () => pop.remove()), ok);
  pop.append(h('label', '', t(space ? 'wsName' : 'wsSaveTitle')), name, ...(space ? [] : [h('p', 'pfine', t('wsSaveNote'))]), row);
  pop.addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = name.value.trim() || (win ? win.label : '');
    if (!n) return name.focus();
    pop.remove();
    if (space) { await renameSpace(space.id, n).catch(() => {}); return reload(); }
    const wt = state.tabs.filter((x) => x.windowId === win.id && /^(https?|file|ftp):/.test(urlOf(x)));
    if (!wt.length) return toast(t('wsEmpty'), true);
    const rec = { wid: win.id, b: state.boot || 1, t: Date.now(), k: 1, tabs: wt.map((x) => ({ u: urlOf(x), ti: (x.title || '').slice(0, 200), ...(x.pinned ? { pin: 1 } : {}) })), active: Math.max(0, wt.findIndex((x) => x.active)) };
    const r = await addSpace(rec, n, max).catch(() => null);
    if (!r || r.full) return toast(t('wsFull', max), true);
    toast(t('wsSaved', n));
    useCount('spaces_saved');
    reload();
  });
  place();
  setTimeout(() => { name.focus(); name.select(); }, 0);
}

// A small card with just a name. Empty = back to "Window N". Free: the name lasts until Chrome quits (the card says
// Pro keeps it, once a day at most); Pro: it is also written down and finds its window again after a restart.
async function renameWindow(w, anchor) {
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  const pop = h('form', 'pop');
  const name = h('input');
  name.value = w.named ? w.label : '';
  name.placeholder = t('winNamePh');
  name.maxLength = 40;
  name.setAttribute('aria-label', t('winName'));
  const row = h('div', 'row');
  const ok = h('button', 'btn primary small', t('save'));
  ok.type = 'submit';
  row.append(h('span', 'grow'), button(t('cancel'), 'quiet small', () => pop.remove()), ok);
  pop.append(h('label', '', t('winName')), name);
  if (state.proOn) pop.append(h('p', 'note', t('winKeptNote')));
  else {
    const p = await getPromo().catch(() => null);
    if (!p || mentionAllowed(p, 'names')) {
      updatePromo((x) => withMention(x, 'names')).catch(() => {});
      const line = h('div', 'pickpro');
      line.append(proTag(), proLink(t('winKeepPro'), () => goPro('window-names')));
      pop.append(line);
    }
  }
  pop.append(row);
  pop.addEventListener('click', (e) => e.stopPropagation());
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.remove(); el.search.focus(); } });
  pop.addEventListener('submit', async (e) => {
    e.preventDefault(); pop.remove();
    try {
      await setWinName(w.id, name.value);
      if (name.value.trim()) useCount('win_named');
      if (state.proOn) await keepName({ b: state.boot, wid: w.id, tabs: state.tabs.filter((x) => x.windowId === w.id).map((x) => ({ u: urlOf(x) })) }, name.value);
      await reload();
    } catch (err) { toast(t('actFailed'), err); }
    el.search.focus({ preventScroll: true });
  });
  el.app.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(12, Math.min(window.innerWidth - 302, r.left)) + 'px';
  const ph = pop.offsetHeight;
  pop.style.top = (r.bottom + 6 + ph > window.innerHeight - 8 ? Math.max(8, r.top - ph - 8) : r.bottom + 6) + 'px';
  setTimeout(() => { name.focus(); name.select(); }, 0);
}

// "Window 2" on a card from another window. Narrow cards leave it out (the title needs the room; the window
// list on the left and the card's tooltip still say which window it is in).
function windowTag(tab) {
  if (state.scope !== 'all' || state.windows.length < 2 || tab.windowId === CTX.srcWin || state.cardW < 240) return null;
  const w = state.windows.find((x) => x.id === tab.windowId);
  return w ? h('span', 'tag', w.label) : null;
}

// A soft colour made from the site's name: the same site always gets the same tint.
function siteHue(host) {
  let x = 0;
  for (const c of String(host || '').replace(/^www\./, '')) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x % 360;
}
const bigFavicon = (url) => chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=64';

// `soft`: an awake tab with no preview yet (expected: Chrome only screenshots the tab on screen). Instead of an
// empty box, the site's icon large on its own tint, and the page title; the camera button stays.
function thumbFor(entry, { label, sub, icon, action, soft }) {
  const thumb = h('div', 'thumb');
  if (soft && !(entry.preview && entry.preview.img)) {
    const box = h('div', 'nopreview soft');
    box.style.setProperty('--hue', String(siteHue(hostOf(entry.url))));
    const img = h('img', 'big');
    img.decoding = 'async';
    img.src = bigFavicon(entry.url);
    img.alt = '';
    box.append(img, h('div', 'ptitle', soft));
    if (action) box.append(action);
    thumb.append(box);
  } else if (entry.preview && entry.preview.img) {
    const img = h('img', 'shot');
    img.decoding = 'async'; // off-screen cards' pictures decode off the main thread, not in the first draw
    img.src = entry.preview.img;
    img.alt = '';
    thumb.append(img);
    if (label) {
      const pill = h('span', 'pill');
      pill.innerHTML = icon;
      pill.append(label);
      thumb.append(pill);
    }
  } else {
    const box = h('div', 'nopreview');
    const tile = h('div', 'tile');
    const img = h('img');
    img.src = favicon(entry.url);
    img.alt = '';
    const badge = h('span', 'icon');
    badge.innerHTML = icon;
    tile.append(img, badge);
    box.append(tile, h('div', 'label', label || t('noPreview')), h('div', 'sub', sub || ''));
    if (action) box.append(action);
    thumb.append(box);
  }
  return thumb;
}

// Star / unstar the page a card shows. Stars live only in Tabatha (not Chrome's bookmarks).
function starButton(entry) {
  const on = isStarred(entry.url);
  const b = h('button', 'star' + (on ? ' on' : ''));
  b.type = 'button';
  b.title = t(on ? 'unstar' : 'star') + (IS_MAC ? ' (⌥S)' : ' (Alt+S)');
  b.setAttribute('aria-label', t(on ? 'unstarAria' : 'starAria'));
  b.setAttribute('aria-pressed', String(on));
  b.innerHTML = ICON.star;
  b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) star(entry); });
  return b;
}

// "Capture preview" on a card that has none: shows that tab for a moment, then comes back.
const canCapture = (tab) => !(tab.discarded && state.slept.has(tab.id)) && isCapturableUrl(urlOf(tab)) && !state.nocap.has(normalizeUrl(urlOf(tab))) && !onSites(urlOf(tab), state.noPreview) && state.hostOk;
function captureButton(entry) {
  const busy = state.capturing === entry.tab.id;
  const b = h('button', 'snap', t(busy ? 'capturing' : 'capturePreview'));
  b.type = 'button';
  b.disabled = busy;
  b.title = t('captureTitle') + (IS_MAC ? ' (⌥P)' : ' (Alt+P)');
  b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) captureOne(entry); });
  return b;
}

// Search inside pages: the words around the match, over the bottom of the card's picture (the match marked).
function addSnip(thumb, url) {
  const sn = state.query.trim() && state.snips.get(normalizeUrl(url));
  if (!sn) return;
  const d = h('div', 'snip');
  d.append(sn[0], h('mark', '', sn[1]), sn[2]);
  thumb.append(d);
}
function renderCard(entry, index) {
  // "Sleeping" is only for tabs Chrome unloaded while we were watching (Memory Saver
  // etc.): discarded now AND seen being discarded in this browser session. A tab that
  // is merely discarded because Chrome restored it lazily after a restart is not
  // sleeping: it shows its stored preview normally. Neither is a tab with no preview.
  const asleep = entry.kind === 'tab' && !!entry.tab.discarded && state.slept.has(entry.tab.id);
  const picked = entry.kind === 'tab' && state.picked.has(entry.tab.id);
  const willSleep = entry.kind === 'tab' && state.toSleep.has(entry.tab.id);
  const card = h('div', 'card' + (entry.kind === 'closed' || entry.kind === 'star' ? ' closed' : '') + (asleep || willSleep ? ' asleep' : '') + (picked ? ' picked' : ''));
  card.id = 'opt-' + entry.key;
  card.setAttribute('role', 'option');
  card.setAttribute('aria-selected', String(index === state.sel));

  const head = h('div', 'head');
  const fav = h('img', 'fav');
  fav.alt = '';

  if (entry.kind === 'tab') {
    const tab = entry.tab;
    entry.url = urlOf(tab);
    fav.src = favicon(entry.url);
    const host = hostOf(entry.url);
    head.append(pickBox(entry, picked), fav, h('span', 'title', tab.title || host || t('untitled')));
    // The site name only fits next to the title on wider cards; narrow ones
    // keep the title readable (the full URL is in the tooltip).
    if (tab.title && host && state.cardW >= 300) head.append(h('span', 'host', host.replace(/^www\./, '')));
    const tag = windowTag(tab);
    if (tag) head.append(tag);
    if (state.sort === 'time' && state.proOn) { const secs = secsOf(tab); const ts = h('span', 'tag ts', secs ? dur(secs) : '—'); ts.title = secs ? t('tsRange', dur(secs), weekHost(urlOf(tab)), rangeIn()) : ''; head.append(ts); } // Time spent: the site's total over the range
    if (state.dupesView) { const goes = duplicates().some((x) => x.id === tab.id); head.append(h('span', 'tag ' + (goes ? 'goes' : 'stays'), t(goes ? 'dupeCloses' : 'dupeStays'))); }
    if (tab.pinned) { const b = h('span', 'badge'); b.innerHTML = ICON.pin; b.title = t('pinned'); head.append(b); }
    if (tab.audible || (tab.mutedInfo && tab.mutedInfo.muted)) { const b = h('span', 'badge'); b.innerHTML = tab.mutedInfo && tab.mutedInfo.muted ? ICON.muted : ICON.speaker; head.append(b); }
    head.append(starButton(entry));
    const x = h('button', 'x');
    x.type = 'button';
    x.title = t('closeTabTitle');
    x.setAttribute('aria-label', t('closeTab'));
    x.innerHTML = ICON.close;
    x.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) closeTab(entry, { mouse: true }); });
    head.append(x);
    const win = tab.windowId !== CTX.srcWin && state.windows.length > 1 ? state.windows.find((x) => x.id === tab.windowId) : null;
    card.title = (tab.title || '') + '\n' + entry.url + (win ? '\n' + win.label : '') + (asleep ? '\n' + t('sleepingTip') : '');
    // No preview just means Chrome only lets us screenshot the visible tab and
    // we haven't seen this one yet; it's an awake background tab, not asleep.
    // The placeholder shows the domain, since narrow cards hide it in the header.
    const sub = host;
    const thumb = thumbFor(entry, asleep || willSleep
      ? { label: t(willSleep ? 'willSleep' : 'sleeping'), sub, icon: ICON.moon }
      : { label: '', sub, icon: ICON.camera, soft: tab.title || host || t('untitled'), action: !entry.preview && canCapture(tab) ? captureButton(entry) : null });
    thumb.append(quickActions(entry));
    addSnip(thumb, entry.url);
    card.append(head, thumb);
  } else {
    const c = entry.item;
    entry.url = c.url;
    fav.src = favicon(entry.url);
    const title = c.title || hostOf(c.url);
    // Some entries (e.g. closed windows) come without a time: no time tag then.
    const ago = timeAgo(c.ts / 1000);
    head.append(fav, h('span', 'title', title));
    if (ago && entry.kind === 'closed') head.append(h('span', 'tag', ago));
    if (c.kind !== 'window') head.append(starButton(entry));
    if (c.trail && state.proOn) { // Trails: a page no tab shows now can leave its trail
      const x = h('button', 'x');
      x.type = 'button';
      x.title = t('trRemovePage');
      x.setAttribute('aria-label', t('trRemovePage'));
      x.innerHTML = ICON.close;
      x.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) forgetTrailSteps([{ tid: entry.step.tid, i: entry.step.i }]); });
      head.append(x);
    }
    card.title = t('reopenTip', title) + (c.kind !== 'window' ? '\n' + c.url : '');
    const th = entry.kind === 'star'
      ? thumbFor(entry, { label: t('starred'), sub: hostOf(entry.url), icon: ICON.star })
      : thumbFor(entry, { label: entry.item && entry.item.page ? t('ptLabel') : entry.item && entry.item.hist ? t('histLabel') : entry.item && entry.item.trail ? t('trEarlier') : t('closedLabel'), sub: hostOf(entry.url), icon: ICON.history });
    addSnip(th, entry.url);
    card.append(head, th);
  }

  if (entry.you) card.append(h('span', 'trmark you', '● ' + t('trHere'))); // Trails: where you are now
  // Trails: a page a tab shows now gets a lime frame, the one you are on an amber one (seen at a glance in a long trail)
  if (entry.step && entry.kind === 'tab') card.classList.add(entry.you ? 'tryou' : 'tropen');
  if (entry.hit) card.classList.add('trhit'); // Trails, searching: a page that matches (the rest of its trail stays, dimmed)
  if (entry.mark) { // Trails: a tab opened from the trail, or a copy of one of its pages
    const m = h('span', 'trmark ' + entry.mark, entry.mark === 'copy' ? '⧉ ' + t('mapCopy') : '↳ ' + t('trNewTab'));
    card.classList.add('marked');
    card.append(m);
  }
  card.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    // Ctrl/Cmd+click ticks a tab, Shift+click ticks a range, like a file list.
    if (entry.kind === 'tab' && (e.ctrlKey || e.metaKey || e.shiftKey || state.picked.size)) return pick(entry, { range: e.shiftKey });
    choose(state.entries.indexOf(entry));
  });
  if (entry.kind === 'tab') { // drag a tab onto a bookmark folder in the panel
    card.draggable = true;
    card.addEventListener('dragstart', (e) => {
      const ids = state.picked.has(entry.tab.id) ? [...state.picked] : [entry.tab.id];
      e.dataTransfer.setData('application/x-tabatha-tabs', JSON.stringify(ids));
      e.dataTransfer.effectAllowed = 'copy';
    });
  }
  card.addEventListener('auxclick', (e) => {
    if (e.button === 1 && entry.kind === 'tab') { e.preventDefault(); if (pointerAllowed()) closeTab(entry, { mouse: true }); }
  });
  card.addEventListener('mousemove', () => {
    const i = state.entries.indexOf(entry);
    if (state.mouseReady && i !== state.sel) select(i, { scroll: false });
  });
  return card;
}

// Free, Trails view: the pages between a trail's first and last, kept back: a blurred stack, how many, and Pro.
function trailLock(sec) {
  const box = h('div', 'trlock');
  const stack = h('div', 'trstack');
  stack.setAttribute('aria-hidden', 'true');
  for (const x of sec.steps.slice(1, 4)) { const c = h('span', 'trfake'); const im = h('img'); im.src = favicon(x.u); im.alt = ''; c.append(im, h('i'), h('i')); stack.append(c); }
  const txt = h('div', 'trlocktx');
  txt.append(h('b', '', tn('trLocked', sec.locked)), h('span', 'pfine', t('trLockedBody')));
  const line = h('div', 'pickpro'); line.append(proTag(), proLink(t('mapProLink'), () => goPro('trails')));
  txt.append(line);
  box.append(stack, txt);
  box.addEventListener('click', (e) => e.stopPropagation());
  return box;
}

// A section: a header you can click to collapse it (remembered between opens), then its cards.
function renderSection(sec, startIndex) {
  const box = h('div', 'gsec' + (sec.group ? ' grouped' : '') + (sec.trail ? ' trail' : '') + (sec.pin ? ' pinned' : '') + (sec.collapsed ? ' collapsed' : ''));
  box.setAttribute('role', 'group');
  if (!sec.plain) {
    box.setAttribute('aria-label', sec.title);
    const head = h('button', 'ghead');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(!sec.collapsed));
    head.title = t(sec.collapsed ? 'sectionShow' : 'sectionCollapse');
    const chev = h('span', 'chev');
    chev.innerHTML = ICON.chevron;
    head.append(chev);
    if (sec.pin) {
      const ico = h('span', 'pinico');
      ico.innerHTML = ICON.pin;
      head.append(ico);
    } else if (sec.group) {
      const dot = h('span', 'dot');
      dot.style.setProperty('--gc', GROUP_HEX[sec.group.color] || GROUP_HEX.grey);
      box.style.setProperty('--gc', GROUP_HEX[sec.group.color] || GROUP_HEX.grey);
      head.append(dot);
    } else if (sec.site) {
      const fav = h('img', 'sfav');
      fav.src = favicon(sec.site);
      fav.alt = '';
      head.append(fav);
    }
    head.append(h('span', 'gname', sec.title), h('span', 'n', String(sec.trail ? sec.pages : sec.entries.length)));
    if (sec.trail) head.append(h('span', 'trmeta', [timeAgo(sec.t1 / 1000), sec.pages > 1 ? dur(Math.max(60, Math.round((sec.t1 - sec.t0) / 1000))) : '', sec.open ? tn('trOpenN', sec.open) : ''].filter(Boolean).join(' · ')));
    if (sec.collapsed) { // a peek at what's inside
      const peek = h('span', 'peek');
      for (const e of sec.entries.slice(0, 8)) { const i = h('img'); i.src = favicon(urlOf(e.tab)); i.alt = ''; peek.append(i); }
      head.append(peek);
    }
    head.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) toggleSection(sec.key); });
    const hrow = h('div', 'hrow');
    hrow.append(head);
    if (sec.trail) hrow.append(panelBtn('more', 'more', t('trMenu'), (ev) => trailMenu(sec, ev.currentTarget)));
    else if (sec.gid !== undefined && state.groupInfo.has(sec.gid)) hrow.append(panelBtn('more', 'more', t('groupMenu'), (ev) => liveGroupMenu(sec.gid, ev.currentTarget)));
    else if (sec.gid === undefined && sec.entries.length) hrow.append(panelBtn('more', 'more', t('sectionMenu'), (ev) => sectionMenu(sec, ev.currentTarget))); // site, last used, ungrouped
    box.append(hrow);
  }
  if (!sec.collapsed) {
    const grid = h('div', 'grid');
    grid.style.setProperty('--w', state.cardW + 'px');
    grid.append(...sec.entries.map((e, i) => renderCard(e, startIndex + i)));
    if (sec.locked) grid.insertBefore(trailLock(sec), grid.children[1] || null); // Free: the pages between first and last
    box.append(grid);
  }
  return box;
}

// ---- the metrics strip (25 Oct). Free: the tabs and windows open, and what Pro adds here. Pro: the day and the week
// from "Your week" (counted on this computer, never sent), and what needs a hand now (forgotten tabs, duplicates), which
// open those views. Numbers that need time to mean something say "Gathering data" until they do.
const dur = (secs) => (secs < 60 ? t('mxS') : secs < 3600 ? t('mxM', Math.round(secs / 60)) : t('mxH', Math.floor(secs / 3600), Math.round((secs % 3600) / 60)));
// Small pixel icons for the metric cards (12x12, ink), in the design system's pixel style like the Pro crown.
// Each is a list of rects "x y w h"; `face` rects are drawn in the card's colour (eyes, cut-outs).
const MX_ICON = {
  tabs: ['1 2 4 2;6 3 4 1;1 4 10 1;1 4 1 7;10 4 1 7;1 10 10 1'],
  opened: ['5 1 2 10;1 5 10 2'],
  time: ['4 1 4 1;2 2 2 1;8 2 2 1;1 4 1 4;10 4 1 4;2 3 1 1;9 3 1 1;2 8 1 1;9 8 1 1;2 9 2 1;8 9 2 1;4 10 4 1;5 3 1 4;6 6 2 1'],
  week: ['3 1 1 2;8 1 1 2;1 2 10 3;1 5 1 6;10 5 1 6;1 10 10 1;3 6 1 1;5 6 1 1;7 6 1 1;3 8 1 1;5 8 1 1'],
  oldest: ['2 1 8 1;2 10 8 1;3 2 1 2;8 2 1 2;4 2 4 1;4 4 1 1;7 4 1 1;5 5 2 2;4 7 1 1;7 7 1 1;3 8 1 2;8 8 1 2;4 9 4 1'],
  record: ['1 1 10 1;1 2 1 2;10 2 1 2;2 4 1 1;9 4 1 1;3 2 6 4;4 6 4 1;5 7 2 2;3 9 6 2'],
  stale: ['4 1 4 1;3 2 6 1;2 3 8 7;2 10 2 1;5 10 2 1;8 10 2 1', '4 5 1 2;7 5 1 2'],
  dupes: ['1 1 7 1;1 1 1 7;7 1 1 2;1 7 2 1;4 4 7 7'],
  ungrouped: ['1 1 3 3;7 2 3 3;3 7 3 3;8 8 2 2'],
  sleep: ['4 2 6 1;8 3 1 1;7 4 1 1;6 5 1 1;5 6 1 1;4 7 6 1;1 8 3 1;2 9 1 1;1 10 3 1'],
};
function mxIcon(name) {
  const [ink, face = ''] = MX_ICON[name];
  const rects = (list, fill) => list.split(';').filter(Boolean).map((r) => { const [x, y, w, hh] = r.split(' '); return `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${fill}"/>`; }).join('');
  const i = h('span', 'mxi');
  i.innerHTML = `<svg viewBox="0 0 12 12" width="14" height="14" shape-rendering="crispEdges" aria-hidden="true">${rects(ink, '#1B2A4A')}${rects(face, 'var(--face)')}</svg>`;
  return i;
}
// One metric: an icon and what it is (a small heading), the number, a line under it. Square cream cards with the ink pixel
// border of the design system (like the Pro step's tiles). A card that opens something says so on hover ("See them →").
function mxCard(icon, kicker, value, sub, { onClick = null, waiting = '', see = t('mxSee'), info = '' } = {}) {
  const c = h(onClick ? 'button' : 'div', 'mxcard' + (onClick ? ' mxgo' : '') + (waiting ? ' wait' : '')); // ('mxgo', not 'act': that is a toolbar button)
  if (onClick) { c.type = 'button'; c.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) onClick(); }); }
  const head = h('span', 'mxhd');
  head.append(mxIcon(icon), h('span', 'mxk', kicker));
  if (info) { const i = h('span', 'sinfo', 'i'); i.title = info; i.setAttribute('aria-label', info); head.append(i); } // more on hover
  const subEl = sub instanceof window.Node && !waiting ? sub : h('span', 'mxsub', waiting || sub);
  c.append(head, h('b', 'mxv', waiting ? t('mxGather') : value), subEl);
  if (onClick) c.append(h('span', 'mxsee', see));
  return c;
}
// Today / 7 days / 30 days: the range for time online, the top sites and the Time spent sort.
function mxRange() {
  const box = h('div', 'mxrange');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t('mxRangeAria'));
  box.addEventListener('click', (e) => e.stopPropagation());
  for (const [v, key] of [['today', 'mxRangeToday'], ['7', 'mxRange7'], ['30', 'mxRange30']]) {
    const b = h('button', 'mxr', t(key));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(state.trange === v));
    b.addEventListener('click', () => {
      if (!pointerAllowed() || state.trange === v) return;
      state.trange = v;
      updateView({ trange: v }).catch(() => {});
      sumHostSecs();
      if (state.sort === 'time') refresh(); else renderMetrics();
    });
    box.append(b);
  }
  return box;
}
// The top sites over the range (inside the time tile). A row shows that site's tabs (a search for it).
function mxTop(rows) {
  if (!rows.length) return h('span', 'mxsub', t('mxTopEmpty'));
  const max = rows[0][1] || 1;
  const list = h('ol', 'mxtl');
  for (const [host, n] of rows) {
    const li = h('li');
    const b = h('button', 'mxtr');
    b.type = 'button';
    b.title = t('mxTopShow', host);
    const img = h('img'); img.src = favicon('https://' + host); img.alt = '';
    const bar = h('i'); bar.style.setProperty('--p', Math.max(4, Math.round((n / max) * 100)) + '%');
    b.append(img, h('span', 'mxth', host), bar, h('span', 'mxtd', dur(n)));
    b.addEventListener('click', (e) => { e.stopPropagation(); if (!pointerAllowed()) return; el.search.value = host; state.query = host; state.sel = 0; refresh({ keepKey: '-' }); toTop(); el.search.focus({ preventScroll: true }); });
    li.append(b); list.append(li);
  }
  return list;
}
// The clutter score as a tile: the number and word, a 20-block meter (lime to red), and what moves it as chips
// (duplicates and forgotten tabs are a click away). Just for fun; no sum is shown.
function mxScore(cl, { dupes = 0, stale = 0, ungrouped = 0 } = {}) {
  const word = cl.score <= 25 ? t('clTidy') : cl.score <= 50 ? t('clLived') : cl.score <= 75 ? t('clBusy') : t('clChaos');
  const box = h('div', 'mxcard mxscore');
  box.addEventListener('click', (e) => e.stopPropagation()); // (a click here is not a click outside Tabatha)
  box.setAttribute('role', 'meter');
  box.setAttribute('aria-valuemin', '0'); box.setAttribute('aria-valuemax', '100'); box.setAttribute('aria-valuenow', String(cl.score));
  box.setAttribute('aria-label', t('mxkClutter') + ': ' + cl.score + '/100, ' + word);
  const hd = h('span', 'mxhd'); hd.append(h('span', 'mxk', t('mxkClutter')));
  const num = h('b', 'mxsv', String(cl.score)); num.append(h('small', '', '/100'));
  const line = h('div', 'mxsline'); line.append(num, h('span', 'mxsw', word));
  const bar = h('div', 'mxbar');
  const on = Math.round(cl.score / 5);
  for (let i = 0; i < 20; i++) bar.append(h('i', i < on ? 'on z' + Math.floor(i / 5) : ''));
  const chips = h('div', 'mxchips');
  const chip = (text, fn) => { const c = h(fn ? 'button' : 'span', 'mxchip', text); if (fn) { c.type = 'button'; c.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn(); }); } chips.append(c); };
  if (dupes) chip(tn('clDupes', dupes), () => dupesView(true));
  if (stale) chip(tn('clStale', stale), () => setStale(true));
  if (ungrouped) chip(tn('clUngrouped', ungrouped));
  box.append(hd, line, bar, chips);
  return box;
}
const dayShort = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(uiLang(), { weekday: 'short', day: 'numeric', month: 'short' }); };
function renderMetrics() {
  const box = $('metrics');
  box.hidden = !state.metrics;
  if (!state.metrics) return box.replaceChildren();
  box.setAttribute('aria-label', t('mxAria'));
  const n = state.tabs.length;
  const winsLine = tn('mxWins', state.windows.length || 1);
  if (!state.proOn) {
    const call = h('div', 'mxcard mxpro');
    const head = h('div', 'mxph'); head.append(h('b', '', t('mxProHead')), proTag());
    call.append(head, h('p', '', t('mxProBody')), proLink(t('mxProLink'), () => goPro('metrics')));
    return box.replaceChildren(mxCard('tabs', t('mxkTabs'), String(n), winsLine), call);
  }
  // 1.3.9: a bento. One block, two rows: time online is the big tile (range, a bar per day, the top sites, all sites on
  // a click); beside it the clutter score with what moves it, tabs (today, this week, the record), the oldest open tab,
  // and what to tidy up. Before: a dozen same-sized cards in three ragged rows.
  const now = Date.now();
  const today = dayKey(now), yesterday = dayKey(now - 86400e3);
  const st = state.stats || { since: 0, days: {}, rec: null };
  const stale = staleNow().length;
  const dupes = duplicates();
  const ungrouped = state.tabs.filter((x) => !(x.groupId >= 0)).length;
  const asleep = state.tabs.filter((x) => x.discarded && state.slept.has(x.id)).length;
  const out = [mxTime(now), mxScore(clutter({ tabs: n, dupes: dupes.length, stale, ungrouped, windows: state.windows.length || 1 }), { dupes: dupes.length, stale, ungrouped })];
  // Tabs: open now (vs yesterday), opened/closed today and this week, the record.
  const y = st.days[yesterday];
  const grow = y ? (n > y.n ? t('mxGrowUp', n - y.n) : n < y.n ? t('mxGrowDown', y.n - n) : t('mxGrowSame')) : '';
  const td = state.week[today] || { o: 0, c: 0, s: {} };
  const since = dayKey(now - 6 * 86400e3);
  let wo = 0, wc = 0;
  for (const d of Object.keys(state.week)) if (d >= since) { wo += state.week[d].o || 0; wc += state.week[d].c || 0; }
  const tabs = mxCard('tabs', t('mxkTabs'), String(n), grow ? winsLine + ' · ' + grow : winsLine);
  const facts = h('ul', 'mxfacts');
  const fact = (k, v) => { const li = h('li'); li.append(h('span', '', k), h('b', '', v)); facts.append(li); };
  fact(t('mxkDay'), '+' + (td.o || 0) + ' / −' + (td.c || 0));
  fact(t('mxkWeek'), '+' + wo + ' / −' + wc);
  if (st.rec) fact(t('mxkRecord'), String(Math.max(st.rec.n, n)));
  tabs.append(facts);
  out.push(tabs);
  // The oldest open tab (as far as Tabatha has seen): a click goes to it.
  let old = null;
  for (const x of state.tabs) { const at = state.seen[normalizeUrl(urlOf(x))]; if (at && (!old || at < old.at)) old = { tab: x, at }; }
  if (old) {
    const days2 = Math.floor((now - old.at) / 86400e3);
    const atLeast = st.since && old.at - st.since < 6 * 3600e3; // it was already open when Tabatha started counting
    const v = days2 < 1 ? t('mxHrs', Math.max(1, Math.floor((now - old.at) / 3600e3))) : atLeast ? t('mxAtLeast', days2) : tn('mxDays', days2);
    const card = mxCard('oldest', t('mxkOldest'), v, (old.tab.title || hostOf(urlOf(old.tab))), { onClick: () => goToTab(old.tab), see: t('mxGoTo'), info: t('mxOldestInfo') }); // (ages are known only from when Tabatha started counting)
    if (atLeast && st.since) card.title = t('mxAtLeastSub', new Date(st.since).toLocaleDateString(uiLang(), { day: 'numeric', month: 'short' }));
    out.push(card);
  } else out.push(mxCard('oldest', t('mxkOldest'), '–', t('mxWeekWait'), { info: t('mxOldestInfo') }));
  // Tidy up: duplicates, forgotten and sleeping tabs, each a click away.
  const tidy = h('div', 'mxcard mxtidy');
  const th = h('span', 'mxhd'); th.append(mxIcon('dupes'), h('span', 'mxk', t('mxkTidy')));
  tidy.append(th);
  const sites = new Set(dupes.map((x) => siteOf(urlOf(x)))).size;
  for (const [key, num, sub, fn] of [['mxkDupes', dupes.length, dupes.length ? tn('mxDupesSites', sites) : '', dupes.length ? () => dupesView(true) : null],
    ['mxkStale', stale, t('mxStaleSub'), stale ? () => setStale(true) : null], ['mxkSleep', asleep, '', null]]) {
    const b = h(fn ? 'button' : 'div', 'mxtrow' + (fn ? ' go' : ''));
    if (fn) { b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn(); }); }
    b.title = sub;
    b.append(h('b', '', String(num)), h('span', '', t(key)));
    if (fn) b.append(h('span', 'mxgo2', '→'));
    tidy.append(b);
  }
  out.push(tidy);
  box.replaceChildren(...out);
}
// The big tile: time online over the range, a bar per day, the top 5 sites (all of them on a click).
function mxTime(now) {
  const ranked = [...state.hostSecs].sort((x2, y2) => y2[1] - x2[1]);
  const secs = ranked.reduce((x2, [, v]) => x2 + v, 0);
  const card = h('div', 'mxcard mxtime');
  const head = h('div', 'mxth');
  const hd = h('span', 'mxhd'); hd.append(mxIcon('time'), h('span', 'mxk', t('mxkTimeOnline')));
  head.append(hd, mxRange());
  card.append(head);
  if (secs < 300) { card.append(h('b', 'mxv', t('mxGather')), h('span', 'mxsub', t('mxTodayWait'))); return card; }
  const big = h('div', 'mxbig');
  big.append(h('b', 'mxv', dur(secs)));
  if (state.trange !== 'today' && state.rangeDays > 1) big.append(h('span', 'mxsub', t('mxPerDay', dur(Math.round(secs / state.rangeDays)))));
  card.append(big);
  // a bar per day (7 or 30; "today" shows the last 7 with today marked)
  const nd = state.trange === '30' ? 30 : 7;
  const days = [];
  for (let i = nd - 1; i >= 0; i--) { const k = dayKey(now - i * 86400e3); const w = state.week[k]; days.push([k, w ? Object.values(w.s || {}).reduce((a, b) => a + b, 0) : 0]); }
  const most = Math.max(60, ...days.map(([, v]) => v));
  const bars = h('div', 'mxdays');
  bars.style.setProperty('--n', String(nd));
  for (const [k, v] of days) { const b = h('i', k === dayKey(now) ? 'now' : ''); b.style.setProperty('--h', Math.max(4, Math.round((v / most) * 100)) + '%'); b.title = dayShort(k) + ': ' + (v ? dur(v) : '0'); bars.append(b); }
  card.append(bars);
  const all = state.mxAll === true;
  card.append(mxTop(ranked.slice(0, all ? 15 : 5)));
  if (ranked.length > 5) {
    const more = h('button', 'mxmore', all ? t('mxFewer') : t('mxAllSites', ranked.length));
    more.type = 'button';
    more.addEventListener('click', (e) => { e.stopPropagation(); if (!pointerAllowed()) return; state.mxAll = !all; renderMetrics(); });
    card.append(more);
  }
  return card;
}
// Live: the worker counts opened and closed tabs in storage.session (weekPend) as they happen, so the open strip follows
// (closing tabs from Tabatha moves "Opened today" and the week at once, not on the next open). Only the session area is
// listened to: a storage.local listener would be handed every preview image saved while Tabatha is open.
let mxReload = 0;
chrome.storage.session.onChanged.addListener((ch) => {
  if (!state.proOn || !state.metrics || !ch[KEY.WEEK_PEND]) return;
  clearTimeout(mxReload);
  mxReload = setTimeout(async () => {
    [state.week, state.stats] = await Promise.all([getWeek().catch(() => state.week), getTabStats().catch(() => state.stats)]);
    sumHostSecs();
    renderMetrics();
  }, 150);
});
// Switch to a tab (as Enter on its card would).
async function goToTab(tab) {
  const i = state.entries.findIndex((e) => e.kind === 'tab' && e.tab.id === tab.id);
  if (i >= 0) return choose(i);
  try {
    await chrome.tabs.update(tab.id, { active: true });
    if (CTX.mode === 'window' || tab.windowId !== CTX.srcWin) await chrome.windows.update(tab.windowId, { focused: true });
  } catch {}
  finish('switch');
}
// Trails and page text live in the worker's IndexedDB. The switcher asks the worker for them: drawn over a page, its own
// storage may be partitioned by that page (an empty database). Read directly only if the worker can't answer.
async function askWorker(msg, key, direct) {
  try { const r = await chrome.runtime.sendMessage(msg); if (r && r.ok) return key ? r[key] ?? [] : true; } catch {}
  return direct().catch(() => []);
}
// Deleting page text goes through the worker too (a delete here could empty only this frame's copy): all of it, or a site's.
const forgetText = (site) => askWorker({ type: MSG.PAGES_FORGET, ...(site ? { site } : {}) }, '', () => (site ? forgetPagesOn(site) : forgetPages()));

$('metrics-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!pointerAllowed()) return;
  state.metrics = !state.metrics;
  if (state.metrics) useCount('metrics');
  updateView({ metrics: state.metrics }).catch(() => {});
  renderTools();
});

function renderTools() {
  el.starFilter.setAttribute('aria-pressed', String(state.starOnly));
  el.starN.textContent = String(Object.keys(state.stars).length);
  renderFiltersChip();
  const sortNow = state.sort === 'time' && !state.proOn ? 'recent' : state.sort;
  el.sort.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.sort === sortNow)));
  el.sort.querySelector('[data-sort="time"]').hidden = !state.proOn;
  $('metrics-btn').setAttribute('aria-pressed', String(state.metrics));
  renderMetrics();
  $('group-by-v').textContent = t(GROUP_LABEL[state.group]);
  // Offer tab groups to people who use them, until they turn them on.
  el.groupsBtn.hidden = state.groupsOn || !state.tabs.some((x) => x.groupId >= 0);
  const d = duplicates().length;
  el.dupesBtn.hidden = d === 0;
  el.dupesText.textContent = tn('dupesBtn', d);
  el.dupesBtn.setAttribute('aria-pressed', String(state.dupesView));
  el.dupesBtn.title = t('dupesTitle');
  el.panelBtn.setAttribute('aria-expanded', String(state.panel));
  el.panelBtn.classList.toggle('on', state.panel);
  updateSweepButton();
}

// `follow`: scroll the selected card into view. Off for redraws after a mouse action (closing a tab with
// its x, the quick actions), so the view stays where the user scrolled it.
// The first card at least half in view, and where it is: { id, top } (screen px).
function viewAnchor() {
  const top = el.scroller.getBoundingClientRect().top;
  for (const c of el.scroller.querySelectorAll('.card')) {
    const r = c.getBoundingClientRect();
    if (r.bottom - r.height / 2 >= top && !c.classList.contains('closing')) return { id: c.id, top: r.top };
  }
  return null;
}
function render({ follow = true } = {}) {
  const closed = state.entries.slice(state.openCount);
  const scrolled = el.scroller.scrollTop; // a redraw (closing a tab, ticking one) stays where the user is
  // …held by the first card in view, not by the pixel offset alone: cards are drawn lazily (content-visibility) and the
  // new ones above the view start at an estimated height, so the same offset would land somewhere else.
  const anchor = scrolled > 0 ? viewAnchor() : null;
  renderWindows(); // placed first: the card size depends on the room they leave
  renderPanel();
  state.cardW = Math.floor(cardWidth(state.matchCount));
  el.openGrid.classList.toggle('has-groups', state.sections.some((x) => !x.plain));
  let at = 0;
  el.openGrid.replaceChildren(...state.sections.map((sec) => { const box = renderSection(sec, at); if (!sec.collapsed) at += sec.entries.length; return box; }));
  el.closedGrid.replaceChildren(...closed.map((e, i) => renderCard(e, i + state.openCount)));
  if (!el.closedMore) {
    el.closedMore = h('button', 'closedmore');
    el.closedMore.type = 'button';
    el.closedMore.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!pointerAllowed()) return;
      state.closedMore += LIMITS.CLOSED_MORE_STEP;
      if (histMore() && !state.histRecent && closedFor('').length >= state.closed.length) await loadHistRecent();
      if (!state.done) refresh({ keepKey: state.entries[state.sel] ? state.entries[state.sel].key : '-', follow: false });
    });
    el.closedEnd = h('p', 'closedend');
    el.closedGrid.after(el.closedMore, el.closedEnd);
  }
  const more = Math.min(LIMITS.CLOSED_MORE_STEP, closedLeft());
  el.closedMore.hidden = more === 0;
  el.closedMore.textContent = t('closedMore', more);
  // Shown more and reached the end: say so (and, for Pro without history, where more is).
  const end = !more && state.closedMore > 0 && !state.query.trim() && !state.starOnly;
  el.closedEnd.hidden = !end;
  if (end) el.closedEnd.textContent = t('closedEnd') + (state.proOn && !state.histOn ? ' ' + t('closedEndHist') : '');
  // While searching, "Recently closed" reaches back 7 days: say so, so nobody expects more.
  el.closedH.textContent = state.starOnly ? t('starredNotOpen') : state.query ? t(state.proOn ? 'closedSearchHPro' : 'closedSearchH') : t('recentlyClosed');
  if (!state.query && !state.starOnly) { // Hide folds the section to its header, Show opens it (remembered; a search still shows closed tabs)
    if (state.closedFolded) el.closedH.append(h('span', 'secn', String(state.closedFoldN)));
    const hide = h('button', 'lnk sechide', t(state.closedFolded ? 'closedShow' : 'closedHide'));
    hide.type = 'button';
    hide.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!pointerAllowed()) return;
      state.closedFold = !state.closedFolded;
      updateView({ closedFold: state.closedFold }).catch(() => {});
      refresh({ keepKey: state.entries[state.sel] ? state.entries[state.sel].key : '-', follow: false });
    });
    el.closedH.append(hide);
  }
  el.openEmpty.textContent = state.mode === 'trails' ? (state.trails === null ? t('mapLoading') : state.query.trim() ? t('noMatch') : t('trNone'))
    : state.starOnly && !state.query ? t('noStarredOpen') : t('noMatch');
  $('open-h').textContent = state.mode === 'trails' ? t('mapTitle') : t('openTabs');
  if (state.mode === 'trails') $('open-h').append(h('span', 'trhint', t('trHint'))); // what the view is, at a glance
  el.openGrid.classList.toggle('trsearch', state.mode === 'trails' && !!state.query.trim());
  el.openEmpty.hidden = state.matchCount > 0;
  el.closedSection.hidden = closed.length === 0 && !state.closedFolded;
  drawClosedCrumb();
  drawPageLine();

  const n = state.matchCount;
  el.count.textContent = state.query ? t(state.starOnly ? 'countSearchStarred' : 'countSearch', n, closed.length) : tn('tabs', n);
  renderTools();
  renderProButton();
  renderActs();
  renderWebStrip();
  setTop();
  el.scroller.scrollTop = scrolled;
  const hold = () => { const c = anchor && document.getElementById(anchor.id); if (c) el.scroller.scrollTop += c.getBoundingClientRect().top - anchor.top; return el.scroller.scrollTop; };
  let held = hold();
  // A redraw follows the selection only once the user has moved it: an open starts at the top, whatever is selected
  // (the tab before this one can sit below the fold, under Pro's insights; scrolling to it put every open mid-list).
  select(state.sel, { scroll: follow && state.moved });
  // The cards above settle to their real height a frame or two later: hold the anchor until then (unless the user scrolled).
  if (anchor) { let k = 0; const again = () => { if (state.done || el.scroller.scrollTop !== held) return; held = hold(); if (++k < 6) requestAnimationFrame(again); }; requestAnimationFrame(again); }
  requestAnimationFrame(tipTruncated);
}

// ------------------------------------------------------------ closed-tab memory line (1.3.7)
// Under "Recently closed". Pro: a small note that search reaches 90 days. Free: only while searching (three letters
// or more), one quiet line that Pro remembers 90 days, shown once a day at most and kept for the rest of this open.
// Never a button, never anything blurred.
function drawClosedCrumb() {
  const closedN = state.entries.length - state.openCount;
  const q = state.query.trim();
  if (!state.proOn && !state.starOnly && q.length >= 3 && !state.memAsk) {
    state.memAsk = true;
    getPromo().catch(() => null).then((p) => {
      state.memShown = !p || mentionAllowed(p, 'closedmem');
      if (state.memShown) updatePromo((x) => withMention(x, 'closedmem')).catch(() => {});
      if (!state.done) drawClosedCrumb();
    });
  }
  const show = !state.starOnly && (state.proOn ? closedN > 0 : q.length >= 3 && state.memShown);
  if (!el.closedCrumb) { el.closedCrumb = h('div', 'crumb'); el.closedGrid.after(el.closedCrumb); }
  el.closedCrumb.hidden = !show;
  if (!show) return;
  if (show && el.closedSection.hidden) el.closedSection.hidden = false; // Free, nothing closed matches: the line is the point
  const key = state.proOn ? 'pro' : 'free';
  if (el.closedCrumb.dataset.kind === key) return;
  el.closedCrumb.dataset.kind = key;
  el.closedCrumb.classList.toggle('quiet', !state.proOn);
  if (state.proOn) el.closedCrumb.replaceChildren(proTag(), h('span', '', t('cmPro')));
  else el.closedCrumb.replaceChildren(h('span', '', t('cmFreeQ')), proLink(t('cmFreeLink'), () => goPro('closed-memory')));
}

// ------------------------------------------------------------ filters (1.3.7)
// One "Filters" chip after Starred. Free: "Not used in 7+ days" (tabs unused for a week; pinned and playing tabs left
// out), and a showcase of the advanced filters. Pro (the Pro code in this build + a valid licence): Site, Last used and
// Window, combinable, with removable pills in the bar. Clicking the chip while a filter is on clears them.
// The tab Tabatha is open over is in use, whatever Chrome says about when it was last switched to: never offered for closing.
const staleNow = (now = Date.now()) => staleTabs(state.tabs.filter((x) => !(CTX.mode === 'overlay' && x.id === CTX.srcTab)), now);
const pfActive = () => (state.proOn && state.pf ? pro.filters.count(state.pf) : 0);
function renderFiltersChip() {
  const b = el.filtersBtn, n = el.filtersN;
  const k = pfActive();
  const on = state.stale || k > 0;
  b.setAttribute('aria-pressed', String(on));
  b.querySelector('.label').textContent = state.stale ? t('filtStale') : t('filters');
  n.hidden = !on;
  n.textContent = state.stale ? String(staleNow().length) : String(k);
}
function clearFilters() {
  state.stale = false;
  if (state.proOn) state.pf = pro.filters.empty();
  state.armed = null;
  refresh({ keepKey: '-' });
  toTop();
}
function setStale(on) { state.stale = on; state.armed = null; refresh({ keepKey: '-' }); toTop(); }
function setPf(f) { state.pf = f; refresh({ keepKey: '-' }); toTop(); }
async function filtersMenu(anchor) {
  useCount('filters');
  if (closeIfOpen(anchor)) return;
  // Free: the Advanced filters showcase at most once a day (Pro rules); later the same day, one quiet line.
  let showCall = false;
  if (!state.proOn) {
    const p = await getPromo().catch(() => null);
    showCall = !p || mentionAllowed(p, 'filters');
    if (showCall) updatePromo((x) => withMention(x, 'filters')).catch(() => {});
  }
  if (state.done || document.querySelector('.menu.pf')) return;
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  const m = h('div', 'menu pf');
  m.setAttribute('role', 'menu');
  const stale = staleNow();
  const free = h('button', 'mi mrow free');
  free.type = 'button';
  free.setAttribute('role', 'menuitem');
  const fl = h('span');
  fl.innerHTML = ICON.clock;
  fl.append(' ' + t('filtStale'));
  free.append(fl, h('small', '', stale.length ? tn('filtStaleSub', stale.length) : t('filtStaleNone')));
  free.addEventListener('click', (e) => { e.stopPropagation(); if (!pointerAllowed()) return; m.remove(); setStale(true); });
  m.append(free);
  if (state.proOn) {
    const redraw = (f) => { m.remove(); setPf(f); filtersMenu(anchor); };
    if (!state.pfUi) state.pfUi = { open: new Set(), q: '' }; // open rows and the typed site search, kept across the redraw after each choice
    m.append(h('div', 'mhead', t('advTitle')), ...pro.filters.render({ h, tabs: state.tabs, windows: state.windows, f: state.pf, change: redraw, ui: state.pfUi }));
  } else if (!showCall) {
    const quiet = h('div', 'pfquiet');
    quiet.append(proTag(), proLink(t('advQuiet'), () => goPro('filters')));
    m.append(quiet);
  } else {
    // What Pro adds, said once and kept quiet: no button here, a lime link inside the price block.
    const call = h('div', 'pfcall');
    const head = h('div', 'pchead');
    const tt = h('div');
    tt.append(h('b', '', t('advTitle')), ' ', proTag());
    head.append(peekIcon(), tt);
    const chips = h('div', 'pfchips');
    for (const key of ['fSite', 'fLast', 'fOpened', 'fClosedOn']) chips.append(h('span', 'pfchip', t(key)));
    chips.append(h('span', 'pfchip more', t('fMore')));
    call.append(head, h('p', 'pcsub', t('advDesc')), chips, priceTag({ action: proLink(t('getProLink'), () => goPro('filters')) }));
    m.append(call);
  }
  m.addEventListener('click', (e) => e.stopPropagation());
  m._anchor = anchor;
  el.app.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, r.left)) + 'px';
  const below = r.bottom + 6;
  m.style.top = (below + m.offsetHeight > window.innerHeight - 8 ? Math.max(8, window.innerHeight - 8 - m.offsetHeight) : below) + 'px';
  const close = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', close, true); } };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
  free.focus({ preventScroll: true });
}
el.filtersBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!pointerAllowed()) return;
  if (state.stale || pfActive()) { document.querySelectorAll('.menu.pf').forEach((x) => x.remove()); return clearFilters(); }
  filtersMenu(el.filtersBtn);
});
// The bar under the toolbar while a filter is on (and nothing is ticked): what it shows, Close these N, the pills.
function renderFilterBar() {
  const k = pfActive();
  el.acts.hidden = false;
  el.acts.classList.remove('dupes');
  el.acts.classList.add('filtered');
  el.actsN.hidden = false;
  el.actsN.textContent = state.stale ? tn('staleBar', state.matchCount) : tn('fCount', state.matchCount);
  el.selAll.hidden = true;
  el.selNone.hidden = true;
  el.actsBtns.hidden = false;
  const kids = [];
  if (k) for (const p of pro.filters.pills(state.pf, { windows: state.windows })) {
    const pill = h('button', 'fpill', p.label); // (not 'pill': that is the thumbnail badge, absolutely placed)
    pill.type = 'button';
    pill.append(h('span', 'fx', '×')); // (not 'x': that is a card's close button, hidden until hover)
    pill.addEventListener('click', (e) => { e.stopPropagation(); setPf(p.without()); });
    kids.push(pill);
  }
  if (state.stale) {
    const key = 'act:stale';
    const sure = state.armed === key;
    const close = h('button', 'qa danger' + (sure ? ' armed' : ''));
    close.type = 'button';
    close.insertAdjacentHTML('beforeend', ICON.close);
    close.append(h('span', '', sure ? t('staleSure', state.matchCount) : t('staleClose', state.matchCount)));
    close.disabled = !state.matchCount;
    close.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!pointerAllowed() || !armed(key)) return;
      const tabs = state.matches.map((x) => x.tab);
      state.stale = false;
      await closeMany(tabs);
    });
    kids.push(close);
  }
  const cancel = h('button', 'qa');
  cancel.type = 'button';
  cancel.append(h('span', '', t(state.stale ? 'cancel' : 'fClear')));
  cancel.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) clearFilters(); });
  kids.push(cancel);
  el.actsBtns.replaceChildren(...kids);
}

// ------------------------------------------------------------ search the web (1.3.7)
// With text in the search box a strip slides out from behind it: "Search the web for ..." (or "Open ..." for an
// address). When nothing else matches it turns yellow and Enter runs it; otherwise Shift+Enter does. A click runs it.
function webNothing() { return state.entries.length === 0; }
function renderWebStrip() {
  const q = state.query.trim();
  const strip = $('webstrip');
  if (!q) { strip.hidden = true; return roomForStrip(); }
  const addr = looksLikeAddress(q);
  const none = webNothing();
  const text = $('webstrip-text');
  text.replaceChildren();
  const [pre, post] = (addr ? t('webOpen', '\u0000') : t('webSearch', '\u0000')).split('\u0000');
  text.append(pre, h('b', '', q), post || '');
  $('webstrip-key').textContent = 'Shift+Enter'; // one key to learn (Enter also searches when no tab matches, unannounced)
  strip.classList.toggle('sel', none);
  strip.hidden = false;
  roomForStrip();
}
// The strip hangs below the search box: the toolbar moves down by as much while it shows, so it never covers the sort and
// the other buttons (25 Oct: in the window it hid them during a search). The cards follow (setTop).
function roomForStrip() {
  const strip = $('webstrip');
  el.tools.style.paddingTop = '';
  // (its resting place, from layout: while it slides in, its on-screen box is still up behind the search box)
  const over = strip.hidden || !strip.offsetParent ? 0 : Math.ceil(strip.offsetParent.getBoundingClientRect().top + strip.offsetTop + strip.offsetHeight - el.tools.getBoundingClientRect().top);
  if (over > 0) el.tools.style.paddingTop = (over + 10) + 'px';
  setTop();
}
// Run it: an address opens in a tab, anything else goes to the user's own Chrome search engine. Next to the
// current tab, or in it when it is empty (a New Tab page or a blank page).
// The worker does the work (background.js webSearch): this page may close the moment the new tab shows.
let webGoing = false; // a search on its way: Enter again (or a held Enter) waits for it instead of opening a second tab
async function runWebSearch() {
  const q = state.query.trim();
  if (!q || state.done || webGoing) return;
  webGoing = true;
  useCount('web_searches');
  asking = true; // the new tab takes the focus: that is not the user leaving
  const r = await chrome.runtime.sendMessage({ type: MSG.WEB_SEARCH, q, tabId: CTX.srcTab, windowId: CTX.srcWin }).catch((e) => ({ ok: false, error: e && e.message }));
  asking = false;
  webGoing = false;
  if (r && r.ok) return finish('switch');
  if (state.done) return;
  console.warn('[Tabatha] could not search the web:', r && r.error);
  toast(t('webFailed'), true);
}
$('webstrip').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); runWebSearch(); });

// Text cut short with "…" gets its full wording as a tooltip.
function tipTruncated() {
  for (const n of document.querySelectorAll('.ltitle, .gname, .host, .lname .n, .mname .n, .litem span, .chip .label, .wlabel')) {
    if (n.scrollWidth > n.clientWidth + 1) n.title = n.textContent; else if (n.title === n.textContent) n.removeAttribute('title');
  }
}

// The card area starts below the header, the toolbar, the alert bar and the quick-actions bar (if shown).
function setTop() {
  let top = el.bar.offsetHeight + el.tools.offsetHeight + (el.alert.hidden ? 0 : el.alert.offsetHeight + 4) + (el.sale.hidden ? 0 : el.sale.offsetHeight + 6);
  if (!el.acts.hidden) { el.acts.style.top = (top + 2) + 'px'; top += el.acts.offsetHeight + 10; } // the actions bar sits right under the toolbar
  el.body.style.setProperty('--top', top + 'px');
}

function toTop() { el.scroller.scrollTop = 0; }
function refresh({ keepKey, follow = true } = {}) {
  const prevKey = keepKey || (state.entries[state.sel] || {}).key;
  derive();
  const i = state.entries.findIndex((e) => e.key === prevKey);
  state.sel = i >= 0 ? i : state.mode === 'trails' && state.query ? Math.max(0, state.entries.findIndex((e) => e.hit)) : 0; // (Trails: the first matching page)
  render({ follow });
}

// -------------------------------------------------------------- selection
function select(i, { scroll = true } = {}) {
  const n = state.entries.length;
  if (!n) { state.sel = 0; return; }
  state.sel = ((i % n) + n) % n;
  if (scroll) state.moved = true; // (render passes scroll: false until then)
  const cards = document.querySelectorAll('.card');
  cards.forEach((c, k) => c.setAttribute('aria-selected', String(k === state.sel)));
  const cur = cards[state.sel];
  if (!cur) return;
  document.querySelectorAll('[role=listbox]').forEach((l) => l.removeAttribute('aria-activedescendant'));
  cur.closest('[role=listbox]').setAttribute('aria-activedescendant', cur.id);
  if (scroll) cur.scrollIntoView({ block: 'nearest' });
}

// Alt+Q / Tab cycle through open tabs only; arrows can reach "Recently closed".
// Groups regroup the cards on screen, so this follows recent use (like Alt+Tab), not screen order.
function cycle(d) {
  const mru = state.mruOrder.map((e) => e.key);
  const n = mru.length;
  if (!n) return;
  const cur = state.entries[state.sel];
  const here = cur && cur.kind === 'tab' ? mru.indexOf(cur.key) : d > 0 ? -1 : n;
  selectKey(mru[(((here + d) % n) + n) % n]);
}

// Select an open tab by key; if it sits in a collapsed section, open that section for this visit.
function selectKey(key) {
  let i = state.entries.findIndex((e) => e.key === key);
  if (i < 0) {
    const e = state.mruOrder.find((x) => x.key === key);
    if (!e || !e.sec) return;
    state.peek.add(e.sec);
    refresh({ keepKey: key });
    return;
  }
  select(i);
}

function moveSpatial(dx, dy) {
  const cards = [...document.querySelectorAll('.card')];
  const cur = cards[state.sel];
  if (!cur) return;
  if (dx) return select(state.sel + dx);
  const c = cur.getBoundingClientRect();
  const cx = c.left + c.width / 2;
  let best = -1, bestScore = Infinity;
  cards.forEach((card, k) => {
    if (k === state.sel) return;
    const r = card.getBoundingClientRect();
    const gap = dy > 0 ? r.top - c.bottom : c.top - r.bottom;
    if (gap < -4) return; // not in that direction
    const score = gap * 4 + Math.abs(r.left + r.width / 2 - cx);
    if (score < bestScore) { bestScore = score; best = k; }
  });
  if (best >= 0) select(best);
}

function toggleSection(key) {
  if (state.collapsed.has(key) && !state.peek.has(key)) state.collapsed.delete(key);
  else { state.collapsed.add(key); state.peek.delete(key); }
  updateView({ collapsed: [...state.collapsed] }).catch(() => {});
  refresh();
}

function setSort(sort) {
  if (sort === state.sort) return;
  useCount('sort_changes');
  state.sort = sort;
  updateView({ sort }).catch(() => {});
  refresh();
  toTop();
}

const GROUP_LABEL = { groups: 'groupTabGroups', site: 'groupSite', recent: 'groupRecent', none: 'groupNone' };
function setGroup(group) {
  if (group === state.group) return;
  useCount('group_changes');
  state.group = group;
  updateView({ group }).catch(() => {});
  refresh();
  toTop();
}
// "Tab groups" needs the optional tab-groups permission: choosing it asks (Chrome's own prompt) if it isn't on yet,
// and the view only changes if it is allowed.
function groupMenu(anchor) {
  menu(anchor, ['groups', 'site', 'recent', 'none'].map((g) => ({ label: (state.group === g ? '✓ ' : '\u2003') + t(GROUP_LABEL[g]), fn: async () => {
    if (g === 'groups' && !state.groupsOn && !(await enableGroups())) return;
    setGroup(g);
  } })));
}

function toggleStarFilter() {
  state.starOnly = !state.starOnly;
  state.sel = 0;
  refresh({ keepKey: '-' });
  toTop();
}

async function star(entry) {
  useCount('stars');
  if (!entry || !entry.url || (entry.item && entry.item.kind === 'window')) return;
  const on = await toggleStar(entry.url, entry.tab ? entry.tab.title : entry.item.title).catch(() => null);
  if (on === null || state.done) return;
  state.stars = await getStars().catch(() => state.stars);
  if (on) await loadStarPreviews();
  // Unstarring a starred-not-open card removes it from the list: keep the selection near it.
  const i = state.entries.indexOf(entry);
  const next = !on && entry.kind === 'star' ? [state.entries[i + 1], state.entries[i - 1]].find((e) => e && e !== entry) : entry;
  refresh({ keepKey: next && next.key });
}

// Take one tab's preview now. Showing a tab in the window the overlay sits in hides the page the
// overlay lives on (which closes it), so then the background opens the switcher again afterwards.
async function captureOne(entry) {
  useCount('captures');
  if (!entry || entry.kind !== 'tab' || state.capturing || state.done || !canCapture(entry.tab)) return;
  const tab = entry.tab;
  const leaves = CTX.mode === 'overlay' && tab.windowId === CTX.srcWin;
  if (leaves) {
    await setResume({ query: state.query, scope: state.scope, starred: state.starOnly, key: entry.key }).catch(() => {});
    chrome.runtime.sendMessage({ type: MSG.CAPTURE_ONE, tabId: tab.id, reopen: CTX.srcTab }).catch(() => {});
    return finish('switch');
  }
  state.capturing = tab.id;
  asking = true; // the tab switch may move focus for a moment: don't close
  refresh({ keepKey: entry.key });
  let r = null;
  try { r = await chrome.runtime.sendMessage({ type: MSG.CAPTURE_ONE, tabId: tab.id }); } catch {}
  asking = false;
  state.capturing = null;
  if (state.done) return;
  window.focus();
  const got = await getPreviews([urlOf(tab)]).catch(() => ({}));
  const p = got[normalizeUrl(urlOf(tab))];
  if (p) state.previews[tab.id] = p;
  else { // Chrome refused (or the page never finished loading): say so instead of doing nothing
    state.nocap = await getNoCapture().catch(() => state.nocap);
    toast(t(state.nocap.has(normalizeUrl(urlOf(tab))) ? 'captureBlocked' : r && r.why === 'stuck' ? 'captureStuck' : r && r.why === 'refused' ? 'captureRefused' : r && r.why === 'busy' ? 'captureBusy' : 'captureFailed'));
  }
  refresh({ keepKey: entry.key });
}

function setScope(scope) {
  state.scope = scope;
  state.sel = 0;
  refresh({ keepKey: '-' });
  toTop();
  onbScoped(scope);
}
function cycleScope(d) {
  if (state.windows.length < 2) return;
  const ids = ['all', ...state.windows.map((w) => w.id)];
  const i = ids.indexOf(state.scope);
  setScope(ids[(((i + d) % ids.length) + ids.length) % ids.length]);
}

// ---------------------------------------------------------------- actions
// Single exit path, runs at most once. `reason` tells the background what
// to do with focus: 'cancel' puts the original window back in front.
async function finish(reason) {
  if (state.done) return;
  state.done = true;
  if (walkShown) clearWnFrom().catch(() => {}); // (a capture run started from the walkthrough carries it in `resume.walk`)
  if (state.toSleep.size) chrome.runtime.sendMessage({ type: MSG.SLEEP, tabIds: [...state.toSleep] }).catch(() => {});
  chrome.runtime.sendMessage({
    type: MSG.CLOSED, reason, src: CTX.srcTab, win: CTX.srcWin, state: CTX.srcState,
  }).catch(() => {});
  if (CTX.mode === 'overlay') {
    // Target '*': the host page's origin isn't known here, and the message
    // carries nothing but "close".
    parent.postMessage({ tabatha: FRAME_MSG.CLOSE }, '*');
  } else {
    if (reason === 'cancel') {
      try { await chrome.windows.update(CTX.srcWin, { focused: true }); } catch {}
    }
    window.close();
  }
}

async function choose(i) {
  const entry = state.entries[i];
  if (state.done || !entry) return;
  await useCount(entry.kind === 'tab' ? 'switches' : 'reopens'); // (written before Tabatha closes; nothing to wait for when off)
  // The tour's double-tap task, on a page Tabatha can't draw on: opening an ordinary page takes the lesson there.
  if (onbTour && onbTour.step === 'tap' && onbTour.lesson !== false && entry.kind === 'tab' && entry.tab.id !== CTX.srcTab && lessonable(entry.tab) && lessonPlan() && !lessonPlan().here) return lessonGo(entry.tab.id);
  try {
    if (entry.kind === 'star') { // a starred page that isn't open: open it
      if (CTX.mode === 'window') await chrome.windows.update(CTX.srcWin, { focused: true }).catch(() => {});
      await markOwnOpen();
      await chrome.tabs.create({ url: entry.item.url, windowId: CTX.srcWin, active: true });
      return finish('switch');
    }
    if (entry.kind === 'tab') {
      const tab = entry.tab;
      if (tab.id === CTX.srcTab && CTX.mode === 'overlay') return finish('cancel');
      await chrome.tabs.update(tab.id, { active: true });
      if (CTX.mode === 'window' || tab.windowId !== CTX.srcWin) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return finish('switch');
    }
    // Trails: a page its tab moved on from. That tab, if still open, goes back to it (the trail stays as it is and the
    // tab is there now, like the back button); with the tab closed, a new tab opens it and joins the same trail.
    if (entry.item && entry.item.trail && entry.step) {
      const tab = entry.step.tab != null ? state.tabs.find((x) => x.id === entry.step.tab) : null; // (the trail tab's open tab, also after a restart)
      await chrome.runtime.sendMessage({ type: MSG.TRAIL_JUMP, tid: entry.step.tid, i: entry.step.i, url: entry.item.url, ...(tab ? { tabId: tab.id } : {}) }).catch(() => null);
      if (tab) {
        await chrome.tabs.update(tab.id, { url: entry.item.url, active: true });
        if (CTX.mode === 'window' || tab.windowId !== CTX.srcWin) await chrome.windows.update(tab.windowId, { focused: true });
        return finish('switch');
      }
    }
    // Recently closed: restore into the window the user came from.
    if (CTX.mode === 'window') await chrome.windows.update(CTX.srcWin, { focused: true }).catch(() => {});
    const c = entry.item;
    await markOwnOpen();
    if (c.session) await chrome.sessions.restore((c.session.tab || c.session.window).sessionId);
    else await chrome.tabs.create({ url: c.url, windowId: CTX.srcWin, active: true }); // from our own log: reopen the page
    return finish('restore');
  } catch (e) {
    console.warn('[Tabatha] could not open entry:', e && e.message);
    finish('cancel');
  }
}

// Anything destructive takes two presses: the first arms it (the button asks "sure?"), the second acts.
// `key` names what is armed: a saved group, a bookmark, or a quick action.
function armed(key) {
  if (state.armed === key) { state.armed = null; return true; }
  state.armed = key;
  refresh();
  setTimeout(() => { if (state.armed === key) { state.armed = null; if (!state.done) refresh(); } }, 3500);
  return false;
}


// With the keyboard (Del) the selection moves to the next card; with the mouse (x, middle click) the
// view and the selection stay where they are, so nothing jumps.
async function closeTab(entry, { mouse = false } = {}) {
  if (entry && entry.kind === 'star') return star(entry); // Del on a starred, not-open page unstars it
  if (!entry || entry.kind !== 'tab' || state.done) return;
  if (entry.tab.pinned && !armed('pin:' + entry.tab.id)) return void toast(t('pinnedCloseAgain')); // a pinned tab takes two presses
  useCount('closes');
  const id = entry.tab.id;
  const i = state.entries.indexOf(entry);
  const selected = state.entries[state.sel];
  const neighbour = mouse && selected && selected !== entry ? selected
    : [state.entries[i + 1], state.entries[i - 1]].find((e) => e && e.kind === 'tab');
  await animateOut([id]);
  if (id === CTX.srcTab && CTX.mode === 'overlay') return closeHere([id], neighbour);
  try { await chrome.tabs.remove(id); } catch { const c = document.getElementById('opt-t' + id); if (c) c.classList.remove('closing'); return; }
  forgetTab(id, neighbour && neighbour.key, { follow: !mouse });
  // Give Chrome a moment to add it to "Recently closed", then show it there.
  setTimeout(async () => { await loadClosed(); if (!state.done) refresh({ follow: false }); }, 200);
}

// Closing the tab the overlay is drawn on would end Tabatha with it. Instead the background closes it,
// switches to a tab next to it in the same window and opens Tabatha there again, where it was
// (search, window, filter, the selection). `ids` are all the tabs to close, the overlay's tab among them.
async function closeHere(ids, prefer) {
  const gone = new Set(ids);
  const same = (x) => x && x.kind === 'tab' && x.tab.windowId === CTX.srcWin && !gone.has(x.tab.id);
  const next = (same(prefer) ? prefer : null) || state.entries.find(same) || null;
  const nextTab = next ? next.tab : state.tabs.find((x) => x.windowId === CTX.srcWin && !gone.has(x.id));
  if (nextTab) await setResume({ query: state.query, scope: state.scope, starred: state.starOnly, key: 't' + nextTab.id }).catch(() => {});
  chrome.runtime.sendMessage({ type: MSG.CLOSE_HERE, tabIds: ids, next: nextTab ? nextTab.id : null }).catch(() => {});
  state.done = true; // the background closes this page with its tab
}

// The cards of tabs about to close shrink and fade out (skipped when the system asks for less motion).
const CLOSE_MS = 180;
function animateOut(ids) {
  const cards = ids.map((id) => document.getElementById('opt-t' + id)).filter(Boolean);
  if (!cards.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  cards.forEach((c) => c.classList.add('closing'));
  return new Promise((r) => setTimeout(r, CLOSE_MS));
}

function forgetTab(id, keepKey, { follow = true } = {}) {
  const tab = state.tabs.find((x) => x.id === id);
  if (!tab) return;
  state.tabs = state.tabs.filter((x) => x.id !== id);
  state.picked.delete(id);
  state.windows = state.windows
    .map((w) => (w.id === tab.windowId ? { ...w, count: w.count - 1 } : w))
    .filter((w) => w.count > 0);
  refresh({ keepKey, follow });
}

// ------------------------------------------------------------ quick actions
// Tick tabs (the box on a card, Ctrl/Cmd+click, Shift+click for a range, or "Select all" while
// searching), then act on all of them at once. Nothing acts until something is ticked.
// Everything here only calls Chrome's own tab and bookmark APIs.
function pickBox(entry, on) {
  const b = h('button', 'pick' + (on ? ' on' : ''));
  b.type = 'button';
  b.setAttribute('role', 'checkbox');
  b.setAttribute('aria-checked', String(on));
  b.setAttribute('aria-label', t('pickAria'));
  b.title = t('pickTitle');
  b.innerHTML = ICON.check;
  b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) pick(entry, { range: e.shiftKey }); });
  return b;
}
function pick(entry, { range = false } = {}) {
  const id = entry.tab.id;
  const onScreen = state.entries.filter((e) => e.kind === 'tab').map((e) => e.tab.id);
  const a = range && state.lastPick !== null ? onScreen.indexOf(state.lastPick) : -1;
  const b = onScreen.indexOf(id);
  if (a >= 0 && b >= 0) onScreen.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => state.picked.add(x));
  else if (state.picked.has(id)) state.picked.delete(id);
  else state.picked.add(id);
  state.lastPick = id;
  refresh({ keepKey: entry.key });
}
function selectAll() { state.matches.forEach((e) => state.picked.add(e.tab.id)); refresh(); }
function clearPicks() { state.picked.clear(); state.lastPick = null; refresh(); }

// Quick actions act only on ticked tabs. While searching, "Select all N matching tabs" ticks the matches.
function targets() { return state.tabs.filter((x) => state.picked.has(x.id)); }

const ACTIONS = [
  { id: 'close', icon: 'close', label: () => t('actClose'), title: () => t('actCloseTitle'), run: closeMany, confirm: (n, tabs) => n > 1 || tabs.some((x) => x.pinned) },
  { id: 'copy', icon: 'link', label: () => t('actCopy'), title: () => t('actCopyTitle'), run: (tabs) => copyLinks(tabs, 'plain') },
  { id: 'mark', icon: 'bookmark', label: () => t('actBookmark'), title: () => t('actBookmarkTitle'), run: (tabs) => bookmarkTabs(tabs) },
  { id: 'group', icon: 'group', label: () => t('actGroup'), title: () => t('actGroupTitle'), run: (tabs, btn) => groupPopover(tabs, btn) },
  // In "More" (⋯): used less often.
  { id: 'md', more: true, label: () => t('actCopyMd'), title: () => t('actCopyMdTitle'), run: (tabs) => copyLinks(tabs, 'md') },
  { id: 'win', more: true, label: () => t('actNewWindow'), run: moveToWindow },
  { id: 'sleep', more: true, label: () => t('actSleep'), run: sleepTabs },
  { id: 'pin', more: true, label: (tabs) => t(tabs.length && tabs.every((x) => x.pinned) ? 'actUnpin' : 'actPin'), run: pinTabs },
  { id: 'mute', more: true, label: (tabs) => t(tabs.length && tabs.every((x) => x.mutedInfo && x.mutedInfo.muted) ? 'actUnmute' : 'actMute'), run: muteTabs },
];

// The floating pill at the bottom: shows while searching (to tick every match), once tabs are ticked,
// and in the duplicates view (to confirm). It floats over the cards, so nothing below it moves.
function renderActs() {
  document.documentElement.classList.toggle('picking', state.picked.size > 0);
  // The duplicates view offers "Close N copies" until you tick some: then the usual bar acts on just those.
  if (state.dupesView && !state.picked.size) return renderDupesBar();
  if ((state.stale || pfActive()) && !state.picked.size) return renderFilterBar();
  el.acts.classList.remove('filtered');
  const tabs = targets();
  const n = tabs.length;
  const show = n > 0 || (!!state.query && state.matchCount > 1);
  el.acts.hidden = !show;
  el.acts.classList.remove('dupes');
  if (!show) return;
  const allPicked = state.matches.length > 0 && state.matches.every((e) => state.picked.has(e.tab.id));
  el.actsN.textContent = n ? tn('pickedN', n) : '';
  el.actsN.hidden = !n;
  el.selAll.hidden = allPicked || !state.matches.length;
  el.selAll.className = n ? 'lnk' : 'qa primary';
  el.selAll.textContent = state.query ? tn('selAllMatches', state.matches.length) : tn('selAllTabs', state.matches.length);
  el.selNone.hidden = n === 0;
  el.actsBtns.hidden = n === 0; // nothing to act on yet: only the "Select all" button shows
  const more = h('button', 'qa more');
  more.type = 'button';
  more.title = t('actMore');
  more.setAttribute('aria-label', t('actMore'));
  more.innerHTML = ICON.more;
  more.append(h('span', '', t('actMore')));
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!pointerAllowed() || !n) return;
    menu(more, ACTIONS.filter((a) => a.more).map((a) => ({ label: a.label(tabs), fn: () => a.run(targets(), more) })));
  });
  el.actsBtns.replaceChildren(...ACTIONS.filter((a) => !a.more).map((a) => {
    const key = 'act:' + a.id;
    const sure = state.armed === key;
    const b = h('button', 'qa' + (sure ? ' armed' : '') + (a.id === 'close' ? ' danger' : ''));
    b.type = 'button';
    b.insertAdjacentHTML('beforeend', ICON[a.icon]);
    b.append(h('span', '', sure ? t('sureN', n) : a.label(tabs)));
    if (a.title) b.title = a.title();
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!pointerAllowed() || !n) return;
      if (a.confirm && a.confirm(n, tabs) && !armed(key)) return void (tabs.some((x) => x.pinned) && a.id === 'close' && toast(t('pinnedCloseAgain')));
      Promise.resolve(a.run(targets(), b)).catch((err) => toast(t('actFailed'), err));
    });
    return b;
  }), more);
}

// Duplicates: first a view of just the copies (each card says whether it stays or closes), then confirm.
function renderDupesBar() {
  const d = duplicates();
  el.acts.hidden = false;
  el.acts.classList.add('dupes');
  el.actsN.hidden = false;
  el.actsN.textContent = d.length ? tn('dupesSummary', d.length) : t('dupesNone');
  el.selAll.hidden = true;
  el.selNone.hidden = true;
  el.actsBtns.hidden = false;
  const close = h('button', 'qa danger' + (state.armed === 'act:dupes' ? ' armed' : ''));
  close.type = 'button';
  close.insertAdjacentHTML('beforeend', ICON.close);
  close.append(h('span', '', state.armed === 'act:dupes' ? t('sureN', d.length) : tn('dupesClose', d.length)));
  close.disabled = !d.length;
  close.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) closeDupes(); });
  const back = h('button', 'qa');
  back.type = 'button';
  back.append(h('span', '', t('dupesBack')));
  back.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) dupesView(false); });
  el.actsBtns.replaceChildren(close, back);
}
function dupesView(on) {
  state.dupesView = on;
  state.armed = null;
  state.picked.clear();
  refresh({ keepKey: '-' });
  toTop();
}

// Small note at the bottom of the switcher ("Copied 5 links").
let toastTimer = null;
function toast(text, err) {
  if (err) console.warn('[Tabatha]', err && err.message);
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2600);
}

// Reload the tab list after Chrome has acted (pin, mute, move...), keeping the selection.
async function reload() {
  if (state.done) return;
  const key = (state.entries[state.sel] || {}).key;
  await load();
  if (!state.done) refresh({ keepKey: key, follow: false }); // after a click: the view stays put
}

async function closeMany(tabs) {
  const ids = tabs.map((x) => x.id);
  await animateOut(ids);
  const own = CTX.mode === 'overlay' && ids.includes(CTX.srcTab); // closing the tab we sit on: Tabatha reopens next door
  state.picked.clear();
  if (own) return closeHere(ids);
  await chrome.tabs.remove(ids);
  ids.forEach((id) => { state.tabs = state.tabs.filter((x) => x.id !== id); });
  toast(tn('closedN', ids.length));
  setTimeout(async () => { await loadClosed(); await reload(); }, 200);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  // Inside a web page's frame the page may not allow the clipboard API: the old way still works.
  el.clip.value = text;
  el.clip.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  el.clip.value = '';
  el.search.focus({ preventScroll: true });
  return ok;
}
async function copyLinks(tabs, fmt) {
  const md = (s) => String(s || '').replace(/([\[\]])/g, '\\$1');
  const text = tabs.map((x) => (fmt === 'md' ? `- [${md(x.title || hostOf(urlOf(x)))}](${urlOf(x)})` : urlOf(x))).join('\n');
  toast((await copyText(text)) ? tn('copiedN', tabs.length) : t('copyFailed'));
}

async function moveToWindow(tabs) {
  const [first, ...rest] = tabs;
  const w = await chrome.windows.create({ tabId: first.id, focused: true });
  if (rest.length) await chrome.tabs.move(rest.map((x) => x.id), { windowId: w.id, index: -1 });
  state.picked.clear();
  finish('switch');
}

// Group: a small card asks for a name (the search word to start with) and one of Chrome's colours.
function groupPopover(tabs, anchor, suggest = '') {
  const ids = tabs.filter((x) => !x.pinned).map((x) => x.id); // Chrome can't group pinned tabs
  if (!ids.length) return toast(t('groupPinned'));
  const win = tabs.find((x) => !x.pinned).windowId;
  nameColorPopover(anchor, { title: (suggest || state.query.trim()).slice(0, 40), color: 'blue', okLabel: tn('groupCreate', ids.length), note: state.groupsOn ? '' : t('groupNeedsPerm') }, async (title, color) => {
    // Naming and colouring a group needs the optional tab-groups permission: ask once, here.
    if (!state.groupsOn) await enableGroups();
    const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: win } });
    if (state.groupsOn) await chrome.tabGroups.update(gid, { title, color }).catch(() => {});
    state.picked.clear();
    toast(tn('groupedN', ids.length));
    await reload();
  });
}

// Unloading a tab makes Chrome swap it out for a moment, which would jolt the switcher. So a tab put to
// sleep here is only marked (a moon on its card); it is unloaded as Tabatha closes. Clicking again unmarks.
async function sleepTabs(tabs) {
  const can = tabs.filter((x) => !x.active && !x.discarded); // Chrome won't unload the tab you're looking at
  if (!can.length) return toast(t('sleptNone'));
  const undo = can.every((x) => state.toSleep.has(x.id));
  can.forEach((x) => (undo ? state.toSleep.delete(x.id) : state.toSleep.add(x.id)));
  state.picked.clear();
  toast(undo ? t('sleepUndone') : tn('sleepLaterN', can.length));
  refresh();
}

async function pinTabs(tabs) {
  const pin = !tabs.every((x) => x.pinned);
  for (const x of tabs) await chrome.tabs.update(x.id, { pinned: pin }).catch(() => {});
  toast(tn(pin ? 'pinnedN' : 'unpinnedN', tabs.length));
  await reload();
}

async function muteTabs(tabs) {
  const mute = !tabs.every((x) => x.mutedInfo && x.mutedInfo.muted);
  for (const x of tabs) await chrome.tabs.update(x.id, { muted: mute }).catch(() => {});
  toast(tn(mute ? 'mutedN' : 'unmutedN', tabs.length));
  await reload();
}

// Pages open more than once (same address, ignoring the #part and a trailing slash).
function dupeUrls() {
  const n = new Map();
  for (const x of state.tabs) { const k = normalizeUrl(urlOf(x)); if (k && /^https?:|^file:/.test(urlOf(x))) n.set(k, (n.get(k) || 0) + 1); }
  return new Set([...n].filter(([, c]) => c > 1).map(([k]) => k));
}
// The same page open more than once: keep one (pinned first, then the most recently used), close the rest.
function duplicates() {
  const seen = new Map();
  const dupes = [];
  const order = [...state.tabs].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)); // state.tabs is most recent first
  for (const x of order) {
    const k = normalizeUrl(urlOf(x));
    if (!k || !/^https?:|^file:/.test(urlOf(x))) continue;
    if (seen.has(k)) dupes.push(x); else seen.set(k, x);
  }
  return dupes;
}
async function closeDupes() {
  if (!state.dupesView) return dupesView(true); // first show which tabs are copies
  const d = duplicates();
  if (!d.length || !armed('act:dupes')) return;
  state.dupesView = false;
  await closeMany(d);
}

// Bookmark tabs into the folder used last (the bookmarks bar at first). Several tabs at once go
// into a new folder named after the search, so they stay together.
async function bookmarkTabs(tabs, folderName = '') {
  if (!state.marksOn && !(await enableMarks())) return;
  const tree = await marks.getTree();
  const folder = marks.defaultFolder(tree, state.folder);
  if (!folder) return toast(t('actFailed'));
  let parent = folder;
  if (tabs.length > 1) parent = await marks.create(folder.id, folderName || state.query.trim() || t('marksFolderName', new Date().toLocaleDateString()));
  const n = await addMarks(parent.id, tabs);
  if (!n && parent !== folder) await marks.remove(parent.id).catch(() => {}); // nothing went in: no empty folder left behind
  state.picked.clear();
  state.openFolders.add(folder.id).add(parent.id);
  toast(n ? tn('bookmarkedN', n, folder.title || t('paneMarks')) : t('actFailed'));
  await loadMarks();
  openPanel('marks');
}

// Bookmark tabs into a folder, in order. A page Chrome won't bookmark is skipped. Resolves to how many were added.
async function addMarks(folderId, tabs) {
  let n = 0;
  for (const x of tabs) { try { await marks.create(folderId, x.title || hostOf(urlOf(x)), urlOf(x)); n++; } catch {} }
  return n;
}

function quickActions(entry) {
  const box = h('div', 'quick');
  const mk = (icon, title, fn) => {
    const b = h('button', 'qbtn');
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = ICON[icon];
    b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn().catch((err) => toast(t('actFailed'), err)); });
    return b;
  };
  box.append(
    mk('link', t('copyLink'), () => copyLinks([entry.tab], 'plain')),
    mk('bookmark', t('bookmarkThis'), () => bookmarkTabs([entry.tab])),
  );
  if (!entry.tab.active && !entry.tab.discarded) box.append(mk('moon', t(state.toSleep.has(entry.tab.id) ? 'sleepUndo' : 'sleepThis'), () => sleepTabs([entry.tab])));
  return box;
}

// ------------------------------------------------------------ right panel
// Like a layers panel: closed tab groups Tabatha saved, and Chrome's bookmarks. Opens by itself on
// wide screens until the user closes it (remembered), and from "Groups & bookmarks" in the toolbar.
function openPanel(tab) {
  state.panel = true;
  if (tab) state.ptab = tab;
  updateView({ panel: true, ptab: state.ptab }).catch(() => {});
  render();
}
function closePanel() {
  state.panel = false;
  updateView({ panel: false }).catch(() => {});
  render();
}

async function loadMarks() {
  state.marksOn = marks.hasApi();
  state.tree = null;
  if (!state.marksOn) return;
  try { state.tree = await marks.getTree(); } catch { state.tree = null; }
}
async function enableMarks() {
  asking = true;
  const ok = await marks.enable();
  asking = false;
  window.focus();
  if (!ok || state.done) return false;
  await loadMarks();
  state.ptab = 'marks';
  render();
  return true;
}

const panelBtn = (cls, icon, title, fn) => {
  const b = h('button', 'pb ' + (cls || ''));
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = ICON[icon];
  b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn(e); });
  return b;
};
const note = (text, ...extra) => { const d = h('div', 'pnote'); d.append(h('p', '', text), ...extra); return d; };

function renderPanel() {
  el.panel.hidden = !state.panel;
  el.body.classList.toggle('with-panel', state.panel);
  if (!state.panel) return;
  for (const b of el.panel.querySelectorAll('.ptab')) b.setAttribute('aria-selected', String(b.dataset.ptab === state.ptab));
  el.ptabGroupsN.textContent = state.saved.length ? String(state.saved.length) : '';
  el.paneGroups.hidden = state.ptab !== 'groups';
  el.paneMarks.hidden = state.ptab !== 'marks';
  if (state.ptab === 'groups') renderGroupsPane(); else renderMarksPane();
}

// Every tab group: the open ones (Chrome's order, drag to move them in the tab strip too), then the
// saved ones (closed groups Tabatha kept; drag to order them here). All folded until opened.
function liveGroups() {
  const order = new Map(); // first tab position of each group, window by window
  for (const x of [...state.tabs].sort((a, b) => a.windowId - b.windowId || a.index - b.index)) if (x.groupId >= 0 && !order.has(x.groupId)) order.set(x.groupId, order.size);
  return [...state.groupInfo.values()]
    .map((g) => ({ ...g, tabs: state.tabs.filter((x) => x.groupId === g.id).sort((a, b) => a.index - b.index) }))
    .filter((g) => g.tabs.length)
    .sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
}
function savedGroups() {
  const pos = new Map(state.gorder.map((id, i) => [id, i]));
  return [...state.saved].sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : -1) - (pos.has(b.id) ? pos.get(b.id) : -1) || b.t - a.t);
}

function renderGroupsPane() {
  const q = state.query.trim().toLowerCase();
  if (!state.groupsOn) {
    return el.paneGroups.replaceChildren(note(t('groupsPaneOff'), button(t('groupsOn'), 'primary', enableGroups)));
  }
  const live = liveGroups().filter((g) => !q || matches(q, g.title, ...g.tabs.flatMap((x) => [x.title, urlOf(x)])));
  const saved = savedGroups().filter((g) => !q || matches(q, g.title, ...g.tabs.flatMap((x) => [x.ti, x.u])));
  if (!live.length && !saved.length) return el.paneGroups.replaceChildren(note(q ? t('groupsPaneNoMatch') : t('groupsPaneEmpty')));
  const out = [];
  if (live.length) out.push(h('h4', 'phead', t('groupsOpenH')), ...live.map((g) => groupRow(g, 'live')));
  if (saved.length) out.push(h('h4', 'phead', t('groupsSavedH')), ...saved.map((g) => groupRow(g, 'saved')));
  el.paneGroups.replaceChildren(...out);
}

let dragGroup = null; // { kind, id } while a group row is being dragged
function groupRow(g, kind) {
  const key = (kind === 'live' ? 'lg' : 'sg') + g.id;
  const open = state.openFolders.has(key) || !!state.query.trim();
  const row = h('div', 'layer ' + kind + (open ? ' open' : ''));
  const head = h('div', 'lhead');
  head.draggable = true;
  const grip = h('span', 'grip'); grip.innerHTML = ICON.grip;
  head.append(grip, panelBtn('chev', 'chevron', t(open ? 'collapse' : 'expand'), () => { state.openFolders.has(key) ? state.openFolders.delete(key) : state.openFolders.add(key); renderPanel(); }));
  const dot = h('span', 'dot');
  dot.style.setProperty('--gc', GROUP_HEX[g.color] || GROUP_HEX.grey);
  const name = h('button', 'lname');
  name.type = 'button';
  const title = g.title || t('unnamedGroup');
  name.title = kind === 'live' ? title : t('reopenGroup', tn('tabs', g.tabs.length));
  name.append(dot, h('span', 'ltitle', title), h('span', 'n', String(g.tabs.length)));
  name.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    if (kind === 'live') { state.openFolders.has(key) ? state.openFolders.delete(key) : state.openFolders.add(key); return renderPanel(); }
    reopenSaved(g).catch(() => {});
  });
  head.append(name, panelBtn('more', 'more', t('groupMenu'), (ev) => (kind === 'live' ? liveGroupMenu(g.id, ev.currentTarget) : savedGroupMenu(g, ev.currentTarget))));
  // Drag to reorder (within open groups, or within saved groups).
  head.addEventListener('dragstart', (e) => { dragGroup = { kind, id: g.id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', title); row.classList.add('dragging'); });
  head.addEventListener('dragend', () => { dragGroup = null; row.classList.remove('dragging'); });
  row.addEventListener('dragover', (e) => { if (dragGroup && dragGroup.kind === kind && dragGroup.id !== g.id) { e.preventDefault(); row.classList.add('drop'); } });
  row.addEventListener('dragleave', () => row.classList.remove('drop'));
  row.addEventListener('drop', (e) => { e.preventDefault(); row.classList.remove('drop'); if (dragGroup && dragGroup.kind === kind && pointerAllowed()) moveGroup(dragGroup.id, g, kind).catch((err) => toast(t('actFailed'), err)); });
  row.append(head);
  if (open) {
    const ul = h('ul', 'litems');
    for (const tb of g.tabs) {
      const u = kind === 'live' ? urlOf(tb) : tb.u, ti = kind === 'live' ? tb.title : tb.ti;
      const li = h('li');
      const b = h('button', 'litem');
      b.type = 'button';
      b.title = (ti || '') + '\n' + u;
      const img = h('img'); img.src = favicon(u); img.alt = '';
      b.append(img, h('span', '', ti || hostOf(u)));
      b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) openUrlHere(u); });
      li.append(b);
      ul.append(li);
    }
    row.append(ul);
  }
  return row;
}

// Open a saved group again and close Tabatha. Runs once: a double click must not open the group twice.
let reopening = false;
async function reopenSaved(g) {
  if (reopening || state.done) return;
  reopening = true;
  try {
    if (CTX.mode === 'window') await chrome.windows.update(CTX.srcWin, { focused: true }).catch(() => {});
    await markOwnOpen();
    await reopenGroup(g, CTX.srcWin);
  } finally { finish('restore'); }
}

// Dropped group `id` onto group `target`: open groups move in Chrome's tab strip; saved ones only in the panel.
async function moveGroup(id, target, kind) {
  if (kind === 'saved') {
    const ids = savedGroups().map((g) => g.id).filter((x) => x !== id);
    ids.splice(ids.indexOf(target.id), 0, id);
    state.gorder = ids;
    updateView({ gorder: ids }).catch(() => {});
    return renderPanel();
  }
  const groups = liveGroups();
  const from = groups.findIndex((g) => g.id === id), to = groups.findIndex((g) => g.id === target.id);
  const tt = target.tabs;
  const index = from < to && target.windowId === groups[from].windowId ? tt[tt.length - 1].index : tt[0].index;
  await chrome.tabGroups.move(id, { windowId: target.windowId, index });
  await reload();
}

// A small menu next to a button: [{ label, fn, danger, sure }]; `sure` items ask again before acting.
function menu(anchor, items) {
  if (closeIfOpen(anchor)) return; // a second click on the same button closes its menu
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  const m = h('div', 'menu');
  m.setAttribute('role', 'menu');
  for (const it of items) {
    if (!it) { m.append(h('hr')); continue; }
    const b = h('button', 'mi' + (it.danger ? ' danger' : ''), it.label);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    let armedOnce = false;
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!pointerAllowed()) return;
      if (it.sure && !armedOnce) { armedOnce = true; b.textContent = it.sure; b.classList.add('armed'); return; }
      m.remove();
      try { await it.fn(); } catch (err) { toast(t('actFailed'), err); }
    });
    m.append(b);
  }
  m.addEventListener('click', (e) => e.stopPropagation());
  m._anchor = anchor;
  el.app.append(m);
  const r = anchor.getBoundingClientRect();
  const w = 230;
  m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
  const below = r.bottom + 6, h0 = m.offsetHeight;
  m.style.top = (below + h0 > window.innerHeight - 8 ? Math.max(8, r.top - h0 - 6) : below) + 'px';
  // A press anywhere else closes it; a press on its own button is left to that button's click (which closes it).
  const close = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', close, true); } };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
  m.querySelector('button').focus({ preventScroll: true });
}
// Is a menu or card already open from this button? Then close it and say so.
function closeIfOpen(anchor) {
  const open = [...document.querySelectorAll('.pop, .menu')].find((x) => x._anchor === anchor);
  if (!open) return false;
  open.remove();
  el.search.focus({ preventScroll: true });
  return true;
}

// Rename / recolour: the name + colour card, used for open and saved groups.
function nameColorPopover(anchor, { title, color, okLabel, note: fine }, save) {
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  const pop = h('form', 'pop');
  const name = h('input');
  name.value = title || '';
  name.placeholder = t('groupNamePh');
  name.setAttribute('aria-label', t('groupName'));
  let col = color || 'blue';
  const sw = h('div', 'swatches');
  for (const c of GROUP_COLORS) {
    const b = h('button', 'sw' + (c === col ? ' on' : ''));
    b.type = 'button';
    b.style.setProperty('--gc', GROUP_HEX[c]);
    b.setAttribute('aria-label', c);
    b.addEventListener('click', (e) => { e.stopPropagation(); col = c; sw.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
    sw.append(b);
  }
  const row = h('div', 'row');
  const ok = h('button', 'btn primary small', okLabel || t('save'));
  ok.type = 'submit';
  row.append(h('span', 'grow'), button(t('cancel'), 'quiet small', () => pop.remove()), ok);
  pop.append(h('label', '', t('groupName')), name, sw, ...(fine ? [h('p', 'pfine', fine)] : []), row);
  pop.addEventListener('click', (e) => e.stopPropagation());
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.remove(); el.search.focus(); } });
  pop.addEventListener('submit', async (e) => { e.preventDefault(); pop.remove(); try { await save(name.value.trim().slice(0, 60), col); } catch (err) { toast(t('actFailed'), err); } });
  el.app.append(pop);
  // Next to the button: below it if there is room, else above (the actions pill sits at the bottom).
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(12, Math.min(window.innerWidth - 302, r.right - 290)) + 'px';
  const ph = pop.offsetHeight;
  pop.style.top = (r.bottom + 6 + ph > window.innerHeight - 8 ? Math.max(8, r.top - ph - 8) : r.bottom + 6) + 'px';
  setTimeout(() => { name.focus(); name.select(); }, 0);
}

// What you can do with a section that is not a Chrome tab group (a site, a time span, "Ungrouped"): the group menu's
// actions minus rename/recolour and ungroup. "Make a tab group" is left out when its tabs already are one group.
function sectionMenu(sec, anchor) {
  const tabs = sec.entries.filter((e) => e.kind === 'tab').map((e) => e.tab);
  if (!tabs.length) return;
  const one = tabs[0].groupId >= 0 && tabs.every((x) => x.groupId === tabs[0].groupId);
  menu(anchor, [
    { label: t('gmSelect'), fn: () => { tabs.forEach((x) => state.picked.add(x.id)); refresh(); } },
    { label: t('smBookmark'), fn: () => bookmarkTabs(tabs, sec.title) },
    ...(one || sec.pin ? [] : [{ label: t('wmGroup'), fn: () => groupPopover(tabs, anchor, sec.site ? sec.title : '') }]), // Chrome can't group pinned tabs
    { label: t('gmWindow'), fn: () => moveToWindow(tabs) },
    { label: t('gmSleep'), fn: () => sleepTabs(tabs) },
    null,
    { label: t('smClose'), danger: true, sure: tn('smCloseSure', tabs.length), fn: () => closeMany(tabs) },
  ]);
}

// What you can do with an open Chrome tab group.
function liveGroupMenu(gid, anchor) {
  const g = liveGroups().find((x) => x.id === gid);
  if (!g) return;
  const ids = g.tabs.map((x) => x.id);
  const name = g.title || t('unnamedGroup');
  const closeTabs = async () => {
    const own = CTX.mode === 'overlay' && ids.includes(CTX.srcTab);
    await chrome.tabs.remove(ids.filter((id) => !own || id !== CTX.srcTab));
    if (own) await chrome.tabs.remove(CTX.srcTab);
  };
  menu(anchor, [
    { label: t('gmRename'), fn: () => nameColorPopover(anchor, { title: g.title, color: g.color }, async (title, color) => { await chrome.tabGroups.update(gid, { title, color }); await reload(); }) },
    { label: t('gmSelect'), fn: () => { ids.forEach((id) => state.picked.add(id)); refresh(); } },
    { label: t('gmBookmark'), fn: () => bookmarkTabs(g.tabs, name) },
    { label: t('gmWindow'), fn: async () => {
      const w = await chrome.windows.create({ focused: true });
      await chrome.tabGroups.move(gid, { windowId: w.id, index: -1 });
      const blank = (await chrome.tabs.query({ windowId: w.id })).find((x) => x.groupId !== gid);
      if (blank) await chrome.tabs.remove(blank.id).catch(() => {});
      finish('switch');
    } },
    { label: t('gmSleep'), fn: () => sleepTabs(g.tabs) },
    null,
    { label: t('gmUngroup'), fn: async () => { const rec = await recordFor(gid); await chrome.tabs.ungroup(ids); if (rec) setTimeout(() => removeSavedGroup(rec.id).catch(() => {}), 1200); await reload(); } },
    { label: t('gmClose'), danger: true, sure: t('gmCloseSure', ids.length), fn: async () => { await closeTabs(); setTimeout(() => reload(), 900); } },
    { label: t('gmDelete'), danger: true, sure: t('gmDeleteSure', ids.length), fn: async () => {
      const rec = await recordFor(gid);
      const own = CTX.mode === 'overlay' && ids.includes(CTX.srcTab);
      if (!own) {
        await closeTabs();
        if (rec) setTimeout(() => removeSavedGroup(rec.id).then(() => reload()).catch(() => {}), 1200);
        return;
      }
      // Closing the tab Tabatha sits on ends this page, so nothing can run after it: close the other tabs,
      // let the group sync settle (the group is still open), forget the saved copy, then close that tab.
      const others = ids.filter((id) => id !== CTX.srcTab);
      if (others.length) await chrome.tabs.remove(others).catch(() => {}); // one may have closed meanwhile
      await new Promise((r) => setTimeout(r, LIMITS.GROUP_SYNC_MS + 400));
      if (rec) await removeSavedGroup(rec.id).catch(() => {});
      await chrome.tabs.remove(CTX.srcTab);
    } },
  ]);
}

// What you can do with a saved (closed) group.
function savedGroupMenu(g, anchor) {
  const name = g.title || t('unnamedGroup');
  menu(anchor, [
    { label: t('gmReopen'), fn: () => reopenSaved(g) },
    { label: t('gmRename'), fn: () => nameColorPopover(anchor, { title: g.title, color: g.color }, async (title, color) => { await updateSavedGroup(g.id, { title, color }); await loadGroups(); refresh(); }) },
    { label: t('gmBookmark'), fn: () => bookmarkTabs(g.tabs.map((x) => ({ title: x.ti, url: x.u })), name) },
    null,
    { label: t('gmForget'), danger: true, sure: t('gmForgetSure'), fn: async () => { await removeSavedGroup(g.id); state.saved = state.saved.filter((x) => x.id !== g.id); refresh(); } },
  ]);
}

// Open a page in the window Tabatha was opened from, or switch to it if a tab already has it.
async function openUrlHere(url) {
  const k = normalizeUrl(url);
  const tab = state.tabs.find((x) => normalizeUrl(urlOf(x)) === k);
  try {
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      if (CTX.mode === 'window' || tab.windowId !== CTX.srcWin) await chrome.windows.update(tab.windowId, { focused: true });
    } else {
      if (CTX.mode === 'window') await chrome.windows.update(CTX.srcWin, { focused: true }).catch(() => {});
      await markOwnOpen();
      await chrome.tabs.create({ url, windowId: CTX.srcWin, active: true });
    }
  } catch {}
  finish('switch');
}

// "Move it out of bookmarks": the tab is opened first (in the background), and the bookmark is only
// removed once it exists, so an address Chrome refuses never costs the bookmark.
async function openAndRemove(n) {
  const k = normalizeUrl(n.url);
  let tab = state.tabs.find((x) => normalizeUrl(urlOf(x)) === k);
  try { if (!tab) { await markOwnOpen(); tab = await chrome.tabs.create({ url: n.url, windowId: CTX.srcWin, active: false }); } }
  catch (err) { return toast(t('actFailed'), err); }
  await marks.remove(n.id).catch(() => {});
  try {
    await chrome.tabs.update(tab.id, { active: true });
    if (CTX.mode === 'window' || tab.windowId !== CTX.srcWin) await chrome.windows.update(tab.windowId, { focused: true });
  } catch {}
  finish('switch');
}

function renderMarksPane() {
  if (!state.marksOn) {
    return el.paneMarks.replaceChildren(note(t('marksPaneOff'), button(t('marksOn'), 'primary', enableMarks), h('p', 'pfine', t('marksPaneOffNote'))));
  }
  if (!state.tree) return el.paneMarks.replaceChildren(note(t('marksLoadFailed')));
  const q = state.query.trim().toLowerCase();
  const top = h('div', 'ptools');
  if (state.picked.size) top.append(button(tn('marksAddPicked', state.picked.size), 'primary small', () => bookmarkTabs(targets())));
  if (q) {
    const found = marks.search(state.tree, q);
    const list = found.length ? found.map((n) => markRow(n, true)) : [note(t('marksNoMatch'))];
    return el.paneMarks.replaceChildren(top, ...list);
  }
  let shown = 0;
  const walk = (n) => {
    if (shown > LIMITS.MAX_BOOKMARKS_SHOWN) return [];
    if (!n.children) { shown++; return [markRow(n, false)]; }
    const open = state.openFolders.has(n.id);
    const rows = [folderRow(n, open)];
    if (open) n.children.forEach((c) => rows.push(...walk(c)));
    return rows;
  };
  el.paneMarks.replaceChildren(top, ...state.tree.roots.flatMap(walk));
}

function folderRow(n, open) {
  const row = h('div', 'mrow folder' + (state.folder === n.id ? ' last' : ''));
  row.style.setProperty('--d', String(n.depth));
  row.append(panelBtn('chev' + (open ? ' open' : ''), 'chevron', t(open ? 'collapse' : 'expand'), () => toggleFolder(n.id)));
  const name = h('button', 'mname');
  name.type = 'button';
  name.innerHTML = ICON.folder;
  name.append(h('span', 'ltitle', n.title || t('untitled')), h('span', 'n', String(n.children.length)));
  name.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) toggleFolder(n.id); });
  row.append(name);
  if (state.editing === n.id) return editRow(n);
  row.append(panelBtn('more', 'more', t('folderMenu'), (ev) => folderMenu(n, ev.currentTarget)));
  if (n.depth > 0) dragMark(row, n);
  // Drop tabs here to bookmark them in this folder; drop a bookmark or folder here to move it inside.
  row.addEventListener('dragover', (e) => {
    const tabsIn = e.dataTransfer.types.includes('application/x-tabatha-tabs');
    if (tabsIn || canDropMark(n, true)) { e.preventDefault(); row.classList.add('drop'); }
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop'));
  row.addEventListener('drop', async (e) => {
    e.preventDefault();
    row.classList.remove('drop');
    if (dragMarkId) return dropMark(n, true);
    let ids = [];
    try { ids = JSON.parse(e.dataTransfer.getData('application/x-tabatha-tabs')); } catch {}
    const tabs = state.tabs.filter((x) => ids.includes(x.id));
    if (!tabs.length || !pointerAllowed()) return;
    const added = await addMarks(n.id, tabs);
    state.folder = n.id;
    updateView({ folder: n.id }).catch(() => {});
    state.openFolders.add(n.id);
    state.picked.clear();
    toast(added ? tn('bookmarkedN', added, n.title) : t('actFailed'));
    await loadMarks();
    refresh();
  });
  return row;
}
// Drag bookmarks and folders to reorder them, or onto a folder to move them in (Chrome's real order).
let dragMarkId = null;
function dragMark(row, n) {
  row.draggable = true;
  row.addEventListener('dragstart', (e) => { e.stopPropagation(); dragMarkId = n.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.title || n.url || ''); row.classList.add('dragging'); });
  row.addEventListener('dragend', () => { dragMarkId = null; row.classList.remove('dragging'); });
}
function canDropMark(target, into) {
  if (!dragMarkId || dragMarkId === target.id || !state.tree) return false;
  const moving = state.tree.byId.get(dragMarkId);
  if (!moving) return false;
  const dest = into ? target : state.tree.byId.get(target.parentId);
  return !!dest && !(moving.children && marks.contains(moving, dest.id)); // never into itself
}
async function dropMark(target, into) {
  const id = dragMarkId;
  dragMarkId = null;
  if (!id || !pointerAllowed()) return;
  try {
    if (into) { await marks.move(id, target.id); state.openFolders.add(target.id); }
    else {
      const parent = state.tree.byId.get(target.parentId);
      const moving = state.tree.byId.get(id);
      let index = parent.children.findIndex((c) => c.id === target.id);
      if (moving.parentId === parent.id && parent.children.findIndex((c) => c.id === id) < index) index--; // Chrome counts after removing it
      await marks.move(id, parent.id, Math.max(0, index));
    }
  } catch (err) { toast(t('actFailed'), err); }
  await loadMarks();
  renderPanel();
}

// ⋯ on a folder: rename, new folder inside, bookmark the ticked tabs here, delete (says what it holds).
function folderMenu(n, anchor) {
  const inside = marks.countIn(n);
  const top = n.depth === 0; // the bookmarks bar, Other bookmarks: Chrome's own, can't be renamed or deleted
  menu(anchor, [
    ...(top ? [] : [{ label: t('rename'), fn: () => { state.editing = n.id; renderPanel(); } }]),
    { label: t('newFolder'), fn: () => newFolder(n) },
    ...(state.picked.size ? [{ label: tn('marksAddHere', state.picked.size), fn: async () => {
      const added = await addMarks(n.id, targets());
      state.folder = n.id; updateView({ folder: n.id }).catch(() => {});
      state.openFolders.add(n.id); state.picked.clear();
      toast(added ? tn('bookmarkedN', added, n.title) : t('actFailed')); await loadMarks(); refresh();
    } }] : []),
    ...(top ? [] : [null, { label: t('folderDelete'), danger: true, sure: inside ? tn('folderDeleteSure', inside) : t('gmForgetSure'), fn: async () => {
      await marks.removeFolder(n.id); state.openFolders.delete(n.id); await loadMarks(); refresh();
    } }]),
  ]);
}

function toggleFolder(id) {
  state.openFolders.has(id) ? state.openFolders.delete(id) : state.openFolders.add(id);
  renderPanel();
}
async function newFolder(parent) {
  const f = await marks.create(parent.id, t('newFolderName')).catch(() => null);
  if (!f) return toast(t('actFailed'));
  state.openFolders.add(parent.id);
  await loadMarks();
  state.editing = f.id;
  state.newFolder = f.id;
  renderPanel();
}
// Cancel an edit; a folder made a moment ago by "New folder" is removed again (it was never named).
async function cancelEdit() {
  const id = state.editing;
  state.editing = null;
  if (id && id === state.newFolder) { state.newFolder = null; await marks.remove(id).catch(() => {}); await loadMarks(); }
  renderPanel();
  el.search.focus({ preventScroll: true });
}

const isBookmarklet = (url) => /^\s*javascript:/i.test(url || '');
function markRow(n, flat) {
  if (state.editing === n.id) return editRow(n);
  const row = h('div', 'mrow');
  if (!flat) {
    dragMark(row, n);
    row.addEventListener('dragover', (e) => { if (canDropMark(n, false)) { e.preventDefault(); row.classList.add('drop-before'); } });
    row.addEventListener('dragleave', () => row.classList.remove('drop-before'));
    row.addEventListener('drop', (e) => { e.preventDefault(); row.classList.remove('drop-before'); if (dragMarkId) dropMark(n, false); });
  }
  row.style.setProperty('--d', String(flat ? 0 : n.depth));
  const name = h('button', 'mname');
  name.type = 'button';
  name.title = n.title + '\n' + n.url;
  const img = h('img'); img.src = favicon(n.url); img.alt = '';
  name.append(img, h('span', 'ltitle', n.title || hostOf(n.url)));
  if (flat) { const f = state.tree.byId.get(n.parentId); if (f) name.append(h('span', 'n', f.title)); }
  // Chrome refuses javascript: addresses from an extension, so a bookmarklet can't be opened (or moved out) from here.
  const bookmarklet = isBookmarklet(n.url);
  name.addEventListener('click', (e) => { e.stopPropagation(); if (!pointerAllowed()) return; if (bookmarklet) toast(t('bookmarkletTip')); else openUrlHere(n.url); });
  row.append(name, panelBtn('', 'edit', t('editMark'), () => { state.editing = n.id; renderPanel(); }));
  if (!bookmarklet) {
    row.append(panelBtn('', 'out', t('openRemove'), () => openAndRemove(n)));
  }
  const key = 'bm' + n.id;
  row.append(state.armed === key
    ? button(t('removeQ'), 'danger small', () => deleteMark(n))
    : panelBtn('x', 'trash', t('deleteMark'), () => deleteMark(n)));
  return row;
}
async function deleteMark(n) {
  if (!armed('bm' + n.id)) return;
  await marks.remove(n.id).catch(() => toast(t('actFailed')));
  await loadMarks();
  refresh();
}

// Edit a bookmark (title, address, folder) or rename a folder, right in the panel.
function editRow(n) {
  const form = h('form', 'medit');
  form.style.setProperty('--d', String(n.depth));
  const title = h('input');
  title.value = n.title;
  title.setAttribute('aria-label', t('markTitle'));
  title.placeholder = t('markTitle');
  form.append(title);
  let url = null, where = null;
  if (n.url) {
    url = h('input');
    url.value = n.url;
    url.setAttribute('aria-label', t('markUrl'));
    url.placeholder = 'https://';
    where = h('select');
    where.setAttribute('aria-label', t('moveTo'));
    for (const f of marks.folders(state.tree)) {
      const o = h('option', '', '  '.repeat(f.depth) + (f.title || t('untitled')));
      o.value = f.id;
      if (f.id === n.parentId) o.selected = true;
      where.append(o);
    }
    form.append(url, where);
  }
  const row = h('div', 'row');
  row.append(h('span', 'grow'), button(t('cancel'), 'quiet small', () => cancelEdit()));
  const save = h('button', 'btn primary small', t('save'));
  save.type = 'submit';
  row.append(save);
  form.append(row);
  form.addEventListener('click', (e) => e.stopPropagation());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pointerAllowed() && e.submitter) return;
    try {
      const changes = { title: title.value.trim() };
      if (url) {
        const u = url.value.trim();
        if (u !== n.url) { // an address it already had (a bookmarklet's, say) is kept as it is
          if (!/^(https?|file|chrome|about|ftp):/i.test(u)) { url.focus(); return toast(t('badUrl')); }
          changes.url = u;
        }
      }
      await marks.update(n.id, changes);
      if (where && where.value !== n.parentId) { await marks.move(n.id, where.value); state.openFolders.add(where.value); }
    } catch (err) { toast(t('actFailed'), err); }
    state.editing = null;
    state.newFolder = null;
    await loadMarks();
    renderPanel();
    el.search.focus({ preventScroll: true });
  });
  setTimeout(() => title.focus(), 0);
  return form;
}

// ---------------------------------------------------------------- dialogs
// Two dialogs live in the switcher: the first-run tour and the review prompt. While one is
// open it owns the keyboard (Esc closes it, not the switcher). Neither is shown while Alt is
// still held from the shortcut, so a quick Alt+Q flick is never interrupted.
let asking = false; // a browser permission prompt is open: its focus change must not close us

const K = (win, mac) => h('kbd', '', IS_MAC && mac ? mac : win);
const para = (...parts) => { const p = h('p'); p.append(...parts); return p; };
const button = (label, cls, fn) => { const b = h('button', 'btn ' + (cls || ''), label); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn(); }); return b; };

function showDialog(kind, nodes) {
  state.modal = kind;
  el.modal.className = 'modal-back'; // nothing left over from the first-run tour's card
  el.dialog.className = 'dialog';
  el.dialog.removeAttribute('data-at');
  el.dialog.removeAttribute('data-side'); // a tour card's place and arrow: the next dialog is centred (1.3.8: the Pro step
  el.dialog.style.left = el.dialog.style.top = ''; // opened where the walkthrough's last card was, cut off at the bottom)
  el.dialog.setAttribute('aria-modal', 'true');
  el.dialog.replaceChildren(...nodes);
  el.modal.hidden = false;
  el.modal.classList.toggle('tour', kind === 'tour');
  el.dialog.classList.toggle('manual', kind === 'tour');
  el.dialog.classList.toggle('cap', kind === 'cap');
  el.dialog.classList.toggle('restore', kind === 'restore');
  const first = el.dialog.querySelector('textarea, .primary') || el.dialog.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}
function closeDialog() {
  state.modal = null;
  el.modal.hidden = true;
  document.querySelectorAll('.tour-hl').forEach((n) => n.classList.remove('tour-hl'));
  el.search.focus({ preventScroll: true });
  if (onbTour && !state.done) onbShow(); // a dialog opened during the first-run tour (Settings, say): its card comes back
}
function whenTapMode(fn) {
  const t0 = performance.now();
  const tick = () => {
    if (state.done || state.modal || el.search.value) return; // closed, or already busy: don't interrupt
    if (!state.holding) return fn();
    if (performance.now() - t0 < 10000) setTimeout(tick, 150); // Alt still held from the shortcut: wait for the release
  };
  setTimeout(tick, 350);
}

// Asks for the optional tabGroups permission (needs a click). Granting it makes Chrome
// tab groups appear as sections, and lets Tabatha keep groups after they are closed.
async function enableGroups() {
  if (state.groupsOn) return true;
  asking = true;
  let ok = false;
  try { ok = await chrome.permissions.request({ permissions: ['tabGroups'] }); } catch {}
  asking = false;
  window.focus();
  if (!ok || state.done) return false;
  chrome.runtime.sendMessage({ type: MSG.GROUPS }).catch(() => {});
  await load();
  refresh();
  if (state.modal === 'tour') tourStep(tourAt); // redraw the step: it now says the groups are on
  return true;
}

// ---- the walkthrough: one list of steps, always written against today's interface (part D of the 1.3.5 plan).
// since = the version a feature first appeared; changed = the last version its look or place changed. When
// a feature goes, its step is deleted; when it moves or changes, the step is rewritten and `changed` bumped.
// So nobody is ever shown something that is gone, and an update from any version shows the current look.
// A new install (and "How it works") gets every step; an update from V gets the steps newer than V, marked
// New / Moved / Changed, then the fixes since V. Steps whose `when()` is false or whose target isn't on
// screen are skipped.
const keyRows = (...rows) => { const d = h('div', 'keys'); rows.forEach(([keys, word]) => { const k = h('span'); k.append(...keys); d.append(k, h('span', '', word)); }); return d; };
const WALK = [
  { id: 'press', since: '1.3.0', title: () => t('tour1Title', IS_MAC ? 'Option+Q' : 'Alt+Q'), hl: '.card[aria-selected="true"]', say: () => t('tour1Say'), body: () => [para(t('tour1Body'))] },
  // Played: the step waits for the user to do it (keycaps push in), then moves on by itself.
  { id: 'tap', since: '1.3.7', play: true, title: () => t('walkTapTitle'), body: () => [para(t('walkTapBody', altName())), tapKeys()] },
  { id: 'move', since: '1.3.0', title: () => t('tour2Title'), hl: '.card[aria-selected="true"]', body: () => [keyRows([[K('←'), K('→'), K('↑'), K('↓')], t('keyPick')], [[K('Enter')], t('keyOpen')], [[K('Del', '⌘⌫')], t('keyClose')], [[K('Esc')], t('keyLeave')])] },
  { id: 'search', since: '1.3.0', title: () => t('tour3Title'), hl: '.search', body: () => [para(t('tour3Body')), keyRows([[K('Ctrl+F', '⌘F')], t('keySearch')])] },
  { id: 'websearch', since: '1.3.7', title: () => t('walkWebTitle'), hl: '.search', body: () => [para(t('walkWebBody'))] },
  // 1.3.9: search inside pages is off until turned on, so the walkthrough offers the switch itself (shown only while off).
  { id: 'pages', since: '1.3.9', title: () => t('walkPagesTitle'), hl: '.search', when: () => !state.ptOn, body: () => [para(t('walkPagesBody')), pagesSwitch()] },
  { id: 'view', since: '1.3.5', title: () => t('walkViewTitle'), hl: '#group-by', body: () => [para(t('walkViewBody'))] },
  { id: 'filters', since: '1.3.7', title: () => t('walkFiltTitle'), hl: '#filters-btn', body: () => [para(t('walkFiltBody'))] },
  { id: 'windows', since: '1.3.3', changed: '1.3.5', title: () => t('tourWinTitle'), hl: '#wins', when: () => state.windows.length > 1, body: () => [para(t('tourWinBody'))] },
  { id: 'restore', since: '1.3.7', title: () => t('walkRestoreTitle'), hl: () => (document.querySelector('#wins .cwin') ? '#wins .cwin' : '#settings-btn'), body: () => [para(t('walkRestoreBody'))] },
  { id: 'many', since: '1.3.3', changed: '1.3.4', moved: true, title: () => t('tourManyTitle'), hl: '.card[aria-selected="true"] .head', body: () => [para(t('tourManyBody'))] },
  { id: 'panel', since: '1.3.3', changed: '1.3.5', title: () => t('tourPanelTitle'), hl: () => (state.panel ? '#panel' : '#panel-btn'), say: () => t('tour4Say'), body: () => [
    para(t('tourPanelBody')), ...(state.groupsOn ? [para(t('tour4On'))] : [])] },
  // 1.3.9: shown open (from uninstall answers: people didn't find the switches for the restore offer and the notes).
  { id: 'settings', since: '1.3.3', changed: '1.3.9', title: () => t('tourSetTitle'), hl: '#settings-btn', open: () => openSettings($('settings-btn'), { redraw: true }), shows: '.pop.settings', body: () => [para(t('tourSetBody'))] },
  { id: 'tell', since: '1.3.2', title: () => t('tour5Title'), hl: '#feedback-btn', say: () => t('tour5Say'), body: () => [para(t('tour5Body'))] },
];
// What was fixed in each version, for "Also fixed since you last looked": [string, the version the bug first shipped in].
// A fix is listed only to someone who had a version with the bug (from >= that version) and not yet the fix. Bugs that
// never reached a released version are never listed. Delete a line when it stops being true.
const FIXES = {
  '1.3.9': [['fix139WebSearch', '1.3.7']],
  '1.3.8': [['fix138ProStep', '1.3.7']],
  '1.3.6': [['fix136ColdBoot', '1.3.3'], ['fix136ListText', '1.3.5'], ['fix136ProButton', '1.3.5']],
  '1.3.5': [['fix135Dark', '1.3.4'], ['fix135Previews', '1.3.0'], ['fix135Smooth', '1.3.0']],
  '1.3.4': [['fix134CloseHere', '1.3.0'], ['fix134Capture', '1.3.3'], ['fix134Clicks', '1.3.0'], ['fix134Frozen', '1.3.0']],
};
const MAX_FIX_LINES = 6;
const VERSION = chrome.runtime.getManifest().version;
const stepTarget = (step) => { const sel = typeof step.hl === 'function' ? step.hl() : step.hl; return sel ? document.querySelector(sel) : null; };
const newer = (v, from) => !!v && cmpVersion(v, from) > 0;
function fixLines(from) {
  return Object.keys(FIXES).filter((v) => newer(v, from) && cmpVersion(v, VERSION) <= 0)
    .sort((x, y) => cmpVersion(y, x)).flatMap((v) => FIXES[v].filter(([, bug]) => cmpVersion(from, bug) >= 0).map(([k]) => k));
}
// The steps for someone coming from version `from` ('' = everything, as an introduction).
function walkSteps(from) {
  const shown = (s) => (!s.when || s.when()) && (!s.hl || !!(stepTarget(s) && stepTarget(s).getClientRects().length));
  let steps = WALK.filter(shown);
  if (!from) return steps;
  steps = steps.filter((s) => newer(s.since, from) || newer(s.changed, from))
    .map((s) => ({ ...s, mark: newer(s.since, from) ? 'walkNew' : s.moved ? 'walkMoved' : 'walkChanged' }));
  const fixes = fixLines(from);
  if (fixes.length) steps.push({ id: 'fixes', title: () => t('walkFixesTitle'), body: () => {
    const ul = h('ul', 'news');
    for (const k of fixes.slice(0, MAX_FIX_LINES)) ul.append(h('li', '', t(k)));
    if (fixes.length > MAX_FIX_LINES) ul.append(h('li', 'more', tn('walkFixesMore', fixes.length - MAX_FIX_LINES)));
    return [ul];
  } });
  return steps;
}
let TOUR = [];
let tourAt = 0;
// Steps a tour that has just run already taught (an update tour started before 2 Nov can still be finishing).
const TAUGHT = ['press', 'tap', 'move', 'search', 'pages'];
// 2 Nov: one walkthrough. From 1.3.8 an update from before 1.3.7 first played the tour's tasks (type to find,
// the double tap) and then the walkthrough: people met two in a row. Now it is the walkthrough alone, and its own steps
// cover typing and the double tap (played in place).
function startUpdate(from) {
  startWalk(from);
}
// Starts the walkthrough. Nothing to show (an update that changed nothing visible): it just counts as seen.
// Once on screen, the walkthrough counts as seen when Tabatha closes too, not only on Done / Skip / Esc (2 Nov: leaving
// by a click on a card or the page brought it back on the next open, so people met it twice).
let walkShown = false;
function startWalk(from = '', { skip = [] } = {}) {
  TOUR = walkSteps(from).filter((s) => !skip.includes(s.id));
  if (!TOUR.length) return endTour();
  walkShown = true;
  tourStep(0);
}
function tourStep(i) {
  tourAt = Math.max(0, Math.min(TOUR.length - 1, i));
  const step = TOUR[tourAt];
  document.querySelectorAll('.pop.settings').forEach((x) => x.remove()); // a step that opened Settings closes it when left
  // A step that opens what it talks about (Settings): open it, then point at it. It stays usable above the tour.
  if (step.open) return void Promise.resolve(step.open()).catch(() => {}).then(() => {
    if (TOUR[tourAt] === step && !state.done) drawStep(step, document.querySelector(step.shows) || stepTarget(step));
  });
  drawStep(step, stepTarget(step));
}
function drawStep(step, target) {
  const last = tourAt === TOUR.length - 1;
  document.querySelectorAll('.tour-hl').forEach((n) => n.classList.remove('tour-hl'));
  if (target) target.classList.add('tour-hl');
  const body = step.body(); // before the bubble: a played step makes its keycaps here (tapKeys)
  const row = h('div', 'row');
  row.append(h('span', 'stepof', `${tourAt + 1} / ${TOUR.length}`), h('span', 'grow'));
  if (step.id === 'panel' && !state.groupsOn) row.append(button(t('groupsOn'), '', enableGroups));
  if (step.id === 'tell') // Save first: opening the tab can close the switcher (and cut off an unfinished write).
    row.append(button(t('tellMe'), '', async () => { await updateOnboard({ tour: true, flyout: true }).catch(() => {}); clearWnFrom().catch(() => {}); openUrl(feedbackUrl()); }));
  if (tourAt > 0) row.append(button(t('back'), 'quiet', () => tourStep(tourAt - 1)));
  if (!last) row.append(button(t('skip'), 'quiet', () => endTour({ pro: true })));
  row.append(button(t(last ? 'done' : 'next'), step.play ? 'quiet' : 'primary', () => (last ? endTour({ pro: true }) : tourStep(tourAt + 1))));
  const title = h('h3', '', step.title());
  title.id = 'dlg-title';
  if (step.mark) title.append(h('span', 'mark', t(step.mark)));
  const num = h('span', 'num', String(tourAt + 1));
  const says = h('div', 'says');
  says.append(ybit(step.say ? 'happy' : 'idle', 3));
  if (step.say) says.append(h('span', 'bubble', step.say()));
  if (step.play && tapCard) { // done by doing it: "That's it", then on to the next step
    const bubble = h('span', 'bubble', t('onbYourTurn'));
    says.append(bubble);
    const at = tourAt;
    Object.assign(tapCard, { say: bubble, onDone: () => {
      bubble.textContent = t('walkTapGot');
      setTimeout(() => { if (state.modal === 'tour' && tourAt === at) (at === TOUR.length - 1 ? endTour({ pro: true }) : tourStep(at + 1)); }, 1500);
    } });
  }
  showDialog('tour', [num, title, ...body, says, row]);
  if (step.play) el.dialog.classList.add('tapstep');
  placeTour(target);
}

// The tour card sits next to what it talks about, on the side with the most room, so it covers as
// little of the switcher as it can. With nothing to point at, it sits in the middle.
function placeTour(target) {
  const d = el.dialog;
  d.style.left = d.style.top = '';
  d.removeAttribute('data-side');
  if (!target) return;
  if (target.scrollIntoViewIfNeeded) target.scrollIntoViewIfNeeded(false);
  const r = target.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
  const w = d.offsetWidth, h = d.offsetHeight, gap = 18;
  const room = { right: W - r.right, left: r.left, below: H - r.bottom, above: r.top };
  // Things along the top strip (the search box, the toolbar) get the card below them; others beside.
  const topStrip = r.bottom < 150 && room.below >= h + gap;
  const side = topStrip ? 'below' : room.right >= w + gap ? 'right' : room.left >= w + gap ? 'left' : room.below >= h + gap ? 'below' : room.above >= h + gap ? 'above' : 'right';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let x, y;
  if (side === 'right' || side === 'left') { x = side === 'right' ? r.right + gap : r.left - gap - w; y = clamp(r.top + r.height / 2 - h / 2, 12, H - h - 12); }
  else { y = side === 'below' ? r.bottom + gap : r.top - gap - h; x = clamp(r.left + r.width / 2 - w / 2, 12, W - w - 12); }
  d.style.left = clamp(x, 12, W - w - 12) + 'px';
  d.style.top = clamp(y, 12, H - h - 12) + 'px';
  d.dataset.side = side;
  // the arrow points at the middle of the target
  d.style.setProperty('--ax', clamp(r.left + r.width / 2 - parseFloat(d.style.left), 48, w - 18) + 'px');
  d.style.setProperty('--ay', clamp(r.top + r.height / 2 - parseFloat(d.style.top), 48, h - 18) + 'px'); // below the step number in the corner
}
// `pro`: the walkthrough was gone through to its end (Done), so a Free user meets the Pro step now, once.
function endTour({ pro = false } = {}) {
  updateOnboard({ tour: true, flyout: true }).catch(() => {});
  clearWnFrom().catch(() => {}); // seen: the walkthrough for this update is done
  document.querySelectorAll('.pop.settings').forEach((x) => x.remove()); // opened by the Settings step
  closeDialog();
  el.pro.hidden = !SHOW_PRO;
  if (pro) maybeProStep();
}

// ---- The Pro step (1.3.7 part L): once in a user's life, Free only, at the end of the first-run tour or of an update
// walkthrough gone through to its end (Done). What Pro adds, the early-bird price, and a promise that what is free stays free.
// "Not right now" (or Esc) closes it, points at the Pro button, and keeps Pro quiet for 14 days. Every Get Pro opens the site.
const PRO_OFFERS = [['memory', 'psMemT', 'psMemS'], ['windows', 'psWinT', 'psWinS'], ['bin', 'psBinT', 'psBinS'], ['spaces', 'psSpaceT', 'psSpaceS']];
// True when the step is on screen (the first-run tour then leaves Tabatha open behind it: the pointer needs the Pro button).
async function maybeProStep() {
  const p = await getPromo().catch(() => null);
  if (state.done || state.proOn || !p || !stepDue(p) || state.modal) return false;
  updatePromo((x) => withStepShown(x)).catch(() => {}); // shown: never again, whatever the answer
  const yb = h('span', 'psyb');
  yb.append(peekSprite(false, 3));
  const grid = h('div', 'offers');
  PRO_OFFERS.forEach(([ic, tt, ss], i) => {
    const o = h('div', 'offer'); o.style.setProperty('--i', i);
    const io = h('span', 'oic'); io.append(offerIcon(ic, 3));
    const tx = h('div'); tx.append(h('b', '', t(tt)), h('span', '', t(ss)));
    o.append(io, tx); grid.append(o);
  });
  const more = h('button', 'offer more'); more.type = 'button'; more.style.setProperty('--i', 4);
  more.append(h('b', '', t('psMoreT')), h('span', '', t('psMoreS')));
  more.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) goPro('pro-step'); });
  grid.append(more);
  const price = priceTag({ big: true, action: upgradeBtn(t('getPro'), () => goPro('pro-step')) });
  const later = button(t('psLater'), '', proLater);
  const title = h('h3', '', t('psTitle'));
  title.id = 'dlg-title';
  const x = h('button', 'psx', '\u00d7');
  x.type = 'button';
  x.setAttribute('aria-label', t('psClose'));
  x.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) proLater(); });
  showDialog('prostep', [x, yb, h('p', 'kicker', t('psKicker')), title, h('p', 'lead', t('psLead')), grid, price, freeNote(later)]);
  el.modal.classList.add('tour');
  el.dialog.classList.add('manual', 'prostep');
  return true;
}
function proLater() {
  closeDialog();
  updatePromo((x) => withQuiet(x)).catch(() => {});
  pointAtPro();
}
// A pointer under the top Pro button, for three seconds: where Pro lives from now on.
function pointAtPro() {
  const b = el.pro;
  if (b.hidden) return;
  const r = b.getBoundingClientRect();
  const tip = h('div', 'pointer');
  tip.append(h('span', 'arr', '↑'), h('span', '', t('psPointer')));
  tip.style.left = (r.left + r.width / 2) + 'px';
  tip.style.top = (r.bottom + 10) + 'px';
  document.body.append(tip);
  b.classList.add('ring');
  setTimeout(() => { tip.classList.add('out'); b.classList.remove('ring'); }, 3200);
  setTimeout(() => tip.remove(), 3600);
}

// ---- The first-run tour (1.3.7 part K). Five small tasks, each done by doing it, on a card that leaves the switcher
// working underneath (it isn't a modal: keys, typing and clicks reach the switcher): (1) the arrow keys; (2) type a word
// from one of the user's own tabs; (3) click a window (with 2+ windows); (4) capture the missing previews (if any are
// missing); (5) the double tap, as a round trip: a real jump to the previous tab, where Tabatha opens itself again
// ('tapback'), and a second double tap jumps back ('end'). The task is kept in onb.step, so a switcher closed mid-tour
// picks up there on the next Alt+Q. Done, or "Skip the tour": onb.tour is set and the welcome page hears it (background.js).
// "How it works" replays it: then nothing is stored and the welcome page hears nothing.
let onbTour = null; // { step, replay, word, arrows, busy, marked } while the tour runs in this switcher
let tapCard = null; // a played double tap on screen (the tour, or the update walkthrough): { keys, say, t0, done, onDone }
const altName = () => (IS_MAC ? 'Option' : 'Alt');
const TASK_DOTS = ['arrows', 'type', 'pages', 'window', 'capture', 'tap']; // the progress bar: the round trip is all "tap"
const keycaps = (labels) => { const d = h('div', 'onbkeys'); for (const k of labels) d.append(h('kbd', 'big', k)); return d; };

// Alt + Q Q as pixel keycaps that push in as they're pressed (tapPress / tapAlt).
function tapKeys() {
  const keys = { alt: h('kbd', 'big', altName()), q1: h('kbd', 'big', 'Q'), q2: h('kbd', 'big', 'Q') };
  const box = h('div', 'onbkeys');
  box.append(keys.alt, h('span', 'plus', '+'), keys.q1, keys.q2);
  tapCard = { keys, say: null, t0: 0, done: false, onDone: () => {} };
  return box;
}
// Alt+Q while a played double tap is on screen, from Chrome's shortcut (the background's "cycle") or from the key itself.
// Two presses within DOUBLE_TAP_MS, the same speed the real double tap needs, do it. True: the press was used here.
function tapPress() {
  const c = tapCard;
  if (!c || !c.keys.q1.isConnected) { tapCard = null; return false; }
  if (c.done) return true;
  const now = performance.now();
  if (c.t0 && now - c.t0 < LIMITS.DOUBLE_TAP_MS) {
    c.done = true;
    c.keys.q2.classList.add('down');
    el.dialog.classList.add('tapwin'); // (not 'win': that is the window list's row class)
    c.onDone();
    return true;
  }
  c.t0 = now;
  c.keys.q1.classList.add('down');
  if (c.say) c.say.textContent = t('onbTapAgain');
  setTimeout(() => {
    if (tapCard !== c || c.done || c.t0 !== now) return;
    c.t0 = 0;
    c.keys.q1.classList.remove('down');
    if (c.say) c.say.textContent = t('onbTapFaster', altName());
  }, LIMITS.DOUBLE_TAP_MS);
  return true;
}
const tapAlt = (down) => { if (tapCard && tapCard.keys.alt.isConnected) tapCard.keys.alt.classList.toggle('down', down); };

// Up to three words to suggest for the search task: from the user's own tab titles (5+ letters, any alphabet), one per tab,
// not from the tab Tabatha is open over. Only suggestions: any search that finds a tab does the task.
function pickWords(n = 3) {
  const out = [];
  for (const x of state.tabs) {
    if (x.id === CTX.srcTab || out.length >= n) continue;
    const w = ((x.title || '').match(/\p{L}{5,}/gu) || []).map((v) => v.toLocaleLowerCase()).find((v) => !out.includes(v));
    if (w) out.push(w);
  }
  return out;
}
// A tab the page lesson can run on: an ordinary web page (Chrome lets no extension draw on its own pages or the Web Store).
const lessonable = (x) => !!x && !x.discarded && (/^file:/.test(x.url || '') || isCapturableUrl(x.url || ''));

function startTour(step = 'arrows', { replay = false, update = false } = {}) {
  if (state.done) return;
  if (state.modal) closeDialog();
  onbTour = { step, replay, update, word: null, arrows: 0, busy: false, marked: false };
  el.pro.hidden = true; // the Pro button comes after the tour
  onbGo(step);
}
// Show task `step`, or the first one after it that applies here.
function onbGo(step) {
  const T = onbTour;
  if (!T || state.done) return;
  for (let i = Math.max(0, TOUR_STEPS.indexOf(step)); i < TOUR_STEPS.length; i++) {
    const s = TOUR_STEPS[i];
    if (T.update && (s === 'window' || s === 'capture')) continue; // an update teaches only the search and the double tap
    if (s === 'type' && state.tabs.length < 2) continue;
    if (s === 'type' && !T.words) T.words = pickWords();
    if (s === 'pages' && state.ptOn) continue; // already on
    if (s === 'window' && state.windows.length < 2) continue;
    if (s === 'capture' && !(capPlan(false) || { todo: [] }).todo.length) continue;
    T.step = s;
    break;
  }
  if (T.step === 'window' && state.query) { el.search.value = state.query = ''; refresh({ keepKey: '-' }); } // task 2's search would hide the window's tabs
  if (T.step === 'end') { if (!T.replay && !T.marked) tourMarked(T, true); }
  else if (!T.replay) updateOnboard({ step: T.step }).catch(() => {});
  onbShow();
}
function onbNext() {
  const T = onbTour;
  if (!T || T.busy) return;
  T.busy = true;
  el.dialog.classList.add('nice');
  setTimeout(() => {
    if (onbTour !== T) return;
    T.busy = false;
    el.dialog.classList.remove('nice');
    onbGo(TOUR_STEPS[TOUR_STEPS.indexOf(T.step) + 1]);
  }, 400);
}
// The task card. It sits at the bottom, or beside what the task is about, never on it.
function onbShow() {
  const T = onbTour;
  if (!T || state.done) return;
  const s = T.step;
  tapCard = null;
  document.querySelectorAll('.onb-hl').forEach((n) => n.classList.remove('onb-hl'));
  const kids = [];
  if (s !== 'end') {
    const dots = h('div', 'onbdots');
    if (!T.dots) T.dots = TASK_DOTS.filter((d) => d !== 'pages' || !state.ptOn); // a step already done needs no mark
    const at = Math.max(0, T.dots.indexOf(s === 'tapback' ? 'tap' : s));
    T.dots.forEach((_, i) => dots.append(h('i', i < at ? 'done' : i === at ? 'on' : '')));
    kids.push(dots);
  }
  let title, body, keys = null, row = null, bubble = t('onbYourTurn'), mood = 'idle', target = null;
  if (s === 'arrows') { title = t('onbArrowsTitle'); body = t('onbArrowsBody'); keys = keycaps(['→', '→']); mood = 'happy'; target = el.openGrid; }
  else if (s === 'type') { // suggestions only: clicking one types it
    title = t('onbTypeTitle'); body = t('onbTypeTry'); target = el.search.closest('.search');
    if (T.words.length) {
      keys = h('div', 'onbwords');
      for (const w of T.words) keys.append(button(w, 'word', () => { el.search.value = w; state.query = w; state.sel = 0; refresh({ keepKey: '-' }); toTop(); el.search.focus({ preventScroll: true }); onbTyped(); }));
    }
  }
  else if (s === 'pages') { // 1.3.9: search inside pages is off until turned on, so the tour offers it
    title = t('walkPagesTitle'); body = t('onbPagesBody'); bubble = t('onbYourCall'); target = el.search.closest('.search');
    row = h('div', 'row');
    row.append(button(t('walkPagesBtn'), 'primary', async () => { await turnPagesOn(); onbNext(); }), h('span', 'grow'), button(t('later'), 'quiet', () => onbNext()));
  }
  else if (s === 'window') { // point at a real window (the second row; the first is "All windows"), not the middle of the list
    title = t('onbWinTitle'); body = t('onbWinBody');
    const rows = el.wins.querySelectorAll('.winrow .win');
    target = rows[1] || rows[0] || el.wins;
  }
  else if (s === 'capture') {
    const plan = capPlan(false);
    title = t('onbCapTitle'); body = t('onbCapBody', capTime(plan.todo.length)); bubble = t('onbYourCall');
    target = el.sweepBtn && !el.sweepBtn.hidden ? el.sweepBtn : null;
    row = h('div', 'row');
    capChoices(plan).forEach(([label, tabs], i) => row.append(button(label, i ? '' : 'primary', () => onbCapture(tabs))));
    row.append(h('span', 'grow'), button(t('later'), 'quiet', () => { if (!T.replay) updateOnboard({ cap: VERSION }).catch(() => {}); onbNext(); }));
  } else if (s === 'tap' && T.lesson !== false && lessonPlan()) { // taught on a page (lessonGo); played in here only when no tab can show it
    const plan = lessonPlan();
    title = t('onbTapTitle');
    if (plan.here) body = t('onbTapPage');
    else {
      body = plan.welcome ? t('onbTapChrome', plan.tab.title || '') : t('onbTapChromeAny');
      const e = state.entries.find((x) => x.kind === 'tab' && x.tab.id === plan.tab.id);
      if (e) { selectKey(e.key); target = document.getElementById('opt-' + e.key); }
    }
    row = h('div', 'row');
    row.append(h('span', 'grow'), button(t(plan.here ? 'onbTapGo' : 'onbTapTakeMe'), 'primary', () => lessonGo(plan.tab.id)));
  } else if (s === 'tap' || s === 'tapback') {
    title = t(s === 'tap' ? 'onbTapTitle' : 'onbBackTitle'); body = t(s === 'tap' ? 'onbTapBody' : 'onbBackBody', altName()); keys = tapKeys();
  } else { // end
    title = t('onbEndTitle'); body = t('onbEndBody', altName()); bubble = t('onbEndSay'); mood = 'happy';
    row = h('div', 'row');
    row.append(h('span', 'grow'), button(t('done'), 'primary', () => tourOver()));
  }
  const h3 = h('h3', '', title);
  h3.id = 'dlg-title';
  kids.push(h3, para(body));
  if (keys) kids.push(keys);
  T.keys = keys ? [...keys.querySelectorAll('kbd')] : []; // pushed in as the task is done (onbWatchKey, onbTyped)
  const says = h('div', 'says');
  const say = h('span', 'bubble', bubble);
  T.say = say;
  says.append(ybit(mood, 3), say);
  kids.push(says);
  if (row) kids.push(row);
  if (s !== 'end') kids.push(button(t('onbSkip'), 'quiet skip', () => tourOver({ skipped: true })));
  if (tapCard) {
    tapCard.say = say;
    tapCard.onDone = () => { say.textContent = t('onbTapGot'); setTimeout(() => onbFlip(s === 'tap' ? 'tapback' : 'end'), 700); };
  }
  el.modal.className = 'modal-back onb';
  el.dialog.className = 'dialog manual onbstep';
  el.dialog.dataset.at = s;
  el.dialog.setAttribute('aria-modal', 'false'); // the switcher underneath stays usable
  el.dialog.replaceChildren(...kids);
  el.modal.hidden = false;
  if (target) target.classList.add('onb-hl');
  el.dialog.style.left = el.dialog.style.top = '';
  el.dialog.removeAttribute('data-side');
  if (target && s !== 'arrows') { placeTour(target); el.dialog.classList.add('placed'); }
}
// Task 4: the capture run closes Tabatha and opens it again; the tour goes on at the double tap.
async function onbCapture(tabs) {
  const T = onbTour;
  T.step = 'tap';
  if (!T.replay) await updateOnboard({ cap: VERSION, step: 'tap' }).catch(() => {});
  runCapture(tabs.map((x) => x.id), { tour: { step: 'tap', replay: T.replay } });
}
// The double-tap task, taught on a page (1.3.7 round 3): on the page Tabatha was opened over when it is an ordinary web page,
// else on the welcome page (if open) or another ordinary page the user goes to. null: no tab can show it (it is played in here).
function lessonPlan() {
  if (state.tabs.length < 2) return null; // no other tab to jump to: played in here
  const here = state.tabs.find((x) => x.id === CTX.srcTab);
  if (lessonable(here)) return { tab: here, here: true };
  const welcome = state.tabs.find((x) => /^https:\/\/viewtabatha\.com\/welcome/.test(x.url || '') && lessonable(x));
  const any = welcome || state.tabs.find((x) => x.id !== CTX.srcTab && lessonable(x));
  return any ? { tab: any, here: false, welcome: !!welcome } : null;
}
async function lessonGo(tabId) {
  const T = onbTour;
  if (!T || state.done) return;
  asking = true; // the page takes the focus: not the user leaving
  const r = await chrome.runtime.sendMessage({ type: MSG.TOUR_LESSON, tabId, replay: T.replay }).catch(() => null);
  asking = false;
  if (r && r.ok) return finish(tabId === CTX.srcTab ? 'cancel' : 'switch'); // the card on the page leads from here
  T.lesson = false; // that page refused: play it in here instead
  onbShow();
}
// The double tap was done: really jump to the previous tab; the background opens Tabatha there at `next`. With no other
// tab to go to, the tour carries on here.
async function onbFlip(next) {
  const T = onbTour;
  if (!T || state.done) return;
  if (!T.replay) await updateOnboard({ step: next }).catch(() => {});
  asking = true; // the jump takes the focus away: that is not the user leaving
  const r = await chrome.runtime.sendMessage({ type: MSG.TOUR_FLIP, src: CTX.srcTab, step: next, replay: T.replay }).catch(() => null);
  asking = false;
  if (r && r.ok) return; // this copy has closed; the next one is opening over the other tab
  if (onbTour === T) onbGo('end');
}
// The tour counts as done: kept, and the welcome page (if open) moves on.
function tourMarked(T, tapped) {
  T.marked = true;
  updateOnboard({ tour: true, flyout: true, step: '' }).catch(() => {});
  chrome.runtime.sendMessage({ type: MSG.TOUR_DONE, tapped }).catch(() => {});
}
// Done (the last card's button) or skipped. Done closes Tabatha: the user is back on the page the tour started on.
function tourOver({ skipped = false } = {}) {
  const T = onbTour;
  if (!T) return;
  if (!T.replay && !T.marked) tourMarked(T, !skipped);
  onbTour = null;
  tapCard = null;
  document.querySelectorAll('.onb-hl').forEach((n) => n.classList.remove('onb-hl'));
  el.dialog.classList.remove('onbstep', 'placed');
  closeDialog();
  el.pro.hidden = !SHOW_PRO;
  if (T.replay) return;
  // After an update, the walkthrough of what's new comes next (it ends with the Pro step). The double tap's round trip
  // reopened Tabatha on another tab, so the pending update is read back from storage, not from T.
  getWnFrom().catch(() => '').then((from) => {
    if (state.done) return;
    if (from && cmpVersion(from, VERSION) < 0) return startWalk(from, { skip: TAUGHT });
    proAfterTour(skipped);
  });
}
function proAfterTour(skipped) {
  // Done or Skip: a Free user meets the Pro step (once) and Tabatha stays open behind it. With none to show, Done closes Tabatha and Skip leaves it open.
  maybeProStep().then((shown) => { if (!shown && !skipped) finish('cancel'); }).catch(() => { if (!skipped) finish('cancel'); });
}
// What the user does in the switcher that a task waits for.
function onbWatchKey(e) {
  if (e.key === 'Alt') tapAlt(e.type === 'keydown');
  const T = onbTour;
  if (e.type !== 'keydown' || !T || T.step !== 'arrows' || state.modal || e.altKey || e.ctrlKey || e.metaKey) return;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  T.arrows++;
  if (T.keys[T.arrows - 1]) T.keys[T.arrows - 1].classList.add('down');
  if (T.arrows >= 2) setTimeout(onbNext, 250); // a moment to see the second key go in
}
// Any search that finds an open tab does the task (2+ letters, checked once the user pauses for a moment).
function onbTyped() {
  const T = onbTour;
  if (!T || T.step !== 'type' || T.found) return;
  clearTimeout(T.typeTimer);
  T.typeTimer = setTimeout(() => {
    if (onbTour !== T || T.step !== 'type' || T.found || state.query.trim().length < 2 || !state.entries.some((e) => e.kind === 'tab')) return;
    onbFound(T);
  }, 600);
}
// Found: show what happened (the matching tab, highlighted) before the next task.
function onbFound(T) {
  T.found = true;
  if (T.say) T.say.textContent = t('onbTypeFound');
  const card = el.openGrid.querySelector('.card');
  if (card) { document.querySelectorAll('.onb-hl').forEach((n) => n.classList.remove('onb-hl')); card.classList.add('onb-hl'); }
  // the card moves down to the bottom, off the tab it found
  el.dialog.classList.remove('placed'); el.dialog.removeAttribute('data-side'); el.dialog.style.left = el.dialog.style.top = '';
  setTimeout(() => { if (onbTour === T) onbNext(); }, 1800);
}
function onbScoped(scope) {
  if (onbTour && onbTour.step === 'window' && scope !== 'all') onbNext();
}

// ---- "Want previews for all of them?" (part C of the 1.3.5 plan). Chrome only lets Tabatha screenshot the tab
// on screen, so a new install sees cards without previews. The card offers the existing capture run, sized by
// how many tabs need one: N = awake tabs Tabatha can capture that have no preview (sleeping ones are left
// asleep, pages Chrome refuses are mentioned). Order: most recently used first, so Stop leaves the useful ones.
const SECS_PER_TAB = 0.6;
const RECENT_FIRST = 50;
const tabsNoun = (n) => tn('capTabs', n);
// "about 5 seconds", "about 2 minutes": rounded up to 5 s under a minute, to whole minutes above.
function capTime(n, short = false) {
  const s = n * SECS_PER_TAB;
  if (s < 59) { const v = Math.max(5, Math.ceil(s / 5) * 5); return short ? t('capSecShort', v) : tn('capSec', v); }
  const m = Math.max(1, Math.round(s / 60));
  return short ? t('capMinShort', m) : tn('capMin', m);
}
// The tabs a capture card is about. `scoped`: only what the view shows (the toolbar button); else every tab.
function capPlan(scoped) {
  if (!state.hostOk) return null;
  const pool = scoped ? state.sections.flatMap((x) => x.entries).filter((e) => e.kind === 'tab').map((e) => e.tab) : state.tabs;
  const order = new Map(state.tabs.map((x, i) => [x.id, i])); // most recently used first
  const bare = pool.filter((x) => !x.active && !state.previews[x.id]);
  const todo = bare.filter(canCapture).sort((x, y) => order.get(x.id) - order.get(y.id));
  const asleep = (x) => x.discarded && state.slept.has(x.id); // (a tab Chrome hasn't loaded since it started is captured: 1.3.9)
  const sleeping = bare.filter(asleep).length;
  const refused = bare.filter((x) => !asleep(x) && !canCapture(x)).length;
  // total/wins: every tab the card is about (with or without a preview), for the heading; the tier follows todo.length.
  return { todo, sleeping, refused, total: pool.length, wins: new Set(pool.map((x) => x.windowId)).size, here: todo.filter((x) => x.windowId === CTX.srcWin) };
}
// More than half of the open tabs Tabatha could capture have no preview (an updater gets the card then).
function mostlyBare() {
  const can = state.tabs.filter((x) => !x.active && canCapture(x));
  return can.length > 0 && can.filter((x) => !state.previews[x.id]).length * 2 > can.length;
}
// The capture buttons for `plan`, by how many tabs need a picture: [[label, tabs]], the first one the default.
function capChoices(plan) {
  const n = plan.todo.length;
  if (n <= 10) return [[t('capThem'), plan.todo]];
  if (n <= 40) return [[t('capAll'), plan.todo]];
  if (n <= 100) {
    const out = [[t('capAllTime', capTime(n, true)), plan.todo]];
    if (plan.wins > 1 && plan.here.length && plan.here.length * 2 < n) out.push([t('capHere', plan.here.length), plan.here]);
    return out;
  }
  return [[t('capRecent', RECENT_FIRST, capTime(RECENT_FIRST, true)), plan.todo.slice(0, RECENT_FIRST)], [t('capAllN', n, capTime(n, true)), plan.todo]];
}
// Shows the card. `walk` (first run and updates only): the walkthrough to start after "Later", or after the run
// once Tabatha has reopened ('' = all of it, a version = what changed since). Returns false when there is nothing to offer.
function offerCapture({ scoped = false, first = false, walk = null } = {}) {
  const plan = capPlan(scoped);
  if (!plan || !plan.todo.length) return false;
  const n = plan.todo.length, w = plan.wins, all = plan.total; // n picks the tier, times and buttons; all is what the heading counts
  const answered = () => (first ? updateOnboard({ cap: VERSION }).catch(() => {}) : Promise.resolve());
  const later = async () => { await answered(); closeDialog(); if (walk !== null) startUpdate(walk); };
  const go = (tabs) => async () => { await answered(); runCapture(tabs.map((x) => x.id), { scoped, walk }); };
  let head, body;
  if (n <= 10) { head = t('capH1', tabsNoun(all)); body = t('capB1', capTime(n)); }
  else if (n <= 40) { head = w > 1 ? t('capH2', tabsNoun(all), tn('capWins', w)) : t('capH1', tabsNoun(all)); body = t('capB2', capTime(n)); }
  else if (n <= 100) { head = w > 1 ? t('capH3', tabsNoun(all), tn('capWins', w)) : t('capH3One', tabsNoun(all)); body = t('capB3', capTime(n)); }
  else { head = t(n <= 300 ? 'capH4' : 'capH5', tabsNoun(all)); body = t(n <= 300 ? 'capB4' : 'capB5', capTime(n), RECENT_FIRST); }
  const btns = capChoices(plan).map(([label, tabs]) => [label, go(tabs)]);
  const title = h('h3', '', head);
  title.id = 'dlg-title';
  const nodes = [title, ...(n < all ? [h('p', 'capcount', tn('capNoPrev', n))] : []), para(body)]; // "12 of them have no preview yet." only when some already have one
  const notes = [];
  if (plan.sleeping) notes.push(tn('capSleeping', plan.sleeping));
  if (plan.refused) notes.push(tn('capRefused', plan.refused));
  if (notes.length) { // one box, one note per line
    const box = h('p', 'note');
    notes.forEach((x, i) => { if (i) box.append(document.createElement('br')); box.append(x); });
    nodes.push(box);
  }
  const says = h('div', 'says capbit'); // Y-bit leads: Y-bit, heading, text, note, buttons
  says.append(ybit('happy', 3));
  const row = h('div', 'row cap');
  btns.forEach(([label, fn], i) => row.append(button(label, i ? '' : 'primary', fn)));
  row.append(h('span', 'grow'), button(t('later'), 'quiet', later));
  state.capLater = later;
  showDialog('cap', [says, ...nodes, row]);
  return true;
}
// The existing capture run (lib/sweep.js): Tabatha steps aside, the progress card with Stop shows, and
// Tabatha opens again where it was (same window, filter and search), in either mode.
function runCapture(tabIds, { scoped = false, walk = null, tour = null } = {}) {
  const sel = state.entries[state.sel];
  setResume({ query: scoped ? state.query : '', scope: scoped ? state.scope : 'all', starred: scoped && state.starOnly, key: sel ? sel.key : null, walk, tour, ttl: 20000 + tabIds.length * 4000 }).catch(() => {});
  asking = true; // the progress window takes focus: that is not the user leaving
  chrome.runtime.sendMessage({ type: MSG.SWEEP, tabIds, reopen: CTX.srcTab })
    .then((r) => { asking = false; if (r && r.n) finish('switch'); else { takeResume().catch(() => {}); closeDialog(); toast(t('sweepNothing')); } })
    .catch(() => { asking = false; closeDialog(); toast(t('actFailed')); });
}

// ---- "How is Tabatha working for you?": two steps, at most twice (lib/review.js has the timing).
// Same rules for everyone, and every answer still offers the store review. The answer itself stays
// on this computer; the buttons only open pages on the site, where people send what they choose.
const openUrl = async (url) => { try { await markOwnOpen(); await chrome.tabs.create({ url, windowId: CTX.srcWin, active: true }); } catch {} finish('switch'); };
const reviewDone = () => updateReview((r) => ({ ...r, done: true })).catch(() => {});
const goReview = async () => { useCount('review_click'); await reviewDone(); openUrl(REVIEW_URL); };
const goPro = async (from) => openUrl(siteUrl('/pro', from));

function askStep1() {
  useCount('review_ask');
  const title = h('h3', '', t('askTitle'));
  title.id = 'dlg-title';
  const faces = h('div', 'faces');
  for (const [label, mood] of [['moodGood', 'good'], ['moodOkay', 'okay'], ['moodBad', 'bad']]) faces.append(button(t(label), '', () => { useCount('rate_' + mood); askStep2(mood); }));
  const row = h('div', 'row');
  row.append(button(t('dontAsk'), 'quiet', () => { useCount('rate_never'); reviewDone(); closeDialog(); }), h('span', 'grow'), button(t('remindLater'), 'quiet', () => { useCount('rate_later'); closeDialog(); }));
  showDialog('ask', [title, para(t('askBody')), faces, row]);
}
function askStep2(mood) {
  // Love it: asked for a rating. It's okay / Needs work: asked what would help, with the review kept as a quiet second
  // button (offering the review only to happy users would be review gating, which the store's rules don't allow).
  const good = mood === 'good';
  const key = good ? 'askGood' : mood === 'okay' ? 'askOkay' : 'askBad';
  const title = h('h3', '', t(key + 'Title'));
  title.id = 'dlg-title';
  const row = h('div', 'row');
  if (good) row.append(button(t('rateBtn'), 'primary', goReview));
  else row.append(button(t('surveyBtn'), 'primary', async () => { useCount('survey_click'); await reviewDone(); openUrl(siteUrl('/survey', 'extension-prompt', '&mood=' + mood)); }), button(t('reviewQuiet'), 'quiet', goReview));
  row.append(h('span', 'grow'), button(t('remindLater'), 'quiet', closeDialog));
  // Pro, offered to everyone who answered (Free only: goPro), as its own eye-catching button.
  const pro = h('button', 'pixbtn pro wide');
  pro.type = 'button';
  pro.innerHTML = ICON.crown;
  pro.append(h('span', '', t('proAsk')));
  pro.addEventListener('click', async (e) => { e.stopPropagation(); if (!pointerAllowed()) return; await reviewDone(); goPro('extension-prompt'); });
  showDialog('ask', [title, para(t(key + 'Body')), row, ...(state.proOn ? [] : [h('hr'), pro]), h('p', 'note', t('askNote'))]);
}
function askLater() { closeDialog(); }

// ---- is capturing working? Say so when it isn't, and offer the fix.
// Chrome lets users set an extension's "Site access" to "On click", which withholds the access
// Tabatha needs to screenshot pages and to react to Alt+Q on them. Detect that, and say why a
// preview is missing when the screenshot itself failed.
// `detail` (Chrome's own wording, for whoever wants it) goes in the tooltip, never on screen.
function showAlert(text, label, fn, detail = '', later = null) {
  el.alertText.textContent = text;
  el.alert.title = detail;
  el.alertBtn.hidden = !label;
  el.alertBtn.onclick = label ? (e) => { e.stopPropagation(); if (pointerAllowed()) fn(); } : null;
  if (label) el.alertBtn.textContent = label;
  el.alertLater.hidden = !later;
  el.alertLater.onclick = later ? (e) => { e.stopPropagation(); if (pointerAllowed()) later(); } : null;
  if (later) el.alertLater.textContent = t('shortcutLater');
  el.alert.hidden = false;
  setTop();
}
async function requestHostAccess() {
  asking = true;
  let ok = false;
  try { ok = await chrome.permissions.request({ origins: ['<all_urls>'] }); } catch {}
  asking = false;
  window.focus();
  if (!ok || state.done) return;
  showAlert(t('hostThanks'));
  setTimeout(() => { if (!state.done) { el.alert.hidden = true; render(); } }, 3500);
}
// Tabs the current view shows (window, star filter, search) that have no preview yet.
function missingPreviews() {
  return state.sections.flatMap((x) => x.entries).filter((e) => e.kind === 'tab').map((e) => e.tab) // (Trails: pages a tab moved on from have no tab)
    .filter((x) => !x.active && canCapture(x) && !state.previews[x.id]);
}
function updateSweepButton() {
  const n = missingPreviews().length;
  const scoped = state.scope !== 'all' || state.starOnly || state.query;
  el.sweepBtn.hidden = !state.hostOk || n === 0;
  el.sweepText.textContent = tn(scoped ? 'sweepThese' : 'sweepAll', n);
  el.sweepBtn.title = t(scoped ? 'sweepTitleThese' : 'sweepTitleAll') + ' ' + t('sweepTitleOne');
}
// Chrome's error text for a failed screenshot, in plain words (null = not worth mentioning).
function plainCaptureError(msg) {
  const m = String(msg || '');
  if (/MAX_CAPTURE|quota|per second/i.test(m)) return null; // we just went too fast: it retries by itself
  if (/invoked|activeTab|permission|host/i.test(m)) return { text: t('capErrHost'), fix: true };
  if (/chrome:|extensions gallery|cannot access/i.test(m)) return { text: t('capErrPage') };
  return { text: t('capErrOther') };
}
const SHORTCUT_QUIET_MS = 24 * 3600 * 1000; // "Not now" on the Alt+Q note keeps it away for a day (a week until 1.3.9)
async function healthCheck() {
  try { state.hostOk = await chrome.permissions.contains({ origins: ['<all_urls>'] }); } catch { state.hostOk = true; }
  // Alt+Q itself can be left unassigned by Chrome (another app or extension owns it): say so, with the fix.
  let shortcut = 'assigned';
  try { const c = (await chrome.commands.getAll()).find((x) => x.name === 'open-switcher'); if (c && !c.shortcut) shortcut = 'missing'; } catch {}
  if (shortcut === 'missing') {
    const said = (await chrome.storage.local.get(KEY.SHORTCUT_LATER).catch(() => ({})))[KEY.SHORTCUT_LATER] || 0;
    // Opened from the toolbar icon: maybe because the key did nothing (a Chrome page, a new tab): always said then.
    if (CTX.via === 'icon' || Date.now() - said > SHORTCUT_QUIET_MS) {
      return showAlert(t('shortcutMissing', IS_MAC ? 'Option+Q' : 'Alt+Q'), t('shortcutFix'), () => openUrl('chrome://extensions/shortcuts'), '', () => {
        chrome.storage.local.set({ [KEY.SHORTCUT_LATER]: Date.now() }).catch(() => {});
        el.alert.hidden = true;
        render();
      });
    }
  }
  // Opened from the icon: the key is quicker. Said 3 times at most, 3 days apart (some people simply like the icon).
  if (CTX.via === 'icon') {
    const it = (await chrome.storage.local.get('iconTip').catch(() => ({}))).iconTip || { n: 0, last: 0 };
    if (it.n < 3 && Date.now() - it.last > 3 * 86400e3) {
      chrome.storage.local.set({ iconTip: { n: it.n + 1, last: Date.now() } }).catch(() => {});
      toast(t('iconTip', IS_MAC ? 'Option+Q' : 'Alt+Q'));
    }
  }
  if (!state.hostOk) showAlert(t('hostBlocked'), t('hostAllow'), requestHostAccess, t('hostBlockedTip'));
  else {
    const cur = state.entries.find((e) => e.kind === 'tab' && e.tab.id === CTX.srcTab);
    if (cur && !cur.preview && /^https?:/.test(urlOf(cur.tab))) {
      const n = await getCaptureNote().catch(() => null);
      const say = n && n.stage === 'error' && Date.now() - n.t < 120000 ? plainCaptureError(n.msg) : null;
      if (say) showAlert(say.text, say.fix ? t('hostAllow') : '', requestHostAccess, `${n.host || t('thisPage')}: ${n.msg}`);
    }
  }
  updateSweepButton();
}

// ---- The top-right Pro button and Y-bit (1.3.7)
// Free: "Get Pro" with the price inside the same pixel button. Pro: a dark "Pro". Y-bit peeks over the button's top
// edge once a week (never in the first open, a dialog, or while Pro is "quiet"): it appears, blinks once, and is gone in 2 s.
function renderProButton() {
  const b = el.pro;
  const isP = state.proOn;
  b.classList.toggle('is-pro', isP);
  const full = b.querySelector('.full');
  full.replaceChildren(isP ? t('proName') : t('getPro'));
  if (!isP) { const pr = h('span', 'btnprice'); pr.append(h('b', '', '$12'), h('s', '', '$19')); full.append(pr); }
  const tip = isP ? t('proTitlePro', state.email || '') : t('proTitleFree');
  b.title = tip;
  b.setAttribute('aria-label', isP ? t('proTitlePro', state.email || '') : t('getPro') + ' $12');
  const svg = b.querySelector('svg g');
  if (svg) svg.setAttribute('fill', isP ? '#D2FF3C' : '#1B2A4A');
}
let peekTimers = [];
function showPeek() {
  if (state.modal || state.done || state.proOn || el.pro.hidden) return;
  const spot = h('span', 'yb-spot pop-in');
  spot.append(peekSprite(false, 2));
  el.pro.querySelector('.yb-spot')?.remove();
  el.pro.append(spot);
  peekTimers.forEach(clearTimeout);
  peekTimers = [
    setTimeout(() => spot.replaceChildren(peekSprite(true, 2)), 900),
    setTimeout(() => spot.replaceChildren(peekSprite(false, 2)), 1050),
    setTimeout(() => { spot.classList.remove('pop-in'); spot.classList.add('pop-out'); }, 1700),
    setTimeout(() => spot.remove(), 2000),
  ];
}
// The early-bird strip under the toolbar (1.3.8, the owner): Free users, on ordinary opens (not during a tour or a
// walkthrough), until EARLY_BIRD_UNTIL. × hides it and keeps Pro quiet for 14 days, like "Not right now".
async function saleStrip() {
  if (state.proOn || !SHOW_PRO || Date.now() >= EARLY_BIRD_UNTIL) return;
  const p = await getPromo().catch(() => null);
  if (!p || isQuiet(p) || state.done) return;
  el.saleText.textContent = t('saleText');
  el.saleGo.textContent = t('saleGo');
  el.saleX.setAttribute('aria-label', t('saleClose'));
  el.saleX.title = t('saleClose');
  el.sale.hidden = false;
  updatePromo((x) => withMention(x, 'banner')).catch(() => {});
  setTop();
}
function saleHide() {
  el.sale.hidden = true;
  updatePromo((x) => withQuiet(x)).catch(() => {});
  setTop();
}
async function weeklyPeek() {
  if (state.proOn) return;
  const p = await getPromo().catch(() => null);
  if (!p || !peekDue(p)) return;
  setTimeout(() => { if (state.modal || state.done) return; updatePromo((x) => withPeek(x)).catch(() => {}); showPeek(); }, 2500);
}

// ---- Settings (the gear in the footer): language, opening Tabatha when Chrome starts, the restart offer, the
// shortcut, and the Pro card (one of Pro's two permanent homes, with the top-right button).
// Pro: "Search my Chrome history too". The optional history permission is asked for when ticked (Chrome shows its own
// prompt once), and given back when unticked. Nothing about history is stored by Tabatha.
function historyRow() {
  const c = h('input');
  c.type = 'checkbox';
  c.id = 'set-history';
  c.checked = state.histOn;
  c.addEventListener('change', async () => {
    const want = c.checked;
    asking = true; // Chrome's prompt takes the focus: not the user leaving
    try {
      if (want) state.histOn = await chrome.permissions.request({ permissions: ['history'] }).catch(() => false);
      else { await chrome.permissions.remove({ permissions: ['history'] }).catch(() => {}); state.histOn = false; }
    } finally { setTimeout(() => { asking = false; }, 300); }
    c.checked = state.histOn;
    if (!state.histOn) state.histHits = [];
    if (want && !state.histOn) toast(t('histDenied'), true); // the user said no in Chrome's prompt
    findInHistory();
  });
  const l = h('label', 'check', t('setHistory'));
  l.prepend(c);
  return [l, h('p', 'pfine', t('setHistoryNote'))];
}
// Settings → Sites (1.3.9). Each listed site has two switches: previews (no screenshots of it are taken; those kept are
// deleted) and page text (never read for search inside pages; what was kept is deleted). Banking, email and similar
// sites are never read anyway. A site with both switches on again leaves the list.
async function sitesView(pop, anchor) {
  const prefs = await getPrefs().catch(() => ({ noPreview: [], pageSkip: [] }));
  let noPv = [...new Set(prefs.noPreview.map(siteHost).filter(Boolean))];
  let noPt = [...new Set(prefs.pageSkip.map(siteHost).filter(Boolean))];
  const save = async () => { await updatePrefs({ noPreview: noPv, pageSkip: noPt }).catch(() => {}); state.noPreview = noPv; };
  const back = h('button', 'lnk sback', '‹ ' + t('settings'));
  back.type = 'button';
  back.addEventListener('click', (e) => { e.stopPropagation(); openSettings(anchor, { redraw: true }); });
  const input = h('input', 'sitein');
  input.placeholder = t('sitesPh');
  input.setAttribute('aria-label', t('sitesAdd'));
  const add = h('button', 'pixbtn small', t('sitesAdd'));
  add.type = 'button';
  const form = h('div', 'siteadd');
  form.append(input, add);
  const list = h('div', 'sitelist');
  const err = h('p', 'pfine warnline');
  err.hidden = true;
  const quick = h('div', 'sitequick');
  const draw = () => {
    const all = [...new Set([...noPv, ...noPt])].sort();
    list.replaceChildren();
    if (!all.length) list.append(h('p', 'pfine', t('sitesEmpty')));
    for (const site of all) {
      const row = h('div', 'siterow');
      const ic = h('img'); ic.src = favicon('https://' + site + '/'); ic.alt = '';
      const sw = (on, label, flip) => { const l = h('label', 'sitesw'); const c = h('input'); c.type = 'checkbox'; c.checked = on; c.addEventListener('change', () => flip(c.checked)); l.append(c, label); return l; };
      const x = h('button', 'sitex', '×');
      x.type = 'button';
      x.setAttribute('aria-label', t('sitesRemove', site));
      x.addEventListener('click', async (e) => { e.stopPropagation(); noPv = noPv.filter((y) => y !== site); noPt = noPt.filter((y) => y !== site); await save(); draw(); });
      row.append(ic, h('b', '', site),
        sw(!noPv.includes(site), t('sitesPreviews'), async (on) => { noPv = on ? noPv.filter((y) => y !== site) : [...noPv, site]; if (!on) await forgetPreviewsOn(site).catch(() => {}); await save(); if (!noPv.includes(site) && !noPt.includes(site)) draw(); }),
        sw(!noPt.includes(site), t('sitesText'), async (on) => { noPt = on ? noPt.filter((y) => y !== site) : [...noPt, site]; if (!on) await forgetText(site); await save(); if (!noPv.includes(site) && !noPt.includes(site)) draw(); }),
        x);
      list.append(row);
    }
    quick.replaceChildren();
  };
  // A new site: both off at once (no previews, no page text); either can be turned back on.
  const addSite = async (raw) => {
    const site = siteHost(raw);
    err.hidden = true;
    if (!site || !(site === 'localhost' || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site))) { err.textContent = t('sitesBad'); err.hidden = false; return; }
    if (!noPv.includes(site)) noPv.push(site);
    if (!noPt.includes(site)) noPt.push(site);
    await Promise.all([forgetPreviewsOn(site).catch(() => {}), forgetText(site)]);
    await save();
    input.value = '';
    useCount('site_rules');
    draw();
    refresh({ keepKey: state.entries[state.sel] ? state.entries[state.sel].key : '-', follow: false });
  };
  add.addEventListener('click', (e) => { e.stopPropagation(); addSite(input.value); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addSite(input.value); } });
  pop.classList.add('sites');
  pop.replaceChildren(back, h('h4', '', t('setSites')), h('p', 'pfine', t('sitesNote')), form, err, quick, list);
  draw();
  setTimeout(() => input.focus({ preventScroll: true }), 0);
}

async function openSettings(anchor, { redraw = false } = {}) {
  if (!redraw && closeIfOpen(anchor)) return; // the gear again closes Settings
  if (!redraw) useCount('settings');
  document.querySelectorAll('.pop, .menu').forEach((x) => x.remove());
  const [prefs, plan, keys] = await Promise.all([
    getPrefs().catch(() => ({ lang: 'auto', startup: false, restoreOffer: true, showClosed: true, dupeNote: true, nudge: true, flipTip: true, pageText: false, pageSkip: [], trails: true })),
    planInfo().catch(() => ({ pro: false, email: '' })),
    chrome.commands.getAll().then((cs) => (cs.find((c) => c.name === 'open-switcher') || {}).shortcut || '').catch(() => ''),
  ]);
  const pop = h('div', 'pop settings');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', t('settings'));
  const lang = h('select');
  lang.setAttribute('aria-label', t('setLang'));
  for (const [v, label] of [['auto', t('setLangAuto')], ['en', 'English'], ['ru', 'Русский'], ['es', 'Español']]) {
    const o = h('option', '', label); o.value = v; if (v === prefs.lang) o.selected = true; lang.append(o);
  }
  lang.addEventListener('change', async () => {
    await updatePrefs({ lang: lang.value }).catch(() => {});
    setLang(lang.value);
    localizePage();
    render();
    openSettings(anchor, { redraw: true }); // redraw this card in the new language
  });
  const check = (id, label, on, key) => {
    const c = h('input');
    c.type = 'checkbox';
    c.id = id;
    c.checked = on;
    c.addEventListener('change', () => updatePrefs({ [key]: c.checked }).catch(() => {}));
    const l = h('label', 'check', label);
    l.prepend(c);
    return l;
  };
  // The longer explanations live behind an ⓘ beside the switch (1.3.9: the card had grown taller than most windows).
  const info = (row, text) => {
    const i = h('span', 'sinfo', 'i');
    i.title = text;
    i.setAttribute('aria-label', text);
    i.tabIndex = 0;
    row.append(i);
    row.dataset.note = text;
    return row;
  };
  const closedRow = check('set-closed', t('setClosed'), prefs.showClosed, 'showClosed');
  // 1.3.9: search inside pages. Off until turned on; turning it off deletes every page's text. "Forget all page text" (two
  // clicks) deletes it and leaves the switch on.
  const ptRow = check('set-pages', t('setPages'), prefs.pageText, 'pageText');
  const ptText = t(state.proOn ? 'setPagesNotePro' : 'setPagesNote', LIMITS_FREE.pageSearches);
  info(ptRow, ptText);
  const forget = h('button', 'lnk ptforget', t('ptForget'));
  forget.type = 'button';
  forget.hidden = !prefs.pageText;
  forget.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    if (!armed('pt-forget')) { forget.textContent = t('ptForgetSure'); setTimeout(() => { if (forget.isConnected) forget.textContent = t('ptForget'); }, 3500); return; }
    await forgetText();
    forget.textContent = t('ptForget');
    clearPageHits(); refresh();
    toast(t('ptForgotten'));
  });
  ptRow.querySelector('input').addEventListener('change', (e) => {
    state.ptOn = e.target.checked;
    forget.hidden = !state.ptOn;
    if (!state.ptOn) { forgetText(); clearPageHits(); refresh(); }
    findInPages();
  });
  askWorker({ type: MSG.PAGES_COUNT }, 'n', () => countPages()).then((n) => { if (n && ptRow.isConnected) { const x = ptText + ' ' + tn('ptKept', n); const i = ptRow.querySelector('.sinfo'); i.title = x; i.setAttribute('aria-label', x); ptRow.dataset.note = x; } }).catch(() => {});
  // The notes Tabatha draws on pages (1.3.8): each has "Don't show again" there, and comes back from here.
  const dupeRow = check('set-dupe', t('setDupe'), prefs.dupeNote, 'dupeNote');
  const nudgeRow = check('set-nudge', t('setNudge'), prefs.nudge, 'nudge');
  const flipRow = check('set-flip', t('setFlip'), prefs.flipTip, 'flipTip');
  // 1.3.9: usage reports (opt-in). Not a pref: lib/usage.js keeps the answer with the counts.
  const useRow = h('label', 'check', t('setUsage'));
  const useBox = h('input'); useBox.type = 'checkbox'; useBox.id = 'set-usage';
  getUsage().then((u) => { useBox.checked = u.on === true; }).catch(() => {});
  useBox.addEventListener('change', () => { state.usageOn = useBox.checked; setUsageOn(useBox.checked).catch(() => {}); });
  useRow.prepend(useBox);
  info(useRow, t('setUsageNote'));
  nudgeRow.querySelector('input').addEventListener('change', (e) => { if (e.target.checked) updateNudge((x) => ({ ...x, never: false, shown: 0 })).catch(() => {}); });
  closedRow.querySelector('input').addEventListener('change', (e) => { state.showClosed = e.target.checked; refresh(); });
  const sc = h('button', 'setrow' + (keys ? '' : ' warn'));
  sc.type = 'button';
  sc.id = 'set-keys';
  sc.append(h('span', '', t('setKeys')), h('kbd', '', keys || t('setKeysNone')), h('span', 'chev', '›'));
  sc.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) openUrl('chrome://extensions/shortcuts'); });
  // 1.3.9: no shortcut is easy to miss (Alt+Q still works on websites through hotkey.js): say what it costs.
  const scNote = keys ? [] : [h('p', 'pfine warnline', t('setKeysWarn', IS_MAC ? 'Option+Q' : 'Alt+Q'))];
  // Two columns: the switches, grouped; the shortcut, language and Pro on the right.
  const sub = (k) => h('p', 'ssub', t(k));
  const left = h('div', 'scol');
  left.append(sub('setGStart'), info(check('set-startup', t('setStartup'), prefs.startup, 'startup'), t('setStartupNote')),
    check('set-restore', t('setRestore'), prefs.restoreOffer, 'restoreOffer'), closedRow,
    sub('setGSearch'), ptRow, forget, info(check('set-trails', t('setTrails'), prefs.trails !== false, 'trails'), t(state.proOn ? 'setTrailsNotePro' : 'setTrailsNote')), ...(!!pro && plan.pro ? historyRow() : []),
    sub('setGNotes'), dupeRow, nudgeRow, flipRow,
    sub('setGHelp'), useRow);
  const right = h('div', 'scol');
  // 1.3.9: Settings → Sites: no previews, or no page text, for the sites the user lists.
  const sitesBtn = h('button', 'setrow');
  sitesBtn.type = 'button';
  sitesBtn.id = 'set-sites';
  const nSites = new Set([...prefs.noPreview, ...prefs.pageSkip].map(siteHost)).size;
  sitesBtn.append(h('span', '', t('setSites')), h('kbd', '', nSites ? String(nSites) : t('setSitesNone')), h('span', 'chev', '›'));
  sitesBtn.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) sitesView(pop, anchor); });
  right.append(h('label', 'ssub', t('setLang')), lang, sc, ...scNote, sitesBtn, settingsProCard(!!pro && plan.pro, plan.email));
  const cols = h('div', 'scols');
  cols.append(left, right);
  pop.append(h('h4', '', t('settings')), cols);
  pop.addEventListener('click', (e) => e.stopPropagation());
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.remove(); el.search.focus(); } });
  pop._anchor = anchor;
  el.app.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(12, r.left) + 'px';
  pop.style.top = Math.max(12, r.top - pop.offsetHeight - 10) + 'px';
  const close = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', close, true); } };
  setTimeout(() => document.addEventListener('mousedown', close, true), 0);
}

// The Pro card. Free: what Pro adds, the price and Get Pro (the pixel button is allowed here). Pro: the account, no selling.
function settingsProCard(isP, email) {
  const card = h('div', 'procard' + (isP ? ' on' : ''));
  const head = h('div', 'pchead');
  const title = h('div');
  title.append(h('b', '', t('pcName')));
  if (isP) title.append(' ', proTag());
  head.append(peekIcon(2), title);
  const ul = h('ul');
  const lines = isP ? ['pcPro1', 'pcPro2', 'pcPro3'] : ['pcFree1', 'pcFree2', 'pcFree3'];
  for (const k of lines) ul.append(h('li', '', t(k)));
  if (isP) {
    const row = h('div', 'row');
    row.append(proLink(t('pcAccount'), () => openUrl(siteUrl('/account', 'extension-settings'))),
      proLink(t('pcComing'), () => openUrl(siteUrl('/pro', 'extension-settings', '#coming'))));
    // Signing out on the website leaves Pro in this Chrome (like an activated app; 25 Oct, the owner). There is no button to
    // take it off (1 Nov, the owner: too easy to press, and the site can't always hand it back); uninstalling does that.
    card.append(head, h('p', 'pcsub', t('pcProSub', email)), ul, row);
  } else {
    const more = h('li', 'more');
    more.append(proLink(t('pcMore'), () => goPro('extension-settings')));
    ul.append(more);
    card.append(head, h('p', 'pcsub', t('pcFreeSub')), ul,
      priceTag({ action: upgradeBtn(t('getPro'), () => goPro('extension-settings'), 'small') }), h('p', 'pcfine', t('pcFine')));
  }
  return card;
}

// ---- The restore card (1.3.7): after a restart, the windows Chrome didn't bring back, shown alone over the page (the
// worker opens Tabatha with via 'restore'). Everyone ticks windows and tabs (lib/picker.js); Free is offered the first two
// windows and a line saying how many more Pro would offer (25 Oct; it used to bring back all of them, without choosing).
// Tabs come back asleep. "Not now" closes: the windows stay under "Closed windows" in the left list.
function rowParts(w) {
  const sites = new Map();
  for (const x of w.tabs) { const st = siteOf(x.u); if (!st) continue; if (!sites.has(st)) sites.set(st, { n: 0, u: x.u }); sites.get(st).n++; }
  const top = [...sites].sort((a, b) => b[1].n - a[1].n);
  const mid = h('span', 'rmid');
  mid.append(h('span', 'rname', t('rsRow', winName(w), tn('tabs', w.tabs.length))), h('span', 'rsites', top.slice(0, 4).map(([st]) => st).join(', ')));
  const icons = h('span', 'ricons');
  for (const [, x] of top.slice(0, 5)) { const img = h('img'); img.src = favicon(x.u); img.alt = ''; icons.append(img); }
  return [mid, icons];
}
// "Today, 18:40", "Yesterday, 18:40", "Mon 19 Oct"; a session you named adds its name.
function sessionLabel(sess) {
  const d = new Date(sess.t);
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((midnight(new Date()) - midnight(d)) / 86400e3);
  const time = new Intl.DateTimeFormat(uiLang(), { hour: '2-digit', minute: '2-digit' }).format(d);
  const when = ago === 0 ? t('rsToday', time) : ago === 1 ? t('rsYesterday', time)
    : new Intl.DateTimeFormat(uiLang(), { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  return sess.name ? `${when} · “${sess.name}”` : when;
}
const sessionCount = (wins) => `${tn('rsWins', wins.length)} · ${tn('tabs', tabCount(wins))}`;

// `source`: an earlier session picked in the list below (Pro): its windows are offered instead of the last session's.
async function showRestoreCard(source = null) {
  const prev = source ? source.wins : await getPrevSession().catch(() => []);
  let missing = missingWindows(prev, openKeysOf(state.tabs));
  if (!missing.length) { // Chrome brought them back meanwhile; an earlier session whose windows are all open: say so
    if (!source) return finish('cancel');
    return toast(t('rsAllOpen'));
  }
  document.documentElement.classList.add('solo');
  const go = h('button', 'btn primary');
  go.type = 'button';
  const later = button(t('rsLater'), 'quiet', () => finish('cancel'));
  // 1.3.9 (from uninstall answers: "the restore window"): turns the offer off; Settings brings it back.
  const never = button(t('nudgeNever'), 'quiet', async () => {
    go.disabled = later.disabled = never.disabled = true;
    await updatePrefs({ restoreOffer: false }).catch(() => {});
    toast(t('rsOff'));
    setTimeout(() => finish('cancel'), 1800);
  });
  never.id = 'rs-never';
  // One card per window that didn't come back, in a grid; tick windows and, inside a card, single tabs. Free: the first
  // two (the worker holds to the same rule), and "You have N more windows" with the way to Pro.
  const offer = state.proOn ? missing : missing.slice(0, LIMITS_FREE.restoreWins);
  const extra = missing.length - offer.length;
  const picker = pickerOf.make(offer, { h, t, tn, favicon, rowParts, cardParts, winKey, onChange: () => updateGo() });
  const grid = h('div', 'rgrid');
  grid.append(...picker.nodes);
  const chosen = () => picker.picks();
  const updateGo = () => {
    const n = chosen().length;
    go.replaceChildren(tn('rsRestore', n), h('span', 'bmeta', tn('tabs', picker.tabCount())));
    go.disabled = !n;
  };
  updateGo();
  const rows = h('div', 'rows');
  rows.append(grid);
  // Free with more than two windows missing: how many more, and that Pro chooses from all of them. Always said (it is about
  // the user's own windows, at the moment they need them), as a quiet line, never a button.
  if (extra > 0) { const more = h('div', 'pickpro rsmore'); more.append(h('span', '', tn('rsMoreWins', extra)), proTag(), proLink(t('rsMoreLink'), () => goPro('restore'))); rows.append(more); }
  // Free: what else Pro adds here (earlier sessions), once a day at most and not while Pro is quiet.
  let showPro = false;
  if (!state.proOn) {
    const pr = await getPromo().catch(() => null);
    showPro = !pr || mentionAllowed(pr, 'restore');
    if (showPro) updatePromo((x) => withMention(x, 'restore')).catch(() => {});
  }
  const note = h('p', 'note', t('rsAsleep'));
  const yb = h('div', 'ryb');
  yb.append(ybit('happy', 3));
  const said = h('p', '', (source ? t('rsSessHad', sessionLabel(source), tn('rsWins', prev.length), tn('tabs', tabCount(prev))) : t('rsHad', tn('rsWins', prev.length), tn('tabs', tabCount(prev)))) + ' ' + t('rsPickPro'));
  const row = h('div', 'row');
  row.append(go, later, never);
  const kids = [yb, h('h3', '', t('rsWelcome')), said, rows, note, row];
  if (source) kids.unshift(proLink(t('rsBack'), () => showRestoreCard()));
  if (showPro) { const e = h('div', 'earlier'); e.append(h('h4', '', t('rsEarlier')), proLink(t('rsFurther'), () => goPro('restore-earlier'))); kids.push(e); }
  else if (state.proOn && pro.sessions) { // Pro: the sessions before this one that Tabatha kept
    const earlier = await getPastSessions();
    if (earlier.length) {
      const e = h('div', 'earlier');
      const list = h('div', 'slist');
      for (const sess of earlier) {
        const b = h('button', 'srow');
        b.type = 'button';
        b.append(h('b', '', sessionLabel(sess)), h('span', '', sessionCount(sess.wins)));
        b.addEventListener('click', (ev) => { ev.stopPropagation(); if (pointerAllowed()) showRestoreCard(sess); });
        list.append(b);
      }
      e.append(h('h4', '', t('rsEarlier')), list);
      kids.push(e);
    }
  }
  go.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    const asks = chosen();
    if (!asks.length) return;
    go.disabled = true; later.disabled = true; never.disabled = true;
    const bar = h('div', 'prog');
    state.restoreBar = h('i');
    bar.append(state.restoreBar);
    note.replaceWith(bar);
    asking = true; // the windows opening must not count as the user leaving Tabatha
    // The card is done once the worker answers. It never waits forever: a worker that dies or hangs mid-way (Chrome under
    // heavy load) would otherwise leave a card with both buttons off and no way to close it.
    const r = await Promise.race([
      chrome.runtime.sendMessage({ type: MSG.RESTORE, wins: asks }).catch(() => null),
      new Promise((res) => setTimeout(() => res({ late: true }), LIMITS.RESTORE_ANSWER_MS)),
    ]);
    state.restoreBar = null;
    const ok = !!(r && r.ok && r.windows);
    closeDialog();
    toast(ok ? tn('rsDone', r.windows) : r && r.late ? t('rsLate') : t('rsFailed'), !ok);
    setTimeout(() => { asking = false; finish('cancel'); }, 1400);
  });
  showDialog('restore', kids);
  if (!source) watchRestore({ prev, grid, picker, said, go, later, updateGo });
}
// While Chrome is still putting its own windows back (the start-up check holds the snapshot), the card says it is checking
// and drops the windows that come back. Once Chrome is done: nothing left → "Chrome brought all your windows back." and
// the card goes; otherwise the card stays as it is.
async function watchRestore({ prev, grid, picker, said, go, later, updateGo }) {
  const line = h('p', 'rcheck');
  line.append(h('span', 'spin'), h('span', '', t('rsChecking')));
  const until = Date.now() + 25000;
  let shown = false;
  for (;;) {
    if (state.done || !grid.isConnected) return;
    const held = (await snapshotState().catch(() => 'free')) === 'held';
    const tabs = await chrome.tabs.query({ windowType: 'normal' }).catch(() => []);
    const gone = new Set(prev.filter((w) => !missingWindows([w], openKeysOf(tabs)).length).map(winKey));
    for (const c of [...grid.querySelectorAll('.rcard')]) if (gone.has(c.dataset.key)) { c.remove(); if (picker && picker.drop) picker.drop(c.dataset.key); }
    updateGo();
    if (!grid.querySelector('.rcard')) {
      // Free saw only the first two: if others are still missing, the card is drawn again with the next ones.
      if (prev.some((w) => !gone.has(winKey(w)))) return showRestoreCard();
      line.replaceChildren(h('span', '', t('rsAllBack')));
      if (!line.isConnected) said.after(line);
      go.disabled = true; later.disabled = true;
      return void setTimeout(() => finish('cancel'), 1800);
    }
    if (!held || Date.now() > until) { line.remove(); return; }
    if (!shown) { shown = true; said.after(line); }
    await new Promise((r) => setTimeout(r, 700));
  }
}
// A window's card: its name and tab count, the icons of its sites, the sites by name.
function cardParts(w) {
  const sites = new Map();
  for (const x of w.tabs) { const st = siteOf(x.u); if (!st) continue; if (!sites.has(st)) sites.set(st, { n: 0, u: x.u }); sites.get(st).n++; }
  const top = [...sites].sort((a, b) => b[1].n - a[1].n);
  const head = h('div', 'rchead');
  head.append(h('b', 'rname', winName(w)), h('span', 'rcount', tn('tabs', w.tabs.length)));
  const icons = h('div', 'ricons');
  for (const [, x] of top.slice(0, 8)) { const img = h('img'); img.src = favicon(x.u); img.alt = ''; icons.append(img); }
  return [head, icons, h('div', 'rsites', top.slice(0, 4).map(([st]) => st).join(', '))];
}

// Runs once per open, after the first render.
async function firstRun() {
  let onb = { tour: true }, rv = null, firstToday = false;
  const today = dayOf();
  try {
    [onb, rv] = await Promise.all([getOnboard(), updateReview((r) => { firstToday = r.day !== today; return { ...r, opens: r.opens + 1, day: today }; })]);
    if (!onb.flyout) updateOnboard({ flyout: true }).catch(() => {}); // opened once: the "press Alt+Q" flyout has done its job
  } catch { return; }
  useCount('opens');
  if (CTX.via === 'key' || CTX.via === 'icon' || CTX.via === 'startup') useCount('opens_' + CTX.via);
  if (CTX.via === 'restore') useCount('restore_card');
  el.pro.hidden = !SHOW_PRO || !onb.tour; // the waitlist button appears once the tour has been seen
  // A new install: the tour, from the task it was on (capturing previews is one of its tasks).
  if (!onb.tour) return whenTapMode(() => startTour(onb.step || 'arrows'));
  // An update: what changed since the version it came from, once (the capture card first if most previews are missing).
  const from = await getWnFrom().catch(() => '');
  if (from && cmpVersion(from, VERSION) >= 0) clearWnFrom().catch(() => {}); // nothing newer to show (a downgrade, or a reload)
  else if (from) { // that's enough for this open: no peek, no question
    return whenTapMode(() => { if (onb.cap === VERSION || !mostlyBare() || !offerCapture({ first: true, walk: from })) startUpdate(from); });
  }
  weeklyPeek();
  saleStrip();
  const plan = reviewPrompt(rv, Date.now(), { firstToday });
  if (plan === 'ask') {
    updateReview((r) => ({ ...r, asks: r.asks + 1, lastAsk: Date.now() })).catch(() => {});
    whenTapMode(askStep1);
  } else maybeAskUsage(rv);
}

// Counting a use (only while the user shares usage counts: state.usageOn, read at load). Returns the write, so a step
// that closes Tabatha right after (a switch) can wait for it.
const useCount = (key, n) => (state.usageOn ? countUse(key, n) : Promise.resolve());
// ---- "Help Tabatha improve?" (1.3.9; lib/usage.js). Asked once, after USAGE_ASK_DAYS days and USAGE_ASK_OPENS opens, never
// on top of another card. Yes: counts are kept and sent weekly; No (or Esc): nothing is counted, never asked again. The
// card says exactly what is sent. Settings has the switch either way.
async function maybeAskUsage(rv) {
  const u = await getUsage().catch(() => null);
  if (!u || u.asked || u.on !== null || !rv) return;
  if (rv.opens < USAGE_ASK_OPENS || Date.now() - (rv.since || Date.now()) < USAGE_ASK_DAYS * 86400e3 || Date.now() - (rv.lastAsk || 0) < USAGE_ASK_GAP_MS) return;
  whenTapMode(() => {
    if (state.modal || state.done) return;
    markAsked().catch(() => {});
    const yb = h('div', 'ryb');
    yb.append(ybit('happy', 3));
    const ul = h('ul', 'news');
    for (const k of ['usageSent1', 'usageSent2', 'usageSent3']) ul.append(h('li', '', t(k)));
    const row = h('div', 'row');
    row.append(h('span', 'grow'), button(t('usageNo'), 'quiet', () => usageAnswer(false)), button(t('usageYes'), 'primary', () => usageAnswer(true)));
    const title = h('h3', '', t('usageTitle'));
    title.id = 'dlg-title';
    showDialog('usage', [yb, title, para(t('usageBody')), ul, h('p', 'note', t('usageNever')), row]);
  });
}
function usageAnswer(on) {
  state.usageOn = on;
  setUsageOn(on).catch(() => {});
  closeDialog();
  toast(t(on ? 'usageThanks' : 'usageOff'));
}

// While a dialog is open it takes the keyboard: Esc closes it, the tour has arrow keys,
// everything else (Tab, Enter, typing in the feedback box) works on the dialog itself.
function dialogKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return state.modal === 'tour' ? endTour({ pro: true }) : state.modal === 'prostep' ? proLater() : state.modal === 'cap' ? state.capLater() : state.modal === 'restore' ? finish('cancel') : state.modal === 'usage' ? usageAnswer(false) : askLater(); }
  if (tapCard && e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyQ') { e.preventDefault(); if (!e.repeat) tapPress(); return; } // the played step
  if (state.modal === 'tour' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key === 'ArrowRight') { e.preventDefault(); tourAt < TOUR.length - 1 ? tourStep(tourAt + 1) : endTour(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); tourStep(tourAt - 1); }
  }
}

// ------------------------------------------------------------------ input
const MODIFIERS = new Set(['Alt', 'Control', 'Meta']);

// Is Option/Alt down right now (without Ctrl, so AltGr typing still works)?
// On a Mac, Option+letter types a symbol (Option+W is "∑") through the
// system's text input, which can slip past a cancelled keydown and even
// start a composition. So the search box also refuses text while it's down.
let altDown = false;
function trackAlt(e) { altDown = e.altKey && !e.ctrlKey; }

function onKeyDown(e) {
  if (state.done) return;
  trackAlt(e);
  if (state.modal) return dialogKey(e);
  // Typing in any field other than the search box (a group name, a bookmark, Settings), or pressing a
  // button in the panel, a card or a menu: the key belongs to that field or button, not to the switcher.
  const target = e.target instanceof Element ? e.target : null;
  const own = target && target.closest('#panel, .pop, .menu, .promo'); // .promo: the Pro and coffee buttons
  if (target && target !== el.search && target.matches('input, select, textarea')) {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (target.closest('#panel')) cancelEdit();
      else { document.querySelectorAll('.pop, .menu').forEach((x) => x.remove()); el.search.focus({ preventScroll: true }); }
    }
    return;
  }
  // An open ⋯ menu: arrows move between its items; Esc and Tab close it (not the switcher behind it).
  const menuEl = target && target.closest('.menu');
  if (menuEl && ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab'].includes(e.key)) {
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') { menuEl.remove(); el.search.focus({ preventScroll: true }); return; }
    const items = [...menuEl.querySelectorAll('.mi')];
    const i = items.indexOf(target);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
      : (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    if (items[next]) items[next].focus({ preventScroll: true });
    return;
  }
  if (own && (e.key === 'Enter' || e.key === ' ')) return;
  const typing = document.activeElement === el.search && el.search.value !== '';
  const k = e.key;
  const altOnly = e.altKey && !e.ctrlKey && !e.metaKey;
  // Our Alt shortcuts must work even if the text system thinks it's composing.
  if (e.isComposing && !(altOnly && ['KeyQ', 'KeyW', 'KeyS', 'KeyP'].includes(e.code))) return;
  // A fresh modifier press, or any key without a modifier, means the user
  // had already let go of the shortcut: from now on it's "tap" mode.
  if ((MODIFIERS.has(k) && !e.repeat) || (!e.altKey && !e.ctrlKey && !e.metaKey)) state.holding = false;

  // Close the selected tab: Del, or Cmd+Backspace on a Mac (its "delete"
  // key is Backspace, which the search box needs).
  const closeKey = !typing && (k === 'Delete' || (IS_MAC && e.metaKey && k === 'Backspace'));

  // Hidden or covered by the page: don't act on keys the user can't see the
  // effect of - just get out of the way.
  const acts = k === 'Enter' || closeKey || (altOnly && ['KeyQ', 'KeyW', 'KeyS', 'KeyP'].includes(e.code));
  if (acts && !keysAllowed()) { e.preventDefault(); finish('cancel'); return; }

  // Holding the key sends repeats: close one tab per press, not one per repeat.
  if (closeKey) {
    e.preventDefault();
    if (e.repeat) return;
    const cur = state.entries[state.sel];
    if (cur && cur.kind === 'closed' && cur.step && state.proOn) return forgetTrailSteps([{ tid: cur.step.tid, i: cur.step.i }]); // Trails: the page leaves its trail
    return closeTab(cur);
  }
  if (altOnly && e.code === 'KeyQ') {
    e.preventDefault();
    // Alt+Q again within 400 ms of the press that opened this switcher (and nothing else done yet): a double tap, straight
    // back to the previous tab. Chrome's own shortcut is handled by the background; this is for when the keys come here.
    if (!e.repeat && !e.shiftKey && !state.qSeen && CTX.via === 'key' && CTX.at && Date.now() - CTX.at < LIMITS.DOUBLE_TAP_MS) {
      state.qSeen = true;
      chrome.runtime.sendMessage({ type: MSG.DOUBLE_TAP, src: CTX.srcTab }).catch(() => {});
      return finish('switch');
    }
    state.qSeen = true;
    if (tapCard && e.repeat) return; // a held key is not a second tap
    return qPress(e.shiftKey ? -1 : 1);
  }
  if (altOnly && e.code === 'KeyW') { e.preventDefault(); return cycleScope(e.shiftKey ? -1 : 1); }
  if (altOnly && e.code === 'KeyS') { e.preventDefault(); if (!e.repeat) star(state.entries[state.sel]); return; }
  if (altOnly && e.code === 'KeyP') { e.preventDefault(); if (!e.repeat) captureOne(state.entries[state.sel]); return; }
  if (e.ctrlKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); return cycleScope(k === 'ArrowRight' ? 1 : -1); }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') { e.preventDefault(); el.search.focus(); el.search.select(); return; }

  switch (k) {
    case 'Escape':
      e.preventDefault();
      e.stopPropagation();
      if (el.search.value) { el.search.value = ''; state.query = ''; refresh(); }
      else if (state.picked.size) clearPicks(); // first the ticks (also in the duplicates view), then the view
      else if (state.dupesView) dupesView(false);
      else finish('cancel');
      return;
    case 'Enter':
      e.preventDefault();
      // Search the web: Shift+Enter always, Enter when nothing else matched.
      if (state.query.trim() && (e.shiftKey || webNothing())) return runWebSearch();
      return choose(state.sel);
    case 'Tab': e.preventDefault(); return cycle(e.shiftKey ? -1 : 1);
    case 'ArrowRight': if (!typing) { e.preventDefault(); moveSpatial(1, 0); } return;
    case 'ArrowLeft': if (!typing) { e.preventDefault(); moveSpatial(-1, 0); } return;
    case 'ArrowDown': e.preventDefault(); return moveSpatial(0, 1);
    case 'ArrowUp': e.preventDefault(); return moveSpatial(0, -1);
    default:
      if (MODIFIERS.has(k)) { e.preventDefault(); return; }
      // Option/Alt + a key types symbols on a Mac (Option+Shift+4 is "›").
      // With Alt still down from the shortcut, that's a slip, not a search.
      if (altOnly && k.length === 1 && !el.search.value) { e.preventDefault(); return; }
      if (document.activeElement !== el.search && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        el.search.focus(); // typing anywhere goes into the search box
      }
  }
}

// Alt+Q is only a trigger: tap it and the switcher stays open for arrows,
// typing, the mouse, Enter and Esc. Holding Alt and pressing Q again cycles
// like Alt+Tab, and then releasing Alt opens the selection.
function qPress(d) {
  if (tapPress()) return; // a played double tap is waiting for exactly this
  if (state.holding) state.cycled = true;
  cycle(d);
}

function onKeyUp(e) {
  if (state.done) return;
  trackAlt(e);
  if (e.key === 'Alt') altDown = false;
  if (state.modal) return;
  if (!MODIFIERS.has(e.key)) return;
  e.preventDefault();
  const commit = state.holding && state.cycled && !el.search.value && state.entries.length;
  state.holding = false;
  if (commit) keysAllowed() ? choose(state.sel) : finish('cancel');
}

// ------------------------------------------------------ clickjacking guard
// A hostile page can make our iframe transparent, cover it, or move it, then
// get you to click somewhere. IntersectionObserver v2 tells us whether the
// overlay is actually visible and unobstructed; clicks are ignored unless it
// has been for a moment. A popup window can't be tampered with by a page.
let visibleSince = 0;   // when the overlay last became fully visible (0 = not visible)
let everVisible = false;
let bootedAt = 0;
let paintedAt = 0;   // when the first frame was on screen
function watchVisibility() {
  bootedAt = performance.now();
  if (CTX.mode !== 'overlay') return;
  try {
    new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e.isVisible) everVisible = true;
      visibleSince = e.isVisible ? (visibleSince || performance.now()) : 0;
    }, { trackVisibility: true, delay: 100 }).observe(el.app);
  } catch {
    visibleSince = 0; // unsupported: fail closed
  }
}
function pointerAllowed() {
  if (CTX.mode !== 'overlay') return true;
  const ok = visibleSince > 0 && performance.now() - visibleSince >= LIMITS.POINTER_VISIBLE_MS;
  // Not the short settling moment after it appeared, but the page really hiding or covering it (a dark-mode
  // filter, the page's own dialog drawn on top): a dead click helps nobody, so move into Tabatha's own window.
  if (!ok && visibleSince === 0 && paintedAt && performance.now() - paintedAt > LIMITS.VISIBLE_CONFIRM_MS) reopenAsWindow();
  return ok;
}

// The overlay is safe only while Chrome confirms it's fully visible (see above). When a page filters or covers
// it, Tabatha opens again as a small window of its own, which no page can touch, where it was (search, window,
// filter, the selection). The page and its tabs are left exactly as they are.
let movedOut = false;
function reopenAsWindow() {
  if (movedOut || state.done || CTX.mode !== 'overlay') return;
  movedOut = true;
  const sel = state.entries[state.sel];
  setResume({ query: state.query, scope: state.scope, starred: state.starOnly, key: sel ? sel.key : null }).catch(() => {});
  chrome.runtime.sendMessage({ type: MSG.TO_WINDOW, src: CTX.srcTab, win: CTX.srcWin, state: CTX.srcState, dir: CTX.dir, via: CTX.via === 'restore' ? 'restore' : 'key' }).catch(() => {}); // the restore card stays the restore card
  state.done = true;
  parent.postMessage({ tabatha: FRAME_MSG.CLOSE }, '*');
}
// Keys may act while the overlay is visible, and during the first moments
// before Chrome has reported visibility (so a quick Alt+Q flick still works).
function keysAllowed() {
  if (CTX.mode !== 'overlay' || visibleSince > 0) return true;
  return !everVisible && performance.now() - bootedAt < LIMITS.KEYS_GRACE_MS;
}

function listen() {
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('keydown', onbWatchKey, true);
  window.addEventListener('keyup', onbWatchKey, true);
  el.search.addEventListener('beforeinput', (e) => { if (altDown) e.preventDefault(); });
  el.search.addEventListener('input', () => {
    if (altDown && el.search.value !== state.query) { el.search.value = state.query; return; } // slipped through anyway
    state.query = el.search.value; state.sel = 0; state.histHits = []; clearPageHits(); refresh({ keepKey: '-' }); toTop();
    if (state.query && !state.searchCounted) { state.searchCounted = true; useCount('searches'); } // once per open
    findInHistory();
    findInPages();
    onbTyped();
  });
  el.newtab.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    try { await chrome.tabs.create({ windowId: CTX.srcWin, active: true }); } catch {}
    finish('switch');
  });
  // "Buy me a coffee" opens in a new tab next to where you were.
  el.coffee.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    try { await chrome.tabs.create({ url: COFFEE_URL, windowId: CTX.srcWin, active: true }); } catch {}
    finish('switch');
  });
  // "N without preview · Capture" opens the capture card for what the view shows.
  el.sweepBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!pointerAllowed()) return;
    if (!offerCapture({ scoped: true })) toast(t('sweepNothing'));
  });
  el.starFilter.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) toggleStarFilter(); });
  $('group-by').addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) groupMenu(e.currentTarget); });
  el.sort.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('button[data-sort]');
    if (b && pointerAllowed()) setSort(b.dataset.sort);
  });
  const on = (node, fn) => node.addEventListener('click', (e) => { e.stopPropagation(); if (pointerAllowed()) fn(e); });
  on(el.helpBtn, () => openUrl(HELP_URL));
  on(el.feedbackBtn, () => openUrl(feedbackUrl()));
  on(el.tourBtn, () => startTour('arrows', { replay: true }));
  on(el.saleGo, () => goPro('banner'));
  on(el.saleX, saleHide);
  on($('settings-btn'), (e) => openSettings(e.currentTarget));
  on(el.groupsBtn, enableGroups);
  on(el.dupesBtn, closeDupes);
  on(el.pro, () => (state.proOn ? openUrl(siteUrl('/account', 'extension-button')) : goPro('extension-button'))); // Pro: the account page; Free: what Pro adds
  on(el.selAll, selectAll);
  on(el.selNone, clearPicks);
  on(el.panelBtn, () => (state.panel ? closePanel() : openPanel()));
  on(el.panelClose, closePanel);
  for (const b of el.panel.querySelectorAll('.ptab')) on(b, () => { state.ptab = b.dataset.ptab; updateView({ ptab: state.ptab }).catch(() => {}); renderPanel(); });
  // Clicking empty space (not a card, chip, button, panel, dialog or the search box) cancels.
  el.app.addEventListener('click', (e) => {
    if (!e.target.closest('.card, .chip, button, .search, .modal-back, .foot, .tools, .panel, .acts, .promo, .toast, .wins')) finish('cancel');
  });
  window.addEventListener('mousemove', (e) => {
    state.mouseReady = true;
    if (!e.altKey && !e.ctrlKey && !e.metaKey) state.holding = false;
  });
  // Focus left the switcher (address bar, another app...): close quietly.
  // Only once we actually had focus, so a window that opens unfocused (or a
  // focus hiccup while it opens) doesn't make the switcher vanish instantly.
  hadFocus = document.hasFocus();
  window.addEventListener('focus', () => { hadFocus = true; altDown = false; onSeen(); });
  window.addEventListener('blur', () => setTimeout(() => {
    if (CTX.via === 'restore') return; // the restore card is its own window and waits for an answer, wherever the user goes meanwhile
    if (hadFocus && !asking && !document.hasFocus()) finish('blur');
  }, 80));
  watchStale();
  window.addEventListener('resize', () => { if (!state.done) render(); });
  // In the overlay, a wheel over anything that can't scroll would scroll the web page underneath.
  window.addEventListener('wheel', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('#scroller, .pane, .wins, .modal-back')) e.preventDefault();
  }, { passive: false });

  // Only the background service worker may move the selection (content
  // scripts always have sender.tab; the worker doesn't). A copy nobody is using
  // doesn't answer (several copies may exist, and Chrome keeps the first answer),
  // it closes, and the worker opens a fresh one (lib/stale.js).
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (state.done || sender.id !== chrome.runtime.id || sender.tab) return;
    if (msg && msg.type === MSG.FLIP) return void finish('switch'); // a double tap went straight back to the previous tab
    if (msg && msg.type === MSG.RESTORE_PROGRESS) { // windows coming back: the restore card's bar, or the closed window's row
      if (state.restoreBar && msg.total > 0) state.restoreBar.style.width = Math.min(100, (100 * msg.done) / msg.total) + '%';
      for (const k of Array.isArray(msg.keys) ? msg.keys : []) {
        if (!state.restoring.has(k)) continue;
        const p = { done: msg.done | 0, total: msg.total | 0 };
        state.restoring.set(k, p);
        const meta = [...el.wins.querySelectorAll('.cwrow')].find((r) => r.dataset.key === k)?.querySelector('.meta');
        if (meta) meta.textContent = cwBusyText(p);
      }
      return;
    }
    if (!msg || msg.type !== MSG.CYCLE) return;
    if (CTX.via === 'restore') { // Alt+Q while the restore card waits for an answer: bring it to the front
      chrome.windows.getCurrent().then((w) => chrome.windows.update(w.id, { focused: true })).catch(() => {});
      return void respond({ ok: true });
    }
    const dir = msg.dir === -1 ? -1 : 1;
    const facts = { hasFocus: document.hasFocus(), hadFocus, ageMs: performance.now() - bootedAt, overlay: CTX.mode === 'overlay', visible: visibleSince > 0, asking };
    const yes = () => { qPress(dir); respond({ ok: true }); };
    const verdict = cycleVerdict({ ...facts, activeInFocusedWindow: false });
    if (verdict !== 'stale') return void yes();
    if (!facts.overlay || !facts.visible) return void finish('stale');
    // An overlay on screen whose page took the focus: still the one to use if its tab is what the user is looking at.
    activeInFocusedWindow().then((here) => {
      if (state.done) return;
      if (cycleVerdict({ ...facts, activeInFocusedWindow: here }) === 'stale') return void finish('stale');
      window.focus(); el.search.focus({ preventScroll: true }); // take the keyboard back from the page
      yes();
    }, () => finish('stale'));
    return true;
  });
  chrome.tabs.onRemoved.addListener((id) => { if (!state.done) forgetTab(id, undefined, { follow: false }); }); // closed elsewhere (or by us, first): the view stays put
  // Opened just after Chrome started, Chrome may still be bringing tabs back: a window it brings back leaves "Closed
  // windows" as it comes (it stayed there until the next open). Only that list is redrawn; the cards stay put.
  chrome.tabs.onCreated.addListener(recheckClosedWins);
  chrome.tabs.onUpdated.addListener((id, info) => { if (info.url) recheckClosedWins(); });
}
let cwTimer = 0;
function recheckClosedWins() {
  if (state.done || !state.closedWins || !state.closedWins.length) return;
  clearTimeout(cwTimer);
  cwTimer = setTimeout(async () => {
    const open = openKeysOf(await chrome.tabs.query({}).catch(() => []));
    const left = state.closedWins.filter((w) => !isBack(w, open));
    if (state.done || left.length === state.closedWins.length) return;
    state.closedWins = left;
    renderWindows();
  }, 500);
}

// --------------------------------------------------- copies nobody is using (1.3.6)
// See lib/stale.js. hadFocus is set in listen().
let hadFocus = false;
async function activeInFocusedWindow() {
  const [[tab], win] = await Promise.all([
    chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    chrome.windows.getLastFocused(),
  ]);
  return !!tab && !!win && win.focused && tab.id === CTX.srcTab && tab.windowId === win.id;
}
// The safety net: while it has never had focus, a copy nobody can see (a hidden window or tab, or an overlay Chrome
// reports as not visible) for 10 s in a row closes itself. One that is on screen stays: the user may click it.
function watchStale() {
  if (CTX.via === 'restore') return; // the restore card waits for its answer (it is a window of its own)
  let hiddenFrom = 0;
  const timer = setInterval(() => {
    if (state.done || hadFocus) return void clearInterval(timer); // once it had focus, the blur rule takes over for good
    const hidden = document.visibilityState === 'hidden' || (CTX.mode === 'overlay' && visibleSince === 0);
    const now = performance.now();
    hiddenFrom = hidden ? (hiddenFrom || now) : 0;
    if (hiddenTooLong({ hadFocus, asking, hiddenFor: hidden ? now - hiddenFrom : 0 })) { clearInterval(timer); finish('stale'); }
  }, LIMITS.STALE_CHECK_MS);
}
// Notes meant for the user are marked shown only once they are seen (this copy has focus): one reopened behind another
// app that closes unseen leaves them for the next copy. (The walkthrough already counts as seen only when it ends.)
let sweptShown = false;
function onSeen() {
  if (sweptShown || state.done || !CTX || !document.hasFocus()) return;
  sweptShown = true;
  peekSwept().then((v) => { if (v === null || state.done) return; clearSwept().catch(() => {}); toast(tn('capDone', v.n) + (v.f ? ' ' + tn('capMissed', v.f) : '')); }).catch(() => {}); // back from a capture run
}

// ------------------------------------------------------------------- boot
// Popup window: the token is in our URL (no web page can see or frame that
// window). Overlay: the content script posts it to us after we load; the
// iframe URL carries nothing. A token for one mode is refused in the other.
function getLaunch() {
  const inFrame = window.parent !== window;
  const urlToken = new URLSearchParams(location.search).get('t');
  if (!inFrame) {
    return urlToken ? consumeLaunch(urlToken).then((c) => (c && c.mode === 'window' ? c : null)) : Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let attempts = 0;
    const done = (v) => { window.removeEventListener('message', onMsg); clearTimeout(timer); resolve(v); };
    const onMsg = async (e) => {
      const d = e.data;
      if (e.source !== window.parent || !d || d.tabatha !== FRAME_MSG.LAUNCH || typeof d.token !== 'string') return;
      if (++attempts > 5) return done(null); // someone is guessing
      const c = await consumeLaunch(d.token);
      if (c && c.mode === 'overlay') done(c);
    };
    const timer = setTimeout(() => done(null), LIMITS.LAUNCH_WAIT_MS);
    window.addEventListener('message', onMsg);
  });
}

(async () => {
  // Anything that loads this page without the token the background just
  // issued (e.g. a website framing it) gets an empty page and no listeners.
  CTX = await getLaunch();
  if (!CTX) {
    // Tabatha's own window brought back without a launch (Ctrl+Shift+T reopens it from Chrome's recently closed): it
    // closes, and the worker reopens what the user meant to (the closed tab before it). Never inside a frame.
    // (reloaded by the user, Cmd/Ctrl+R: it only closes; reopening some earlier closed tab would be a surprise)
    if (window.parent === window) chrome.runtime.sendMessage({ type: MSG.STALE_PAGE, reload: (performance.getEntriesByType('navigation')[0] || {}).type === 'reload' }).catch(() => {});
    return;
  }
  if (CTX.via === 'resume' || CTX.via === 'restore' || CTX.via === 'tour') state.holding = false; // opened by Tabatha itself: no shortcut is held
  document.documentElement.classList.add(CTX.mode);
  await loadLang();
  localizePage();
  el.coffee.hidden = !SHOW_COFFEE;
  if (IS_MAC) {
    document.querySelectorAll('kbd[data-mac]').forEach((k) => { k.textContent = k.dataset.mac; });
  }
  listen();
  watchVisibility();
  const resume = await takeResume().catch(() => null);
  await load();
  if (resume) { // back after capturing one tab's preview: show what was there before
    state.query = el.search.value = typeof resume.query === 'string' ? resume.query : '';
    state.scope = resume.scope === 'all' || Number.isInteger(resume.scope) ? resume.scope : 'all';
    state.starOnly = !!resume.starred;
  }
  derive();
  const mru = state.mruOrder;
  const first = resume && typeof resume.key === 'string' ? resume.key : mru.length > 1 ? mru[CTX.dir < 0 ? mru.length - 1 : 1].key : null;
  const at = first ? state.entries.findIndex((e) => e.key === first) : -1;
  if (first && at < 0) { const e = mru.find((x) => x.key === first); if (e && e.sec) { state.peek.add(e.sec); derive(); } }
  state.sel = Math.max(0, first ? state.entries.findIndex((e) => e.key === first) : 0);
  el.app.hidden = false;
  document.documentElement.classList.add('intro'); // cards pop in on the first draw only, not on every redraw
  setTimeout(() => document.documentElement.classList.remove('intro'), 500);
  render();
  if (CTX.mode === 'overlay') {
    parent.postMessage({ tabatha: FRAME_MSG.READY }, '*');
    // Chrome never confirmed the overlay as visible (the page filters or covers it): use a window instead.
    // Counted from the first frame on screen, so a slow first draw (hundreds of tabs) isn't taken for a covered page.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      paintedAt = performance.now();
      setTimeout(() => { if (!everVisible) reopenAsWindow(); }, LIMITS.VISIBLE_CONFIRM_MS);
    }));
  }
  window.focus();
  el.search.focus({ preventScroll: true });
  onSeen(); // "Done: N previews." if this copy has focus now (else when it gets it)
  // The Pro button shows on every open once the walkthrough has been seen, including a reopen after a capture run or a
  // close of the current tab (those skip firstRun).
  if (resume) getOnboard().then((o) => { el.pro.hidden = !SHOW_PRO || !o.tour; }).catch(() => {});
  if (CTX.via === 'restore') showRestoreCard(); // only the restore card, over the page
  else if (CTX.via === 'tour' && CTX.tour) whenTapMode(() => startTour(CTX.tour.step, { replay: CTX.tour.replay })); // the tour's double tap jumped here
  else if (!resume) firstRun();
  // Back from the tour's capture task: the tour goes on.
  else if (resume.tour && TOUR_STEPS.includes(resume.tour.step)) whenTapMode(() => startTour(resume.tour.step, { replay: resume.tour.replay === true }));
  // Back from the capture card's run: the walkthrough it was in front of comes next.
  else if (resume.walk === '' || (typeof resume.walk === 'string' && /^\d+(\.\d+){0,3}$/.test(resume.walk))) whenTapMode(() => startUpdate(resume.walk));
  healthCheck();
  el.feedbackBtn.hidden = false;
  try {
    const r = await chrome.runtime.sendMessage({ type: MSG.READY });
    if (r && r.close) return finish('switch'); // a double tap flipped while this was loading
    if (r && r.lesson && r.lesson.replay && r.lesson.step === 'end') whenTapMode(() => startTour('end', { replay: true })); // (a first run picks up from onb.step)
    const extra = r && Number.isInteger(r.extra) ? r.extra : 0;
    for (let i = 0; i < Math.abs(extra); i++) qPress(Math.sign(extra));
  } catch {}
})();
