// The welcome page (1.3.11): how to use Tabatha. Opened once on install (?first=1) and from Help in the switcher.
// It shows the shortcuts Chrome really gave Tabatha (chrome.commands), opens chrome://extensions/shortcuts, and answers the
// questions from uninstall answers (Alt+Q not reacting or clashing, Tabatha opening as a window, "slow", where search is).
// Free users see what Pro adds, with the price; Pro users a thank-you line. Nothing here is sent anywhere.
// The worker can't inject into extension pages, so when Alt+Q is pressed here it asks this page to draw the switcher over
// itself (MSG.WELCOME_OVERLAY), with the same code it puts into websites (lib/overlay.js). hotkey.js is loaded too, for
// when Chrome gave Tabatha no shortcut, and for the key times a quick Alt+Q needs.
import { MSG, HELP_URL, SHOW_PRO, priceNow, siteUrl, feedbackUrl } from './lib/constants.js';
import { t, localizePage, loadLang } from './lib/i18n.js';
import { ybit, peek } from './lib/ybit.js';
import { planInfo } from './lib/plan.js';
import { injectOverlay } from './lib/overlay.js';

const IS_MAC = /mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
const ALT = IS_MAC ? 'Option' : 'Alt';
const $ = (id) => document.getElementById(id);
const h = (tag, cls = '', text = '') => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- the switcher over this page, when the worker asks (Alt+Q or Alt+S pressed here)
const me = await chrome.tabs.getCurrent().catch(() => null);
chrome.runtime.onMessage.addListener((m, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab || !m || m.type !== MSG.WELCOME_OVERLAY || !me || m.tabId !== me.id) return;
  let r = null;
  try { r = injectOverlay(m.src, m.token, m.origin, m.frame, null); } catch { r = 'failed'; }
  respond({ ok: r !== 'filtered' && r !== 'failed' });
});

await loadLang();
localizePage();
document.title = t('welPageTitle');
for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t, ALT);
for (const n of document.querySelectorAll('kbd[data-alt]')) n.textContent = ALT;
$('ybit-top').append(ybit('happy', 2));
const first = new URLSearchParams(location.search).get('first') === '1';
$('kicker').textContent = t(first ? 'welKickerNew' : 'welKickerHelp');

const open = (url) => chrome.tabs.create({ url, index: me ? me.index + 1 : undefined, windowId: me ? me.windowId : undefined }).catch(() => {});
const ACTS = {
  shortcuts: () => openShortcuts(),
  feedback: () => open(feedbackUrl()),
  manual: () => open(HELP_URL),
};
for (const b of document.querySelectorAll('[data-act]')) b.addEventListener('click', () => ACTS[b.dataset.act]());
$('change').addEventListener('click', ACTS.shortcuts);
$('setup-go').addEventListener('click', ACTS.shortcuts);

// ---- the shortcuts Chrome gave Tabatha (read again when the page comes back into view: the user may have changed them)
const CMDS = [['open-switcher', 'welKeySwitch'], ['open-switcher-reverse', 'welKeyBack'], ['open-search', 'welKeySearch']];
async function showKeys() {
  const cs = await chrome.commands.getAll().catch(() => []);
  const list = $('keylist');
  list.replaceChildren();
  const missing = [];
  for (const [name, label] of CMDS) {
    const c = cs.find((x) => x.name === name);
    const key = (c && c.shortcut) || '';
    const li = h('li', key ? '' : 'off');
    const k = h('span', 'combo');
    if (key) for (const part of splitKey(key)) k.append(h('kbd', '', part));
    else { k.append(h('span', 'unset', t('welNotSet'))); if (DEFAULT[name]) missing.push(DEFAULT[name]); }
    li.append(k, h('span', 'what', t(label)));
    list.append(li);
  }
  $('keys-missing').hidden = !missing.length;
  // Not set: say so at the top of the page too, where it can't be missed.
  $('setup').hidden = !missing.length;
  if (missing.length) $('setup-t').textContent = t('welSetupT', missing.join(' / '));
  return cs;
}
const DEFAULT = { 'open-switcher': ALT + '+Q', 'open-switcher-reverse': ALT + '+Shift+Q', 'open-search': ALT + '+S' };

// ---- Change shortcuts: open Chrome's page, and come back here by itself once a shortcut changes there.
// Chrome has no event for a changed shortcut, so this asks again every 0.8 s while Chrome's page is open (10 minutes at most).
let watch = 0;
const snap = (cs) => CMDS.map(([n]) => ((cs.find((x) => x.name === n) || {}).shortcut || '')).join('|');
async function openShortcuts() {
  const before = snap(await chrome.commands.getAll().catch(() => []));
  const tab = await chrome.tabs.create({ url: 'chrome://extensions/shortcuts', index: me ? me.index + 1 : undefined, windowId: me ? me.windowId : undefined }).catch(() => null);
  if (!tab || !me) return;
  clearInterval(watch);
  const until = Date.now() + 10 * 60e3;
  watch = setInterval(async () => {
    const gone = await chrome.tabs.get(tab.id).then(() => false, () => true);
    if (gone || Date.now() > until) { clearInterval(watch); return; }
    const cs = await chrome.commands.getAll().catch(() => []);
    if (snap(cs) === before) return;
    clearInterval(watch);
    await chrome.tabs.update(me.id, { active: true }).catch(() => {});
    await chrome.windows.update(me.windowId, { focused: true }).catch(() => {});
    await showKeys();
    const sw = (cs.find((x) => x.name === 'open-switcher') || {}).shortcut;
    const se = (cs.find((x) => x.name === 'open-search') || {}).shortcut;
    const d = $('keys-done');
    d.textContent = sw ? t('welSetDone', sw) : se ? t('welSetDoneS', se) : '';
    d.hidden = !d.textContent;
    if (!d.hidden) $('keys').scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  }, 800);
}
// "Alt+Q" -> ["Alt", "Q"]; Chrome on a Mac gives "⌥Q" -> ["⌥", "Q"].
const splitKey = (s) => (s.includes('+') ? s.split('+') : [...s]).filter(Boolean);
showKeys();
document.addEventListener('visibilitychange', () => { if (!document.hidden) showKeys(); });

// ---- keys inside Tabatha
const INSIDE = [
  [['←', '→', '↑', '↓'], 'welInMove'],
  [['Enter'], 'welInOpen'],
  [[IS_MAC ? '⌘⌫' : 'Del'], 'welInClose'],
  [['Esc'], 'welInEsc'],
  [[ALT + '+W'], 'welInWin'],
  [[ALT + '+S'], 'welInStar'],
  [[IS_MAC ? '⌘F' : 'Ctrl+F'], 'welInFind'],
];
for (const [keys, label] of INSIDE) {
  const dt = h('dt');
  for (const k of keys) dt.append(h('kbd', '', k));
  $('keytable').append(dt, h('dd', '', t(label)));
}

// ---- Pro: Free users see what it adds and the price; Pro users a line of thanks
planInfo().catch(() => ({ pro: false })).then(({ pro }) => {
  if (!SHOW_PRO) return;
  if (pro) { $('pro-on').hidden = false; return; }
  $('pro').hidden = false;
  $('nav-pro').hidden = false;
  $('ybit-pro').append(peek(false, 3));
  $('price').textContent = t('welProPrice', priceNow());
  $('upgrade').addEventListener('click', () => open(siteUrl('/pro', 'welcome')));
  if (location.hash === '#pro') $('pro').scrollIntoView();
});

// ---- the two demos: short loops recorded from Tabatha itself (media/). With reduced motion: one still frame, no playing.
for (const v of document.querySelectorAll('video[data-still]')) {
  if (!reduced) continue;
  v.autoplay = false; v.pause();
  v.addEventListener('loadedmetadata', () => { v.currentTime = Number(v.dataset.still); }, { once: true });
}
