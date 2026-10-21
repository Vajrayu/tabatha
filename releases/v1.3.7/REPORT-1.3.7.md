# Tabatha 1.3.7: build report (22 Oct 2026)

Built on `main` in parts A to M (local commits, nothing pushed or tagged). Version 1.3.7, minimum Chrome 121, one new permission (`search`, no install warning), plus `externally_connectable` for viewtabatha.com. The open-source build is `extension/`; the store build adds the private Pro package (`~/dev/tabatha-pro/build.sh` → `releases/v1.3.7/store/tabatha-1.3.7.zip`, kept out of git).

## Full suite (22 Oct, one script at a time, lint clean)
**42 scripts: 745 checks pass, 7 fail, 2 skip.** None of the 7 is new in 1.3.7:
- `t-health`: 4 of 8 fail (the plain-words messages for a failed capture and for Chrome's activeTab error). **The 1.3.6 code fails the same 4 here** (run today on `git archive v1.3.6`), so it is older than this build. Likely the test's way of making a capture fail no longer matches Chromium's current error text; to look at after release.
- `t-big` (500 tabs): 3 timing targets missed, the same ones as 1.3.5 and 1.3.6. Side by side today: first open 1.0 to 1.04 s on 1.3.7 against 0.98 to 1.5 s on 1.3.6 (target 1 s); the first key in search 71 to 77 ms against 61 to 89 ms (target 50 ms; later keys ~25 ms); the worst scroll frame 33 to 67 ms against 33 to 50 ms. The dark-page window check passed on 1.3.7 (1.9 s) and failed once on 1.3.6 (3.8 s). Both versions vary as much between runs as they differ, so no slowdown can be shown; the grid is still not virtualised.
- Skips: `t-stale` (a minimised window isn't hidden in headless Chromium; covered by `t-staleunit`) and `t-update` (Chromium fires no update event for an unpacked extension).
- **Harness hangs**: `t-acts`, `t-doubletap`, `t-review` and `t-walk` hung in the full run (a frame that vanished mid-call) and pass in full when run alone (26, 13, 16, 20). `t-capcard` and `t-captiers` failed in the full run because Esc now shows the Pro step; the harness now starts tests with the Pro step already seen (except the tests about it), and both pass (25, 11).

**The store build** (`store/tabatha-1.3.7.zip`, unzipped): identical to `extension/` except `pro/`; `t-core` 8, `t-popup` 8, `t-attack` 6, `t-tour` 36, `t-welcome` 11, all pass.

## Per part (tests on `extension/`)
| Part | What | Tests |
|---|---|---|
| A | Search the web (`search` permission) | t-websearch 15 |
| B | Pinned tabs first | t-pinned 13 |
| C | Duplicate note | t-dupenote 17 |
| D | Filters chip (Not used in 7+ days free; Site, Last used, Window for Pro) | t-filters 30 |
| E | Alt+Q twice jumps back | t-doubletap 13 |
| F | Top-right Pro button, Y-bit peek | t-top 44 |
| H | Licence note (offline, ECDSA), website messages, Settings card | t-pro 28, t-settings 25 |
| G | Bring back windows after a restart; closed windows list | t-restore 48 |
| I | Pro memory: 90 days, 60 past sessions | t-sessions 47 |
| J | "Your week" counting (no screen yet) | t-week 22 |
| K | Welcome page on install, the 5-task tour with the double-tap round trip, played what's new, fixes only for bugs a version had | t-tour 36, t-welcome 11, t-walk 20, t-capcard 25, t-captiers 11 |
| L | The Pro step (once, Free only; after Done, Skip or Esc; never in a replay) | t-prostep 22 |
| M | viewtabatha.com everywhere, PRIVACY.md, store text en/ru/es, dashboard sheet, release notes, 7 screenshots, trackers | (docs; screenshots checked by eye) |

## Decisions made during the build (all recorded in the plan's §6)
- The tour teaches the double tap itself, as a real round trip; the website page is only the landing spot (owner's decision).
- Skip and Esc show the Pro step too; a replay never does (owner's decision). After "Not right now" Tabatha stays open so the pointer can show the Pro button.
- When Pro turns off, data beyond the Free limits is deleted at the next start (owner can change: a 30-day grace would cost one stored date).
- The manifest moved to 1.3.7 in part K: 1.3.6 was already submitted, and the walkthrough treats "updated from this same version" as a reload.
- The welcome tab is marked as Tabatha's own tab only (an earlier version muted the duplicate note and the open counts for 10 s after install).

## Not covered by the automated tests (hand test, 30 to 31 Oct)
- A real restart of Chrome with several windows (the restore card), and a real crash.
- A real new install from the Web Store: the welcome page (must be live first), the tour's round trip from the Web Store page (Tabatha's small window there), the Pro step.
- The double tap in real Chrome with Chrome's own shortcut (tests send the keys to the page).
- A Pro note from the real /account page (tests use a stand-in page and a test key).
- Windows, and the Russian and Spanish text (native check: review sheet sections I, K, L).
