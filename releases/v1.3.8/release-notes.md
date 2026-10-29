# Tabatha 1.3.8 (built 28 Oct 2026, the day Pro went on sale)

_On top of 1.3.7. A small fix release. No new permission. Nothing new is stored except three settings. The extension still makes no network requests of its own. Content search, workspaces and the graph view move to 1.3.9._

## Fixed
- **Search the web** (Enter, Shift+Enter or a click on the strip) left an empty about:blank tab in real Chrome: the switcher opened the tab, then closed before asking Chrome to search in it. The background worker now does both.
- **The Pro step after an update walkthrough** opened where the walkthrough's last card had been (beside Settings, with its arrow), cut off at the bottom of the window. It now opens centred, and on a short window it scrolls instead of being cut.
- **Updating from before 1.3.7:** the search and the double tap are now taught the way a new install learns them, as real tasks (type a word that finds a tab; then Alt+Q Q as a round trip on a page). Before, the walkthrough only described the search and played the double tap inside a card. The walkthrough of what's new follows, without those two steps, and the Pro step comes last.
- The review question's Pro button said "Join the Tabatha Pro waitlist" (the waitlist closed when Pro went on sale): it says "Get Tabatha Pro" now, and Pro users don't see it.

## Changed
- **Notes on pages can be turned off.** The duplicate note ("Already open in another tab") gets a "Don't show again" button, like the Alt+Q tip already had. Settings has a switch for each ("Note when a page is already open in another tab", "Now and then, a tip to use Alt+Q"), both on by default; "Don't show again" turns its switch off. (From an uninstall review: "so many pop-ups".)
- **Early-bird strip** (Free only): a slim lime line under the toolbar, "Early bird: Tabatha Pro is $12 instead of $19 for the first 100 people. Until 30 November." with "See Pro →" (opens /pro?from=banner). × hides it and keeps Pro quiet for 14 days, like "Not right now". It isn't shown during the tour or a walkthrough, and stops by itself on 1 December (Tabatha can't see how many early-bird spots are left).
- **"How is Tabatha working for you?"** comes sooner and a little more often: first after 2 days and 10 opens (was 3 days and 15), "Remind me later" (was "Not now") brings it back after 7 days (was 14), at most 4 times (was 2). Still never on the first open of a day, never again after a review or "Don't ask again", and the review button is on every answer.
- **Settings → "Show recently closed tabs"** (on by default; from a user's request). Off: no Recently closed section; a search still finds closed tabs. Stored in `prefs` with the other settings.

## Tests
t-walk (updated for the new flow; checks the Pro step is centred and inside the window), t-review (new timing, Remind me later, no waitlist), t-prostep, t-settings (the new row), new t-sale (the strip and Show recently closed).
