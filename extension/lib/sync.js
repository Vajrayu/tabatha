// Plus sync, the client (plan: releases/next/PLAN-SYNC.md; crypto in synccrypto.js; server in the site repo's
// supabase/functions/_shared/sync.ts). Off unless SYNC_ON (constants) and the person linked this computer from the website.
//
// The client is built from three things it's handed, so the worker and the tests share it:
//   api(type, body, token) → the `sync` function's JSON answer
//   kv: { get(key), set(key, value), del(key) } for state and CryptoKeys (the worker: IndexedDB `tabatha-sync`)
//   label: this computer's name for its approval request ("Mac", "Windows"…)
//
// What syncs (first build): this computer's open tabs (one snapshot), its open pages' text, stars, saved tab groups.
// Everything leaves the computer sealed with the data key; item ids are HMACs, so the server sees no address.
import * as C from './synccrypto.js';

export const SYNC_URL = 'https://yypdvmcjwxekodsyfokx.supabase.co/functions/v1/sync';
export const PAGE_TEXT_MAX = 30_000;   // characters of page text per page (the server caps the sealed item at 48 KB)
export const TABS_MAX = 2000;          // tabs in one computer's snapshot
const ST = 'state';                    // { device, token, since, ready, sent: { 'kind|item': hash } }

const hash = async (v) => C.b64(await crypto.subtle.digest('SHA-256', new globalThis.TextEncoder().encode(JSON.stringify(v)))).slice(0, 22);

export function makeSync({ api, kv, label = 'Computer' }) {
  let dataKey = null;
  const state = async () => (await kv.get(ST)) || null;
  const save = async (patch) => { const s = { ...(await state()), ...patch }; await kv.set(ST, s); return s; };
  const call = async (type, body = {}) => {
    const s = await state();
    if (!s?.token) throw Object.assign(new Error('not linked'), { code: 'not-linked' });
    const r = await api(type, body, s.token);
    if (!r || r.ok !== true) throw Object.assign(new Error(r?.error || 'sync failed'), { code: r?.error || 'failed' });
    return r;
  };
  async function keys() {
    let k = await kv.get('device');
    if (!k) { const kp = await C.newDeviceKeys(); k = { priv: kp.privateKey, pub: await C.exportPub(kp.publicKey) }; await kv.set('device', k); }
    return k;
  }
  async function key() {
    if (!dataKey) dataKey = (await kv.get('data')) || null;
    return dataKey;
  }

  return {
    // From the website's hand-over ({ type: 'tabatha-sync', device, token }). A new link replaces the old one; the data
    // key is kept only if it is the same account's (the server tells on hello: a new account's first computer makes one).
    async link({ device, token }) {
      if (typeof device !== 'string' || !/^tsd_[0-9a-f]{64}$/.test(String(token))) throw new Error('bad link');
      await kv.set(ST, { device, token, since: 0, ready: false, sent: {} });
      dataKey = null; await kv.del('data'); await kv.del('remote');
    },
    async linked() { return !!(await state())?.token; },

    // Says hello; returns { ready } once this computer holds the data key, else { ready: false, code } (the 4 digits the
    // approving computer shows too).
    async hello() {
      const k = await keys();
      const r = await call('hello', { pub: k.pub });
      if (r.approved && r.first && !(await key())) { dataKey = await C.newDataKey(); await kv.set('data', dataKey); }
      if (r.approved && r.wrapped && !(await key())) {
        if (!r.wrapper?.pub) throw Object.assign(new Error('wrapper gone'), { code: 'wrapper-gone' });
        dataKey = await C.unwrapFrom(r.wrapped, k.priv, k.pub, r.wrapper.pub);
        await kv.set('data', dataKey);
      }
      const ready = !!(r.approved && (await key()));
      await save({ ready });
      return { ready, code: await C.approvalCode(k.pub), others: r.others };
    },

    // Computers waiting for this one's approval, each with the code it shows.
    async pending() {
      const r = await call('pending');
      return Promise.all(r.pending.map(async (d) => ({ ...d, code: await C.approvalCode(d.pub) })));
    },
    async approve(deviceId) {
      const k = await keys();
      const dk = await key();
      if (!dk) throw new Error('not ready');
      const d = (await this.pending()).find((x) => x.id === deviceId);
      if (!d) throw Object.assign(new Error('gone'), { code: 'device' });
      await call('approve', { device: d.id, wrapped: await C.wrapFor(dk, k.priv, k.pub, d.pub) });
    },
    deny: (deviceId) => call('deny', { device: deviceId }),
    devices: () => call('devices'),
    async signOut() { try { await call('forget'); } catch { /* signed out here anyway */ } await kv.del(ST); await kv.del('data'); await kv.del('remote'); dataKey = null; },
    forget: (deviceId) => call('forget', { device: deviceId }),

    // Sends what changed since the last push. `local` = { tabs: [{ u, ti, w }], stars: [{ u, ti, t }],
    // groups: [{ id, title, color, tabs, t }], pages: [{ u, text, t }] }. Things gone since the last push are sent as deleted.
    async push(local) {
      const s = await state(); const dk = await key();
      if (!s?.ready || !dk) return { sent: 0 };
      const want = new Map(); // 'kind|item' → { kind, item, value }
      const put = async (kind, name, value) => { const item = await C.itemId(dk, kind, name); want.set(kind + '|' + item, { kind, item, value }); };
      await put('tabs', s.device, { device: s.device, label, t: Date.now(), tabs: (local.tabs || []).slice(0, TABS_MAX).map((x) => ({ u: x.u, ti: x.ti, w: x.w })) });
      for (const x of local.stars || []) await put('star', x.u, { u: x.u, ti: x.ti, t: x.t });
      for (const g of local.groups || []) await put('group', String(g.id), { id: g.id, title: g.title, color: g.color, tabs: g.tabs, t: g.t });
      for (const p of local.pages || []) await put('page', p.u, { u: p.u, text: String(p.text || '').slice(0, PAGE_TEXT_MAX), t: p.t, device: s.device });
      const sent = { ...(s.sent || {}) };
      const out = [];
      for (const [k, w] of want) {
        const h = await hash(w.value.tabs ? { ...w.value, t: 0 } : w.value); // a snapshot is re-sent only when its tabs change
        if (sent[k] === h) continue;
        out.push({ kind: w.kind, item: w.item, deleted: false, data: await C.seal(dk, w.kind, w.item, w.value) });
        sent[k] = h;
      }
      for (const k of Object.keys(sent)) {
        if (want.has(k)) continue;
        const [kind, item] = k.split('|');
        out.push({ kind, item, deleted: true, data: null });
        delete sent[k];
      }
      for (let i = 0; i < out.length; i += 200) await call('push', { items: out.slice(i, i + 200) });
      await save({ sent });
      return { sent: out.length };
    },

    // Everything new from the other computers, opened, merged into the remote copy kept here.
    // Returns { computers: [{ device, label, t, tabs }], stars, groups, pages, removed: { stars: [u], groups: [id] } }
    // (other computers' tabs and pages only). The worker applies `removed` to its own stars and groups before its next push.
    async pull() {
      const s = await state(); const dk = await key();
      if (!s?.ready || !dk) return null;
      const remote = (await kv.get('remote')) || {};
      const sent = { ...(s.sent || {}) };
      const removed = { stars: [], groups: [] };
      let since = s.since || 0;
      for (;;) {
        const r = await call('pull', { since });
        for (const it of r.items) {
          const k = it.kind + '|' + it.item;
          if (it.deleted) {
            // Removed on a computer: say so, so this one removes it too (else its next push would bring it back).
            const was = remote[k];
            if (was?.kind === 'star') removed.stars.push(was.value.u);
            if (was?.kind === 'group') removed.groups.push(was.value.id);
            delete remote[k]; delete sent[k];
            continue;
          }
          try { remote[k] = { kind: it.kind, from: it.device_id, value: await C.open(dk, it.kind, it.item, it.data) }; }
          catch { delete remote[k]; } // sealed with another key (an account started over): skip it
        }
        since = r.ver;
        if (!r.more) break;
      }
      await kv.set('remote', remote);
      await save({ since, sent });
      const all = Object.values(remote);
      const mine = (x) => x.from === s.device;
      return {
        computers: all.filter((x) => x.kind === 'tabs' && !mine(x)).map((x) => x.value),
        stars: all.filter((x) => x.kind === 'star').map((x) => x.value),
        groups: all.filter((x) => x.kind === 'group').map((x) => x.value),
        pages: all.filter((x) => x.kind === 'page' && !mine(x)).map((x) => x.value),
        removed,
      };
    },
  };
}

// Last write wins by `t`, keyed by `key(x)`: for stars (key = address) and saved groups (key = id).
export function mergeByTime(local, remote, key) {
  const m = new Map(local.map((x) => [key(x), x]));
  for (const r of remote) { const l = m.get(key(r)); if (!l || (r.t || 0) > (l.t || 0)) m.set(key(r), r); }
  return [...m.values()];
}

// The worker's kv: IndexedDB `tabatha-sync` (CryptoKeys survive there; storage.local can't hold them).
export function idbKv(name = 'tabatha-sync') {
  let dbp = null;
  const open = () => (dbp ??= new Promise((res, rej) => {
    const r = globalThis.indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => {
    const t = db.transaction('kv', mode); const q = fn(t.objectStore('kv'));
    t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error);
  }); };
  return { get: (k) => tx('readonly', (s) => s.get(k)), set: (k, v) => tx('readwrite', (s) => s.put(v, k)), del: (k) => tx('readwrite', (s) => s.delete(k)) };
}

export const fetchApi = (url = SYNC_URL) => async (type, body, token) => {
  const r = await globalThis.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ ...body, type }) });
  return r.json().catch(() => ({ ok: false, error: 'http-' + r.status }));
};
