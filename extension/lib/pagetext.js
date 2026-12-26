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
export const PAGE_EXTRA_MAX = 3000; // characters kept of what a page says about itself (1.3.10, see pageExtras)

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
// Mail added in 1.3.11: outlook.office365.com and outlook.cloud.microsoft (Outlook on the web for work accounts; MAIL_FIXED_1311).
export const MAIL_FIXED_1311 = ['outlook.office365.com', 'outlook.cloud.microsoft'];
const SENSITIVE_HOSTS = [
  'paypal.com', 'stripe.com', 'wise.com', 'revolut.com', 'venmo.com', 'cash.app', 'klarna.com', 'payoneer.com',
  'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft', 'mail.yahoo.com', 'mail.ru', 'e.mail.ru', 'mail.yandex.ru',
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

// `extra` (1.3.10): what the page says about itself but doesn't show as text: its description, its images' descriptions
// (alt text), product details. Kept apart (`y`) and searched with the text, so "black shoe" finds a shop page whose
// photo is described as one.
export async function savePage(url, title, text, extra = '') {
  const k = normalizeUrl(url);
  if (!k || !text) return;
  const d = await db();
  const tx = d.transaction(ST, 'readwrite');
  const y = String(extra || '').replace(/\s+/g, ' ').trim().slice(0, PAGE_EXTRA_MAX);
  tx.objectStore(ST).put({ k, u: url, ti: String(title || '').slice(0, 300), x: cleanText(text), ...(y ? { y } : {}), t: Date.now() });
  await done(tx);
}
// One page's saved text ({ u, ti, x, t }) or null. Plus sync sends the open tabs' text, sealed, to the person's other computers.
export async function getPage(url) {
  const k = normalizeUrl(url);
  if (!k) return null;
  const d = await db();
  return (await req(d.transaction(ST).objectStore(ST).get(k))) || null;
}
export async function pageSavedAt(url) {
  const k = normalizeUrl(url);
  if (!k) return 0;
  const d = await db();
  const v = await req(d.transaction(ST).objectStore(ST).get(k));
  return v ? v.t : 0;
}
// The same for many pages at once, in one transaction (unreadTabs asks for every open tab: one by one that was a round
// trip per tab). Resolves to an array of times in the same order (0: not kept).
export async function pagesSavedAt(urls) {
  const d = await db();
  const st = d.transaction(ST).objectStore(ST);
  return Promise.all(urls.map((u) => { const k = normalizeUrl(u); return k ? req(st.get(k)).then((v) => (v ? v.t : 0)) : 0; }));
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
// That word-by-word try (1.3.10) leaves out the words people use to describe a page rather than what was on it
// ("that website which had a black shoe" looks for "black" and "shoe") and matches a word's other forms ("shoes" finds
// "shoe", "кроссовки" finds "кроссовок"), so a half-remembered description finds the page.
const PUNCT = "['\u2019\u2018`\u00b4.\\-]?";
const wordsOf = (q) => q.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const fuzzyWord = (w) => [...w].map(escapeRe).join(PUNCT);
// Words that say nothing about what was on the page (en, ru, es; accents already off, as wordsOf leaves them).
const FILLER = new Set(wordsOf(
  'a an the this that these those which who what where when there here it its is was were be been am are has had have ' +
  'with without of in on at to for from by about into some any one ones my me i you your we our they them their he she ' +
  'and or but not no so very just like really did do does saw seen see looked look remember think maybe something ' +
  'website websites site sites page pages webpage tab tabs link article thing stuff showing shows show showed had ' +
  'тот та то те этот эта это эти который которая которое которые где когда там тут он она оно они мы вы я мой моя мое ' +
  'мои и или но не ни с со без в во на к ко по о об от до из за для про у был была было были есть был там ' +
  'сайт сайта сайте сайты страница страницу странице страницы вкладка вкладку вкладке статья статью что-то какой какая ' +
  'какое какие помню видел видела смотрел смотрела ' +
  'el la los las un una unos unas ese esa eso esos esas este esta esto que cual donde cuando con sin de del en a al por ' +
  'para sobre y o pero no mi mis tu su sus era fue habia tenia tiene sitio web pagina pestana articulo algo vi recuerdo'
)); // through wordsOf, so "сайт" is folded to "саит" like the query's words
// The part of a word its other forms share: "shoes" → "shoe", "boxes" → "box", "кроссовками" → "кроссовк". Matching is by
// substring, so a shorter stem only ever finds more.
function stem(w) {
  if (/[\u0400-\u04ff]/.test(w)) { // Russian case and number endings (й and ё already folded to и and е by wordsOf)
    const m = /(ами|ями|ыми|ими|ого|его|ому|ему|ыми|ых|их|ои|еи|ии|ыи|ая|яя|ое|ее|ые|ие|ую|юю|ам|ям|ах|ях|ов|ев|ом|ем|ы|и|а|я|о|е|у|ю|ь)$/.exec(w);
    return m && w.length - m[1].length >= 4 ? w.slice(0, -m[1].length) : w;
  }
  if (w.length < 4 || /\d/.test(w)) return w;
  if (/(ss|ch|sh|x)es$/.test(w)) return w.slice(0, -2);
  if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3);
  if (/[^s]s$/.test(w)) return w.slice(0, -1);
  return w;
}
// The words a page must have, filler left out (all of them when the query is nothing but filler).
export function keyWords(q) {
  const ws = wordsOf(String(q || ''));
  const kept = ws.filter((w) => !FILLER.has(w));
  return [...new Set((kept.length ? kept : ws).map(stem))];
}
// Accents off, the text keeping its length: each character becomes its base letter when that is one character (é → e,
// й → и, ё → е), else stays as it is. (1.3.10 audit: the whole text used to be folded at once, and a single "…", "№" or
// "ﬁ" anywhere, which fold to several characters, made the lengths differ; the page was then searched with its accents
// on, and "café", "página" or "мой" were not found on it.)
const foldMemo = new Map();
const foldChar = (c) => {
  let f = foldMemo.get(c);
  if (f === undefined) {
    f = c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    if (f.length !== 1) f = c;
    if (foldMemo.size < 5000) foldMemo.set(c, f);
  }
  return f;
};
export function foldKeepingPlaces(x) {
  const plain = x.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (plain.length === x.length && !/[\u0300-\u036f]/.test(x)) return plain; // the usual case: nothing expanded or dropped
  return x.replace(/[^\x00-\x7f]/g, foldChar);
}
export function matcher(q, { exact = false } = {}) {
  q = String(q || '').trim();
  if (exact) { const re = new RegExp(escapeRe(q), 'u'); return (x) => re.exec(x); }
  const ws = wordsOf(q);
  if (!ws.length) return () => null;
  const phrase = new RegExp(ws.map(fuzzyWord).join('[^\\p{L}\\p{N}]{0,3}'), 'iu');
  const each = keyWords(q).map((w) => new RegExp(fuzzyWord(w), 'iu'));
  return (x) => {
    const src = foldKeepingPlaces(x); // accents off ("cafe" finds "café"), one character for one, so the snippet's place holds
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
      const x = v.y ? v.x + ' · ' + v.y : v.x; // the text, then what the page says about itself
      const m = find(x);
      if (m) {
        const a = Math.max(0, m.index - 60), b = Math.min(x.length, m.index + m[0].length + 90);
        out.push({ k: v.k, u: v.u, ti: v.ti, t: v.t, snip: [(a > 0 ? '…' : '') + x.slice(a, m.index), x.slice(m.index, m.index + m[0].length), x.slice(m.index + m[0].length, b) + (b < x.length ? '…' : '')] });
      }
      cur.continue();
    };
    c.onerror = () => rej(c.error);
  });
  return out;
}
