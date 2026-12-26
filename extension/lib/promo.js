// The Pro showcase (1.3.7): the small pieces every "Get Pro" surface is made of, so they look and read the same
// everywhere: the PRO tag, the price block, the pixel Upgrade button, the "not ready yet?" note, quiet lime links.
// Public code (MIT): it only shows what Pro is and points at the website. Nothing here switches anything on.
import { t } from './i18n.js';
import { ybit, peek } from './ybit.js';
import { isEarlyBird, PRICE_EARLY, PRICE_FULL } from './constants.js';

const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const CROWN = '<svg viewBox="0 0 12 12" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><g fill="#1B2A4A"><rect x="5" y="0" width="2" height="2"/><rect x="4" y="2" width="4" height="2"/><rect x="0" y="4" width="12" height="2"/><rect x="2" y="6" width="8" height="2"/><rect x="2" y="8" width="3" height="2"/><rect x="7" y="8" width="3" height="2"/><rect x="1" y="10" width="2" height="2"/><rect x="9" y="10" width="2" height="2"/></g></svg>';
export const CROWN_SVG = CROWN;

/** The small lime "PRO" mark. */
export const proTag = () => h('span', 'protag', t('proTag'));

/** A quiet lime text link (for Pro lines in context: never a button there). */
export function proLink(text, onClick) {
  const b = h('button', 'lnk', text);
  b.type = 'button';
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/** The pixel Upgrade button, the same as the top-right one. Only the top button, the Settings card and the Pro step use it. */
export function upgradeBtn(label, onClick, size = '') {
  const b = h('button', 'pixbtn pro ' + size);
  b.type = 'button';
  b.innerHTML = CROWN;
  b.append(h('span', '', label));
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/** EARLY BIRD · $12 ~~$19~~ · "Pay once, keep it forever. For the first 100 people." until EARLY_BIRD_UNTIL, then
 * ONE-TIME · $19 · "Pay once, keep it forever. No subscription.", with an action (a button or a link) inside. */
export function priceTag({ big = false, action = null } = {}) {
  const p = h('div', 'pricetag' + (big ? ' big' : '') + (action ? ' withbtn' : ''));
  const l = h('div', 'pt-l');
  const top = h('div', 'pt-top');
  const early = isEarlyBird();
  top.append(h('span', 'pt-badge', t(early ? 'priceBadge' : 'priceBadgeOnce')), h('b', '', early ? PRICE_EARLY : PRICE_FULL));
  if (early) top.append(h('s', '', PRICE_FULL));
  l.append(top, h('span', 'pt-sub', t(early ? 'priceSub' : 'priceSubOnce')));
  p.append(l);
  if (action) p.append(action);
  return p;
}

/** "Not ready yet? That's fine. Everything Tabatha does today stays free, forever." with Y-bit; an optional button inside. */
export function freeNote(btn = null) {
  const f = h('div', 'freenote');
  const yb = h('span', 'fnyb');
  yb.append(ybit('happy', 2));
  const tx = h('div', 'fntx');
  tx.append(h('b', '', t('freeNoteHead')), h('span', '', t('freeNoteBody')));
  f.append(yb, tx);
  if (btn) f.append(btn);
  return f;
}

/** Y-bit peeking, for the head of a Pro card. */
export function peekIcon(scale = 2) {
  const s = h('span', 'pcyb');
  s.append(peek(false, scale));
  return s;
}
