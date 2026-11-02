// 1.3.9: Settings → Sites. A "Sites" row opens a list; adding a site turns off both its previews and its page text (and
// deletes what was kept for it); each can be turned back on per site; × takes it off the list; "Add <site>" adds the page
// Tabatha is open over; a typo is refused with a note. A site without previews gets no new screenshots and no "Capture
// preview" button.
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [a, b] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
await a.bringToFront(); await sleep(1200); // alpha's preview is taken
const prefs = () => T.sw.evaluate(() => chrome.storage.local.get('prefs').then((o) => o.prefs || {}));
const pvKeys = () => T.sw.evaluate(() => chrome.storage.local.get('pvidx').then((o) => Object.keys(o.pvidx || {}).map((k) => new URL(k).hostname)));
T.log('before: localhost pages have previews', (await pvKeys()).includes('localhost'), JSON.stringify(await pvKeys()));
await T.tap(a); await sleep(600);
const f = () => T.frame(a);
await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(500);
const row = await f().evaluate(() => document.getElementById('set-sites')?.textContent || '');
T.log('Settings has a "Sites" row (none yet)', row === 'Sitesnone›', row);
await f().evaluate(() => document.getElementById('set-sites').click()); await sleep(400);
const v = await f().evaluate(() => ({ h: document.querySelector('.pop.settings h4').textContent, here: document.querySelector('.sitequick .lnk')?.textContent || '', empty: document.querySelector('.sitelist').textContent }));
const mid = await f().evaluate(() => { const r = document.querySelector('.pop.settings').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 4 && Math.abs(r.top + r.height / 2 - innerHeight / 2) < 4; });
T.log('…it opens the Sites list in the middle, like a dialog: "No sites yet." (no "Add the page Tabatha is open over" link, 1 Nov)', v.h === 'Sites' && v.empty === 'No sites yet.' && v.here === '' && mid, JSON.stringify({ ...v, mid }));
await f().evaluate(() => { const i = document.querySelector('.sitein'); i.value = 'not a site'; document.querySelector('.siteadd .pixbtn').click(); }); await sleep(300);
const bad = await f().evaluate(() => { const e = document.querySelector('.pop.settings .warnline'); return e && !e.hidden ? e.textContent : ''; });
T.log('…a typo is refused with a note', /doesn't look like a site/.test(bad), bad);
await f().evaluate(() => { const i = document.querySelector('.sitein'); i.value = 'localhost'; document.querySelector('.siteadd .pixbtn').click(); }); await sleep(700);
let p = await prefs();
const rows = await f().evaluate(() => [...document.querySelectorAll('.siterow')].map((r) => [r.querySelector('b').textContent, ...[...r.querySelectorAll('input')].map((c) => c.checked)]));
T.log('adding a site turns off its previews and page text', p.noPreview.includes('localhost') && p.pageSkip.includes('localhost') && JSON.stringify(rows) === JSON.stringify([['localhost', false, false]]), JSON.stringify({ p, rows }));
T.log('…and deletes the previews already kept for it', !(await pvKeys()).includes('localhost'), JSON.stringify(await pvKeys()));
await a.keyboard.press('Escape'); await sleep(200); await a.keyboard.press('Escape'); await sleep(300);
await b.bringToFront(); await sleep(1500); await a.bringToFront(); await sleep(1500);
T.log('a site without previews gets no new screenshots', !(await pvKeys()).includes('localhost'), JSON.stringify(await pvKeys()));
await T.tap(a); await sleep(600);
const capBtn = await f().evaluate(() => document.querySelectorAll('#open-grid .card .snapbtn, #open-grid .card .capbtn, #open-grid .card button.cap').length);
const capText = await f().evaluate(() => [...document.querySelectorAll('#open-grid .card')].some((c) => /Capture preview/.test(c.textContent)));
T.log('…and its cards offer no "Capture preview"', capBtn === 0 && !capText, JSON.stringify({ capBtn, capText }));
await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(400);
const row2 = await f().evaluate(() => document.getElementById('set-sites').textContent);
T.log('the Sites row counts the list (1)', row2 === 'Sites1›', row2);
await f().evaluate(() => document.getElementById('set-sites').click()); await sleep(300);
await f().evaluate(() => document.querySelectorAll('.siterow input')[0].click()); await sleep(500);
p = await prefs();
T.log('turning Previews back on for it: previews allowed again, page text still off', !p.noPreview.includes('localhost') && p.pageSkip.includes('localhost'), JSON.stringify(p));
await f().evaluate(() => document.querySelector('.siterow .sitex').click()); await sleep(500);
p = await prefs();
const left = await f().evaluate(() => document.querySelector('.sitelist').textContent);
T.log('× takes it off the list (page text allowed again)', !p.pageSkip.includes('localhost') && !p.noPreview.includes('localhost') && left === 'No sites yet.', JSON.stringify({ p, left }));
await f().evaluate(() => document.querySelector('.sback').click()); await sleep(400);
T.log('"‹ Settings" goes back', await f().evaluate(() => !!document.getElementById('set-sites')));
await T.close();
