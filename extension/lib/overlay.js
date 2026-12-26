// The switcher drawn over a page (an iframe of switcher.html with a blurred shade behind it).
// background.js passes injectOverlay to chrome.scripting.executeScript, so only the function's own text reaches the page:
// it must not use anything from outside its body. The welcome page (welcome.js, 1.3.11) runs the same function on itself,
// because Chrome doesn't let the worker inject into extension pages.
export function injectOverlay(src, token, extOrigin, FRAME, keys) {
  const prev = window.__tabathaOverlay;
  if (prev) prev.cleanup();
  // A colour filter or transparency on the page (Dark Reader's filter mode, other dark-mode extensions) is a
  // visual effect on every element in it, so Chrome could never confirm the overlay as visible and its clicks
  // would stay blocked. Say so instead of drawing it: the worker opens Tabatha as its own window.
  for (const n of [document.documentElement, document.body]) {
    if (!n) continue;
    const cs = getComputedStyle(n);
    if (cs.filter !== 'none' || +cs.opacity < 1) return 'filtered';
  }

  const prevFocus = document.activeElement;
  // The blur sits on a separate element *behind* the iframe. Putting it on
  // the iframe itself would make Chrome report the frame as "not visible"
  // (a visual effect on an ancestor), which disables the switcher's
  // clickjacking guard.
  const base = [
    'all:initial', 'display:block', 'position:fixed', 'inset:0', 'width:100vw', 'height:100vh',
    'border:0', 'margin:0', 'padding:0', 'z-index:2147483647', 'opacity:0', 'pointer-events:none',
    'transition:opacity .12s ease',
  ];
  const shade = document.createElement('div');
  shade.style.cssText = [...base,
    'backdrop-filter:blur(18px) brightness(.45) saturate(1.2)',
    '-webkit-backdrop-filter:blur(18px) brightness(.45) saturate(1.2)',
  ].join(';');
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.setAttribute('allowtransparency', 'true');
  frame.setAttribute('allow', 'clipboard-write'); // "Copy links" (the page's own policy can still refuse; the switcher falls back)
  frame.setAttribute('aria-label', 'Tabatha tab switcher');
  // Invisible and click-through until the switcher reports it has rendered,
  // so a page that blocks it is never left covered by an empty frame.
  frame.style.cssText = [...base, 'background:transparent', 'color-scheme:normal'].join(';');

  const onMsg = (e) => {
    if (e.source !== frame.contentWindow || !e.data || typeof e.data.tabatha !== 'string') return;
    if (e.data.tabatha === FRAME.READY) {
      shade.style.opacity = '1';
      frame.style.opacity = '1';
      frame.style.pointerEvents = 'auto';
    } else if (e.data.tabatha === FRAME.CLOSE) {
      cleanup();
    }
  };
  const onVis = () => { if (document.hidden) cleanup(); };
  // Alt is often let go before the frame has loaded and taken the keyboard, so the page hears it. Pass it on (once, and only
  // the real key-up of a modifier): the switcher then knows Alt is no longer held (a later Q is a new press, not a move).
  // (altLetGo, inlined: only this function's own text reaches the page)
  // Another key while Alt is held (an arrow, a letter) is passed on too: Tabatha then stays open.
  // `keys`: what the worker read from the frame that heard the press (an embedded frame may have the keyboard); this
  // page's own times when they are as new (a let-go heard here since then).
  const own = window.__tabathaHotkey && window.__tabathaHotkey.keys;
  const k0 = keys && (!own || keys.downAt > own.downAt) ? keys : own;
  const fresh = !!k0 && k0.downAt > 0 && Date.now() - k0.downAt < 3000;
  let loaded = false, stay = fresh && k0.otherAt > k0.downAt, released = fresh && k0.upAt >= k0.downAt;
  const tell = () => { // stay first: a key, then letting go, keeps it open
    try {
      if (stay) frame.contentWindow.postMessage({ tabatha: FRAME.STAY, token }, extOrigin);
      if (released) frame.contentWindow.postMessage({ tabatha: FRAME.RELEASE, token }, extOrigin);
    } catch {}
  };
  const onUp = (e) => {
    if (!e.isTrusted || !['Alt', 'Control', 'Meta'].includes(e.key)) return;
    unlisten();
    released = true;
    if (loaded) tell();
  };
  const onDown = (e) => {
    if (!e.isTrusted || ['Alt', 'Control', 'Meta', 'Shift'].includes(e.key) || e.code === 'KeyQ' || !(e.altKey || e.ctrlKey || e.metaKey)) return;
    stay = true;
    if (loaded) tell();
  };
  const unlisten = () => { window.removeEventListener('keyup', onUp, true); window.removeEventListener('keydown', onDown, true); };
  if (!released) { window.addEventListener('keyup', onUp, true); window.addEventListener('keydown', onDown, true); }
  setTimeout(unlisten, 3000);
  function cleanup() {
    unlisten();
    window.removeEventListener('message', onMsg, true);
    document.removeEventListener('visibilitychange', onVis, true);
    frame.remove();
    shade.remove();
    if (window.__tabathaOverlay && window.__tabathaOverlay.frame === frame) delete window.__tabathaOverlay;
    try { if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true }); } catch {}
  }

  window.addEventListener('message', onMsg, true);
  document.addEventListener('visibilitychange', onVis, true);
  frame.addEventListener('load', () => {
    frame.focus();
    try { frame.contentWindow.postMessage({ tabatha: FRAME.LAUNCH, token }, extOrigin); } catch {}
    loaded = true;
    if (stay || released) tell();
  });
  (document.body || document.documentElement).append(shade, frame);
  frame.focus();
  window.__tabathaOverlay = { frame, cleanup };
}

export function removeOverlay() {
  if (window.__tabathaOverlay) window.__tabathaOverlay.cleanup();
}
