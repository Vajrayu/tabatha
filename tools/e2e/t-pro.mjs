// 1.3.7 part H (foundation): the licence note and the website's messages.
// A signed note ({ v, sub, email, plan, iat, sig }: ECDSA P-256) from the website turns Pro on, offline. Refused: a changed byte,
// the wrong key, an extra field, a wrong plan. Without the Pro package (the open-source build) a note is refused and Pro
// stays off. Only the website's origins may ask (the page is served at https://viewtabatha.com through the browser).
// The key pair is made here; the real private key is never read.
import { launch, testKey, note, proBuild, stubBuild, withExternal, siteAt } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey(); const K2 = await testKey();

const ask = (page, extId, msg) => page.evaluate(([id, m]) => new Promise((res) => !(window.chrome && chrome.runtime && chrome.runtime.sendMessage) ? res({ error: 'chrome.runtime is not available to this page' }) : chrome.runtime.sendMessage(id, m, (r) => res(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : r === undefined ? { none: true } : r))), [extId, msg]);

// ---------- the Pro build, with the test key
{
  const T = await launch(proBuild(EXT, K.jwk));
  await siteAt(T.ctx, 'https://viewtabatha.com'); await siteAt(T.ctx, 'https://tabatha-vert.vercel.app'); await siteAt(T.ctx, 'https://evil.example');
  const extId = new URL(T.sw.url()).host;
  const pg = await T.ctx.newPage(); await pg.goto('https://viewtabatha.com/welcome');
  let r = await ask(pg, extId, { type: 'tabatha-ping' });
  T.log('ping from the website: installed, the version, Pro off', r && r.installed === true && r.version === JSON.parse(await (await import('node:fs/promises')).readFile(EXT + '/manifest.json', 'utf8')).version && r.pro === false && !('email' in r), JSON.stringify(r));
  const good = await K.sign(note());
  r = await ask(pg, extId, { type: 'tabatha-pro', note: good });
  T.log('a valid note turns Pro on: { ok, plan, email }', r && r.ok === true && r.plan === 'pro' && r.email === 'you@example.com', JSON.stringify(r));
  r = await ask(pg, extId, { type: 'tabatha-ping' });
  T.log('…and ping now says pro: true with the email', r && r.pro === true && r.email === 'you@example.com', JSON.stringify(r));
  const saved = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => o.licence));
  T.log('…the note is kept in storage.local (licence)', saved && saved.sig === good.sig && saved.email === 'you@example.com');
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const inPage = await own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/plan.js')); return { pro: await m.isPro(), lim: await m.limits() }; });
  T.log('isPro() is true and limits() are the Pro ones (90 days, 60 sessions)', inPage.pro === true && inPage.lim.closedDays === 90 && inPage.lim.sessions === 60, JSON.stringify(inPage));

  // sign out, then each way a note can be wrong
  r = await ask(pg, extId, { type: 'tabatha-signout' });
  const gone = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => o.licence || null));
  T.log('sign-out removes the note', r && r.ok === true && gone === null);
  const inPage2 = await own.evaluate(async () => (await (await import(chrome.runtime.getURL('lib/plan.js'))).isPro()));
  T.log('…and isPro() is false again at once (the cache follows storage)', inPage2 === false);
  const bad = [
    ['a changed byte (the email)', { ...good, email: 'someone@else.com' }],
    ['a changed byte (the signature)', { ...good, sig: (good.sig[0] === 'A' ? 'B' : 'A') + good.sig.slice(1) }],
    ['the wrong key', await K2.sign(note())],
    ['an extra, unsigned field', { ...good, plan2: 'x' }],
    ['a different plan', await K.sign(note({ plan: 'plus' }))],
    ['no signature', note()],
    ['version 2', await K.sign(note({ v: 2 }))],
    ['not an object', 'hello'],
  ];
  for (const [name, n] of bad) {
    r = await ask(pg, extId, { type: 'tabatha-pro', note: n });
    const has = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => !!o.licence));
    T.log(`refused: ${name}`, r && r.ok === false && !has, JSON.stringify(r));
  }
  r = await ask(pg, extId, { type: 'tabatha-ping' });
  T.log('…Pro stayed off through all of them', r && r.pro === false);
  r = await ask(pg, extId, { type: 'something-else' });
  T.log('any other message is ignored (no answer)', r && (r.none || /closed|Receiving/.test(r.error || '')), JSON.stringify(r));

  // origins: the old address works, a page that is not the website cannot even connect
  const pg2 = await T.ctx.newPage(); await pg2.goto('https://tabatha-vert.vercel.app/welcome');
  r = await ask(pg2, extId, { type: 'tabatha-ping' });
  T.log('the old address (tabatha-vert.vercel.app) works too', r && r.installed === true, JSON.stringify(r));
  const pg3 = await T.ctx.newPage(); await pg3.goto('https://evil.example/');
  r = await ask(pg3, extId, { type: 'tabatha-ping' });
  T.log('another origin cannot reach the extension (the manifest only lists the website)', !!r && !!r.error, JSON.stringify(r));
  await T.close();
}

// ---------- the worker checks the origin itself, even if the manifest were wider
{
  const T = await launch(withExternal(proBuild(EXT, K.jwk), ['https://evil.example/*']));
  await siteAt(T.ctx, 'https://viewtabatha.com'); await siteAt(T.ctx, 'https://evil.example');
  const extId = new URL(T.sw.url()).host;
  const pg = await T.ctx.newPage(); await pg.goto('https://evil.example/');
  const r = await ask(pg, extId, { type: 'tabatha-pro', note: await K.sign(note()) });
  const has = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => !!o.licence));
  T.log('a valid note from an origin that may connect but is not the website is ignored by the worker', !has && !(r && r.ok), JSON.stringify(r));
  const pr = await pg.evaluate((id) => new Promise((res) => { const p = chrome.runtime.connect(id, { name: 'welcome' }); p.onDisconnect.addListener(() => res('disconnected')); p.onMessage.addListener((m) => res(m)); setTimeout(() => res('still open'), 1500); }), extId);
  T.log('…and its welcome port is closed at once', pr === 'disconnected', String(pr));
  await T.close();
}

// ---------- the open-source build: a stub, so a valid note is refused and Pro cannot be switched on
{
  const T = await launch(stubBuild(EXT, K.jwk));
  await siteAt(T.ctx, 'https://viewtabatha.com');
  const extId = new URL(T.sw.url()).host;
  const pg = await T.ctx.newPage(); await pg.goto('https://viewtabatha.com/welcome');
  const r = await ask(pg, extId, { type: 'tabatha-pro', note: await K.sign(note()) });
  const p = await ask(pg, extId, { type: 'tabatha-ping' });
  const has = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => !!o.licence));
  T.log('stub build: a perfectly valid note is refused ({ ok: false }) and nothing is stored', r && r.ok === false && !has, JSON.stringify(r));
  T.log('stub build: ping says pro: false', p && p.installed === true && p.pro === false, JSON.stringify(p));
  const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
  const stub = await own.evaluate(async () => (await import(chrome.runtime.getURL('pro/index.js'))).pro).catch(() => 'n/a');
  T.log('stub build: pro/index.js exports null', stub === null);
  await T.close();
}

// ---------- the welcome page's port: "opened" when the switcher opens over that page
{
  const T = await launch(EXT);
  await siteAt(T.ctx, 'https://viewtabatha.com');
  const extId = new URL(T.sw.url()).host;
  const pg = await T.ctx.newPage(); await pg.goto('https://viewtabatha.com/welcome'); await sleep(800);
  await T.skipFirstRun();
  await pg.evaluate((id) => { window.__ev = []; const p = chrome.runtime.connect(id, { name: 'welcome' }); p.onMessage.addListener((m) => window.__ev.push(m)); window.__port = p; }, extId);
  await sleep(300);
  await T.tap(pg); await sleep(500);
  const ev = await pg.evaluate(() => window.__ev);
  T.log('Alt+Q over the welcome page: the page gets { type: "opened" } on its port, nothing else', ev.length === 1 && ev[0].type === 'opened' && Object.keys(ev[0]).join() === 'type', JSON.stringify(ev));
  T.log('…and the switcher did open over it', await T.isOpen(pg));
  await T.close();
}

// ---------- the real public key is in lib/plan.js (not a test key), and no private key is anywhere in the tree
{
  const fs = await import('node:fs');
  const src = fs.readFileSync(EXT + '/lib/plan.js', 'utf8');
  T_REAL: {
    const ok = src.includes('"HnSv0xHSEqp1gq9DlD1wk_2OUDY_whGsnspfdAm4u3g"') || src.includes("x: 'HnSv0xHSEqp1gq9DlD1wk_2OUDY_whGsnspfdAm4u3g'");
    console.log((ok ? 'PASS ' : 'FAIL ') + 'lib/plan.js carries the real public key'); if (!ok) process.exitCode = 1;
  }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]);
  const priv = walk(EXT).filter((f) => /\.(js|json|html|md)$/.test(f)).filter((f) => /"d"\s*:\s*"[A-Za-z0-9_-]{40,}"|BEGIN (EC )?PRIVATE KEY/.test(fs.readFileSync(f, 'utf8')));
  console.log((priv.length === 0 ? 'PASS ' : 'FAIL ') + 'no private key material in the extension folder' + (priv.length ? '  ' + priv.join() : '')); if (priv.length) process.exitCode = 1;
}

// ---------- test accounts (a note whose sub starts "test:"): Pro in unpacked test builds, never in the store copy.
// An unpacked copy's id comes from its folder path (sha256, first 32 hex digits written a to p), so a copy can be made whose
// own id is the one written in STORE_ID: that copy plays the store copy.
{
  const { createHash } = await import('node:crypto');
  const fs = await import('node:fs'); const path = await import('node:path');
  const idOf = (dir) => createHash('sha256').update(fs.realpathSync(dir)).digest('hex').slice(0, 32).replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  const K3 = await testKey();
  const store = proBuild(EXT, K3.jwk, 'ext-pro-store');
  const p = path.join(store, 'lib', 'plan.js');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/export const STORE_ID = '[a-p]{32}';/, `export const STORE_ID = '${idOf(store)}';`));
  const testNote = await K3.sign(note({ sub: 'test:acct_test' }));
  const realNote = await K3.sign(note());
  for (const [dir, isStore] of [[store, true], [proBuild(EXT, K3.jwk, 'ext-pro-test'), false]]) {
    const T = await launch(dir);
    await siteAt(T.ctx, 'https://viewtabatha.com');
    const extId = new URL(T.sw.url()).host;
    const pg = await T.ctx.newPage(); await pg.goto('https://viewtabatha.com/account');
    const r1 = await ask(pg, extId, { type: 'tabatha-pro', note: testNote });
    if (isStore) {
      T.log('the store copy (its id = STORE_ID) refuses a test account\'s note', extId === idOf(store) && r1 && r1.ok === false, JSON.stringify({ extId, r1 }));
      const r2 = await ask(pg, extId, { type: 'tabatha-pro', note: realNote });
      T.log('…but takes a real account\'s note', r2 && r2.ok === true, JSON.stringify(r2));
      // A test note stored earlier (by an unpacked build in this profile, say) doesn't count either.
      await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), testNote);
      const own = await T.ctx.newPage(); await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
      const on = await own.evaluate(async () => (await import(chrome.runtime.getURL('lib/plan.js'))).isPro());
      T.log('…and a test note already stored doesn\'t turn Pro on there', on === false, String(on));
    } else {
      T.log('an unpacked test build takes a test account\'s note: Pro on', r1 && r1.ok === true, JSON.stringify(r1));
    }
    await T.close();
  }
}

// ---------- the lime toolbar icon for Pro (1.3.7): set when a licence arrives, back to the standard icon when it goes.
{
  const fs = await import('node:fs'); const path = await import('node:path');
  const K4 = await testKey();
  const T = await launch(proBuild(EXT, K4.jwk, 'ext-pro-icon'));
  await siteAt(T.ctx, 'https://viewtabatha.com');
  const extId = new URL(T.sw.url()).host;
  await T.sw.evaluate(() => { const set = chrome.action.setIcon.bind(chrome.action); self.__icons = []; chrome.action.setIcon = (d) => { self.__icons.push(d.path && d.path[16]); return set(d); }; });
  const pg = await T.ctx.newPage(); await pg.goto('https://viewtabatha.com/account');
  const last = async () => { await new Promise((r) => setTimeout(r, 500)); return T.sw.evaluate(() => self.__icons[self.__icons.length - 1] || null); };
  await ask(pg, extId, { type: 'tabatha-pro', note: await K4.sign(note()) });
  T.log('Pro on: the toolbar icon turns lime', (await last()) === 'icons/pro16.png', String(await T.sw.evaluate(() => JSON.stringify(self.__icons))));
  await ask(pg, extId, { type: 'tabatha-signout' });
  T.log('…signed out: back to the standard icon', (await last()) === 'icons/icon16.png', String(await T.sw.evaluate(() => JSON.stringify(self.__icons))));
  const files = ['pro16.png', 'pro32.png', 'pro48.png', 'pro128.png'].every((f) => fs.existsSync(path.join(EXT, 'icons', f)));
  T.log('…and the lime icon files ship in the extension', files);
  await T.close();
}
