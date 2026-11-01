// 1.3.7 part H: the Settings card. Rows: language, "Open Tabatha when Chrome starts", "Offer to bring back windows after a
// restart" (on by default, saved in prefs.restoreOffer), and "Keyboard shortcut" (the current Alt+Q binding, › opens
// chrome://extensions/shortcuts). The Pro card: Free = what Pro adds, the price block and the pixel Get Pro (/pro); Pro (Pro
// code + a licence signed with a test key) = "Signed in as …", 3 lines, Your account / What's coming, no selling. The public
// build with a licence in storage still shows the Free card (it can't turn Pro on). No "I already have Pro" anywhere.
import { launch, testKey, note, proBuild, siteAt } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();

const openSet = async (T, a) => {
  if (!(await T.isOpen(a))) await T.tap(a);
  await T.frame(a).evaluate(() => document.getElementById('settings-btn').click()); // headless drops real clicks at the bottom edge
  await sleep(400);
};
const card = (f) => f.evaluate(() => {
  const p = document.querySelector('.pop.settings'); if (!p) return null;
  const c = p.querySelector('.procard');
  return {
    text: p.textContent, rows: [...p.querySelectorAll('.check')].map((l) => ({ text: l.textContent, on: l.querySelector('input').checked })),
    keys: p.querySelector('#set-keys') && { label: p.querySelector('#set-keys span').textContent, kbd: p.querySelector('#set-keys kbd').textContent, chev: !!p.querySelector('#set-keys .chev') },
    lang: !!p.querySelector('select'),
    card: c && { text: c.textContent, lines: [...c.querySelectorAll('li:not(.more)')].map((x) => x.textContent), more: c.querySelector('li.more')?.textContent || '',
      yb: !!c.querySelector('.pcyb svg'), price: c.querySelector('.pricetag')?.textContent || '', btn: c.querySelector('.pixbtn')?.textContent || '',
      tag: !!c.querySelector('.protag'), links: [...c.querySelectorAll('.row .lnk')].map((x) => x.textContent), fine: c.querySelector('.pcfine')?.textContent || '' },
  };
});
const prefs = (T) => T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => o.prefs || null));
const urls = (T) => T.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl));
const clickIn = (f, sel, text) => f.evaluate(([s, tx]) => { const b = [...document.querySelectorAll(s)].find((x) => !tx || x.textContent.includes(tx)); if (b) b.click(); return !!b; }, [sel, text]);

// ---------- Free (the public build)
{
  const T = await launch(EXT);
  await siteAt(T.ctx, 'https://viewtabatha.com');
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await openSet(T, a);
  const f = () => T.frame(a);
  let c = await card(f());
  T.log('Settings opens with the language picker', !!c && c.lang);
  T.log('rows: start-up, bring back windows, (1.3.8) "Show recently closed tabs", (1.3.9) "Search inside pages" OFF, the duplicate note, the Alt+Q tip, (1.3.9) the Alt+Q Q tip (on), "Help Tabatha improve" (off)', c && c.rows.length === 8 && c.rows[0].text === 'Open Tabatha when Chrome starts' && c.rows[1].text === 'Offer to bring back windows after a restart' && /^Show recently closed tabs/.test(c.rows[2].text) && c.rows[2].on && c.rows[3].text === 'Search inside pages you visit' && !c.rows[3].on && /^Note when a page is already open/.test(c.rows[4].text) && c.rows[4].on && /^Now and then, a tip to use Alt\+Q/.test(c.rows[5].text) && c.rows[5].on && /^Now and then, a tip for Alt\+Q Q/.test(c.rows[6].text) && c.rows[6].on && /^Help Tabatha improve/.test(c.rows[7].text) && !c.rows[7].on, JSON.stringify(c && c.rows));
  T.log('…the restart offer is on for a new install', c && c.rows[1].on === true && ((await prefs(T)) || {}).restoreOffer !== false, JSON.stringify(await prefs(T)));
  const bound = await T.sw.evaluate(async () => (await chrome.commands.getAll()).find((x) => x.name === 'open-switcher').shortcut);
  T.log('a "Keyboard shortcut" row shows the current binding with ›', c && c.keys && c.keys.label === 'Keyboard shortcut' && !!bound && c.keys.kbd === bound && c.keys.chev, `${JSON.stringify(c && c.keys)} bound=${bound}`);

  // the new switch is saved in prefs, and the other settings are kept
  await f().check('#set-startup'); await sleep(300);
  await f().evaluate(() => document.getElementById('set-restore').click()); await sleep(400);
  let p = await prefs(T);
  T.log('turning the restart offer off saves prefs.restoreOffer = false (startup kept)', p && p.restoreOffer === false && p.startup === true && p.lang === 'auto', JSON.stringify(p));
  await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(300); // closes
  await openSet(T, a);
  c = await card(f());
  T.log('…and it stays off when Settings opens again', c && c.rows[1].on === false && c.rows[0].on === true);
  await f().evaluate(() => document.getElementById('set-restore').click()); await sleep(400);
  p = await prefs(T);
  T.log('turning it back on saves true', p && p.restoreOffer === true && p.startup === true, JSON.stringify(p));

  // the Free Pro card
  const k = c && c.card;
  T.log('Free card: Y-bit, "Tabatha Pro", "Never lose a tab again."', k && k.yb && /^Tabatha Pro/.test(k.text) && k.text.includes('Never lose a tab again.') && !k.tag, k && k.text);
  T.log('…the 3 value lines', k && JSON.stringify(k.lines) === JSON.stringify(['Find any tab you closed in the last 90 days', 'Bring back any window, even weeks later', 'Pick exactly which tabs come back']), JSON.stringify(k && k.lines));
  T.log('…ends open: "…and more on the way: Bin, workspaces, page search →"', k && k.more === '…and more on the way: Bin, workspaces, page search →');
  T.log('…the price block ($12, was $19) with the pixel Get Pro button inside', k && /EARLY BIRD\s*\$12\s*\$19/.test(k.price) && k.price.includes('Pay once') && k.btn === 'Get Pro', k && k.price);
  T.log('…"Not ready yet? Everything free stays free, forever."', k && k.fine === 'Not ready yet? Everything free stays free, forever.');
  T.log('…no account lines, no "I already have Pro"', k && !/Signed in|Your account|already have/i.test(c.text));

  // the shortcut row and the Pro links open their pages
  await clickIn(f(), '#set-keys'); await sleep(800);
  T.log('› on the shortcut row opens chrome://extensions/shortcuts', (await urls(T)).some((u) => u === 'chrome://extensions/shortcuts'), (await urls(T)).join(' '));
  // 1.3.9: no shortcut set in Chrome (simulated: the test browser always has one): the row says "Not set" in amber and a line
  // says what that costs; with a shortcut, neither
  await a.bringToFront(); await openSet(T, a);
  const hasWarn = await f().evaluate(() => !!document.querySelector('#set-keys.warn') || !!document.querySelector('.pop .warnline'));
  await f().evaluate(() => { document.querySelectorAll('.pop').forEach((x) => x.remove()); chrome.commands.getAll = async () => [{ name: 'open-switcher', shortcut: '' }]; document.getElementById('settings-btn').click(); });
  await sleep(500);
  const warn = await f().evaluate(() => ({ row: !!document.querySelector('#set-keys.warn'), kbd: document.querySelector('#set-keys kbd').textContent, line: document.querySelector('.pop .warnline')?.textContent || '' }));
  T.log('no shortcut: "Keyboard shortcut · Not set" in amber, and "Without it, Option/Alt+Q works only on websites…" (with one set: no warning)', !hasWarn && warn.row && warn.kbd === 'Not set' && /^Without it, (Option|Alt)\+Q works only on websites: not on new tabs or Chrome’s own pages\./.test(warn.line), JSON.stringify({ hasWarn, warn }));
  await f().evaluate(() => document.querySelectorAll('.pop').forEach((x) => x.remove()));
  await openSet(T, a);
  await clickIn(f(), '.procard .pixbtn'); await sleep(800);
  T.log('Get Pro opens the site\'s /pro (from=extension-settings)', (await urls(T)).some((u) => /viewtabatha\.com\/pro\?from=extension-settings&/.test(u) || /tabatha-vert\.vercel\.app\/pro\?from=extension-settings&/.test(u)), (await urls(T)).join(' '));
  await a.bringToFront(); await openSet(T, a);
  await clickIn(f(), '.procard li.more .lnk'); await sleep(800);
  T.log('"…and more on the way" opens /pro too', (await urls(T)).filter((u) => /\/pro\?from=extension-settings&/.test(u)).length >= 2);

  // a licence in storage does nothing in the public build
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  await a.bringToFront(); await openSet(T, a);
  c = await card(f());
  T.log('the public build with a licence in storage still shows the Free card', c && c.card && c.card.btn === 'Get Pro' && !/Signed in/.test(c.text));
  await T.close();
}

// ---------- Pro (Pro code + a licence signed with the test key)
{
  const T = await launch(proBuild(EXT, K.jwk));
  await siteAt(T.ctx, 'https://viewtabatha.com');
  const [a] = await T.open(['alpha', 'beta']);
  await T.skipFirstRun();
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  await openSet(T, a);
  const f = () => T.frame(a);
  const c = await card(f());
  const k = c && c.card;
  T.log('Pro card: "Tabatha Pro" with the PRO mark', k && /^Tabatha Pro/.test(k.text) && k.tag, k && k.text);
  T.log('…"Signed in as you@example.com. Pro is on in this Chrome."', k && k.text.includes('Signed in as you@example.com. Pro is on in this Chrome.'));
  T.log('…its 3 lines', k && JSON.stringify(k.lines) === JSON.stringify(['Closed tabs and sessions kept 90 days', 'Every closed window, any time', 'New Pro features arrive with updates']), JSON.stringify(k && k.lines));
  T.log('…"Your account" and "What\'s coming"', k && JSON.stringify(k.links) === JSON.stringify(['Your account', 'What’s coming']), JSON.stringify(k && k.links));
  T.log('…no selling: no price, no Get Pro, no "Not ready yet", no "and more"', k && !k.price && !k.btn && !k.fine && !k.more && !/Get Pro|\$12|Not ready/.test(c.text));
  T.log('…the same rows as Free, plus "Search my Chrome history too" (Pro, 25 Oct)', c && c.rows.length === 9 && c.keys && c.lang && !!c.text && c.text.includes('Search my Chrome history too'));
  await clickIn(f(), '.procard .row .lnk', 'Your account'); await sleep(800);
  T.log('"Your account" opens /account (from=extension-settings)', (await urls(T)).some((u) => /\/account\?from=extension-settings&/.test(u)), (await urls(T)).join(' '));
  await a.bringToFront(); await openSet(T, a);
  await clickIn(f(), '.procard .row .lnk', 'coming'); await sleep(800);
  T.log('"What\'s coming" opens /pro#coming', (await urls(T)).some((u) => /\/pro\?from=extension-settings&.*#coming$/.test(u)), (await urls(T)).join(' '));
  // 25 Oct (the owner): signing out on the website leaves Pro in this Chrome; taking it off is here, with a second click.
  await a.bringToFront(); await openSet(T, a);
  const rm1 = await f().evaluate(async () => { const b = document.querySelector('.procard .pcremove'); if (!b) return null; const before = b.textContent; b.click(); await new Promise((r) => setTimeout(r, 200)); return { before, after: b.textContent }; });
  const still = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => !!o.licence));
  T.log('Pro card: "Remove Pro from this Chrome"; the first click only asks', !!rm1 && rm1.before === 'Remove Pro from this Chrome' && /Click again$/.test(rm1.after) && still, JSON.stringify(rm1));
  await f().evaluate(() => document.querySelector('.procard .pcremove').click()); await sleep(900);
  const gone = await T.sw.evaluate(() => chrome.storage.local.get('licence').then((o) => !o.licence));
  const toast = await f().evaluate(() => document.body.textContent.includes('Pro is off in this Chrome'));
  const top = await f().evaluate(() => document.getElementById('pro').textContent.trim());
  T.log('…the second click removes it: the licence is gone, a note says so, Tabatha is Free again', gone && toast && /Get Pro|Pro/.test(top), JSON.stringify({ gone, toast, top }));
  await T.close();
}
