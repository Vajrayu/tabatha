// Is a switcher that is still open the one the user is using? (1.3.6)
// After a cold boot Chrome can open Tabatha at start-up without ever giving it focus: a popup window behind other
// windows, or an overlay in a window the user isn't in. That copy never closed (it only closes on blur after it had
// focus) and answered every Alt+Q, so Alt+Q and the icon moved its hidden selection and did nothing visible.
// Now each Alt+Q asks the open copy, and a copy nobody is using steps aside so a fresh one opens.
// Pure: no Chrome calls, so it can be tested on its own.
import { LIMITS } from './constants.js';

// 'valid'   : the user is using it: move the selection, answer yes.
// 'opening' : still loading from a press a moment ago (never focused yet): also move the selection, answer yes.
// 'stale'   : nobody is using it: don't answer at all, close quietly; the worker then opens a fresh switcher.
// Idle time alone never makes a copy stale: a focused switcher is valid however long it has been open.
export function cycleVerdict({ hasFocus, hadFocus, ageMs, overlay, visible, activeInFocusedWindow, asking } = {}) {
  if (hasFocus) return 'valid';
  if (asking) return 'valid'; // a permission prompt (or the capture progress window) has focus for a moment: as with blur, never close
  if (!hadFocus && Number.isFinite(ageMs) && ageMs >= 0 && ageMs < LIMITS.OPEN_GRACE_MS) return 'opening';
  // The page under an overlay took focus, but Tabatha is on screen in the tab and window the user is in.
  if (overlay && visible && activeInFocusedWindow) return 'valid';
  return 'stale';
}

// The safety net: a copy that never had focus and that nobody can see for this long closes itself.
// `hiddenFor` is how long it has been hidden without a break (ms).
export function hiddenTooLong({ hadFocus, asking, hiddenFor }) {
  return !hadFocus && !asking && hiddenFor >= LIMITS.STALE_HIDDEN_MS;
}
