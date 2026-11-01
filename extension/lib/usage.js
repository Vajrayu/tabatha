// Usage reports (1.3.9), opt-in. Until the user ticks "Help Tabatha improve" (the one-time card or Settings), nothing is
// counted and nothing is sent. Once on: how many times each feature is used this week, counted here (storage.local
// `usage`), and once a week the worker sends last week's counts to one address (USAGE_URL, the only address the
// extension's security policy allows) with the version, language, Free/Pro, the kind of computer and a random id made on
// this computer. Never an address, title, site or any text: only the count names in COUNT_KEYS (the server refuses
// anything else). Turning it off deletes the counts not yet sent.
import { withLock } from './store.js';

export const USAGE_URL = 'https://yypdvmcjwxekodsyfokx.supabase.co/functions/v1/usage';
export const USAGE_KEY = 'usage';
export const USAGE_ASK_DAYS = 3;   // the card is offered after this many days of use…
export const USAGE_ASK_OPENS = 20; // …and this many opens (after the rating question's first ask, at 10)
export const USAGE_ASK_GAP_MS = 2 * 86400e3; // never within 2 days of the rating question
// What may be counted. (The server has the same list; keep them in step.)
export const COUNT_KEYS = Object.freeze([
  'opens', 'opens_key', 'opens_icon', 'opens_startup', 'searches', 'page_searches', 'web_searches', 'switches', 'closes',
  'double_taps', 'reopens', 'restores', 'restore_card', 'captures', 'stars', 'dupes_closed', 'acts', 'panel', 'bookmarks',
  'filters', 'sort_changes', 'group_changes', 'metrics', 'map', 'spaces_saved', 'spaces_opened', 'settings',
  'tour_done', 'tour_skipped', 'tip_alt_q', 'tip_flip', 'dupe_note', 'review_ask',
  'rate_good', 'rate_okay', 'rate_bad', 'rate_never', 'rate_later', 'review_click', 'survey_click', 'win_named', 'site_rules',
  'pref_startup', 'pref_restore', 'pref_closed', 'pref_dupe', 'pref_nudge', 'pref_flip', 'pref_pages', 'groups_on', 'history_on',
  'tabs_1_10', 'tabs_11_50', 'tabs_51_200', 'tabs_201', 'windows_2', 'windows_5', 'spaces',
]);
const KEYSET = new Set(COUNT_KEYS);

// ISO week, "2026-W45" (weeks start on Monday).
export function weekOf(t = Date.now()) {
  const d = new Date(t);
  const day = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day + 3); // the week's Thursday decides its year
  const y = d.getFullYear();
  const jan4 = new Date(y, 0, 4);
  const w = 1 + Math.round(((d - jan4) / 86400e3 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

// { on: true | false | null (never answered), asked, id, week, c: { key: n }, pend: { week, c } | null }
// `week` + `c`: this week's counts; `pend`: a week that ended and hasn't been sent yet.
const cleanCounts = (v) => {
  const c = {};
  if (v && typeof v === 'object') for (const [k, n] of Object.entries(v)) if (KEYSET.has(k) && Number.isInteger(n) && n > 0) c[k] = Math.min(n, 100000);
  return c;
};
export async function getUsage() {
  const v = (await chrome.storage.local.get(USAGE_KEY))[USAGE_KEY] || {};
  const pend = v.pend && typeof v.pend.week === 'string' ? { week: v.pend.week, c: cleanCounts(v.pend.c) } : null;
  return { on: v.on === true ? true : v.on === false ? false : null, asked: v.asked === true, id: /^[0-9a-f]{32}$/.test(v.id) ? v.id : '', week: typeof v.week === 'string' ? v.week : '', c: cleanCounts(v.c), pend };
}
const putUsage = (u) => chrome.storage.local.set({ [USAGE_KEY]: u });
// A new week: the one that ended becomes the pending report (an older unsent one is dropped for it).
function roll(u, now = Date.now()) {
  const cur = weekOf(now);
  if (u.week === cur) return u;
  if (u.week && Object.keys(u.c).length) u.pend = { week: u.week, c: u.c };
  return { ...u, week: cur, c: {} };
}

// The user's answer (the card or Settings). On: an id is made; off: the counts not yet sent are deleted.
export function setUsageOn(on) {
  return withLock('usage', async () => {
    const u = await getUsage();
    if (on) await putUsage({ ...u, on: true, asked: true, id: u.id || newId(), week: u.week || weekOf() });
    else await putUsage({ on: false, asked: true, id: '', week: '', c: {}, pend: null });
  });
}
export const markAsked = () => withLock('usage', async () => putUsage({ ...(await getUsage()), asked: true }));

// One more use of `key` this week (only while on).
export function count(key, n = 1) {
  if (!KEYSET.has(key)) return Promise.resolve();
  return withLock('usage', async () => {
    let u = await getUsage();
    if (u.on !== true) return;
    u = roll(u);
    u.c[key] = Math.min(100000, (u.c[key] || 0) + n);
    await putUsage(u);
  }).catch(() => {});
}

// The report to send: the pending week, with `extra` (counts read at send time: settings on/off, tab buckets).
export function reportOf(u, { v, lang, plan, os, extra = {} }) {
  if (u.on !== true || !u.id || !u.pend) return null;
  const counts = cleanCounts({ ...u.pend.c, ...extra });
  return { id: u.id, week: u.pend.week, v, lang: ['en', 'ru', 'es'].includes(lang) ? lang : 'en', plan: plan === 'pro' ? 'pro' : 'free', os: ['mac', 'win', 'linux', 'cros'].includes(os) ? os : 'other', counts };
}

// The worker, now and then (at start, when Tabatha opens): a week has ended → send it. A report that can't be sent is
// kept and tried again later; one older than 3 weeks is dropped. Returns 'sent' | 'later' | 'dropped' | 'not-due'.
export function sendIfDue(info, { fetchFn = (...a) => globalThis.fetch(...a), now = Date.now() } = {}) {
  return withLock('usage-send', async () => {
    const u = await withLock('usage', async () => { const x = await getUsage(); if (x.on !== true) return x; const r = roll(x, now); if (r !== x) await putUsage(r); return r; });
    const rep = reportOf(u, info);
    if (!rep) return 'not-due';
    const age = weekNum(weekOf(now)) - weekNum(rep.week);
    let sent = false;
    try {
      const r = await fetchFn(USAGE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rep) });
      sent = !!r && r.ok;
    } catch { sent = false; }
    if (!sent && age <= 3) return 'later';
    await withLock('usage', async () => { const cur = await getUsage(); if (cur.pend && cur.pend.week === rep.week) await putUsage({ ...cur, pend: null }); });
    return sent ? 'sent' : 'dropped';
  });
}
const weekNum = (w) => { const m = /^(\d{4})-W(\d{2})$/.exec(w || ''); return m ? Number(m[1]) * 53 + Number(m[2]) : 0; };
