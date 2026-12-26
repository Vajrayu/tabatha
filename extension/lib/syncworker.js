// Plus sync in the worker (plan: releases/next/PLAN-SYNC.md). Gathers what this computer shares (open tabs, their page
// text, stars, saved tab groups), runs the client in sync.js at most every SYNC_EVERY_MS while something changed, applies
// what other computers changed, and answers the switcher (other computers' tabs, search inside their pages, approvals).
//
// Off unless SYNC_ON. Hooks it needs in background.js (added once the 1.3.10 Alt+Tab work is committed):
//   import * as plus from './lib/syncworker.js';
//   onMessageExternal: case 'tabatha-sync': plus.handover(msg).then(respond); return true;
//   tabs.onUpdated / onRemoved / onCreated, storage.onChanged (stars, groups): plus.soon();
//   onStartup + worker start: plus.soon(0);
//   runtime.onMessage: MSG.SYNC_* → plus.forSwitcher(msg)
// And manifest.json: connect-src += https://yypdvmcjwxekodsyfokx.supabase.co/functions/v1/sync
import { makeSync, mergeByTime, idbKv, fetchApi } from './sync.js';
import { getStars, withLock } from './store.js';
import { getSavedGroups } from './groups.js';
import { getPage, isSensitive, matcher } from './pagetext.js';
import { KEY } from './constants.js';
import { normalizeUrl } from './ext.js';

// The hidden switch (plan: test accounts in unpacked copies first). The store build ships with it off.
export const SYNC_ON = false;
export const SYNC_EVERY_MS = 30_000;

const label = () => {
  const p = (navigator.userAgentData?.platform || navigator.platform || '').toLowerCase();
  return p.includes('mac') ? 'Mac' : p.includes('win') ? 'Windows' : p.includes('linux') ? 'Linux' : p.includes('cros') ? 'Chromebook' : 'Computer';
};
const kv = idbKv();
const client = makeSync({ api: fetchApi(), kv, label: label() });
let timer = null;
let running = null;

// What this computer shares right now.
async function gather() {
  const prefs = (await chrome.storage.local.get('prefs')).prefs || {};
  const skip = Array.isArray(prefs.pageSkip) ? prefs.pageSkip : [];
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const tabs = [];
  wins.filter((w) => !w.incognito).forEach((w, wi) => {
    for (const t of w.tabs || []) {
      const u = t.url || t.pendingUrl || '';
      if (/^(https?|file):/.test(u)) tabs.push({ u, ti: String(t.title || '').slice(0, 300), w: wi + 1 });
    }
  });
  // Page text only where this computer already reads it (prefs.pageText) and never for sensitive sites.
  const pages = [];
  if (prefs.pageText) {
    const seen = new Set();
    for (const t of tabs) {
      const k = normalizeUrl(t.u);
      if (!k || seen.has(k) || isSensitive(t.u, skip)) continue;
      seen.add(k);
      const p = await getPage(t.u).catch(() => null);
      if (p?.x) pages.push({ u: p.u, text: p.x, t: p.t });
    }
  }
  const stars = Object.values(await getStars());
  const groups = (await getSavedGroups()).filter((g) => !g.open).map(({ id, title, color, tabs: gt, t }) => ({ id, title, color, tabs: gt, t }));
  return { tabs, pages, stars, groups };
}

// Other computers' stars and saved groups into this computer's own (last change wins; removals removed).
async function apply(got) {
  if (got.stars.length || got.removed.stars.length) {
    await withLock('stars', async () => {
      const mine = await getStars();
      const merged = mergeByTime(Object.values(mine), got.stars, (x) => normalizeUrl(x.u))
        .filter((x) => !got.removed.stars.some((u) => normalizeUrl(u) === normalizeUrl(x.u)));
      const out = {};
      for (const x of merged) { const k = normalizeUrl(x.u); if (k) out[k] = { u: x.u, ti: x.ti || '', t: x.t }; }
      await chrome.storage.local.set({ [KEY.STARS]: out });
    });
  }
  if (got.groups.length || got.removed.groups.length) {
    await withLock('groups', async () => {
      const all = await getSavedGroups();
      const live = all.filter((g) => g.open);
      const saved = mergeByTime(all.filter((g) => !g.open), got.groups.map((g) => ({ ...g, open: false, cid: null, b: 0 })), (g) => g.id)
        .filter((g) => !got.removed.groups.includes(g.id));
      await chrome.storage.local.set({ [KEY.GROUPS]: [...live, ...saved] });
    });
  }
  await chrome.storage.session.set({ syncSeen: { at: Date.now(), computers: got.computers.length } });
}

// One round: hello (until approved), pull + apply, then push. Never two at once.
export function runOnce() {
  if (!SYNC_ON) return Promise.resolve(null);
  return (running ??= (async () => {
    try {
      if (!(await client.linked())) return null;
      const h = await client.hello();
      if (!h.ready) return { ready: false, code: h.code };
      const got = await client.pull();
      if (got) await apply(got);
      await client.push(await gather());
      return { ready: true };
    } catch (e) {
      console.warn('[Tabatha] sync', e?.code || e?.message);
      return { error: e?.code || 'failed' };
    } finally { running = null; }
  })());
}

// Something changed: a round after SYNC_EVERY_MS (or `ms`), at most one waiting.
export function soon(ms = SYNC_EVERY_MS) {
  if (!SYNC_ON || timer) return;
  timer = setTimeout(() => { timer = null; runOnce(); }, ms);
}

// The website's hand-over: { type: 'tabatha-sync', device, token }. Answers { ok, ready, code } so the page can say
// "Approve this computer from one you already use · code 4821".
export async function handover(msg) {
  if (!SYNC_ON) return { ok: false, error: 'off' };
  try {
    await client.link({ device: msg.device, token: msg.token });
    const r = await runOnce();
    return { ok: true, ...(r || {}) };
  } catch (e) { return { ok: false, error: e?.code || 'failed' }; }
}

// For the switcher (through the worker, like page text).
export async function forSwitcher(msg) {
  if (!SYNC_ON) return { off: true };
  switch (msg.what) {
    case 'status': {
      if (!(await client.linked())) return { linked: false };
      const h = await client.hello().catch((e) => ({ error: e?.code }));
      return { linked: true, ...h };
    }
    case 'computers': {
      const remote = (await kv.get('remote')) || {};
      return { computers: Object.values(remote).filter((x) => x.kind === 'tabs').map((x) => x.value) };
    }
    case 'search': {
      const find = matcher(msg.q || '');
      const remote = (await kv.get('remote')) || {};
      const out = [];
      for (const x of Object.values(remote)) {
        if (x.kind !== 'page' || out.length >= 40) continue;
        const m = find(x.value.text || '');
        if (m) out.push({ u: x.value.u, device: x.value.device, at: m.index, snip: x.value.text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 90) });
      }
      return { pages: out };
    }
    case 'pending': return { pending: await client.pending().catch(() => []) };
    case 'approve': await client.approve(msg.device); soon(0); return { ok: true };
    case 'deny': await client.deny(msg.device); return { ok: true };
    case 'devices': return client.devices();
    case 'forget': await client.forget(msg.device); return { ok: true };
    case 'signout': await client.signOut(); return { ok: true };
  }
  return { error: 'what' };
}
