// Shared names and limits used by the background worker and the switcher UI.
import { uiLang } from './i18n.js';
// (hotkey.js is a classic content script and can't import this, so it
// repeats MSG.HOTKEY as a string literal. Keep them in sync.)

export const MSG = Object.freeze({
  HOTKEY: 'tabatha:hotkey', // content script -> background: user pressed Alt+Q in a page
  WELCOME_OVERLAY: 'tabatha:welcome-overlay', // background -> the welcome page (1.3.11): draw the switcher over yourself
  CYCLE: 'tabatha:cycle',   // background -> open switcher: move selection
  READY: 'tabatha:ready',   // switcher -> background: UI loaded, send queued moves
  CLOSED: 'tabatha:closed', // switcher -> background: UI closed (with reason)
  GROUPS: 'tabatha:groups', // switcher -> background: sync saved tab groups now
  SWEEP: 'tabatha:sweep',   // switcher -> background: capture previews of every tab now
  SWEEP_CANCEL: 'tabatha:sweep-cancel', // sweep window -> background
  SWEEP_SKIP: 'tabatha:sweep-skip',     // sweep window -> background: skip the tab being captured
  CAPTURE_ONE: 'tabatha:capture-one', // switcher -> background: show one tab for a moment and capture it
  FLYOUT_DONE: 'tabatha:flyout-done', // first-run flyout dismissed (content script -> background)
  FLIP_TIP: 'tabatha:flip-tip', // the Alt+Q Q tip answered (content script -> background): { act: 'ok'|'never' } (1.3.9)
  PAGE_CARD: 'tabatha:page-card', // a card on the page after a switch was answered (content script -> background): { kind, act }
  NUDGE: 'tabatha:nudge',   // "use Alt+Q" toast answered (content script -> background): { act: 'try'|'ok'|'never' }
  MOVE_WINDOW: 'tabatha:move-window', // switcher -> background: put these tabs in a new window ({ tabIds }); the worker does it, since the switcher closes as the new window takes focus
  SLEEP: 'tabatha:sleep',   // switcher -> background, as it closes: unload these tabs ({ tabIds })
  TO_WINDOW: 'tabatha:to-window', // switcher -> background: the page hides or covers the overlay, open Tabatha as a window instead
  DOUBLE_TAP: 'tabatha:double-tap', // switcher -> background: Alt+Q came again right after it opened it: flip to the previous tab ({ src })
  FLIP: 'tabatha:flip',     // background -> open switcher: a double tap flipped to the previous tab, close without showing
  DUPE: 'tabatha:dupe',     // the duplicate note answered (content script -> background): { act: 'go'|'keep' }
  CLOSE_HERE: 'tabatha:close-here', // switcher -> background: close the tab the overlay sits on, then open Tabatha over `next`
  SPACE_OPEN: 'tabatha:space-open', // switcher -> background: open (or focus) this workspace ({ id })
  STALE_PAGE: 'tabatha:stale-page', // switcher -> background: Tabatha's window came back without a launch (Ctrl+Shift+T): close it, reopen what was meant
  PAGES: 'tabatha:pages', // switcher -> background: search inside pages ({ q, exact }), read in the worker for the same reason
  PAGES_FORGET: 'tabatha:pages-forget', // switcher -> background: delete the saved page text (all, or { site }'s), in the worker for the same reason
  PAGES_COUNT: 'tabatha:pages-count', // switcher -> background: how many pages have saved text
  PAGES_UNREAD: 'tabatha:pages-unread', // switcher -> background: how many open tabs could be read but have no text yet
  PAGES_READ: 'tabatha:pages-read', // switcher -> background: read those now (the user asked: "Read them and search")
  RESTORE: 'tabatha:restore', // switcher -> background: bring back these windows, asleep ({ wins })
  RESTORE_PROGRESS: 'tabatha:restore-progress', // background -> switcher: { done, total } tabs opened so far
  TOUR_FLIP: 'tabatha:tour-flip', // switcher -> background: the tour's double tap: jump to the previous tab and open Tabatha there ({ src, step, replay })
  WEB_SEARCH: 'tabatha:web-search', // switcher -> background: search the web / open an address ({ q, tabId, windowId }); the worker does it, so a closing overlay can't cut it short (1.3.8)
  TOUR_LESSON: 'tabatha:tour-lesson', // switcher -> background: teach the double tap on this page ({ tabId, replay }): Tabatha closes, a card on the page leads
  LESSON_CLOSE: 'tabatha:lesson-close', // the lesson card's × (content script -> background): the card goes, the tour picks up there next time
  TOUR_DONE: 'tabatha:tour-done', // switcher -> background: the first-run tour ended (tell the welcome page): { tapped }
});

// Messages between the overlay iframe and the content-script code that hosts it.
export const FRAME_MSG = Object.freeze({ LAUNCH: 'launch', READY: 'ready', CLOSE: 'close', RELEASE: 'release', STAY: 'stay' });

export const KEY = Object.freeze({
  MRU: 'mru',                 // number[] tab ids, most recent first
  START_RAN: 'startRan',      // storage.session: the browser start was handled (onStartup, or the worker noticed it: background.js)
  BOOT_AT: 'bootAt',          // storage.session: when this browser session started (set on onStartup)
  PREVIEW_CLEAN: 'pvclean',   // storage.local: when preview cleanup last ran
  SLEPT: 'slept',             // storage.session: number[] ids of tabs we saw Chrome discard in this browser session
  CLOSED_LOG: 'closedlog',    // storage.local: [{ url, title, favIconUrl, closedAt }] tabs closed in the last 7 days
  PREVIEW_INDEX: 'pvidx',     // storage.local: { [normalizedUrl]: { t, n, s } } captured-at, size, and when an open tab last had this URL
  GROUPS: 'groups',           // storage.local: saved tab groups [{ id, title, color, tabs:[{u,ti}], t, cid, open }]
  LESSON: 'tourLesson',       // storage.session: the double-tap lesson on a page, { home, at, stage: 'tap'|'back'|'open', replay } (1.3.7)
  ONBOARD: 'onb',             // storage.local: { at, flyout, tour, cap, step, wel } first-run flags (step: the tour task to resume at; wel: the welcome page answered)
  REVIEW: 'rv',               // storage.local: { since, opens, soft, lastSoft, asks, lastAsk, done } review-prompt counters (never sent anywhere)
  CAPDIAG: 'capdiag',         // storage.session: { t, stage, msg, host } outcome of the last preview attempt
  SWEEP: 'sweep',             // storage.session: { running, done, total } progress of "Capture all previews"
  STARS: 'stars',             // storage.local: { [normalizedUrl]: { u, ti, t } } pages the user starred
  VIEW: 'view',               // storage.local: { sort, collapsed: string[], panel, ptab, folder } how the switcher lays tabs out
  NUDGE: 'nudge',             // storage.local: { day, runs, shown, last, never } the "use Alt+Q" nudge (never sent anywhere)
  LAST_OPEN: 'lastOpen',      // storage.session: when the switcher last opened
  OWN_OPEN: 'ownOpen',        // storage.session: { until } Tabatha itself is opening pages (restore, reopen...): the duplicate note stays quiet
  OWN_TABS: 'ownTabs',        // storage.session: number[] ids of tabs Tabatha restored (the duplicate note ignores them)
  DUPES: 'dupes',             // storage.session: { shown: number[], pending: number[], target: { tabId: otherTabId } } the duplicate note
  STARTUP_WAIT: 'startupWait', // storage.session: { until } the start-up open is waiting for a Chrome window to get focus
  PREFS: 'prefs',             // storage.local: { lang: 'auto'|'en'|'ru'|'es', startup: boolean, restoreOffer: boolean } Settings
  WIN_NAMES: 'winnames',      // storage.session: { windowId: name } the names you gave windows (memory only: window ids don't survive a restart)
  PROMO: 'promo',             // storage.local: { day, quietUntil, stepShown, peekAt } how often Pro may be mentioned (lib/promo-rules.js)
  SHORTCUT_LATER: 'scLater',  // storage.local: when the user said "Not now" to the Alt+Q-isn't-set note
  WN_FROM: 'wnFrom',          // storage.local: the version Tabatha was updated from, until its walkthrough has been shown (the oldest, if several updates came first)
  SWEPT: 'swept',             // storage.session: { n, t } how many previews the last capture run took, for the "Done" note when Tabatha reopens
  NOCAP: 'nocap',             // storage.session: normalized URLs Chrome refused to screenshot (the Web Store, some built-in pages)
  COVERED: 'covered',         // storage.session: origins where a page filtered or covered the overlay; Tabatha opens as a window there
  RESUME: 'resume',           // storage.session: { t, query, scope, sort, starred, key } reopen the switcher where it was (after a one-tab capture)
  OVERLAY: 'overlay',         // { tabId, t } tab currently covered by the overlay
  LAST_SESSION: 'lastSession', // storage.local: [{ wid, t, b, k, tabs: [{ u, ti, pin?, g? }], active, gs? }] the open windows (lib/session.js)
  PREV_SESSION: 'prevSession', // storage.local: the same, for the browser session before this one (moved at start-up)
  CLOSED_WINS: 'closedwins',  // storage.local: windows that closed, as in lastSession plus { closedAt } (7 days Free, 90 Pro)
  WEEK: 'week',               // storage.local: { 'YYYY-MM-DD': { o, c, s: { host: seconds } } } "Your week" counts, 56 days (lib/week.js)
  WEEK_PEND: 'weekPend',      // storage.session: the same shape, counted since the last write
  TABSTATS: 'tabstats',       // storage.local: { since, days: { day: { p, n } }, rec: { n, t } } tab counts per day and the record (lib/tabstats.js)
  SEEN: 'seen',               // storage.local: { normalizedUrl: firstSeenMs } when Tabatha first saw each open page ("oldest open tab")
  WEEK_WROTE: 'weekWrote',    // storage.session: when WEEK was last written
  WEEK_CUR: 'weekCur',        // storage.session: { host, since } the stretch being timed now
  SESSIONS: 'sessions',       // storage.local, Pro only (pro/sessions.js): [{ b, t, name?, wins }] past sessions, newest first
  SNAP_HOLD: 'snapHold',      // storage.session: { until, settled } no snapshot while Chrome is still putting the last session back
  LAUNCH: 'launch',           // { token, t, ctx } one-time launch for the next switcher
});

export const previewKey = (url) => 'pv:' + url; // storage.local, `url` already normalized
export const tabMetaKey = (tabId) => 'm:' + tabId; // storage.session: { u, ti, f } last known url/title/icon of an open tab
export const PREVIEW_PREFIX = 'data:image/jpeg;base64,';

export const WINDOW_STATES = Object.freeze(['normal', 'maximized', 'fullscreen']);
export const MODES = Object.freeze(['overlay', 'window']);
export const CLOSE_REASONS = Object.freeze(['cancel', 'switch', 'restore', 'blur', 'stale', 'quick']); // 'quick': Alt+Shift+Q while open (the worker makes the switch)
// 'stale': a copy nobody was using stepped aside (lib/stale.js)

export const LIMITS = Object.freeze({
  THUMB_MAX: 560,               // px, longest side of a stored thumbnail
  MAX_PREVIEWS: 300,            // most previews kept on disk (storage.local)
  MAX_PREVIEW_BYTES: 6 * 1024 * 1024, // ...and in total, well under storage.local's 10 MB quota
  PREVIEW_TTL_MS: 7 * 24 * 60 * 60 * 1000, // a preview no open tab uses is deleted 7 days after it was last captured or used
  CLEANUP_EVERY_MS: 6 * 60 * 60 * 1000,    // preview cleanup runs at most this often (from the save path, no alarms permission)
  CLEANUP_BOOT_DELAY_MS: 60 * 1000,        // ...and not in the first minute after browser start, while Chrome is still restoring tabs
  MAX_SLEPT: 2000,              // most discarded-tab ids remembered
  MAX_URL_KEY: 2048,            // longer URLs are not used as preview keys
  CLOSED_LOG_TTL_MS: 7 * 24 * 60 * 60 * 1000, // our own closed-tab log keeps 7 days
  MAX_CLOSED_LOG: 200,          // ...and at most this many entries
  CLOSED_PREVIEW_LOOKUP: 60,    // previews are looked up for the newest this-many closed entries
  MAX_MRU: 500,
  CAPTURE_GAP_MS: 520,          // Chrome allows ~2 captureVisibleTab calls per second
  LAUNCH_TTL_MS: 15000,         // how long a launch token stays valid
  OPENING_LOCK_MS: 1500,        // presses during this window are queued, not re-opened
  OVERLAY_WATCHDOG_MS: 2500,    // no READY by then -> overlay failed, use the popup window
  POINTER_VISIBLE_MS: 300,      // overlay must be fully visible this long before clicks count
  VISIBLE_CONFIRM_MS: 1200,     // ...and if Chrome hasn't confirmed it visible by then, Tabatha moves into its own window
  KEYS_GRACE_MS: 800,           // keys work right away (quick Alt+Q flick) until visibility is known
  LAUNCH_WAIT_MS: 5000,         // how long an overlay waits for its launch token
  RECENTLY_CLOSED: 8,           // most "Recently closed" entries shown
  CLOSED_MORE_STEP: 12,         // "Show more" under Recently closed adds this many older entries per click
  RECENTLY_CLOSED_SEARCH: 24,   // ...or this many while searching (search reaches the whole 7-day log)
  RECENTLY_CLOSED_WINDOWS: 2,   // of which at most this many whole windows
  RECENTLY_CLOSED_MAX_AGE_S: 4 * 3600, // only things closed in the last 4 hours
  MAX_SAVED_GROUPS: 100,        // saved tab groups kept (closed ones are only ever removed by the user, or beyond this cap, oldest first)
  MAX_GROUP_TABS: 100,          // tabs remembered per group
  MAX_GROUPS_BYTES: 2 * 1024 * 1024, // saved groups stay well inside storage.local's 10 MB (previews have 6 MB): over this, the oldest closed groups go
  GROUP_SYNC_MS: 600,           // tab/group events are batched; a burst (closing a window) becomes one sync
  GROUP_TITLE_MAX: 120,
  MAX_STARS: 300,               // most starred pages kept (their previews are kept like an open tab's)
  MAX_COLLAPSED: 200,           // most collapsed sections remembered
  RESUME_TTL_MS: 15000,         // a resume note older than this is ignored
  SWEEP_MAX_IDS: 5000,          // sanity limit on the tab ids one capture run is sent (the user chooses how many; no cap below that)
  SWEEP_STALE_MS: 6 * 60 * 60 * 1000, // tabs whose preview is newer than this are skipped
  PRE_CAPTURE_MS: 350,          // most Alt+Q waits for a fresh screenshot of the current tab before drawing (a slow capture finishes behind the switcher)
  SWEEP_PAINT_MS: 300,         // wait after a tab finishes loading, so the screenshot isn't blank
  SWEEP_LOAD_MS: 3000,         // ...and stop waiting for 'complete' after this long: then shoot what is on screen (many sites never say
                               // 'complete': they keep loading in the background; 1.3.9 tried 10 s and skipped them: every such tab failed)
  SWEEP_WAKE_MS: 10000,        // a tab Chrome had unloaded (asleep, or not loaded since it started) gets this long to load once told to
  SWEEP_SHOT_MS: 4000,         // a screenshot Chrome doesn't hand over by then (a sign-in or other Chrome box on the page) is skipped
  FLYOUT_WINDOW_MS: 30 * 60 * 1000, // the first-run flyout is offered for this long after install
  PAGE_CARD_SHOW_MS: 20000,     // a card on the page after a switch (the Pro card, the Alt+S news) stays this long unless answered
  FLYOUT_SHOW_MS: 20000,        // ...and stays on a page this long unless dismissed
  WELCOME_WAIT_MS: 15000,       // a new install's welcome page that hasn't answered by then (offline) gets the flyout instead
  DOUBLE_TAP_MS: 400,           // Alt+Q twice within this long (the first press opened the switcher) flips to the previous tab
  FLIP_QUIET_MS: 300,           // after a flip, further presses are ignored for this long
  STALE_DAYS: 7,                // "Not used in 7+ days"
  DUPE_SHOW_MS: 6000,           // the duplicate note stays this long (hover pauses it)
  OWN_OPEN_MS: 10000,           // after Tabatha opens pages itself, the duplicate note stays quiet this long
  META_BATCH_MS: 5000,          // tab titles/addresses for the closed-tab log are written at most this often (lib/store.js rememberTab)
  CAPTURE_FRESH_MS: 120000,     // switching to a tab whose preview is younger than this takes no new screenshot (a page that loads does)
  PRE_CAPTURE_STALE_MS: 30000,  // Alt+Q waits (PRE_CAPTURE_MS at most) for a new screenshot of the current tab only if its own is older than this
  SNAPSHOT_MS: 3000,            // the open windows are written down at most this often (lastSession)
  SNAPSHOT_CLOSE_MS: 10000,     // ...but this long after a window closes: when Chrome quits, the worker stops before it (keeps the real session)
  SESSION_MAX_TABS: 500,        // tabs kept per window in a snapshot
  SESSION_MAX_BYTES: 1000000,   // a snapshot, and the closed-windows log, stay under this (storage.local holds 10 MB in all)
  SESSION_BACK_RATIO: 0.6,      // a window counts as back when this share of its pages is open again
  RESTORE_WAIT_MS: 20000,       // at start-up, how long Chrome gets to put its own windows back before Tabatha offers
  START_FALLBACK_MS: 4000,      // a fresh storage.session with no onStartup/onInstalled by then: the worker checks for a browser start itself
  RESTORE_ANSWER_MS: 60000,     // the restore card closes after this long even if the worker never answers
  RESTORE_STABLE_MS: 2500,      // ...but it stops waiting once no new tab has appeared for this long (Chrome isn't restoring, or is done)
  SNAP_HOLD_MS: 120000,         // the snapshot waits at most this long for the start-up check (focus wait + RESTORE_WAIT_MS + room)
  CLOSED_WINS_MAX: 60,          // closed windows kept (and SESSION_MAX_BYTES)
  WEEK_DAYS: 56,                // "Your week" keeps this many days
  WEEK_WRITE_MS: 30000,         // ...written to disk at most this often
  TABSTATS_DAYS: 56,            // tab counts per day kept this long
  TABSTATS_WRITE_MS: 30000,     // ...written at most this often (a new peak at once)
  SEEN_MAX: 5000,               // first-seen times kept for at most this many pages
  SEEN_EVERY_MS: 5000,          // the open pages' first-seen times are brought up to date at most this often
  WEEK_STRETCH_S: 1800,         // one stretch on a site counts at most this long (the user probably walked away)
  WEEK_MAX_HOSTS: 300,          // sites kept per day (the longest)
  SESSIONS_MAX_BYTES: 1500000,  // Pro's past sessions together stay under this (storage.local holds 10 MB in all: previews 6, groups 2)
  CLOSED_LOG_MAX_BYTES: 1000000, // the closed-tab log stays under this, whatever its entry limit
  CLOSED_LOG_BATCH_MS: 250,     // closed tabs are written to the log together, at most this long after the first one
  RESTORE_OWN_MS: 60000,        // while Tabatha brings windows back, the duplicate note stays quiet this long
  RESTORE_AGAIN_MS: 60000,      // a window brought back this recently is not opened again by a second ask for it
  STARTUP_OPEN_MS: 3500,        // "Open Tabatha when Chrome starts" waits this long for Chrome to restore the tabs
  STARTUP_FOCUS_WAIT_MS: 60000, // ...and, if no Chrome window has focus then, opens when one gets it within this long
  OPEN_GRACE_MS: 3000,          // a switcher this young that hasn't had focus yet is still opening (lib/stale.js)
  STALE_CHECK_MS: 2000,         // a switcher that never had focus checks this often whether anyone can see it...
  STALE_HIDDEN_MS: 10000,       // ...and closes itself after being hidden this long without a break
  CYCLE_ANSWER_MS: 1000,        // the worker waits at most this long for an open switcher to answer Alt+Q
  MAX_BOOKMARKS_SHOWN: 400,     // bookmarks drawn in the panel at once (search narrows the rest)
});

// The "use Alt+Q" nudge: Chrome never tells extensions about Ctrl+Tab, so a run of quick
// next/previous-tab switches is what it looks for. Counted on this device only.
export const NUDGE = Object.freeze({
  STEP_MS: 1500,                // a step is a switch to the tab right next to the last one, this soon after it
  RUN_STEPS: 3,                 // ...and this many steps in a row make a "run"
  SETTLE_MS: 900,               // the note waits until the switching has stopped this long
  QUIET_AFTER_EVENT_MS: 400,    // switches right after a tab was opened or closed don't count (Chrome picks the neighbour)
  RUNS_BEFORE: 2,               // shown on the second run of a day, not the first
  GAP_MS: 24 * 3600 * 1000,     // at most once a day
  MAX: 3,                       // and three times ever
  AFTER_USE_MS: 10 * 60 * 1000, // never within 10 minutes of opening Tabatha
  HABIT_OPENS: 30,              // after this many opens the habit is there: stop for good
  SHOW_MS: 12000,
});

// The Alt+Q Q tip (1.3.9): someone going back and forth between the same two tabs (A, B, A, B: with the mouse, Ctrl+Tab,
// Ctrl+Shift+Tab, anything) is told that Alt+Q Q flips to the previous tab. Same restraint as the Alt+Q tip.
export const FLIP_TIP = Object.freeze({
  STEP_MS: 90 * 1000,           // each switch of the back-and-forth within this long of the one before
  FLIPS: 3,                     // A→B→A→B: three switches between the same two tabs
  GAP_MS: 24 * 3600 * 1000,     // at most once a day
  MAX: 3,                       // three times ever
  FIRST_DAY_MS: 24 * 3600 * 1000, // never on the first day after install
  AFTER_USE_MS: 10 * 60 * 1000, // never within 10 minutes of opening Tabatha, nor of a real Alt+Q Q
  SHOW_MS: 12000,
});

// "How is Tabatha working for you?" timing. Counted on this device only (storage.local), same rules for everyone.
export const REVIEW = Object.freeze({
  // 1.3.8 (the owner, 28 Oct): asked sooner and more often; "Remind me later" brings it back after ASK_GAP_MS.
  ASK_AFTER_OPENS: 10,          // not before this many switcher opens... (was 15)
  ASK_AFTER_MS: 2 * 24 * 3600 * 1000,  // ...and this long after install (was 3 days)
  ASK_GAP_MS: 7 * 24 * 3600 * 1000,    // at most one ask per this long (was 14 days)
  ASK_MAX: 4,                   // then never again (was 2); never again at once after a review or "Don't ask again"
});

// The early-bird price ($12 for the first 100) is offered in Tabatha until this moment (local midnight, 1 Dec 2026).
// Tabatha can't see how many spots are left (no network), so the strip promises no spot; /pro shows the real price.
export const EARLY_BIRD_UNTIL = new Date(2026, 11, 1).getTime();
// The price Tabatha shows: $12 with $19 struck through until EARLY_BIRD_UNTIL, then $19 (the site's checkout picks the
// real price; from 1 Dec 2026 12:00 UTC that is $19 for everyone but the waitlist).
export const isEarlyBird = (now = Date.now()) => now < EARLY_BIRD_UNTIL;
export const PRICE_EARLY = '$12';
export const PRICE_FULL = '$19';
export const priceNow = (now = Date.now()) => (isEarlyBird(now) ? PRICE_EARLY : PRICE_FULL);

export const REVIEW_URL = 'https://chromewebstore.google.com/detail/edjglhlabdmgacehahfdjjffapbkaekk/reviews?utm_source=extension';
// The website (viewtabatha.com; the old tabatha-vert address redirects to it). Links only: the extension never sends anything there itself.
export const SITE_URL = 'https://viewtabatha.com';
// The page a new install opens (1.3.7). It talks to Tabatha by the id in its URL (an unpacked copy has its own id).
export const welcomeUrl = () => `https://viewtabatha.com/welcome?v=${chrome.runtime.getManifest().version}&lang=${uiLang()}&id=${chrome.runtime.id}`;
export const HELP_URL = SITE_URL + '/manual';
const VERSION = chrome.runtime.getManifest().version;
// Pages on the site that Tabatha opens. Only where the click came from, the version and the
// language go in the URL; whatever people write is typed on the page itself, never put in a link.
// The language is the one Tabatha is shown in (its own setting, see lib/i18n.js), read at the moment of the click.
export const siteUrl = (path, from, extra = '') => `${SITE_URL}${path}?from=${from}&v=${VERSION}&lang=${uiLang()}${extra}`;
// "Send feedback" opens the site's feedback form; `from` and the version are prefilled from the URL.
export const feedbackUrl = () => siteUrl('/feedback', 'extension');
// Chrome opens this after someone removes Tabatha (chrome.runtime.setUninstallURL). Nothing is sent by the removal itself.
export const uninstallUrl = () => siteUrl('/uninstall', 'uninstall');
// One switch for the Buy Me a Coffee button, one for the Pro waitlist button.
// Workspaces (lib/spaces.js) are held back to 1.3.10 (2 Nov: they should work like Workona: tabs added on purpose, a
// workspace swapping its tabs in; following a whole window pulled in every tab opened or restored there). Off: no UI, the
// worker doesn't follow windows.
export const SPACES_ON = false;
export const SHOW_COFFEE = true;
export const SHOW_PRO = true;

export const SWITCHER_PAGE = 'switcher.html';
export const SWEEP_PAGE = 'sweep.html';
// The welcome page (1.3.11): how to use Tabatha. Opened on install and from Help in the switcher. It lives in the
// extension, not on the website, so it can show the shortcuts Chrome really gave Tabatha and open
// chrome://extensions/shortcuts (a website can't). The website's /welcome stays for older versions.
export const WELCOME_PAGE = 'welcome.html';
export const COFFEE_URL = 'https://buymeacoffee.com/vey9utb';
