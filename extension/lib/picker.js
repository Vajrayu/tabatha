// The restore card's picker: a checkbox per window (all ticked), and "Choose tabs" to list a window's tabs, each with its own
// checkbox. The card draws the rest (the heading, the button, the progress) and asks `picks()` what to bring back.
// For everyone since 25 Oct (it was Pro's): Free gets it for the windows it may bring back (plan.js
// `restoreWins`: 2), Pro for all of them.
const SHOW_TABS = 30; // tabs listed before "+ N more tabs"

export const picker = {
  /**
   * missing: the windows to offer. helpers: { h, t, tn, favicon, cardParts(w) → nodes, winKey(w), onChange() }.
   * Returns { nodes (one card per window), picks() → [{ key, pick? }], tabCount(), drop(key) (that window came back by itself) }.
   * 25 Oct: cards in a grid (was a list of rows); "Choose tabs" opens the window's tabs inside its card.
   */
  make(missing, { h, t, favicon, cardParts, winKey, onChange }) {
    const nodes = [];
    let parts = []; // per window: { w, key, ticks: [checkbox per tab] }
    for (const w of missing) {
      const card = h('div', 'rcard rpick on'); // (not 'pick': that is the switcher's tick box on a tab card)
      card.dataset.key = winKey(w);
      const box = h('input');
      box.type = 'checkbox';
      box.checked = true;
      box.className = 'rbox';
      box.setAttribute('aria-label', t('rsTabsTip'));
      const exp = h('button', 'rexp', t('rsChooseTabs'));
      exp.type = 'button';
      const list = h('div', 'rtabs');
      list.hidden = true;
      const ticks = w.tabs.map(() => { const c = h('input'); c.type = 'checkbox'; c.checked = true; return c; });
      const line = (x, i) => {
        const l = h('label', 'rtab');
        const img = h('img'); img.src = favicon(x.u); img.alt = '';
        l.append(ticks[i], img, h('span', '', x.ti || x.u));
        l.title = x.u;
        return l;
      };
      w.tabs.slice(0, SHOW_TABS).forEach((x, i) => list.append(line(x, i)));
      if (w.tabs.length > SHOW_TABS) {
        const more = h('button', 'rmore', t('rsMoreTabs', w.tabs.length - SHOW_TABS));
        more.type = 'button';
        more.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); more.replaceWith(...w.tabs.slice(SHOW_TABS).map((x, j) => line(x, SHOW_TABS + j))); });
        list.append(more);
      }
      const sync = () => { // the window's box follows its tabs: ticked if any is, half-ticked if only some
        const n = ticks.filter((c) => c.checked).length;
        box.checked = n > 0;
        box.indeterminate = n > 0 && n < ticks.length;
        card.classList.toggle('on', n > 0);
      };
      box.addEventListener('change', () => { ticks.forEach((c) => { c.checked = box.checked; }); box.indeterminate = false; card.classList.toggle('on', box.checked); onChange(); });
      ticks.forEach((c) => c.addEventListener('change', () => { sync(); onChange(); }));
      // A click anywhere on the card (not on its tab list or buttons) ticks or unticks the window.
      card.addEventListener('click', (e) => { if (e.target.closest('.rtabs, .rexp, .rmore, input')) return; box.click(); });
      exp.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); list.hidden = !list.hidden; exp.textContent = list.hidden ? t('rsChooseTabs') : t('rsHideTabs'); card.classList.toggle('open', !list.hidden); });
      const top = h('div', 'rctop');
      top.append(box, ...cardParts(w));
      card.append(top, exp, list);
      parts.push({ w, key: winKey(w), ticks });
      nodes.push(card);
    }
    return {
      nodes,
      picks: () => parts.flatMap(({ key, ticks }) => {
        const pick = ticks.map((c, i) => (c.checked ? i : -1)).filter((i) => i >= 0);
        if (!pick.length) return [];
        return [pick.length === ticks.length ? { key } : { key, pick }];
      }),
      tabCount: () => parts.reduce((n, { ticks }) => n + ticks.filter((c) => c.checked).length, 0),
      drop: (key) => { parts = parts.filter((p) => p.key !== key); },
    };
  },
};
