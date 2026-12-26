// Thumbnail capture. Chrome can only screenshot the *visible* tab of a
// window, so we grab one whenever a tab becomes visible or finishes loading.
// Tabs never shown since the browser started have no preview ("inactive").
// Images never leave the device: they go straight into storage.local (on disk,
// keyed by URL, deleted after 7 days) and are never sent anywhere.

import { LIMITS, PREVIEW_PREFIX } from './constants.js';
import { savePreview, isOverlayTab, noteCapture, getPrefs, getPreviewTime } from './store.js';
import { isOwnUrl, normalizeUrl, onSites } from './ext.js';

let lastCaptureAt = 0;
const timers = new Map(); // windowId -> timeout id (debounce per window)

// `ifStale` (a tab switch, 1.3.10): no screenshot when this page's preview is younger than CAPTURE_FRESH_MS. A screenshot
// and its resize are the most expensive thing Tabatha does in the background, and going back and forth between two tabs
// took one on every switch. A page that finishes loading is always taken.
export function scheduleCapture(windowId, delay = 350, { ifStale = false } = {}) {
  cancelCapture(windowId);
  timers.set(windowId, setTimeout(() => {
    timers.delete(windowId);
    captureWindow(windowId, { ifStale }).catch(() => {});
  }, delay));
}

export function cancelCapture(windowId) {
  clearTimeout(timers.get(windowId));
  timers.delete(windowId);
}

// `force` waits out the rate limit instead of rescheduling (used right
// before opening the switcher so the current tab's preview is fresh).
export async function captureWindow(windowId, { force = false, ifStale = false } = {}) {
  const wait = lastCaptureAt + LIMITS.CAPTURE_GAP_MS - Date.now();
  if (wait > 0) {
    if (!force) return scheduleCapture(windowId, wait + 10, { ifStale });
    await new Promise((r) => setTimeout(r, wait + 10));
  }

  let tab, win;
  try {
    [tab] = await chrome.tabs.query({ active: true, windowId });
    win = await chrome.windows.get(windowId);
  } catch {
    return; // window closed meanwhile
  }
  if (!tab || !tab.url || isOwnUrl(tab.url)) return noteCapture('skip', 'no page to capture');
  if (win.type !== 'normal' || win.state === 'minimized' || win.incognito) return noteCapture('skip', 'window is minimized or not a normal window');
  if (await isOverlayTab(tab.id)) return noteCapture('skip', 'Tabatha was open over this tab');
  if (ifStale && Date.now() - (await getPreviewTime(tab.url).catch(() => 0)) < LIMITS.CAPTURE_FRESH_MS) return; // fresh enough
  return captureTab(windowId, tab);
}

// How long until Chrome allows the next screenshot (about 2 a second, counted over every capture this worker makes).
export const captureWaitMs = () => Math.max(0, lastCaptureAt + LIMITS.CAPTURE_GAP_MS - Date.now());

// Screenshot the visible tab of `windowId` (which must be `tab`) and store it.
// Every outcome is noted (storage.session) so the switcher can say why a preview is missing.
// Resolves to 'quota' when Chrome refused because captures came too fast (worth one more try).
// 'ok' | 'quota' (Chrome's 2-a-second limit: try again) | 'fail' | 'skip' (a site set to no previews)
export async function captureTab(windowId, tab) {
  if (onSites(tab.url, (await getPrefs().catch(() => ({}))).noPreview)) { await noteCapture('skip', 'this site is set to no previews (Settings → Sites)', tab.url); return 'skip'; }
  lastCaptureAt = Date.now();
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 });
  } catch (e) {
    // chrome:// pages, the Web Store and the PDF viewer can't be captured; so can nothing at all if
    // Chrome withholds the extension's site access ("On click" in chrome://extensions).
    const msg = String((e && e.message) || e).slice(0, 200);
    await noteCapture('error', msg, tab.url);
    return /MAX_CAPTURE|quota/i.test(msg) ? 'quota' : 'fail';
  }

  // The user may have switched tabs or navigated while the capture was in flight.
  const [still] = await chrome.tabs.query({ active: true, windowId });
  if (!still || still.id !== tab.id || normalizeUrl(still.url) !== normalizeUrl(tab.url)) { await noteCapture('skip', 'the tab changed during the capture', tab.url); return 'fail'; }

  const img = await shrink(dataUrl);
  if (!img) { await noteCapture('error', 'could not shrink the screenshot', tab.url); return 'fail'; }
  try {
    await savePreview(tab.url, { img, t: Date.now() });
  } catch (e) {
    await noteCapture('error', 'could not save the preview: ' + String((e && e.message) || e).slice(0, 150), tab.url);
    return 'fail';
  }
  await noteCapture('ok', '', tab.url);
  return 'ok';
}

// Downscale to at most THUMB_MAX px on the longest side. Decodes the data URL
// by hand rather than with the Fetch API, so the extension's CSP can forbid all
// network access (connect-src 'none').
export async function shrink(dataUrl) {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const bin = atob(dataUrl.slice(comma + 1));
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);

    const bmp = await createImageBitmap(new Blob([raw], { type: 'image/jpeg' }));
    const scale = Math.min(1, LIMITS.THUMB_MAX / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();

    const out = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.72 })).arrayBuffer());
    let s = '';
    for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    return PREVIEW_PREFIX + btoa(s);
  } catch {
    return null; // never store a full-size screenshot as a fallback
  }
}
