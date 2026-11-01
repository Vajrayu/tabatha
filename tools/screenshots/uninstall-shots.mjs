// Screenshots for the website's /uninstall page (what fixes each reason), taken from the real extension with the e2e
// harness and the test site's made-up pages. OUT=<folder> node tools/screenshots/uninstall-shots.mjs
import { launch } from '../e2e/lib.mjs';
const OUT = process.env.OUT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = await launch(process.env.EXT);
const [a] = await T.open(['alpha', 'beta', 'gamma', 'delta']); await T.skipFirstRun();
await a.setViewportSize({ width: 1280, height: 860 });
await a.bringToFront(); await T.tap(a); await sleep(800);
const f = () => T.frame(a);
// 1. Settings: every note has its switch
await f().evaluate(() => document.getElementById('settings-btn').click()); await sleep(600);
await (await f().$('.pop.settings .scol')).screenshot({ path: OUT + '/settings.png' });
// 2. Settings → Sites
await f().evaluate(() => document.getElementById('set-sites').click()); await sleep(300);
await f().evaluate(() => { const i = document.querySelector('.sitein'); i.value = 'news.example.com'; document.querySelector('.siteadd .pixbtn').click(); }); await sleep(500);
await (await f().$('.pop.settings')).screenshot({ path: OUT + '/sites.png' });
await a.keyboard.press('Escape'); await sleep(300);
// 3. a tab with no preview yet: its card's "Capture preview" button
const card = await f().evaluateHandle(() => [...document.querySelectorAll('#open-grid .card')].find((c) => /Capture preview/.test(c.textContent)));
if (card.asElement()) await card.asElement().screenshot({ path: OUT + '/capture.png' });
await T.close();
