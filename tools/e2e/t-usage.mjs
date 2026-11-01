// 1.3.9: usage reports (lib/usage.js), opt-in. Nothing is counted until the user says yes. The card "Help Tabatha
// improve?" comes once, after 3 days and 20 opens (never within 2 days of the rating question), and says exactly what is sent; No (or Esc) = never counted, never asked
// again. Yes: an id, counts of feature use; a week that ends is sent once to the one allowed address with counts only
// (version, language, Free/Pro, kind of computer); a failed send is kept and tried later. The extension's security
// policy allows that address and no other. Settings switch off: the counts and the id are deleted.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
const f = () => T.frame(a);
const usage = () => T.sw.evaluate(() => chrome.storage.local.get('usage').then((o) => o.usage || null));
const reopen = async () => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(250); if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(250); } } await a.bringToFront(); await T.tap(a); await sleep(900); };
const card = () => f().evaluate(() => (document.getElementById('modal').hidden ? null : { title: document.getElementById('dlg-title').textContent, text: document.getElementById('dialog').textContent }));
const due = () => T.sw.evaluate(() => chrome.storage.local.get('rv').then((o) => chrome.storage.local.set({ rv: { ...o.rv, since: Date.now() - 4 * 86400e3, opens: 20, asks: 4, done: true } })));

// before any answer: nothing counted
await reopen(); await a.keyboard.type('alp'); await sleep(300);
T.log('before an answer: nothing is counted', (await usage()) === null || !Object.keys((await usage()).c || {}).length, JSON.stringify(await usage()));
// too early: no card
await T.sw.evaluate(() => chrome.storage.local.get('rv').then((o) => chrome.storage.local.set({ rv: { ...o.rv, since: Date.now() - 3600e3, opens: 20, asks: 4, done: true } })));
await reopen();
T.log('not before 3 days of use', (await card()) === null);
await due(); await reopen();
let c = await card();
T.log('then once: "Help Tabatha improve?" saying what is sent and what never is', !!c && c.title === 'Help Tabatha improve?' && /Only counts/.test(c.text) && /Never sent: any address, page, title, site or text/.test(c.text) && /Yes, share countsNo thanks|No thanksYes, share counts/.test(c.text), JSON.stringify(c));
await f().evaluate(() => [...document.querySelectorAll('#dialog .btn')].find((x) => x.textContent === 'No thanks').click()); await sleep(400);
let u = await usage();
T.log('"No thanks": off, asked, no id, nothing counted', u && u.on === false && u.asked === true && !u.id && !Object.keys(u.c || {}).length, JSON.stringify(u));
await reopen();
T.log('…and never asked again', (await card()) === null);

// yes (asked afresh for the test)
await T.sw.evaluate(() => chrome.storage.local.remove('usage')); await due(); await reopen();
await f().evaluate(() => [...document.querySelectorAll('#dialog .btn')].find((x) => x.textContent === 'Yes, share counts').click()); await sleep(400);
u = await usage();
T.log('"Yes, share counts": on, with a random id', u && u.on === true && /^[0-9a-f]{32}$/.test(u.id), JSON.stringify(u));
await reopen(); await a.keyboard.type('bet'); await sleep(300); await a.keyboard.type('a'); await sleep(300); await a.keyboard.press('Enter'); await sleep(800);
u = await usage();
T.log('counting: an open (by the key), one search per open however many letters, a switch', u.c.opens >= 1 && u.c.opens_key >= 1 && u.c.searches === 1 && u.c.switches === 1, JSON.stringify(u.c));

// the weekly send, from one of Tabatha's own pages (the same policy as the worker); the network is caught by the test
const own = await T.ctx.newPage();
await own.goto(await T.sw.evaluate(() => chrome.runtime.getURL('sweep.html')));
const bodies = [];
let status = 200;
await T.ctx.route('https://yypdvmcjwxekodsyfokx.supabase.co/functions/v1/usage', (r) => { bodies.push({ body: r.request().postData(), origin: r.request().headers().origin }); return r.fulfill({ status, contentType: 'application/json', body: status === 200 ? '{"ok":true}' : '{"ok":false}' }); });
const send = () => own.evaluate(async () => { const m = await import(chrome.runtime.getURL('lib/usage.js')); return m.sendIfDue({ v: '1.3.9', lang: 'en', plan: 'free', os: 'mac', extra: { pref_dupe: 1, tabs_11_50: 1 } }); });
T.log('a week that hasn\'t ended: nothing sent', (await send()) === 'not-due' && bodies.length === 0);
const lastWeek = await own.evaluate(async () => (await import(chrome.runtime.getURL('lib/usage.js'))).weekOf(Date.now() - 7 * 86400e3));
await T.sw.evaluate((w) => chrome.storage.local.get('usage').then((o) => chrome.storage.local.set({ usage: { ...o.usage, week: w } })), lastWeek); // this week's counts become last week's
status = 500;
T.log('a week that ended, the server down: kept for later', (await send()) === 'later' && !!(await usage()).pend, JSON.stringify((await usage()).pend));
status = 200;
const r = await send();
const sent = bodies.length ? JSON.parse(bodies[bodies.length - 1].body) : null;
T.log('…then sent: the week, counts only, version, language, Free, mac, the id', r === 'sent' && sent && Object.keys(sent).sort().join() === 'counts,id,lang,os,plan,v,week' && sent.week === lastWeek && sent.id === u.id && sent.counts.switches === 1 && sent.counts.pref_dupe === 1 && sent.counts.tabs_11_50 === 1, JSON.stringify(sent));
T.log('…nothing in it but known count names and numbers (no address, title or site)', sent && Object.entries(sent.counts).every(([k, v]) => /^[a-z0-9_]+$/.test(k) && Number.isInteger(v)) && !/localhost|alpha|beta|http/.test(JSON.stringify(sent)), JSON.stringify(sent));
T.log('…from the extension (its own origin), and not pending any more', /^chrome-extension:\/\//.test(bodies[bodies.length - 1].origin || '') && !(await usage()).pend);
const other = await own.evaluate(() => fetch('https://example.com/x').then(() => 'reached', (e) => 'blocked: ' + e.message));
T.log('the extension\'s policy blocks every other address', /^blocked/.test(other), other);

// Settings: off deletes it all
await reopen();
await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(500);
const row = await f().evaluate(() => { const x = document.getElementById('set-usage'); const l = x.closest('label').textContent; const on = x.checked; x.click(); return { l, on }; });
await sleep(400);
u = await usage();
T.log('Settings: "Help Tabatha improve" (on) switched off deletes the id and the counts', row.on && /^Help Tabatha improve/.test(row.l) && u.on === false && !u.id && !Object.keys(u.c).length && !u.pend, JSON.stringify({ row, u }));
await T.close();
