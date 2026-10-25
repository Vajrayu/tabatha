# Tabatha 1.3.7 (built 22 Oct 2026, not submitted)

_On top of 1.3.6 (live). A feature update. One new permission, `search`, which has no install warning. Minimum Chrome is now 121. The Russian and Spanish text is still the first draft. The extension still makes no network requests of its own._

## What's new
- **Bring your windows back.** Tabatha writes down your open windows (the title and address of each tab, pinned tabs, group names; never Incognito) on your computer. If Chrome starts without them, a card offers to bring them back, tab for tab, asleep so nothing loads at once. Windows you close appear under "Closed windows" on the left (7 days). Settings can turn the offer off.
- **Alt+Q twice, fast,** jumps straight back to the tab you were just on, without showing Tabatha.
- **Search the web.** Type something no tab matches and press Enter: your own Chrome search engine runs it. An address opens directly. (`search` permission.)
- **Filters.** One Filters chip: "Not used in 7+ days" for everyone.
- **Pinned tabs first** and a **duplicate note** ("Already open in another tab").
- **A new first-run tour,** played in the switcher: five small tasks (arrows, typing a word from your own tabs, a window, capturing previews, and the double tap as a round trip). A new install first opens a welcome page on viewtabatha.com; if it can't load, the old "Press Alt+Q" notice is shown. "How it works" replays the tour. Updaters get a played "Jump back in a blink" step, the new features, and "Also fixed" (only bugs their own version had).
- **Pro stays in this Chrome when you sign out of the website** (like an activated app; refunds still switch it off). Settings → Pro card: "Remove Pro from this Chrome" (a second click confirms) for a shared or work computer.
- **Pro users get a lime toolbar icon** (cream tiles on lime), so it's clear Pro is on. Only the toolbar icon changes.
- **Tabatha Pro (optional, one-time purchase from the website).** A top-right Pro button and a Settings card, a one-time Pro step at the end of the tour, and quiet lines in context. Pro keeps closed tabs and closed windows for 90 days and up to 60 past sessions. Everything Tabatha did before stays free. The open-source code on GitHub shows Pro but cannot switch it on; the store build adds Pro's private package (`~/dev/tabatha-pro`, not in the public repo) and needs a signed note from the website. The store zip is `store/tabatha-1.3.7.zip` (kept out of git).
- **"Your week"** counts, on your computer only: tabs opened and closed per day, and seconds per site (host names only), 8 weeks.
- **Metrics strip** (25 Oct; the chart icon in the toolbar, off until you turn it on): tabs and windows open; with Pro, time on the web today and the top site, tabs opened and closed this week, forgotten tabs and duplicates (each opens its view), tabs asleep. "Gathering data" until there is enough. Pro also gets Sort → Time spent. Pro cards (25 Oct, later): tabs open vs yesterday, a playful clutter score (click: how it's worked out), the oldest open tab (click: go to it), the record (most tabs at once), today's opened/closed, not in a group, duplicates across N sites.
- **Recently closed: "Show more"** (25 Oct) adds older closed tabs 12 at a time (7 days Free, 90 Pro). **Pro: "Search my Chrome history too"** (optional `history` permission, asked when ticked in Settings): matching pages from the last 90 days show while searching.
- **The restore card** (25 Oct) comes at once in its own window, as a grid of window cards, says "Checking…" while Chrome is still restoring, and drops windows Chrome brings back. Closed windows on the left get a bring-back arrow, a ⋯ menu and progress on their row.
- **Settings card:** the shortcut row and "Offer to bring back windows after a restart".

## Privacy
PRIVACY.md (22 Oct) lists what is new: the window list, "Your week", the Pro note and Pro's longer memory, the welcome page and its narrow message channel (only viewtabatha.com may talk to Tabatha), and the `search` permission.

## Tests
Full-suite numbers are in the release report (§5 of the plan). New scripts: `t-restore`, `t-sessions`, `t-week`, `t-tour`, `t-welcome`, `t-prostep` (plus `t-pinned`, `t-filters`, `t-websearch`, `t-dupenote`, `t-doubletap`, `t-settings`, `t-pro` from the earlier parts).
