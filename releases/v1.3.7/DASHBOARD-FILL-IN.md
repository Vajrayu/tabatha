# Chrome Web Store dashboard: fill-in sheet for Tabatha 1.3.7

A feature update: bring your windows back after a restart, the double tap (Alt+Q twice), search the web, filters, a metrics strip, "Show more" in Recently closed, a new first-run tour, an optional Pro (longer memory, history in search, numbers), and a Settings card. **One new permission, `search`, which has NO install warning** (so nobody is disabled or re-asked). A new `externally_connectable` rule lets only viewtabatha.com talk to Tabatha. **The descriptions changed** (new bullets, all three languages): paste them. **The Privacy tab needs updating** (see section 3). Submit once, after the steps below.

## 0. Before you open the dashboard
_Updated 25 Oct, for submitting today with publishing held until Wednesday (when `PADDLE_ENV` goes live)._
- [x] The website is live with `/welcome`, the new `/pro`, `/terms`, `/refunds`, `/account`, `/thanks` (viewtabatha.com = `pro-pages`, sales still off; /pro's Upgrade opens the Paddle **sandbox** until `PADDLE_ENV` is switched).
- [ ] Your hand test on the unpacked build (`store/tabatha-1.3.7-pro-unpacked/`, reloaded after the last rebuild).
- [ ] `PRIVACY.md` (25 Oct) is on GitHub: the Privacy tab links to it, so push `main` (with your OK) before or right after submitting, and before publishing.
- [ ] The zip to upload is the **store build** `releases/v1.3.7/store/tabatha-1.3.7.zip` (git-ignored on purpose: it holds Pro's private code). Never commit it or upload the plain `extension/` zip (Pro could not switch on).
- [ ] Known and accepted: the Russian and Spanish text is still the first draft (native check planned).
- [ ] **Wednesday, before pressing Publish:** `PADDLE_ENV=live` in Supabase, `proOnSale` on + site deploy, `WAITLIST_CLOSED_AT`; then buy Pro yourself.

## 1. Package
- **Upload new package** -> `store/tabatha-1.3.7.zip` (this folder).
- Check: version **1.3.7**; name and summary unchanged; languages English, Russian, Spanish.
- Permissions: `tabs storage scripting favicon sessions search` (+ optional `tabGroups`, `bookmarks`, `history`), host `<all_urls>`. The only difference from 1.3.6 is `search`, which Chrome does not warn about. Minimum Chrome is now **121** (was 116).

## 2. Store listing tab
- **Descriptions:** paste **Appendix A** (English), **B** (Russian: pick Russian in the language list at the top of the Store listing tab) and **C** (Spanish). Copy only what's inside each box. They are copied from `store-listing.md`, which has the "Listing history" of what changed.
- **Screenshots:** remove the old ones first, then upload the 7 from `store-assets/screenshots/` in this order (1280x800, no alpha): `captioned-01-overview.png`, `captioned-02-search.png`, `captioned-03-actions.png`, `captioned-04-bookmarks.png`, `captioned-05-group.png`, `captioned-06-capture.png`, `captioned-07-restore.png`. (If a file is missing, 1.3.5's set in `releases/v1.3.5/store-assets/` still matches the unchanged screens.)
- **Promo tiles:** unchanged (`releases/v1.3.5/store-assets/`).

## 3. Privacy tab
**Single purpose description** (unchanged)
```
Tabatha is a visual tab switcher: pressing Alt+Q shows live previews of the user's open and recently closed tabs so they can search for, switch to, close or reopen a tab.
```

**Permission justifications** (replace the ones marked *changed*, add the new one; the others stay as they are):

`search` *(new, no install warning)*
```
Used for one thing: when the user types in the switcher and no tab matches, "Search the web" runs chrome.search.query with the user's own text, in a new tab, using the search engine the user chose in Chrome's settings (the same as typing in the address bar). It only runs when the user presses Enter or clicks that line. Tabatha sends nothing itself, learns nothing about the result, and the search text is never stored.
```
`tabs` *(changed)*
```
Needed to list the user's open tabs across all windows with their titles and URLs, to switch to the tab the user picks (tabs.update), to close tabs from the switcher (tabs.remove), and to take the preview screenshot of the visible tab (tabs.captureVisibleTab). Quick actions the user clicks act on the tabs they found or ticked: close, pin, mute, put to sleep (tabs.discard), group (tabs.group), move to a new window (windows.create, tabs.move). When the user clicks "Capture", it briefly activates each awake tab in turn to screenshot it, then restores each window's tab. The toolbar icon shows the count of open tabs. New: Tabatha writes down, on the user's computer, the title and address of the tabs in the user's normal windows (never Incognito) so that, after Chrome starts without them, it can offer to bring those windows back on the user's click (windows.create, tabs.create); and it counts, per day, how many tabs were opened and closed and how long each site (host name only) was the active tab, kept on the computer for 8 weeks. Tab titles and URLs are only shown in the switcher and matched against the user's own search text.
```
`storage` *(changed)*
```
Saves, on the user's own computer (chrome.storage.local): small tab-preview thumbnails keyed by page URL (kept while a tab with that page is open, otherwise 7 days; max 300 / about 6 MB); the title and address of tabs closed in the last 7 days (max 200); the user's open windows (title and address of each tab, pinned tabs, group names and colours; about 1 MB each for the current and previous session and for closed windows kept 7 days) so Tabatha can offer them back after a restart; tab groups the user chose to keep and pages the user starred until the user removes them; layout choices; settings (language, open at start-up, offering to bring windows back); counts of tabs opened and closed per day and seconds per site (host name only) for the last 8 weeks; the number of tabs open per day (highest and last) and the most ever at once; when each open page was first seen (while it is open); how often Pro was mentioned; the first-run tour's progress; and small counters/flags for the "How is Tabatha working for you?" question and the "use Alt+Q" note. With the optional paid Pro: a signed licence note (email, plan) that Tabatha checks offline, and longer histories (closed tabs and windows 90 days, up to 60 past sessions). Uses chrome.storage.session (memory only) for tab order, open-tab titles and addresses, which tabs Chrome discarded, the last time the switcher opened, counts waiting to be written, and a launch token. Nothing is synced or sent anywhere; the CSP blocks all network requests.
```
**`history` (optional, new on 25 Oct):** if the dashboard asks for a justification, paste: "Optional, requested only when a Pro user ticks 'Search my Chrome history too' in Settings. While the user types a search, Tabatha reads Chrome's history to show matching pages from the last 90 days next to their tabs. It keeps no copy, never changes the history and sends nothing anywhere." (An optional permission adds no install warning.)

`scripting`, `favicon`, `sessions`, `tabGroups` (optional), `bookmarks` (optional), host permission `<all_urls>`: **unchanged** (copy from `releases/v1.3.3/DASHBOARD-FILL-IN.md` if the dashboard asks again).

**`externally_connectable`** is not a permission and has no field on the dashboard; for the reviewer's information: it lets only https://viewtabatha.com/* (and the old https://tabatha-vert.vercel.app/*) send Tabatha a short message (is it installed, the signed Pro note, sign out) or hear three events (opened, tour done, flipped). No tab data ever goes to the page.

**Remote code:** No.

**Data usage:** keep **Web history**, **Website content** and (if you ticked it for 1.3.3) **User activity** ticked. Keep the three certifications ticked. The new items (windows written down, the counts) are the same kinds of data, handled only on the device.

**Privacy policy URL:** `https://github.com/Vajrayu/tabatha/blob/main/PRIVACY.md` (unchanged)

## 4. Test instructions (if the dashboard asks)
Open a few tabs, press Alt+Q. Press Alt+Q twice, fast: you jump back to the previous tab. Type a word nothing matches and press Enter: a web search opens. Close all but one window, then restart Chrome (or use the Settings card): the "Bring back windows" card appears. No account is needed. Pro needs a signed licence note from the website, so it stays off for a reviewer; no account or payment is needed to use everything else.

## 5. Submit
- **Untick automatic publishing** ("Publish automatically after review" / deferred publishing) before you submit: you publish by hand on Wednesday, after the live Paddle switch (section 0). An approved item waits as "ready to publish" for a limited time (the dashboard shows the deadline; it has been 30 days): check it after approval.
- Submit for review. Then tell Claude, so the commit gets the `v1.3.7` tag and the trackers say "submitted".

---
## Appendix A: Description (English)
```
Too many tabs? Tabatha is a visual tab switcher for Chrome. Press Alt+Q to see live previews of every open tab, search across all your windows and reopen the tabs you just closed. It's Alt+Tab for your browser tabs, and a simple tab manager that never sends your tabs anywhere.

Previews appear as you visit your tabs, or capture them all with one click.

Chrome will say Tabatha can "read and change all your data on all websites". It needs that to take a small screenshot of each tab for its preview and to show the switcher on top of the page. It doesn't read or change your pages, and nothing leaves your computer.

HOW IT WORKS
• Tap Alt+Q and Tabatha stays open. No need to keep holding anything: use the arrow keys, type to search, or click with the mouse. Enter opens a tab, Esc or a click outside closes Tabatha.
• Prefer Alt+Tab style? Hold Alt and tap Q again to move through your tabs, most recently used first, then let go to jump.
• Alt+Shift+Q moves backwards.

WHAT YOU GET
• Live previews: see a screenshot of each tab, not just its title.
• Search: start typing to filter open tabs and tabs you closed in the last 7 days, by title or address.
• Act on many at once: search, then close, copy the links (plain or as Markdown), bookmark, group, move to a new window, put to sleep, pin or mute everything it found. Or tick the tabs you want (Ctrl+click, Shift+click for a range).
• Close duplicates: one click closes pages you have open twice, keeping one of each.
• Sort your way: most recently used (like Alt+Tab), newest, oldest, A–Z, or by site, with each site in its own section. Collapse any section with a click.
• Stars: star a page to find it with the Starred filter, even after you close it.
• All your windows: tabs from every Chrome window in one view, each labelled with its site and window. Press Alt+W (or click a window in the list on the left) to narrow it to one window.
• Recently closed: reopen tabs and windows you closed in the last few hours, with a preview of what they looked like. Search reaches back 7 days, further than Chrome's own list. "Show more" goes further back.
• Back in a blink: tap Alt+Q twice, fast, and you jump straight back to the tab you were just on.
• Search the web: nothing matches? Press Enter to search with your own Chrome search engine, or type an address to open it.
• Bring back your windows: if Chrome starts without the windows you had, Tabatha offers to bring them back, tab for tab and asleep so nothing loads at once. Pick the windows and tabs you want (two windows free). Your two latest closed windows are listed on the left.
• Filters: one click shows the tabs you haven't used in a week, ready to close or put to sleep. Pinned tabs come first.
• Your numbers: the chart icon in the toolbar shows how many tabs and windows you have open.
• Side panel: saved tab groups and your Chrome bookmarks, side by side with your tabs. Drag a tab onto a bookmark folder, rename or move bookmarks, or open one and take it out of your bookmarks.
• Tab groups (optional): your Chrome tab groups appear as sections, with their names and colours. Close a group, or its whole window, and Tabatha keeps it in the side panel until you remove it; one click brings it back as a real tab group. Turn it on from the toolbar: Chrome then asks for one extra permission.
• Capture previews: Chrome only lets extensions screenshot the tab on screen, so a tab you haven't looked at has no preview yet. Capture one from its card, or click "Capture" in the toolbar to flip through the rest for a few seconds and come back where you were.
• Tidy up fast: press Delete (Cmd+Backspace on a Mac) or middle-click to close tabs straight from the switcher.
• Sleeping tabs: tabs Chrome puts to sleep are marked Sleeping, with their last preview faded.
• The number of open tabs on Tabatha's toolbar icon.
• In English, Russian and Spanish, following your browser's language.
• A short tour the first time you open Tabatha, and a "How it works" button whenever you want it again.
• Help when you need it: the manual, answers and a feedback form at https://viewtabatha.com (links in the switcher's footer).
• Free for everything above, and what is free stays free. An optional Tabatha Pro (one-time purchase, from the website) adds a longer memory (closed tabs and windows for 90 days, earlier sessions, and if you want, your Chrome history in search), more filters, bringing back every window you had (not just two), and your numbers: time per site, tabs opened today and this week, forgotten tabs, duplicates and a playful clutter score, all counted on your computer.
• A small Buy Me a Coffee button in the corner if you want to say thanks.
• Works everywhere: on pages extensions can't draw on (New Tab, Chrome settings, the Web Store) Tabatha opens in its own small window instead.

KEYBOARD SHORTCUTS
Alt+Q: open Tabatha / next tab
Alt+Shift+Q: previous tab
Alt+W: switch window filter
Alt+S: star the selected tab
Alt+P: capture the selected tab's preview
Enter: open the selected tab
Arrow keys: move the selection
Delete (Mac: Cmd+Backspace): close the selected tab
Ctrl+click (Mac: Cmd+click): select tabs; Shift+click selects a range
Esc: clear search or selection, or close Tabatha
Ctrl+F: jump to search

On a Mac, Alt is the Option key. You can change the shortcut at chrome://extensions/shortcuts.

PRIVATE BY DESIGN
• Previews never leave your computer. They are saved on your computer so they are still there after a restart: kept while the tab is open, and for 7 days after you close it. They are never uploaded anywhere.
• The titles and addresses of tabs you closed are kept on your computer for 7 days (never uploaded) so you can find them again.
• Saved tab groups and starred pages also stay on your computer, until you remove them.
• The windows you have open are written down on your computer (never uploaded) so Tabatha can offer them back after a restart. A simple count of tabs opened and closed, and of time per site, is kept there too, for the last 8 weeks.
• Bookmarks (optional) stay in Chrome: Tabatha shows and changes them when you ask, and keeps no copy.
• Chrome history (optional, Pro): searched only if you turn it on in Settings. Tabatha keeps no copy and never changes it.
• Old previews and entries are deleted automatically, and uninstalling Tabatha removes them.
• No account needed (Pro uses one on the website), no analytics, no tracking, no ads. The extension is blocked from making any network requests at all. Its buttons (Help, Feedback, Pro, Buy Me a Coffee) simply open a web page in a new tab when you click them, and nothing is sent unless you choose to send it there.
• Tabatha does not run in Incognito windows.

WHY IT ASKS FOR ACCESS TO ALL SITES
Chrome can only take a screenshot of a tab, and show the switcher on top of a page, if the extension has access to that site. Tabatha uses that access only to capture the preview and draw the switcher. It never reads or changes what's on the page.

QUESTIONS
- Does Tabatha send my tabs or screenshots anywhere? No. Everything stays on your computer, and the extension is blocked from making network requests.
- Why does a tab have no preview? Chrome only lets extensions screenshot the tab that is on screen, so a tab gets its preview the first time you look at it. Capture one from its card, or use "Capture" in the toolbar for the rest. If no tab ever gets one, check chrome://extensions > Tabatha > Site access is "On all sites"; Tabatha tells you if it isn't.
- Why are tab groups and bookmarks separate permissions? They are optional, so Tabatha works fully without them. Chrome only asks when you turn them on.
- Is there a paid version? Tabatha is free, and everything it does today stays free. An optional Pro (one-time purchase) adds a longer memory, more filters and your browsing numbers, all kept on your computer; the Pro button in the corner tells you more.
- How do I change the Alt+Q shortcut? Open chrome://extensions/shortcuts.
- Does it work on a Mac? Yes. Alt is the Option key.

Open source: https://github.com/Vajrayu/tabatha
```

## Appendix B: Description (Russian)
```
Слишком много вкладок? Tabatha — визуальный переключатель вкладок для Chrome. Нажмите Alt+Q, чтобы увидеть живые превью всех открытых вкладок, искать по всем окнам и вернуть только что закрытые вкладки. Это Alt+Tab для вкладок браузера и простой менеджер вкладок, который никуда не отправляет ваши данные.

Превью появляются, когда вы открываете вкладки, или сделайте их все одним кликом.

Chrome сообщит, что Tabatha может «читать и изменять все ваши данные на всех сайтах». Это нужно, чтобы делать небольшой снимок каждой вкладки для превью и показывать переключатель поверх страницы. Tabatha не читает и не меняет ваши страницы, и ничего не покидает ваш компьютер.

КАК ЭТО РАБОТАЕТ
• Нажмите Alt+Q, и Tabatha останется открытой. Ничего не нужно удерживать: стрелки, поиск с клавиатуры или мышь. Enter открывает вкладку, Esc или клик мимо закрывает Tabatha.
• Привыкли к Alt+Tab? Удерживайте Alt и нажимайте Q, чтобы листать вкладки в порядке недавнего использования, затем отпустите.
• Alt+Shift+Q — в обратную сторону.

ЧТО ВЫ ПОЛУЧАЕТЕ
• Живые превью: скриншот каждой вкладки, а не только заголовок.
• Поиск: начните печатать, чтобы отфильтровать открытые вкладки и закрытые за последние 7 дней — по названию или адресу.
• Сразу несколько: найдите вкладки и закройте, скопируйте ссылки (обычным текстом или в Markdown), добавьте в закладки, сгруппируйте, перенесите в новое окно, усыпите, закрепите или выключите звук у всего найденного. Или отметьте нужные (Ctrl+клик, Shift+клик для диапазона).
• Дубликаты: один клик закрывает страницы, открытые дважды, оставляя по одной.
• Сортировка: по недавнему использованию (как Alt+Tab), новые, старые, А–Я или по сайтам — каждый сайт в своём разделе. Любой раздел сворачивается одним кликом.
• Избранное: отметьте страницу звёздочкой, чтобы найти её через фильтр «Избранное», даже после закрытия.
• Все окна: вкладки из всех окон Chrome на одном экране. Alt+W (или клик по окну в списке слева) оставляет одно окно.
• Недавно закрытые: возвращайте вкладки и окна, закрытые за последние часы, с превью. Поиск охватывает 7 дней — больше, чем собственный список Chrome. «Показать ещё» уходит дальше в прошлое.
• Боковая панель: сохранённые группы вкладок и закладки Chrome рядом с вкладками. Перетащите вкладку в папку закладок, переименуйте или переместите закладку, откройте её и уберите из закладок.
• Назад в мгновение: дважды быстро нажмите Alt+Q — и вы сразу на вкладке, где были до этого.
• Поиск в интернете: ничего не нашлось? Enter ищет через вашу поисковую систему Chrome, а адрес откроется сразу.
• Вернуть окна: если Chrome запустился без ваших окон, Tabatha предложит вернуть их — вкладка в вкладку, спящими, чтобы ничего не загружалось разом. Выберите нужные окна и вкладки (два окна бесплатно). Два последних закрытых окна — в списке слева.
• Фильтры: один клик показывает вкладки, которыми вы не пользовались неделю, чтобы закрыть их или усыпить. Закреплённые вкладки идут первыми.
• Ваши цифры: значок графика на панели показывает, сколько вкладок и окон открыто.
• Группы вкладок (по желанию): группы Chrome становятся разделами с их названиями и цветами. Закройте группу или всё окно — Tabatha сохранит её в боковой панели, пока вы её не удалите; один клик вернёт настоящую группу. Включается в панели инструментов: Chrome попросит одно дополнительное разрешение.
• Превью: Chrome разрешает расширениям снимать только видимую вкладку, поэтому у непросмотренной вкладки превью ещё нет. Снимите его с карточки или нажмите «Снять» на панели — Tabatha за несколько секунд пролистает остальные и вернёт вас обратно.
• Быстрая уборка: Delete (Cmd+Backspace на Mac) или клик средней кнопкой закрывает вкладки прямо из переключателя.
• Спящие вкладки: вкладки, которые Chrome выгрузил, помечены «Спит», их последнее превью приглушено.
• Число открытых вкладок на значке Tabatha.
• На русском, английском и испанском — по языку браузера.
• Короткий тур при первом запуске и кнопка «Как это работает», когда захотите повторить.
• Помощь: руководство, ответы и форма обратной связи на https://viewtabatha.com (ссылки внизу переключателя).
• Всё перечисленное бесплатно и останется бесплатным. Необязательный Tabatha Pro (разовая покупка на сайте) добавляет долгую память (закрытые вкладки и окна за 90 дней, прошлые сеансы и, по желанию, историю Chrome в поиске), больше фильтров, возврат всех ваших окон (а не двух) и ваши цифры: время на сайтах, вкладки, открытые сегодня и за неделю, забытые вкладки, дубликаты и шуточный индекс беспорядка. Всё считается на вашем компьютере.
• В углу есть небольшая кнопка «Угостить кофе», если захотите сказать спасибо.
• Работает везде: на страницах, где расширениям нельзя рисовать (новая вкладка, настройки Chrome, Web Store), Tabatha открывается в своём маленьком окне.

ГОРЯЧИЕ КЛАВИШИ
Alt+Q: открыть Tabatha / следующая вкладка
Alt+Shift+Q: предыдущая вкладка
Alt+W: сменить фильтр окна
Alt+S: в избранное
Alt+P: снять превью выбранной вкладки
Enter: открыть выбранную вкладку
Стрелки: перемещать выбор
Delete (Mac: Cmd+Backspace): закрыть выбранную вкладку
Ctrl+клик (Mac: Cmd+клик): выбрать вкладки; Shift+клик — диапазон
Esc: очистить поиск или выбор, или закрыть Tabatha
Ctrl+F: перейти к поиску

На Mac клавиша Alt — это Option. Сочетание можно изменить на странице chrome://extensions/shortcuts.

ПРИВАТНОСТЬ
• Превью никогда не покидают ваш компьютер. Они хранятся на нём, чтобы пережить перезапуск: пока вкладка открыта и 7 дней после закрытия. Никуда не загружаются.
• Названия и адреса закрытых вкладок хранятся на компьютере 7 дней (никуда не загружаются), чтобы вы могли их найти.
• Сохранённые группы и избранное тоже остаются на компьютере, пока вы их не удалите.
• Открытые окна записываются на вашем компьютере (никуда не загружаются), чтобы Tabatha могла предложить их после перезапуска. Простой счёт открытых и закрытых вкладок и времени на сайтах хранится там же за последние 8 недель.
• Закладки (по желанию) остаются в Chrome: Tabatha показывает и меняет их по вашей просьбе и не хранит копий.
• История Chrome (по желанию, Pro): ищется, только если вы включите это в настройках. Tabatha не хранит копию и ничего в ней не меняет.
• Старые превью и записи удаляются автоматически, а при удалении Tabatha удаляется всё.
• Без аккаунта (для Pro он нужен на сайте), без аналитики, слежки и рекламы. Расширению запрещено делать какие-либо сетевые запросы. Его кнопки (Помощь, Отзыв, Pro, кофе) просто открывают страницу в новой вкладке, и ничего не отправляется, пока вы сами этого не решите.
• Tabatha не работает в окнах инкогнито.

ЗАЧЕМ ДОСТУП КО ВСЕМ САЙТАМ
Chrome позволяет сделать скриншот вкладки и показать переключатель поверх страницы, только если у расширения есть доступ к этому сайту. Tabatha использует этот доступ только для превью и для показа переключателя. Она никогда не читает и не меняет содержимое страницы.

ВОПРОСЫ
- Отправляет ли Tabatha мои вкладки или скриншоты? Нет. Всё остаётся на компьютере, а сетевые запросы расширению запрещены.
- Почему у вкладки нет превью? Chrome разрешает снимать только видимую вкладку, поэтому превью появляется, когда вы впервые на неё посмотрите. Снимите его с карточки или нажмите «Снять» на панели. Если превью не появляется ни у одной вкладки, проверьте chrome://extensions > Tabatha > «Доступ к сайтам» — «На всех сайтах»; Tabatha подскажет, если это не так.
- Почему группы вкладок и закладки — отдельные разрешения? Они необязательны, Tabatha полностью работает и без них. Chrome спросит только тогда, когда вы их включите.
- Есть ли платная версия? Tabatha бесплатна, и всё, что она умеет сейчас, останется бесплатным. Необязательный Pro (разовая покупка) добавляет долгую память, больше фильтров и ваши цифры; всё хранится на вашем компьютере. Кнопка Pro в углу расскажет подробнее.
- Как изменить Alt+Q? Откройте chrome://extensions/shortcuts.
- Работает ли на Mac? Да. Alt — это Option.

Открытый исходный код: https://github.com/Vajrayu/tabatha
```

## Appendix C: Description (Spanish)
```
¿Demasiadas pestañas? Tabatha es un cambiador visual de pestañas para Chrome. Pulsa Alt+Q para ver vistas previas en vivo de todas tus pestañas abiertas, buscar en todas tus ventanas y recuperar las pestañas que acabas de cerrar. Es Alt+Tab para las pestañas del navegador, y un gestor de pestañas sencillo que nunca envía tus pestañas a ningún sitio.

Las vistas previas aparecen a medida que visitas tus pestañas, o captúralas todas con un clic.

Chrome dirá que Tabatha puede «leer y cambiar todos tus datos en todos los sitios web». Lo necesita para hacer una pequeña captura de cada pestaña para su vista previa y para mostrar el cambiador encima de la página. No lee ni cambia tus páginas, y nada sale de tu ordenador.

CÓMO FUNCIONA
• Pulsa Alt+Q y Tabatha se queda abierta. No hace falta mantener nada pulsado: usa las flechas, escribe para buscar o haz clic. Intro abre una pestaña; Esc o un clic fuera cierra Tabatha.
• ¿Prefieres el estilo Alt+Tab? Mantén Alt y pulsa Q otra vez para recorrer tus pestañas, las más recientes primero, y suelta para saltar.
• Alt+Mayús+Q va hacia atrás.

QUÉ OBTIENES
• Vistas previas en vivo: una captura de cada pestaña, no solo su título.
• Búsqueda: empieza a escribir para filtrar pestañas abiertas y las cerradas en los últimos 7 días, por título o dirección.
• Varias a la vez: busca y luego cierra, copia los enlaces (en texto o en Markdown), guarda en marcadores, agrupa, mueve a una ventana nueva, duerme, fija o silencia todo lo que encontró. O marca las que quieras (Ctrl+clic, Mayús+clic para un rango).
• Duplicadas: un clic cierra las páginas que tienes abiertas dos veces y deja una de cada.
• Ordena a tu manera: por uso reciente (como Alt+Tab), más nuevas, más antiguas, A–Z o por sitio, cada sitio en su sección. Contrae cualquier sección con un clic.
• Destacadas: destaca una página para encontrarla con el filtro Destacadas, incluso después de cerrarla.
• Todas tus ventanas: pestañas de todas las ventanas de Chrome en una sola vista. Alt+W (o un clic en una ventana) deja solo una.
• Cerradas recientemente: recupera pestañas y ventanas cerradas en las últimas horas, con su vista previa. La búsqueda llega a 7 días, más que la lista de Chrome. «Mostrar más» llega más atrás.
• Panel lateral: grupos guardados y tus marcadores de Chrome, junto a tus pestañas. Arrastra una pestaña a una carpeta, cambia el nombre o mueve marcadores, o abre uno y quítalo de tus marcadores.
• De vuelta en un parpadeo: pulsa Alt+Q dos veces, rápido, y vuelves a la pestaña donde estabas.
• Busca en la web: ¿nada coincide? Enter busca con tu buscador de Chrome, y una dirección se abre directamente.
• Recupera tus ventanas: si Chrome arranca sin las ventanas que tenías, Tabatha ofrece traerlas de vuelta, pestaña por pestaña y dormidas para que nada cargue a la vez. Elige las ventanas y pestañas que quieras (dos ventanas gratis). Tus dos últimas ventanas cerradas aparecen a la izquierda.
• Filtros: un clic muestra las pestañas que no usas desde hace una semana, listas para cerrar o dormir. Las fijadas van primero.
• Tus números: el icono de gráfico de la barra muestra cuántas pestañas y ventanas tienes abiertas.
• Grupos de pestañas (opcional): tus grupos de Chrome aparecen como secciones, con su nombre y color. Cierra un grupo, o su ventana entera, y Tabatha lo guarda en el panel lateral hasta que lo quites; un clic lo recupera como grupo real. Se activa desde la barra de herramientas: Chrome pedirá un permiso más.
• Vistas previas: Chrome solo deja a las extensiones capturar la pestaña visible, así que una pestaña que no has mirado aún no tiene vista previa. Captúrala desde su tarjeta, o pulsa «Capturar» en la barra para recorrer el resto en unos segundos y volver a donde estabas.
• Ordena rápido: Supr (Cmd+Retroceso en Mac) o clic central cierra pestañas desde el cambiador.
• Pestañas dormidas: las que Chrome descarga aparecen como Dormida, con su última vista previa atenuada.
• El número de pestañas abiertas en el icono de Tabatha.
• En español, inglés y ruso, según el idioma de tu navegador.
• Un recorrido breve la primera vez y un botón «Cómo funciona» cuando quieras repetirlo.
• Ayuda cuando la necesites: el manual, respuestas y un formulario de comentarios en https://viewtabatha.com (enlaces al pie del cambiador).
• Gratis todo lo anterior, y lo gratis seguirá siendo gratis. Un Tabatha Pro opcional (pago único, en el sitio web) añade más memoria (pestañas y ventanas cerradas durante 90 días, sesiones anteriores y, si quieres, tu historial de Chrome en la búsqueda), más filtros, recuperar todas tus ventanas (no solo dos), y tus números: tiempo por sitio, pestañas abiertas hoy y esta semana, pestañas olvidadas, duplicadas y un índice de desorden en broma, todo contado en tu ordenador.
• Un pequeño botón «Invítame a un café» en la esquina si quieres dar las gracias.
• Funciona en todas partes: en las páginas donde las extensiones no pueden dibujar (Nueva pestaña, ajustes de Chrome, Web Store) Tabatha se abre en su propia ventana pequeña.

ATAJOS DE TECLADO
Alt+Q: abrir Tabatha / pestaña siguiente
Alt+Mayús+Q: pestaña anterior
Alt+W: cambiar el filtro de ventana
Alt+S: destacar la pestaña seleccionada
Alt+P: capturar la vista previa de la pestaña seleccionada
Intro: abrir la pestaña seleccionada
Flechas: mover la selección
Supr (Mac: Cmd+Retroceso): cerrar la pestaña seleccionada
Ctrl+clic (Mac: Cmd+clic): seleccionar pestañas; Mayús+clic, un rango
Esc: borrar la búsqueda o la selección, o cerrar Tabatha
Ctrl+F: ir a la búsqueda

En Mac, Alt es la tecla Opción. Puedes cambiar el atajo en chrome://extensions/shortcuts.

PRIVADA POR DISEÑO
• Las vistas previas nunca salen de tu ordenador. Se guardan en él para que sigan ahí tras reiniciar: mientras la pestaña está abierta y 7 días después de cerrarla. Nunca se suben a ningún sitio.
• Los títulos y direcciones de las pestañas cerradas se guardan en tu ordenador 7 días (nunca se suben) para que puedas encontrarlas.
• Las ventanas que tienes abiertas se anotan en tu ordenador (nunca se suben) para que Tabatha pueda ofrecértelas tras un reinicio. Un simple recuento de pestañas abiertas y cerradas y del tiempo por sitio se guarda también ahí, durante las últimas 8 semanas.
• Los grupos guardados y las páginas destacadas también se quedan en tu ordenador hasta que los quites.
• Los marcadores (opcional) se quedan en Chrome: Tabatha los muestra y cambia cuando se lo pides, y no guarda copia.
• El historial de Chrome (opcional, Pro): solo se busca si lo activas en Ajustes. Tabatha no guarda copia y nunca lo cambia.
• Las vistas previas y entradas antiguas se borran solas, y al desinstalar Tabatha se elimina todo.
• Sin cuenta (Pro usa una en el sitio web), sin analítica, sin rastreo, sin anuncios. La extensión tiene prohibido hacer cualquier petición de red. Sus botones (Ayuda, Comentarios, Pro, el café) solo abren una página en una pestaña nueva al pulsarlos, y no se envía nada salvo lo que tú decidas enviar allí.
• Tabatha no funciona en ventanas de incógnito.

POR QUÉ PIDE ACCESO A TODOS LOS SITIOS
Chrome solo deja capturar una pestaña, y mostrar el cambiador encima de una página, si la extensión tiene acceso a ese sitio. Tabatha usa ese acceso solo para la vista previa y para dibujar el cambiador. Nunca lee ni cambia el contenido de la página.

PREGUNTAS
- ¿Tabatha envía mis pestañas o capturas a algún sitio? No. Todo se queda en tu ordenador, y la extensión no puede hacer peticiones de red.
- ¿Por qué una pestaña no tiene vista previa? Chrome solo deja capturar la pestaña visible, así que la vista previa aparece la primera vez que la miras. Captúrala desde su tarjeta o usa «Capturar» en la barra. Si ninguna pestaña la consigue, comprueba en chrome://extensions > Tabatha que «Acceso a sitios» está en «En todos los sitios»; Tabatha te avisa si no.
- ¿Por qué los grupos y los marcadores son permisos aparte? Son opcionales: Tabatha funciona del todo sin ellos. Chrome solo pregunta cuando los activas.
- ¿Hay una versión de pago? Tabatha es gratis, y todo lo que hace hoy seguirá siendo gratis. Un Pro opcional (pago único) añade más memoria, más filtros y tus números, todo guardado en tu ordenador; el botón Pro de la esquina te cuenta más.
- ¿Cómo cambio el atajo Alt+Q? Abre chrome://extensions/shortcuts.
- ¿Funciona en Mac? Sí. Alt es la tecla Opción.

Código abierto: https://github.com/Vajrayu/tabatha
```
