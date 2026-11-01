// 1.3.9: window names that survive a restart (lib/winnames.js), Pro. Free: a window's ⋯ → Rename gives it a name until
// Chrome quits, and the card says "Pro remembers window names after a restart →"; nothing is written down. Pro: the card
// says Tabatha remembers it; the name is kept with the window's pages; a closed window keeps its name in "Closed windows";
// when a window with most of those pages opens again (as after a restart, where window ids change) it gets the name back.
import { launch, testKey, note, proBuild } from './lib.mjs';
const EXT = process.env.EXT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const K = await testKey();

async function setup(T) {
  const [a] = await T.open(['alpha', 'beta']); await T.skipFirstRun();
  await T.sw.evaluate(() => { chrome.tabs.discard = async (id) => chrome.tabs.get(id); });
  const w2 = await T.sw.evaluate(async ([u1, u2, u3]) => (await chrome.windows.create({ url: [u1, u2, u3], focused: false })).id, [T.url('gamma'), T.url('t1'), T.url('t2')]);
  await sleep(1500);
  const f = () => T.frame(a);
  const reopen = async () => { if (await T.isOpen(a)) { await a.keyboard.press('Escape'); await sleep(300); } await a.bringToFront(); await T.tap(a); await sleep(700); };
  const rename = (label, name) => f().evaluate(async ([label, name]) => {
    const row = [...document.querySelectorAll('#wins .winrow')].find((r) => r.querySelector('.wlabel')?.textContent === label);
    if (!row) return { err: 'no row' };
    row.querySelector('.wmore').click();
    await new Promise((r) => setTimeout(r, 150));
    const mi = [...document.querySelectorAll('.menu .mi')].find((x) => x.textContent === 'Rename');
    if (!mi) return { err: 'no Rename' };
    mi.click();
    await new Promise((r) => setTimeout(r, 300));
    const p = document.querySelector('form.pop');
    const text = p.textContent;
    p.querySelector('input').value = name;
    p.requestSubmit();
    await new Promise((r) => setTimeout(r, 500));
    return { text };
  }, [label, name]);
  const labels = () => f().evaluate(() => ({
    wins: [...document.querySelectorAll('#wins .winrow:not(.wsrow):not(.cwrow) .wlabel')].map((x) => x.textContent),
    closed: [...document.querySelectorAll('#wins .cwrow .cwname')].map((x) => x.textContent),
  }));
  const kept = () => T.sw.evaluate(() => chrome.storage.local.get('wnkept').then((o) => o.wnkept || []));
  return { a, w2, reopen, rename, labels, kept };
}

{ // Free
  const T = await launch(EXT);
  const { w2, reopen, rename, labels, kept } = await setup(T);
  await reopen();
  const card = await rename('Window 2', 'Research');
  T.log('Free: the Rename card says Pro remembers names after a restart', !!card.text && card.text.includes('Pro remembers window names after a restart →'), JSON.stringify(card));
  await reopen();
  T.log('…the window is called Research until Chrome quits', (await labels()).wins.includes('Research'));
  await sleep(4000);
  T.log('…and nothing is written down', (await kept()).length === 0);
  await T.sw.evaluate((w) => chrome.windows.remove(w), w2);
  await sleep(12000);
  await reopen();
  T.log('Free: a closed window is "Window k" in Closed windows', (await labels()).closed.every((x) => /^Window \d+$/.test(x)), JSON.stringify(await labels()));
  await T.close();
}

{ // Pro
  const T = await launch(proBuild(EXT, K.jwk, 'ext-pro-names'));
  await T.sw.evaluate((n) => chrome.storage.local.set({ licence: n }), await K.sign(note()));
  const { w2, reopen, rename, labels, kept } = await setup(T);
  await reopen();
  const card = await rename('Window 2', 'Research');
  T.log('Pro: the Rename card says Tabatha remembers the name after a restart', !!card.text && card.text.includes('Tabatha remembers this name after Chrome restarts.') && !card.text.includes('Pro remembers'), JSON.stringify(card));
  let k = await kept();
  T.log('…kept with that window\'s pages', k.length === 1 && k[0].name === 'Research' && k[0].wid === w2 && k[0].tabs.map((x) => x.u.split('/').pop()).join() === 'gamma.html,t1.html,t2.html', JSON.stringify(k));
  await T.sw.evaluate(([w, u]) => chrome.tabs.create({ windowId: w, url: u, active: false }), [w2, T.url('t3')]);
  await sleep(4500);
  k = await kept();
  T.log('…and follows the window as pages are added', k[0].tabs.length === 4, JSON.stringify(k[0].tabs.map((x) => x.u)));
  await T.sw.evaluate((w) => chrome.windows.remove(w), w2);
  await sleep(12000);
  await reopen();
  let l = await labels();
  T.log('closed: "Research" in Closed windows', l.closed.includes('Research'), JSON.stringify(l));
  // as after a restart: the same pages come back in a window with a new id, and no name in memory
  await T.sw.evaluate(() => chrome.storage.session.remove('winnames'));
  const w3 = await T.sw.evaluate(async (us) => (await chrome.windows.create({ url: us, focused: false })).id, ['gamma', 't1', 't2', 't3'].map((x) => T.url(x)));
  await sleep(5000);
  await reopen();
  l = await labels();
  k = await kept();
  T.log('the window comes back (new id): it is called Research again', l.wins.includes('Research') && k[0].wid === w3 && w3 !== w2, JSON.stringify({ l, wid: k[0] && k[0].wid, w3 }));
  T.log('…and isn\'t listed again under Closed windows', !l.closed.includes('Research'), JSON.stringify(l));
  // a window with other pages doesn't take it
  const w4 = await T.sw.evaluate(async (u) => (await chrome.windows.create({ url: [u], focused: false })).id, T.url('alpha'));
  await sleep(4500);
  await reopen();
  T.log('a window with other pages stays unnamed', (await labels()).wins.filter((x) => x === 'Research').length === 1 && w4 > 0);
  // clearing the name forgets it
  await rename('Research', '');
  await sleep(500);
  T.log('an empty name forgets it', (await kept()).length === 0 && !(await labels()).wins.includes('Research'));
  await T.close();
}
