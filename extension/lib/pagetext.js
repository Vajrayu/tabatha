// Search inside pages (1.3.9). Off until the user turns it on (prefs.pageText), for Free and Pro alike. Then the visible
// text of a page is saved once it has been shown for a few seconds (only pages the user really looked at; nothing is read
// from tabs never shown), trimmed to PAGE_MAX characters. Sensitive sites are never read. Everything stays in this
// computer, in IndexedDB in Tabatha's own origin (storage.local's 10 MB is already budgeted; this has its own quota).
// Kept while a tab has the address open, otherwise pageDays (7 Free, 90 Pro); at most PAGE_COUNT pages. Turning the switch
// off, or "Forget all page text", deletes all of it.
import { normalizeUrl, onSites } from './ext.js';

export const PAGE_MAX = 20000;     // characters kept per page
export const PAGE_COUNT = 2000;    // pages kept at most (the oldest go first)
export const PAGE_READ_MS = 4000;  // a page is read once it has been the shown tab this long
export const PAGE_FRESH_MS = 6 * 3600e3; // read again at most this often

const DB = 'tabatha-pages', ST = 'pages';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = globalThis.indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore(ST, { keyPath: 'k' }); s.createIndex('t', 't'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// Banking, payments, email, health, password managers, government and sign-in pages: never read. Matched on the host
// (or a word in it), so a bank's every page is left out. The user's own list (prefs.pageSkip) adds whole sites.
const SENSITIVE_HOSTS = [
  'paypal.com', 'stripe.com', 'wise.com', 'revolut.com', 'venmo.com', 'cash.app', 'klarna.com', 'payoneer.com',
  'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'mail.yahoo.com', 'mail.ru', 'e.mail.ru', 'mail.yandex.ru',
  'proton.me', 'protonmail.com', 'icloud.com', 'fastmail.com', 'tuta.com', 'zoho.com',
  '1password.com', 'bitwarden.com', 'lastpass.com', 'dashlane.com', 'keepersecurity.com', 'nordpass.com',
  'gosuslugi.ru', 'nalog.ru', 'nalog.gov.ru', 'irs.gov', 'ssa.gov', 'login.gov', 'gov.uk', 'incometax.gov.in', 'uidai.gov.in',
  'sberbank.ru', 'online.sberbank.ru', 'tinkoff.ru', 'tbank.ru', 'vtb.ru', 'alfabank.ru', 'gazprombank.ru', 'raiffeisen.ru',
  'chase.com', 'bankofamerica.com', 'wellsfargo.com', 'citi.com', 'capitalone.com', 'hsbc.com', 'barclays.co.uk',
  'santander.com', 'bbva.com', 'caixabank.es', 'hdfcbank.com', 'icicibank.com', 'onlinesbi.sbi', 'axisbank.com',
  'coinbase.com', 'binance.com', 'kraken.com', 'robinhood.com', 'etrade.com', 'schwab.com', 'fidelity.com', 'vanguard.com',
  'mychart.org', 'gosuslugi.gov.ru', 'emias.info', 'docdoc.ru', 'zocdoc.com', 'healthcare.gov',
  'accounts.google.com', 'login.microsoftonline.com', 'appleid.apple.com', 'id.yandex.ru', 'passport.yandex.ru',
];
const SENSITIVE_WORDS = /(^|[.-])(bank|banking|ibank|netbank|onlinebank|banka|banco|pay|wallet|mail|webmail|login|signin|auth|sso|account|accounts|id|passport|password|vault|health|clinic|hospital|patient|pharmacy|tax|gov|gob|gouv|gosuslugi)([.-]|$)/;

export function hostOfUrl(url) { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } }
export function isSensitive(url, skip = []) {
  if (!/^https?:/.test(url || '')) return true;
  const host = hostOfUrl(url);
  if (!host) return true;
  const under = (d) => host === d || host.endsWith('.' + d);
  if (SENSITIVE_HOSTS.some(under) || skip.some((d) => d && under(String(d).toLowerCase().replace(/^www\./, '')))) return true;
  if (SENSITIVE_WORDS.test(host.split('.').slice(0, -1).join('.'))) return true; // the parts before the top-level domain
  if (/bank|banco|banque|banca/.test(host)) return true; // mybank, sberbank, netbanking…: any bank, even inside a word
  return /\.(gov|mil)(\.[a-z]{2})?$/.test(host);
}

// Whitespace squeezed, cut to PAGE_MAX.
export const cleanText = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, PAGE_MAX);

export async function savePage(url, title, text) {
  const k = normalizeUrl(url);
  if (!k || !text) return;
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  tx.objectStore(ST).put({ k, u: url, ti: String(title || '').slice(0, 300), x: cleanText(text), t: Date.now() });
  await done(tx);
}
export async function pageSavedAt(url) {
  const k = normalizeUrl(url);
  if (!k) return 0;
  const d = await db();
  const v = await req(d.transaction(ST).objectStore(ST).get(k));
  return v ? v.t : 0;
}
export async function forgetPages() {
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  tx.objectStore(ST).clear();
  await done(tx);
}
// Settings → Sites: the text kept for a site goes at once.
export async function forgetPagesOn(site) {
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  await new Promise((res, rej) => {
    const c = tx.objectStore(ST).openCursor();
    c.onsuccess = () => { const cur = c.result; if (!cur) return res(); if (onSites(cur.value.u, [site])) cur.delete(); cur.continue(); };
    c.onerror = () => rej(c.error);
  });
  await done(tx);
}
export async function countPages() {
  const d = await db();
  return req(d.transaction(ST).objectStore(ST).count());
}
// Drops pages no open tab has (`openKeys`, normalized URLs) that are older than `days`, then the oldest beyond PAGE_COUNT.
export async function prunePages(openKeys, days) {
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  const st = tx.objectStore(ST);
  const cut = Date.now() - days * 86400e3;
  const keep = [];
  await new Promise((res, rej) => {
    const c = st.index('t').openCursor(null, 'prev'); // newest first
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) return res();
      const v = cur.value;
      if (openKeys.has(v.k)) keep.push(v.k);
      else if (v.t < cut || keep.length >= PAGE_COUNT) cur.delete();
      else keep.push(v.k);
      cur.continue();
    };
    c.onerror = () => rej(c.error);
  });
  await done(tx);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The pages whose text has `q` (any case), newest first, each with a snippet
// around the first match: { u, ti, t, snip: [before, match, after] }.
// How a query matches page text. Match case (`exact`): the text as typed, capitals and all. Otherwise (the default): case,
// apostrophes and punctuation don't matter ("youre set" finds "You're set", "e mail" finds "e-mail"), and when the
// phrase isn't there, a page with every word somewhere still matches (the snippet is around the first word).
const PUNCT = "['\u2019\u2018`\u00b4.\\-]?";
const wordsOf = (q) => q.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const fuzzyWord = (w) => [...w].map(escapeRe).join(PUNCT);
export function matcher(q, { exact = false } = {}) {
  q = String(q || '').trim();
  if (exact) { const re = new RegExp(escapeRe(q), 'u'); return (x) => re.exec(x); }
  const ws = wordsOf(q);
  if (!ws.length) return () => null;
  const phrase = new RegExp(ws.map(fuzzyWord).join('[^\\p{L}\\p{N}]{0,3}'), 'iu');
  const each = ws.map((w) => new RegExp(fuzzyWord(w), 'iu'));
  return (x) => {
    const plain = x.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); // accents off ("cafe" finds "café"), but only
    const src = plain.length === x.length ? plain : x;                 // when the offsets still line up with the text
    const m = phrase.exec(src);
    if (m) return m;
    let first = null;
    for (const re of each) { const r = re.exec(src); if (!r) return null; if (!first || r.index < first.index) first = r; }
    return first;
  };
}

export async function searchPages(q, { limit = 40, exact = false } = {}) {
  q = String(q || '').trim();
  if (q.length < 3) return [];
  const find = matcher(q, { exact });
  const d = await db();
  const out = [];
  await new Promise((res, rej) => {
    const c = d.transaction(ST).objectStore(ST).index('t').openCursor(null, 'prev');
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur || out.length >= limit) return res();
      const v = cur.value;
      const m = find(v.x);
      if (m) {
        const a = Math.max(0, m.index - 60), b = Math.min(v.x.length, m.index + m[0].length + 90);
        out.push({ k: v.k, u: v.u, ti: v.ti, t: v.t, snip: [(a > 0 ? '…' : '') + v.x.slice(a, m.index), v.x.slice(m.index, m.index + m[0].length), v.x.slice(m.index + m[0].length, b) + (b < v.x.length ? '…' : '')] });
      }
      cur.continue();
    };
    c.onerror = () => rej(c.error);
  });
  return out;
}
