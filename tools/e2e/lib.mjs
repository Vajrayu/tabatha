// End-to-end harness: real Chromium + the unpacked extension + a tiny local site (site/*.html).
// Run a test with:  EXT=/path/to/extension S=/some/scratch/dir node t-xxx.mjs
// Playwright is resolved from PW (default: a portfolio checkout next to this repo).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = await import(process.env.PW || new URL('../../../portfolio/node_modules/playwright/index.mjs', import.meta.url).href);
export const S = process.env.S || '/tmp/tabatha-e2e';
fs.mkdirSync(S, { recursive: true });

export async function launch(ext, { profile, args = [], viewport = { width: 1280, height: 800 }, welcome = false, proStep = false } = {}) {
  const srv = http.createServer((q, r) => {
    try { r.end(fs.readFileSync(path.join(here, 'site', q.url.split('?')[0].split('#')[0]))); } catch { r.statusCode = 404; r.end(); }
  }).listen(0);
  const port = srv.address().port;
  const ctx = await chromium.launchPersistentContext(profile || path.join(S, 'prof' + Date.now() + Math.floor(Math.random() * 1e4)), {
    channel: 'chromium', headless: !process.env.HEADED, viewport,
    // The real site is never reached from a test (pages there are stand-ins served by the browser: siteAt).
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP viewtabatha.com ~NOTFOUND', ...args],
  });
  // A new install opens the website's welcome page (1.3.7). Never the real network: a blank stand-in, and the tab is closed
  // so tests start as before. A test that wants the page passes `welcome: true` and serves its own (siteAt).
  if (!welcome) await ctx.route('https://viewtabatha.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>welcome</title>' }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  if (!welcome) await closeWelcome(ctx, sw);
  // The one-time Pro step (1.3.7 L) follows the end of every tour and walkthrough; tests start with it already seen, except
  // those about it (`proStep: true`). Only on a fresh profile.
  if (!proStep && !profile) await sw.evaluate(() => chrome.storage.local.get('promo').then((o) => (o.promo ? null : chrome.storage.local.set({ promo: { day: {}, quietUntil: 0, stepShown: true, peekAt: 0 } })))).catch(() => {});
  const url = (n) => `http://localhost:${port}/${n}.html`;
  const open = async (names) => {
    const ps = [];
    for (const n of names) { const p = ps.length && ctx.pages().length ? await ctx.newPage() : ctx.pages()[0]; await p.goto(url(n)); await p.waitForTimeout(700); ps.push(p); }
    return ps;
  };
  const frame = (p) => p.frames().find((f) => f.url().includes('switcher.html'));
  const isOpen = async (p) => !!(await p.$('iframe[aria-label="Tabatha tab switcher"]'));
  const tap = async (p) => { await p.bringToFront(); await p.keyboard.down('Alt'); await p.keyboard.press('KeyQ'); await p.waitForTimeout(1300); await p.keyboard.up('Alt'); await p.waitForTimeout(500); };
  const log = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) process.exitCode = 1; };
  // Skip the first-run tour/flyout (they'd swallow keys): call after open().
  // …and the "What's new" card (a test that wants it removes `wnSeen`).
  // A user who has seen everything: the walkthrough, the capture card, and no update walkthrough pending.
  const skipFirstRun = () => sw.evaluate(async () => { await chrome.storage.local.set({ onb: { at: 1, flyout: true, tour: true, cap: chrome.runtime.getManifest().version }, wnSeen: chrome.runtime.getManifest().version }); await chrome.storage.local.remove('wnFrom'); });
  // The capture card (1.3.5): its text, and a click on one of its buttons (0 = the first, the default).
  const capCard = (page) => frame(page).evaluate(() => (document.getElementById('modal').hidden || !document.querySelector('#dialog .row.cap') ? null
    : { text: document.getElementById('dialog').textContent, buttons: [...document.querySelectorAll('#dialog .row.cap .btn')].map((b) => b.textContent) }));
  const capPress = (page, label) => frame(page).evaluate((label) => {
    const bs = [...document.querySelectorAll('#dialog .row.cap .btn')];
    const b = typeof label === 'number' ? bs[label] : bs.find((x) => x.textContent === label);
    if (b) b.click();
    return !!b;
  }, label);
  const close = async () => { await ctx.close(); srv.close(); };
  return { ctx, sw, url, open, frame, isOpen, tap, log, skipFirstRun, capCard, capPress, close, port };
}

// Fresh install (onb.at just written): wait for the welcome tab and close it. A profile that already had Tabatha opens none.
async function closeWelcome(ctx, sw) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = Date.now() + 5000;
  let o = null;
  while (Date.now() < until && !(o = await sw.evaluate(() => chrome.storage.local.get('onb').then((x) => x.onb || null)).catch(() => null))) await wait(100);
  if (!o || !o.at || Date.now() - o.at > 30000) return;
  while (Date.now() < until) {
    const p = ctx.pages().find((x) => x.url().startsWith('https://viewtabatha.com/welcome'));
    // Blank first, so the closed tab isn't a page anything lists as recently closed (about:blank never is).
    if (p) {
      await p.goto('about:blank').catch(() => {}); await p.close().catch(() => {});
      // …and out of Tabatha's own closed-tab log, which may have noted it before the blank page (so tests start with nothing closed).
      for (let i = 0; i < 10; i++) {
        const gone = await sw.evaluate(async () => {
          const log = (await chrome.storage.local.get('closedlog')).closedlog || [];
          const keep = log.filter((x) => !String(x.url).startsWith('https://viewtabatha.com/'));
          if (keep.length !== log.length) { await chrome.storage.local.set({ closedlog: keep }); return true; }
          return false;
        }).catch(() => false);
        if (gone) break;
        await wait(100);
      }
      return;
    }
    await wait(100);
  }
}

// A copy of the extension with optional permissions made normal ones (Playwright can't click Chrome's permission prompt).
export function withPermissions(ext, perms) {
  const dir = path.join(S, 'ext-' + perms.join('-'));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(ext, dir, { recursive: true });
  const mp = path.join(dir, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
  m.permissions.push(...perms);
  m.optional_permissions = (m.optional_permissions || []).filter((p) => !perms.includes(p));
  if (!m.optional_permissions.length) delete m.optional_permissions;
  fs.writeFileSync(mp, JSON.stringify(m, null, 1));
  return dir;
}
export const withTabGroups = (ext) => withPermissions(ext, ['tabGroups']);

// ---------- 1.3.7: Pro in tests ----------
// A combined build (the open-source extension + the private Pro package, private/pro, git-excluded) whose licence key is a
// test key made inside the test: the real private key is never read. Returns { dir, sign(note) }.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
const PRO_REPO = process.env.PRO_REPO || path.join(here, '..', '..', 'private', 'pro'); // (git-excluded; not in the public repo)
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const canonical = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));
export async function testKey() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const sign = async (fields, extra = {}) => {
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(canonical(fields)));
    return { ...fields, ...extra, sig: b64u(new Uint8Array(sig)) };
  };
  return { jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, sign };
}
export const note = (over = {}) => ({ v: 1, sub: 'acct_test', email: 'you@example.com', plan: 'pro', iat: 1789000000, ...over });
function patchKey(dir, jwk) {
  const p = path.join(dir, 'lib', 'plan.js');
  const s = fs.readFileSync(p, 'utf8');
  const out = s.replace(/export const PUBLIC_KEY = \{[^}]*\};/, `export const PUBLIC_KEY = ${JSON.stringify(jwk)};`);
  if (out === s) throw new Error('PUBLIC_KEY not found in lib/plan.js');
  fs.writeFileSync(p, out);
}
/** The extension with the Pro package and the test key. */
export function proBuild(ext, jwk, name = 'ext-pro') {
  const dir = path.join(S, name);
  execFileSync(path.join(PRO_REPO, 'build.sh'), ['dir', dir], { env: { ...process.env, SRC: ext }, stdio: 'ignore' });
  patchKey(dir, jwk);
  return dir;
}
/** The public (stub) extension with only the test key patched in: Pro must still stay off. */
export function stubBuild(ext, jwk, name = 'ext-stub') {
  const dir = path.join(S, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(ext, dir, { recursive: true });
  patchKey(dir, jwk);
  return dir;
}
/** A copy whose manifest lets more origins connect (to prove the worker checks the origin itself). */
export function withExternal(ext, matches, name = 'ext-ext') {
  const dir = path.join(S, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(ext, dir, { recursive: true });
  const mp = path.join(dir, 'manifest.json'); const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
  m.externally_connectable = { matches: [...m.externally_connectable.matches, ...matches] };
  fs.writeFileSync(mp, JSON.stringify(m, null, 1));
  return dir;
}
/** Serve a page at an https origin through the browser itself (no real network): the manifest rule applies as for the real site. */
export async function siteAt(ctx, origin, html = '<!doctype html><meta charset=utf-8><title>site</title><body>site') {
  await ctx.route(origin + '/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
}
