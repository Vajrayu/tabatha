// 1.3.9: search inside pages (lib/pagetext.js). Off by default for everyone: nothing is read. A search that finds nothing
// offers "Turn it on". On: a page shown for PAGE_READ_MS is read (visible text only), sensitive sites never. Then a search
// finds the open tab by its words (after the title matches) with the words around the match on the card, and a page that is
// no longer open next to the closed ones ("Found inside the page"). Free: 3 searches inside pages a day, one counted per open;
// after that a line says so (Pro has no limit). Settings: switching it off deletes all page text.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [a, w] = await T.open(['alpha', 'words']); await T.skipFirstRun();
const own = await T.ctx.newPage();
await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
const pt = (fn, arg) => own.evaluate(async ([fn, arg]) => { const m = await import(chrome.runtime.getURL('lib/pagetext.js')); return m[fn](...(arg || [])); }, [fn, arg]);
const f = () => T.frame(a);
const prefs = () => T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => o.prefs || {}));
const search = async (q) => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300); } await T.tap(a); await sleep(500); await a.keyboard.type(q); await sleep(900); };
const look = () => f().evaluate(() => ({
  cards: [...document.querySelectorAll('#open-grid .card, #closed-grid .card')].map((c) => ({ title: c.querySelector('.title').textContent, closed: c.closest('#closed-grid') !== null, snip: c.querySelector('.snip')?.textContent || '', mark: c.querySelector('.snip mark')?.textContent || '', label: c.querySelector('.thumb')?.textContent || '' })),
  line: document.querySelector('.ptline:not([hidden])')?.textContent || '',
}));

// the sensitive-site rule on its own
const sens = await own.evaluate(async () => {
  const m = await import(chrome.runtime.getURL('lib/pagetext.js'));
  const u = ['https://online.sberbank.ru/x', 'https://mail.google.com/mail/u/0', 'https://www.paypal.com/', 'https://mybank.example.com/', 'https://login.example.org/', 'https://www.gosuslugi.ru/', 'https://tax.gov.in/', 'https://en.wikipedia.org/wiki/Zanzibar', 'https://mailchimp.com/', 'https://news.ycombinator.com/', 'https://docs.example.com/a', 'chrome://settings'];
  return u.map((x) => [x, m.isSensitive(x, x.includes('docs.') ? ['example.com'] : [])]);
});
const want = [true, true, true, true, true, true, true, false, false, false, true, true];
T.log('never read: banks, email, payments, sign-in, government, the user\'s own sites, non-web pages (Wikipedia, Mailchimp, HN are read)', sens.every(([, v], i) => v === want[i]), JSON.stringify(sens.filter(([, v], i) => v !== want[i])));

// off by default
T.log('off by default: prefs.pageText is false', (await prefs()).pageText === false, JSON.stringify(await prefs()));
await w.bringToFront(); await sleep(5500);
T.log('…a page shown for 5 s is not read', (await pt('countPages')) === 0);
await search('zanzibar');
let v = await look();
T.log('a search that finds nothing offers it: "…can also search the words inside pages you visit. Turn it on →"', v.cards.length === 0 && /search the words inside pages you visit\.Turn it on →$/.test(v.line), JSON.stringify(v));
await f().evaluate(() => document.querySelector('.ptline .lnk').click()); await sleep(400);
T.log('"Turn it on" switches it on', (await prefs()).pageText === true);
await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300);

// on: read after a few seconds of being shown
await w.bringToFront(); await sleep(5500);
T.log('on: the page shown for 5 s is read and kept', (await pt('countPages')) === 1);
const hits = await pt('searchPages', ['ZANZIBAR']);
T.log('…its text is found in any case, with the words around it', hits.length === 1 && hits[0].snip[1] === 'zanzibar' && /small $/.test(hits[0].snip[0]) && /^ ferry waited/.test(hits[0].snip[2]), JSON.stringify(hits[0] && hits[0].snip));
await T.sw.evaluate(() => chrome.storage.local.remove('ptday'));
await search('zanzibar');
v = await look();
T.log('Free, on: titles find nothing → "No titles match." + a "Search inside pages" button + "3 left today" (no search yet)', v.cards.length === 0 && v.line === 'No titles match.Search inside pages3 left today' && !(await T.sw.evaluate(() => chrome.storage.local.get('ptday').then((o) => o.ptday))), JSON.stringify(v));
await f().evaluate(() => document.querySelector('.ptline .ptgo').click()); await sleep(900);
v = await look();
const card = v.cards.find((c) => c.title === 'words page');
T.log('a search finds the open tab by its words; the card shows the match marked', !!card && !card.closed && card.mark === 'zanzibar' && /small zanzibar ferry/.test(card.snip), JSON.stringify(v.cards));
await search('page');
v = await look();
T.log('…tabs whose title matches keep their place (no page text needed, no snippet)', v.cards.filter((c) => !c.closed).map((c) => c.title).join() === 'alpha page,words page' && v.cards.every((c) => !c.snip), JSON.stringify(v.cards));
const used1 = (await T.sw.evaluate(() => chrome.storage.local.get('ptday').then((o) => o.ptday))) || {};
T.log('Free: one open with a page search counts once', used1.n === 1, JSON.stringify(used1));

// a page no longer open
await w.close(); await sleep(800);
await search('ferry');
await f().evaluate(() => document.querySelector('.ptline .ptgo')?.click()); await sleep(900);
v = await look();
const gone = v.cards.find((c) => c.title === 'words page');
T.log('a page no longer open: with the closed ones, "Found inside the page" (or the closed card) with the snippet', !!gone && gone.closed && gone.mark === 'ferry', JSON.stringify(v.cards));

// Free's limit
await T.sw.evaluate(() => chrome.storage.local.set({ ptday: { day: new Date().toISOString().slice(0, 10), n: 0 } }));
const day = await own.evaluate(async () => (await import(chrome.runtime.getURL('lib/review.js'))).dayOf());
await T.sw.evaluate((d) => chrome.storage.local.set({ ptday: { day: d, n: 3 } }), day);
await search('ferry');
await f().evaluate(() => document.querySelector('.ptline .ptgo')?.click()); await sleep(900);
v = await look();
T.log('Free, 3 used today: no page results, "You’ve used today’s 3 searches inside pages." + Pro link', !v.cards.some((c) => c.snip) && /^You’ve used today’s 3 searches inside pages\.PROSearch inside pages without a limit →$/.test(v.line), JSON.stringify(v));
await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300);

// Settings: off deletes it all
await T.tap(a); await sleep(500);
await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(500);
const row = await f().evaluate(() => { const c = document.getElementById('set-pages'); const l = c.closest('label').textContent; const note = c.closest('label').nextElementSibling.textContent; c.click(); return { l, note }; });
await sleep(600);
T.log('Settings: "Search inside pages you visit" with what it reads and keeps; switching it off deletes all page text', row.l === 'Search inside pages you visit' && /never from banking, email/.test(row.note) && /Free: 3 searches/.test(row.note) && (await prefs()).pageText === false && (await pt('countPages')) === 0, JSON.stringify(row));
await T.close();
