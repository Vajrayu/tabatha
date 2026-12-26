// In-page fallback for Alt+Q (classic content script, can't use imports).
// Chrome's shortcut system can leave a key unassigned when another extension
// or app already owns it; this makes Alt+Q work on web pages anyway.
//
// Security: this runs on every page, so the page is untrusted. It reads
// nothing from the page and only reacts to *real* key presses (isTrusted), so
// a page can't open the switcher by dispatching fake keyboard events.
//
// Idempotent: the script is both declared in the manifest and injected on
// install/reload. A live copy makes later copies no-ops; a copy orphaned by
// an extension reload (chrome.runtime.id is gone) is replaced.
(() => {
  const HOTKEY = 'tabatha:hotkey'; // keep in sync with MSG.HOTKEY in lib/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };

  const existing = window.__tabathaHotkey;
  if (existing && existing.alive()) return;
  if (existing) { window.removeEventListener('keydown', existing.onKey, true); if (existing.onUp) window.removeEventListener('keyup', existing.onUp, true); }

  // When Alt went down and up: an Alt+Q is often over before Tabatha is drawn, and the overlay passes the let-go on
  // (lib/overlay.js reads this). Times only, never which page or what was typed.
  const keys = { downAt: 0, upAt: 0, otherAt: 0 }; // otherAt: another key while it was held (Tabatha stays open then)
  const MODS = ['Alt', 'Control', 'Meta'];
  const typing = (e) => {
    const n = (e.composedPath && e.composedPath()[0]) || e.target;
    if (!n || n.nodeType !== 1) return false;
    if (n.isContentEditable) return true;
    const tag = n.tagName;
    return tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !/^(button|checkbox|radio|submit|reset|range|color|file|image)$/i.test(n.type || ''));
  };

  function onKey(e) {
    if (e.isTrusted && (MODS.includes(e.key) || (e.code === 'KeyQ' && e.altKey))) keys.downAt = Date.now();
    else if (e.isTrusted && e.key !== 'Shift' && (e.altKey || e.ctrlKey || e.metaKey)) keys.otherAt = Date.now();
    // Alt+S (1.3.11): open Tabatha to search. Not while typing in a field: there Option+S types "ß" on a Mac, and sites use
    // Alt+S as an access key (a wiki's Save). Chrome's own shortcut, when it gave Tabatha one, works everywhere anyway.
    const search = e.code === 'KeyS' && !e.shiftKey && !typing(e);
    if (!e.isTrusted || (e.code !== 'KeyQ' && !search) || !e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (!alive()) { window.removeEventListener('keydown', onKey, true); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    send(search ? 'search' : e.shiftKey ? 'quick' : '');
  }

  // The service worker can be asleep or still starting when the key is pressed. Sending a
  // message normally wakes it, but if it isn't listening yet the call is rejected, and a
  // silently swallowed rejection looks like "Alt+Q does nothing". So retry once after a
  // moment, by which time the worker has woken.
  // what: '' Alt+Q (open Tabatha), 'quick' Alt+Shift+Q (straight to the previous tab), 'search' Alt+S.
  function send(what) {
    const msg = what ? { type: HOTKEY, [what]: true } : { type: HOTKEY };
    chrome.runtime.sendMessage(msg).catch(() => new Promise((r) => setTimeout(r, 50))
      .then(() => { if (alive()) return chrome.runtime.sendMessage(msg); })
      .catch(() => {}));
  }

  function onUp(e) { if (e.isTrusted && MODS.includes(e.key)) keys.upAt = Date.now(); }

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onUp, true);
  window.__tabathaHotkey = { alive, onKey, onUp, keys };
})();
