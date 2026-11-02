// "Capture all previews". Chrome only lets an extension screenshot the tab that is on screen, so the
// only way to preview a tab nobody has looked at is to show it for a moment. When the user asks, this
// visits each awake tab, captures it, and puts every window back on the tab it was showing.
//
// While it runs, normal tab-tracking is paused (isSweeping): the visits must not reorder the
// most-recently-used list, and the MRU is restored afterwards. Tabs Chrome put to sleep to save memory are skipped
// (showing them would reload them); tabs Chrome simply hasn't loaded since it started (after a restart every tab is
// "discarded" until shown) are loaded, captured and put back to sleep (1.3.9; one card's Capture loads either).
// Each tab gets SWEEP_LOAD_MS to load (then what is on screen is shot: many sites never finish 'loading') and
// SWEEP_SHOT_MS for the screenshot (a Chrome box on the page can hold it forever); one that doesn't make it is skipped
// and counted as not captured. The progress card can
// skip the tab it is on. A window behind another one may not draw on a Mac: when a screenshot fails, its window comes to
// the front and it is tried again; every window goes back afterwards. Runs only on request; nothing here is automatic.

import { KEY, LIMITS, SWEEP_PAGE } from './constants.js';
import { getMru, setMru, getPreview, getSlept } from './store.js';
import { captureTab, captureWaitMs } from './capture.js';
import { isCapturableUrl } from './ext.js';

const S = chrome.storage.session;
const CAPTURABLE = /^https?:/;
let sweeping = false;
let cancelled = false;
let skipping = false;

export const isSweeping = () => sweeping;
export const cancelSweep = () => { cancelled = true; };
export const skipSweepTab = () => { skipping = true; };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const progress = (p) => S.set({ [KEY.SWEEP]: p }).catch(() => {});

// Tabs worth visiting: awake, capturable, not the one each window already shows, no recent preview.
// `only` limits the run to these tab ids (what the switcher shows right now, or one card), and its order is
// the order of the run (most recently used first, so Stop leaves the useful ones done);
// `force` captures them even if their preview is recent, and even the one a window shows.
export async function sweepJobs({ only = null, force = false } = {}) {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const now = Date.now();
  const want = only ? new Set(only) : null;
  const slept = new Set(await getSlept().catch(() => []));
  const jobs = [];
  for (const w of wins) {
    if (w.state === 'minimized' || w.incognito) continue;
    for (const t of w.tabs || []) {
      if (want && !want.has(t.id)) continue;
      if ((t.active && !force) || (t.discarded && slept.has(t.id) && !force) || !isCapturableUrl(t.url || '')) continue;
      const p = force ? null : await getPreview(t.url).catch(() => null);
      if (p && now - p.t < LIMITS.SWEEP_STALE_MS) continue;
      jobs.push({ windowId: w.id, tabId: t.id, url: t.url, title: String(t.title || '').slice(0, 120), asleep: !!t.discarded });
    }
  }
  if (want) { const at = new Map(only.map((id, i) => [id, i])); jobs.sort((x, y) => at.get(x.tabId) - at.get(y.tabId)); }
  return jobs;
}

async function waitLoaded(tabId, ms = LIMITS.SWEEP_LOAD_MS) {
  const until = Date.now() + ms;
  for (;;) {
    let t;
    try { t = await chrome.tabs.get(tabId); } catch { return null; }
    if ((t.status === 'complete' && !t.discarded) || Date.now() > until || skipping || cancelled) return t;
    await sleep(100);
  }
}
const inTime = (p, ms) => Promise.race([p, sleep(ms).then(() => 'timeout')]);

// `quiet`: no progress window (one card's "Capture preview"). `afterShot(tab)`: called with each tab captured, while it
// is on screen (the worker reads its text for search inside pages). Resolves to { n: tabs captured, failed: [{ tabId,
// title, url, why: 'slow' | 'stuck' | 'refused' }], busy?: true (another run was going) }.
export async function runSweep({ only = null, force = false, quiet = false, afterShot = null } = {}) {
  if (sweeping) return { n: 0, failed: [], busy: true };
  sweeping = true;
  cancelled = false;
  let win = null;
  const originals = new Map(); // windowId -> tab it was showing
  let focusedWin = null;
  let mruBefore = null;
  let done = 0, n = 0;
  const failed = [];
  const backToSleep = [];
  // the progress card closed with its own ×: that is Stop
  const onClosed = (id) => { if (win && id === win.id) cancelled = true; };
  chrome.windows.onRemoved.addListener(onClosed);
  try {
    mruBefore = await getMru(); // (inside the try: a failure here must not leave `sweeping` set, which refused every later capture)
    const jobs = await sweepJobs({ only, force });
    if (!jobs.length) { await progress({ running: false, done: 0, total: 0 }); return { n: 0, failed }; }
    const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
    for (const w of wins) {
      const a = (w.tabs || []).find((t) => t.active);
      if (a) originals.set(w.id, a.id);
      if (w.focused) focusedWin = w.id;
    }
    // (no window may say focused, e.g. while Chrome itself is in the background: the last one the user was in is the one)
    if (focusedWin === null) focusedWin = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id ?? null;
    await progress({ running: true, done: 0, total: jobs.length, ok: 0, failed: 0, title: jobs[0].title });
    if (!quiet) { // a clear progress card in the middle of the window the user is looking at, with Stop
      const W = 460, H = 270;
      const fw = wins.find((w) => w.id === focusedWin) || wins[0] || {};
      const left = Math.round((fw.left || 0) + ((fw.width || 1280) - W) / 2), top = Math.round((fw.top || 0) + ((fw.height || 800) - H) / 2);
      try { win = await chrome.windows.create({ url: chrome.runtime.getURL(SWEEP_PAGE), type: 'popup', width: W, height: H, left, top, focused: true }); }
      catch { try { win = await chrome.windows.create({ url: chrome.runtime.getURL(SWEEP_PAGE), type: 'popup', width: W, height: H, focused: true }); } catch {} }
    }

    // Chrome allows about 2 captures a second. The gap is counted from the last capture (any capture, not only
    // this run's), so the next tab loads and paints during it instead of after it.
    let front = focusedWin;
    for (const j of jobs) {
      if (cancelled) break;
      skipping = false;
      await progress({ running: true, done, total: jobs.length, ok: n, failed: failed.length, title: j.title });
      let why = '';
      try {
        if (j.asleep) {
          // A tab Chrome unloaded doesn't load just by being shown in a window that isn't in front (the progress card is):
          // 1.3.9's first runs sat on such tabs until the user clicked past the card. Its window comes forward (the card
          // back on top); shown, it starts loading; still unloaded a moment later, Chrome is told to load it.
          if (j.windowId !== front) {
            await chrome.windows.update(j.windowId, { focused: true }).catch(() => {});
            if (win && win.id !== undefined) await chrome.windows.update(win.id, { focused: true }).catch(() => {});
            front = j.windowId;
          }
          await chrome.tabs.update(j.tabId, { active: true });
          await sleep(400);
          if ((await chrome.tabs.get(j.tabId).catch(() => ({}))).discarded) await chrome.tabs.reload(j.tabId).catch(() => {});
          if (!force) backToSleep.push(j.tabId);
        } else await chrome.tabs.update(j.tabId, { active: true });
        const tab = await waitLoaded(j.tabId, j.asleep ? LIMITS.SWEEP_WAKE_MS : LIMITS.SWEEP_LOAD_MS);
        if (!tab) why = 'closed';
        else if (cancelled || skipping) why = 'skipped';
        else if (tab.discarded || (tab.status !== 'complete' && (!tab.title || /^about:/.test(tab.url || '')))) why = 'slow'; // nothing on screen yet
        else if (CAPTURABLE.test(tab.url || '')) { // (still 'loading' after SWEEP_LOAD_MS but showing a page: shoot it)
          await sleep(LIMITS.SWEEP_PAINT_MS);
          let r = 'fail';
          for (let tries = 0; tries < 3 && !skipping && !cancelled; tries++) {
            const wait = captureWaitMs();
            if (wait > 0) await sleep(wait + 10);
            r = await inTime(captureTab(j.windowId, tab), LIMITS.SWEEP_SHOT_MS);
            if (r === 'ok' || r === 'skip') break;
            // a capture from elsewhere slipped in between ('quota'): try again. A window behind another one may not draw
            // (macOS): bring it forward once, the progress card back on top, and try again.
            if (r !== 'quota' && j.windowId !== front) {
              await chrome.windows.update(j.windowId, { focused: true }).catch(() => {});
              if (win && win.id !== undefined) await chrome.windows.update(win.id, { focused: true }).catch(() => {});
              front = j.windowId;
              await sleep(LIMITS.SWEEP_PAINT_MS);
            } else if (r !== 'quota') break;
          }
          if (r === 'ok') { n++; if (afterShot) await inTime(Promise.resolve(afterShot(tab)).catch(() => {}), 3000); }
          else why = skipping || cancelled ? 'skipped' : r === 'timeout' ? 'stuck' : r === 'skip' ? 'closed' : 'refused';
        }
      } catch { why = 'closed'; /* tab closed meanwhile */ }
      if (why && why !== 'closed' && why !== 'skipped') failed.push({ tabId: j.tabId, title: j.title, url: j.url, why }); // (Stop or Skip this one is the user's choice, not a failure)
      // one line per tab in the worker's console (chrome://extensions → Tabatha → service worker), for when capture misbehaves
      console.info(`[Tabatha] capture ${done + 1}/${jobs.length}: ${why || 'ok'} (${(() => { try { return new URL(j.url).host; } catch { return '?'; } })()}, ${j.asleep ? 'was asleep, ' : ''}window ${j.windowId})`);
      done++;
    }
    await progress({ running: true, done, total: jobs.length, ok: n, failed: failed.length, title: '' });
  } finally {
    for (const tabId of originals.values()) {
      try { await chrome.tabs.update(tabId, { active: true }); } catch {}
    }
    // the progress card goes first: closing it after refocusing let Chrome hand the focus to whichever window was last
    // in front (the run brings each tab's window forward)
    if (win && win.id !== undefined) { try { await chrome.windows.remove(win.id); } catch {} }
    if (focusedWin !== null) { try { await chrome.windows.update(focusedWin, { focused: true }); } catch {} }
    // tabs Chrome hadn't loaded go back to sleep (a run over 70 restored tabs would otherwise keep them all in memory)
    // (never one a window shows now: the user may have gone to it during the run)
    const shown = new Set(originals.values());
    for (const id of backToSleep) {
      if (shown.has(id)) continue;
      const t = await chrome.tabs.get(id).catch(() => null);
      if (t && !t.active) await chrome.tabs.discard(id).catch(() => {});
    }
    chrome.windows.onRemoved.removeListener(onClosed);
    if (mruBefore) await setMru(mruBefore).catch(() => {});
    await progress({ running: false, done: 0, total: 0 });
    sweeping = false;
    skipping = false;
  }
  return { n, failed };
}
