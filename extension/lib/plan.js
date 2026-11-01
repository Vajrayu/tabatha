// Free and Pro (1.3.7). What each plan may do, and whether this Chrome has Pro.
//
// Pro is switched on by a signed note from the website (viewtabatha.com): { v, sub, email, plan, iat, sig }. The
// signature is ECDSA P-256 / SHA-256 over the note without `sig`, written as JSON with its keys sorted, and checked here
// against the public key below. No network, no account lookup: the note is the licence, and it works offline.
// Without the Pro package (the open-source build, see pro/index.js) a note is refused and isPro() is false.
/* global TextEncoder */
import { pro } from '../pro/index.js';

// The public half of the licence key. The private half is a secret of the website and is not in any repository.
export const PUBLIC_KEY = { kty: 'EC', crv: 'P-256', x: 'HnSv0xHSEqp1gq9DlD1wk_2OUDY_whGsnspfdAm4u3g', y: 'GIgV3mZRwZV3mDUmAtNkQrZg05xVBiDDVaJa1g00vkE' };

// closedDays / closedMax: how far back and how many entries the closed-tab log keeps (and closedDays the closed windows);
// sessions / sessionDays: how many past sessions Pro keeps, and for how long (Free keeps only the previous one, prevSession);
// restoreWins: how many windows can be brought back: of those missing after a restart (the first ones), and of the closed
// windows (the most recent ones). Free 2 (the owner, 25 Oct), Pro all.
export const LIMITS_FREE = Object.freeze({ closedDays: 7, closedMax: 200, sessions: 1, sessionDays: 0, restoreWins: 2, pageDays: 7, pageSearches: 3, spaces: 3, keepNames: false, trails: false, trailDays: 7 });
export const LIMITS_PRO = Object.freeze({ closedDays: 90, closedMax: 2000, sessions: 60, sessionDays: 90, restoreWins: 1e6, pageDays: 90, pageSearches: 1e6, spaces: 60, keepNames: true, trails: true, trailDays: 90 });

const LICENCE_KEY = 'licence'; // storage.local: the note
// The Chrome Web Store copy's id. Test accounts' notes (a `sub` starting "test:", signed like any other) switch Pro on only in
// copies that are not this one (unpacked test builds), so a test login never gives Pro to the published extension.
export const STORE_ID = 'edjglhlabdmgacehahfdjjffapbkaekk';
const isStoreCopy = () => { try { return chrome.runtime.id === STORE_ID; } catch { return false; } };
const b64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const canonical = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));

/** Is Pro's code in this build? (false in the open-source build.) */
export const hasProCode = () => pro !== null;
export { pro };

/**
 * Check a licence note. Returns the plain note { v, sub, email, plan, iat } if its signature is valid for `key`
 * (default: the real public key) and its fields are sane, else null. Never throws.
 */
export async function verifyLicence(note, key = PUBLIC_KEY) {
  try {
    if (!note || typeof note !== 'object' || typeof note.sig !== 'string') return null;
    const { sig, ...body } = note;
    if (body.v !== 1 || body.plan !== 'pro' || typeof body.sub !== 'string' || !body.sub || body.sub.length > 200) return null;
    if (typeof body.email !== 'string' || body.email.length > 254 || !Number.isFinite(body.iat)) return null;
    if (Object.keys(body).some((k) => !['v', 'sub', 'email', 'plan', 'iat'].includes(k))) return null; // nothing unsigned rides along
    if (body.sub.startsWith('test:') && isStoreCopy()) return null; // a test account: never in the store copy
    const k = await crypto.subtle.importKey('jwk', key, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, b64u(sig), new TextEncoder().encode(canonical(body)));
    return ok ? body : null;
  } catch { return null; }
}

// isPro() is asked often (every redraw of the switcher): the answer is kept for the life of this page or worker and
// forgotten when the stored note changes.
let cached = null;
try { chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c[LICENCE_KEY]) cached = null; }); } catch { /* not in an extension context */ }

async function readLicence() {
  if (!pro) return null; // no Pro code in this build: nothing to turn on
  const o = await chrome.storage.local.get(LICENCE_KEY).catch(() => ({}));
  return verifyLicence(o[LICENCE_KEY]);
}
/** { pro: boolean, email: string } for this Chrome. */
export function planInfo() {
  if (!cached) cached = readLicence().then((n) => ({ pro: !!n, email: n ? n.email : '' }));
  return cached;
}
export const isPro = async () => (await planInfo()).pro;
/** The limits that apply now. */
export const limits = async () => (await isPro() ? LIMITS_PRO : LIMITS_FREE);

/** Save a note from the website. Resolves to { ok, plan?, email? }. Refused without Pro code, or with a bad signature. */
export async function saveLicence(note) {
  if (!pro) return { ok: false };
  const body = await verifyLicence(note);
  if (!body) return { ok: false };
  await chrome.storage.local.set({ [LICENCE_KEY]: { ...body, sig: note.sig } });
  cached = null;
  return { ok: true, plan: 'pro', email: body.email };
}
export async function clearLicence() { await chrome.storage.local.remove(LICENCE_KEY); cached = null; }
