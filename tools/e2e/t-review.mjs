// "How is Tabatha working for you?": after 2 days + 10 opens (1.3.8; was 3 days + 15), never on the first open of the day,
// at most 4 times and 7 days apart ("Remind me later"; was twice, 14 days), ends when answered. Every answer still offers the store review.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const ls = (k) => T.sw.evaluate((k) => chrome.storage.local.get(k).then((o) => o[k]), k);
const today = await T.sw.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; });
const setRv = (o) => T.sw.evaluate((o) => chrome.storage.local.set({ rv: o }), { soft: 0, lastSoft: 0, asks: 0, lastAsk: 0, done: false, day: today, ...o });
const [c] = await T.open(['alpha']); await T.skipFirstRun();
await T.sw.evaluate(() => chrome.storage.local.set({ usage: { on: false, asked: true } })); // the usage card (1.3.9) is t-usage's
const f = () => T.frame(c);
const modalShown = async () => !(await f().$eval('#modal', (n) => n.hidden));
const day = 86400000, now = Date.now();
const reopen = async () => { await c.keyboard.press('Escape'); await c.waitForTimeout(300); await T.tap(c); await c.waitForTimeout(700); };

await T.tap(c); await c.keyboard.press('Escape'); await c.waitForTimeout(300);
T.log('open counter counts', (await ls('rv')).opens >= 1);

await setRv({ since: now - 1 * day, opens: 30 });
await reopen();
T.log('not before 2 days', !(await modalShown()));
await setRv({ since: now - 5 * day, opens: 8 });
await reopen();
T.log('not before 10 opens', !(await modalShown()));
await setRv({ since: now - 5 * day, opens: 20, day: '2000-1-1' });
await reopen();
T.log('not on the first open of the day', !(await modalShown()));

await setRv({ since: now - 2.2 * day, opens: 11 });
await reopen();
T.log('asks after 2 days and 10 opens', await modalShown());
T.log('…"Remind me later", not "Not now"', (await f().$$eval('#dialog button', (x) => x.map((b) => b.textContent))).includes('Remind me later'));
T.log('asks how it is going', (await f().$eval('#dlg-title', (n) => n.textContent)) === 'How is Tabatha working for you?');
await f().click('text=Needs work'); await c.waitForTimeout(250);
let btns = await f().$$eval('#dialog button', (x) => x.map((b) => b.textContent));
T.log('a bad answer leads with the survey, keeps the review as a quiet second button (no review gating), and Pro (the waitlist has closed)', btns[0] === 'Tell me what would help' && btns.includes('Or leave a review') && btns.includes('Get Tabatha Pro') && !btns.some((x) => /waitlist/.test(x)), btns.join('|'));
await c.keyboard.press('Escape'); await c.waitForTimeout(250);
T.log('Esc closes the dialog only', (await T.isOpen(c)) && !(await modalShown()));
T.log('ask counted', (await ls('rv')).asks === 1);

await setRv({ since: now - 20 * day, opens: 60, asks: 1, lastAsk: now - day });
await reopen();
T.log('not repeated within 7 days', !(await modalShown()));
await setRv({ since: now - 20 * day, opens: 60, asks: 1, lastAsk: now - 8 * day });
await reopen();
T.log('asked again after 7 days', await modalShown());
await c.keyboard.press('Escape'); await c.waitForTimeout(250);
await setRv({ since: now - 40 * day, opens: 90, asks: 3, lastAsk: now - 30 * day });
await reopen();
T.log('a fourth time', await modalShown());
await c.keyboard.press('Escape'); await c.waitForTimeout(250);
await setRv({ since: now - 60 * day, opens: 120, asks: 4, lastAsk: now - 30 * day });
await reopen();
T.log('never more than 4 times', !(await modalShown()));

await setRv({ since: now - 5 * day, opens: 20 });
await reopen();
await f().click('text=Love it'); await c.waitForTimeout(250);
btns = await f().$$eval('#dialog button', (x) => x.map((b) => b.textContent));
T.log('a good answer asks for a rating first ("Rate Tabatha", 1 Nov wording), Remind me later, and Pro', (btns.find((x) => x !== '') || '') === 'Rate Tabatha' && btns.includes('Remind me later') && btns.includes('Get Tabatha Pro'), btns.join('|'));
await f().click('#dialog .pixbtn.pro'); await c.waitForTimeout(900);
let urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl));
T.log('the Pro button opens /pro with only source, version and language', urls.some((u) => /^https:\/\/(tabatha-vert\.vercel\.app|viewtabatha\.com)\/pro\?from=extension-prompt&v=[\d.]+&lang=en$/.test(u)), urls.join(' '));
T.log('and it never asks again', (await ls('rv')).done === true);

await setRv({ since: now - 5 * day, opens: 20 });
await c.bringToFront(); await reopen();
await f().click('text=It’s okay'); await c.waitForTimeout(250);
await f().click('text=Tell me what would help'); await c.waitForTimeout(900);
urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl));
T.log('the survey opens with the mood filled in', urls.some((u) => /\/survey\?from=extension-prompt&v=[\d.]+&lang=en&mood=okay$/.test(u)), urls.join(' '));

await setRv({ since: now - 5 * day, opens: 20 });
await c.bringToFront(); await reopen();
await f().click('text=Don’t ask again'); await c.waitForTimeout(300);
T.log('"Don’t ask again" ends it', (await ls('rv')).done === true && !(await modalShown()));
await T.close();
