// Plus sync, the cryptography (plan: releases/next/PLAN-SYNC.md). Pure WebCrypto, no chrome.*: the worker uses it, and the
// site's Deno tests import it as is. Nothing here talks to the network.
//
// - The data key: AES-GCM 256, made once on the first computer, never sent unwrapped.
// - Each computer: an ECDH P-256 key pair; the private half is non-extractable and stays on the computer.
// - Adding a computer: an approved computer wraps the data key for the new computer's public key
//   (ECDH → HKDF-SHA-256 → AES-GCM), and the new computer unwraps it.
// - Items: AES-GCM with a fresh 12-byte IV, the item's kind and id bound in as additional data (so the server can't swap
//   one item's ciphertext for another's). Item ids are HMAC-SHA-256 under a key derived from the data key: the server
//   sees the same id for the same URL, but not the URL.
// - The approval code: 4 digits from SHA-256 of the new computer's public key, shown on both computers.

const te = new globalThis.TextEncoder();
const td = new globalThis.TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export const b64 = (buf) => {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (buf) => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ——— keys ———
export const newDataKey = () => subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
// The raw bytes are needed only to wrap the key for another computer; they are never stored or sent unwrapped.
const rawOf = (key) => subtle().exportKey('raw', key);
const importDataKey = (raw, extractable = true) => subtle().importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);

export const newDeviceKeys = () => subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey', 'deriveBits']);
export async function exportPub(pub) {
  const j = await subtle().exportKey('jwk', pub);
  return { kty: j.kty, crv: j.crv, x: j.x, y: j.y };
}
export const importPub = (jwk) => {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') throw new Error('bad public key');
  return subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
};
const pubText = (jwk) => `${jwk.crv}:${jwk.x}:${jwk.y}`;

// 4 digits both computers show while one approves the other.
export async function approvalCode(pubJwk) {
  const h = new Uint8Array(await subtle().digest('SHA-256', te.encode(pubText(pubJwk))));
  return String(((h[0] << 24 | h[1] << 16 | h[2] << 8 | h[3]) >>> 0) % 10000).padStart(4, '0');
}

// The wrapping key between two computers: ECDH, then HKDF bound to both public keys (in a fixed order, so both sides agree).
async function pairKey(myPriv, theirPubJwk, myPubJwk) {
  const bits = await subtle().deriveBits({ name: 'ECDH', public: await importPub(theirPubJwk) }, myPriv, 256);
  const ikm = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const info = te.encode('tabatha-sync-wrap-v1|' + [pubText(myPubJwk), pubText(theirPubJwk)].sort().join('|'));
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// On an approved computer: the data key, wrapped for the new computer. Returns a string the server stores as is.
export async function wrapFor(dataKey, myPriv, myPubJwk, theirPubJwk) {
  const k = await pairKey(myPriv, theirPubJwk, myPubJwk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode('wrap|' + pubText(theirPubJwk)) }, k, await rawOf(dataKey));
  return 'w1.' + b64(iv) + '.' + b64(ct);
}
// On the new computer: the data key back, given the public key of the computer that wrapped it.
export async function unwrapFrom(wrapped, myPriv, myPubJwk, theirPubJwk) {
  const [v, iv, ct] = String(wrapped).split('.');
  if (v !== 'w1' || !iv || !ct) throw new Error('bad wrapped key');
  const k = await pairKey(myPriv, theirPubJwk, myPubJwk);
  const raw = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: te.encode('wrap|' + pubText(myPubJwk)) }, k, unb64(ct));
  return importDataKey(raw);
}

// ——— recovery code (optional; Settings → Sync → Save a recovery code) ———
// 24 characters from a 32-symbol alphabet with no look-alikes, grouped by 4: ~120 bits.
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newRecoveryCode() {
  const r = crypto.getRandomValues(new Uint8Array(24));
  const s = [...r].map((b) => ALPHA[b % ALPHA.length]).join('');
  return s.match(/.{4}/g).join('-');
}
async function recoveryKey(code) {
  const norm = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = await subtle().importKey('raw', te.encode(norm), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('tabatha-sync-recovery-v1'), iterations: 310000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function wrapWithCode(dataKey, code) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, await recoveryKey(code), await rawOf(dataKey));
  return 'r1.' + b64(iv) + '.' + b64(ct);
}
export async function unwrapWithCode(wrapped, code) {
  const [v, iv, ct] = String(wrapped).split('.');
  if (v !== 'r1') throw new Error('bad recovery blob');
  return importDataKey(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await recoveryKey(code), unb64(ct)));
}

// ——— items ———
export const KINDS = Object.freeze(['tabs', 'star', 'group', 'page', 'name']);

// The id key: HMAC under a key derived from the data key, so item ids reveal nothing but equality.
const idKeys = new WeakMap();
async function idKey(dataKey) {
  let k = idKeys.get(dataKey);
  if (!k) {
    const ikm = await subtle().importKey('raw', await rawOf(dataKey), 'HKDF', false, ['deriveKey']);
    k = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode('tabatha-sync-ids-v1') },
      ikm, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
    idKeys.set(dataKey, k);
  }
  return k;
}
// 22 characters (128 bits) of HMAC(kind + '\n' + name).
export async function itemId(dataKey, kind, name) {
  const mac = await subtle().sign('HMAC', await idKey(dataKey), te.encode(kind + '\n' + name));
  return b64url(new Uint8Array(mac).subarray(0, 16));
}

export async function seal(dataKey, kind, id, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(kind + '|' + id) }, dataKey, te.encode(JSON.stringify(value)));
  return 'e1.' + b64(iv) + '.' + b64(ct);
}
// Throws if the data was changed, belongs to another item, or was sealed with another key.
export async function open(dataKey, kind, id, sealed) {
  const [v, iv, ct] = String(sealed).split('.');
  if (v !== 'e1' || !iv || !ct) throw new Error('bad item');
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: te.encode(kind + '|' + id) }, dataKey, unb64(ct));
  return JSON.parse(td.decode(pt));
}
