// Clicking "Tell me" on the walkthrough's "Anything off?" step opens the feedback form AND marks the walkthrough as seen.
// (1.3.7: new installs get the task tour, so this step reaches updaters from before 1.3.2 only.)
import { launch } from './lib.mjs';
const T = await launch(process.env.EXT);
const [c] = await T.open(['alpha']);
await T.sw.evaluate((v) => chrome.storage.local.set({ onb: { at: 1, flyout: true, tour: true, cap: v }, wnFrom: '1.3.1' }), await T.sw.evaluate(() => chrome.runtime.getManifest().version));
await T.tap(c); await c.waitForTimeout(700);
// (an update tour started before 2 Nov can still be on screen: Skip leads into the walkthrough)
if (await T.frame(c).evaluate(() => !!document.getElementById('dialog').dataset.at)) { await T.frame(c).evaluate(() => document.querySelector('#dialog .skip').click()); await c.waitForTimeout(700); }
for (let i = 0; i < 16; i++) { if ((await T.frame(c).$eval('#dlg-title', (n) => n.textContent)).startsWith('Anything off?')) break; await c.keyboard.press('ArrowRight'); await c.waitForTimeout(150); }
await T.frame(c).click('#dialog button:has-text("Tell me")'); await c.waitForTimeout(700);
const onb = await T.sw.evaluate(() => chrome.storage.local.get('onb').then((o) => o.onb));
T.log('walkthrough marked as seen', onb.tour === true && !(await T.sw.evaluate(() => chrome.storage.local.get('wnFrom').then((o) => o.wnFrom))), JSON.stringify(onb));
const urls = await T.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl));
T.log('feedback form opened', urls.some((u) => /^https:\/\/(tabatha-vert\.vercel\.app|viewtabatha\.com)\/feedback/.test(u)));
await T.close();
