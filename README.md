# Danbooru Personal Favorite Pages

**Personal Favorite Pages** is a userscript that keeps your own list of [Danbooru](https://danbooru.donmai.us/) **pages** — searches, wiki pages, forum topics, reports, users, posts, anything you open again and again — with a title, a memo and an order of your choosing.

> Danbooru's favorites hold posts, and saved searches hold tag searches. This holds the rest: `/post_versions?search[updater_name]=…`, a forum thread you follow, `/reports/posts?…`, the wiki page you keep checking, an API address.

---

## Install

1. Install a userscript manager: **[Tampermonkey](https://www.tampermonkey.net/)** (recommended) or **[Violentmonkey](https://violentmonkey.github.io/)**.
2. **[Click here to install the script](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/raw/refs/heads/build/PersonalFavoritePages.user.js)**.
3. Confirm the installation in your manager when prompted.
4. Open any Danbooru page while logged in. A bookmark and a list button are in the navbar (on a phone, in Danbooru's menu `☰`).

The script uses your existing Danbooru login; each account has a list of its own.

**Permissions**: the list itself needs only `unsafeWindow`, the page's own window, so its checks with Danbooru (status, new items, unread topics) go as you, logged in, as the page's own requests do (since v2.6.4; without it Firefox sends them as a visitor who is not logged in). **Sync through GitHub**, off until you turn it on, needs the manager's requests to `github.com`, `api.github.com` and `gist.githubusercontent.com` and its own storage (`GM_xmlhttpRequest`, `GM_getValue`, `GM_setValue`, `GM_deleteValue`), for the sign-in and the token. Your manager may show these when it installs or updates the script, or ask the first time sync reaches GitHub.

> **Official source.** The install link above — the `build` branch of this repository — is the only official copy. A script with the same name hosted anywhere else is not published by this project; it runs with your Danbooru session, so don't install it. The `testbuild` branch carries work-in-progress builds that are published automatically before review; use it only if you are testing a change on purpose.

---

## Quick Start — save a page and find it again

1. Open a page you come back to: a search, a wiki page, a forum topic.
2. Press the **bookmark** in the navbar, or `Shift+B`. The save dialog opens with a title suggested.
3. Type a **memo** if you want one (why you saved it, tags to paste), pick a **folder** or leave it, and press **Save**. The bookmark is now filled.
4. On any other page, press `Shift+L` (or the **list button**). The quick panel opens: type a few letters, pick the page with `↑` `↓`, and press `Enter`.
5. Open **Favorite Pages** in the navbar for the full list at `/favorite_pages`: pin pages, drag them into order, put them in folders, and switch between a table and cards.

To save without the dialog, double-click the bookmark (on a phone, hold it for a second). The [wiki](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki) covers each piece in detail.

---

## What it does

- **Save the page you are on** from the navbar or with `Shift+B`, or without any dialog by double-clicking the button (holding it on a phone). A forum post's or comment's `…` menu saves that message with its words as the memo.
- **Find it again** in a quick panel (`Shift+L`) that filters as you type, or on the full list page at `/favorite_pages`.
- **Arrange it your way**: pin pages to the top, drag them into order, add memos.
- **Folders**: put pages in folders, one level deep, and drag them in and out.
- **Table or cards**: see the list as a table, as cards, or as small cards eight to a line, each kind of page in a colour of its own.
- **See why you saved it**: a saved page shows its memo at the top when you open it.
- **Memos while tagging**: tags with a memo get a flag above the related tags when you upload or edit a post.
- **See what changed**: deleted posts, locked topics, BURs decided, tags deprecated or aliased — the list marks them once a day.
- **See what is new**: watch a search, a list or a tag's posts, and **NEW** shows when items came in since you last looked; saved forum topics show **NEW** while you have not read them.
- **Take it with you**: export to a file or the clipboard, import on another device or from another user.
- **Sync** (if you want it): keep the list the same on your devices through two secret Gists in your own GitHub account, the list encrypted.
- **Per account**: each Danbooru account you log in with has a list of its own.

---

## Documentation

The user manual lives in the [wiki](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki):

| Page | What's in it |
|---|---|
| [Saving Pages](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Saving-Pages) | The bookmark button, quick save, a message's `…` menu, **New page**, the save dialog, latest pages and dates, pages that cannot be saved. |
| [The List Page](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/The-List-Page) | Filtering and sorting, pins, custom order, removing and **Undo**, ticking several pages, table / cards / small cards, type colours, **Help & Settings**. |
| [Folders](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Folders) | Making folders, moving pages in and out, ticking folders, folders in the quick panel, backups and sync. |
| [The Quick Panel](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/The-Quick-Panel) | `Shift+L` over any page: filter, pick, open, folders, the **New** group. |
| [Memos](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Memos) | The memo band on a saved page, memos while tagging, the memo box on small cards. |
| [Changes and New Items](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Changes-and-New-Items) | Labels for pages that changed on Danbooru, aliased wiki pages, watching pages for new items, unread forum topics, what is asked of Danbooru. |
| [Export, Import and Backups](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Export-Import-and-Backups) | Backup and Share files, importing your own and others', where the list is kept, keeping it safe. |
| [Sync through GitHub](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Sync-through-GitHub) | Turning it on, more devices, what it sends, turning it off, questions. |
| [Phones and Keyboard](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Phones-and-Keyboard) | The phone layout, the drawer, keyboard shortcuts. |
| [Troubleshooting and FAQ](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Troubleshooting-and-FAQ) | What each message means and what to do about it; common questions. |
| [Installing and Updating](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Installing-and-Updating) | Requirements, updates, the `build` and `testbuild` channels, moving from the old repository, uninstalling. |

A short guide is also inside the script: **Help & Settings** on the list page.

---

## Storage & Privacy

- **Where the list is kept**: in the browser's own storage (IndexedDB) on `danbooru.donmai.us`, separately for each Danbooru account. Up to **10,000** pages and **1,000** folders per account.
- **Nothing leaves the browser** except small requests to Danbooru itself: the daily checks of what saved pages point at, the checks of watched pages and saved forum topics while the list page or the quick panel is open, artist names and tag categories for the memo flags, and a forum topic's post count to open it at its latest page. What they find stays on the device. The wiki lists them under [What is asked of Danbooru](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Changes-and-New-Items#what-is-asked-of-danbooru).
- **Sync is off until you turn it on.** Then the list goes, encrypted (AES-GCM, 256-bit), to two secret Gists in your own GitHub account, and nowhere else. The sync token and key stay in your userscript manager's storage, never in the list or an export. See [Sync through GitHub](https://github.com/AkaringoP/Danbooru-Personal-Favorite-Pages/wiki/Sync-through-GitHub).
- **Removed pages** are kept as removal records for 30 days (a year while sync is on), so that a Backup or a sync carries the removal to your other devices. A removal record keeps the address but neither the title nor the memo.
- **Backups**: browsers may clear a site's data when disk space runs low. **Export → Protect** asks the browser to keep the list, and **Export → Backup** keeps a copy of your own.
- **Imported files are treated as untrusted**: checked for size before being read, every address put through the same checks as a page you save yourself, and everything shown as plain text. Only your own account's Backup can change what you saved; any other file only adds pages.
- No analytics, and no site other than Danbooru and (with sync on) GitHub is ever contacted.

---

## Compatibility

- Tested with Tampermonkey on Chrome (Windows) and a userscript manager on Firefox for Android.
- Runs on `danbooru.donmai.us` only; other Danbooru sites have separate storage.
- Until v2.4.0 the script lived in [AkaringoP/JavaScripts](https://github.com/AkaringoP/JavaScripts). An install from there moves here by itself on its next update (v2.4.1); nothing to do, and the list stays as it is.
- Once v2.5.0 or later has run in a browser, an older version can no longer open the list there. Update every synced device: v2.4.x stops syncing once a newer version has written the list.

---

## Changelog

Major and minor versions; every release, fixes included, is in [CHANGELOG.md](CHANGELOG.md).

- **v2.9.0** (2026-12-20) — The memo flags while tagging can be small squares with the tag's first two letters: press the bookmark before them, or tick **Small memo flags** in Settings. In the post's Edit tags window they then push the tag box down by half as much.
- **v2.8.0** (2026-12-19) — The words "Favorite Pages" in Danbooru's menu can be hidden in Settings; the bookmark and list buttons stay.
- **v2.7.0** (2026-12-16) — On a phone, a double tap on the Danbooru logo opens the quick panel.
- **v2.6.0** (2026-12-06) — Cards: the list page shows the list as a table, as cards or as small cards eight to a line, and remembers your pick; cards drag in custom order and onto folders. Each kind of page has a colour of its own, in the list, the quick panel and the save dialog. On small cards a memo opens in a small box with Edit and Remove.
- **v2.5.0** (2026-12-05) — Folders: put pages in folders from the save dialog, **Move to folder…** or by dragging; open them on the list page and in the quick panel; tick folders to remove or export their pages. Backup and sync carry them; update every synced device, as v2.4.x stops syncing once v2.5.0 has written the list. **New page** and **New folder** on the list page. The memo band gets **Copy** and a `▾` when there is more. Export warns when a list is too large to import again. Once v2.5.0 has run, a browser cannot go back to an older version.
- **v2.4.0** (2026-12-04) — Sync through GitHub: turn it on in Settings and the list stays the same on your devices, through two secret Gists in your own GitHub account, the list encrypted. The manager may ask about the new permissions on update. **Undo** after removing pages; **Don't ask again** on the remove question; move a page one place up or down; view settings as chips; the Export choice **Sync / Backup** is now **Backup**, and Share files carry addresses and titles only (memos if you tick them).
- **v2.3.0** (2026-12-03) — New items: the bell watches a post search, a list or a tag's posts, and **NEW** marks the pages with items made since you last looked on this device (click it for only those). Saved forum topics show **NEW** while you have not read them. **New only** on the list page, a **New** group at the top of the quick panel, and a dot on the panel button.
- **v2.2.0** (2026-12-03) — Pages that changed on Danbooru: once a day the list page marks deleted, banned, locked and unavailable pages, BUR statuses, a topic's pending BURs, and deprecated, empty and aliased tags, in the list and the quick panel; **Stale only** lists them. Aliased wiki pages that are not an artist's now ask before moving (Replace, Keep or Remove); an artist's pages still follow on their own, merged artists included. The quick panel starts at the page you are on. Once v2.2.0 has run, a browser cannot go back to an older version.
- **v2.1.0** (2026-12-03) — Memos while tagging: tags with a memo get a flag above the related tags on the upload page and the post edit form; open it to read, copy or edit the memo. A per-page switch in the save dialog. The list page's Help becomes **Help & Settings**: a folding guide, and settings for the memo band, the memo flags, quick save, the latest page and date, and 20, 50 or 100 rows to a list page.
- **v2.0.0** (2026-12-02) — Rebuilt in TypeScript; everything works as before. The install address moved to the `build` branch (the link above); a 1.x install moves over by itself on an update. On phones: only the round box ticks every row, a row's `≡` handle drags after a short hold so a quick swipe scrolls the page, and the panel keeps the page you tapped highlighted while it opens.
- **v1.1.0** (2026-12-02) — A saved page shows its memo in a band at the top (click for the whole memo, Edit, Hide; off in Help).
- **v1.0.0** (2026-11-01) — Initial release: saving from the navbar, `Shift+B` or a message's `…` menu; the list page with pins, custom order and bulk removal; the quick panel (`Shift+L`) and phone drawer; Export / Import; latest forum pages and report dates; aliased wiki pages followed.

---

## Development

The script is written in TypeScript under `src/` and bundled into one `.user.js` by vite-plugin-monkey. One module per responsibility, in layers that import only downwards:

```
src/
├── config.ts, version.ts, debug.ts, styles.css   Layer 0: constants, APP_VERSION, all CSS
├── model/          Layer 1: pure rules (addresses, titles, order, folders, watches, statuses)
├── storage/        Layer 2: IndexedDB (pages, folders, settings, page states)
├── registry.ts     Layer 3: state the modules share
├── ui/             Layer 4: primitives (DOM, toast, confirm, icons, modal)
├── features/       Layer 5: the script's own windows (save dialog, list page, quick panel,
│                   export, import, help, checks, watches, tag memos, sync)
├── integrations/   Layer 6: what is added to Danbooru's own pages (navbar, hotkeys, memo band, …)
├── boot/           Layer 7: what runs at document-start
└── main.ts         Layer 8: the boot wire
test/               node:test + jsdom + fake-indexeddb, against the built bundle
```

The layer graph and the other source rules (no `innerHTML`, `fetch` in two modules only, the userscript manager's APIs under `features/sync/` only) are enforced by `test/architecture.test.mts`. [CLAUDE.md](./CLAUDE.md) holds the full set of invariants and design decisions.

### Local commands

```bash
npm install          # install dependencies
npm run typecheck    # strict tsc
npm run lint         # gts (eslint + prettier)
npm run fix          # gts fix (auto-format)
npm test             # builds the test and production bundles, then runs the suite
npm run build        # dist/PersonalFavoritePages.user.js
npm run build:dev    # dist/dev/: the "(dev)" variant
```

`dist/` is ignored on `main`; release artifacts live on the `build` branch.

### Branching strategy

- `main` — releases only, always deployable. No direct commits; it takes `develop` at release time.
- `develop` — what the next release will hold, and where pull requests go.
- `feature/*`, `hotfix/*` — working branches, from `develop` and back to it.
- `build` — just the bundled `PersonalFavoritePages.user.js` (the `@updateURL` / `@downloadURL` target). CI publishes it on every push to `main`.
- `testbuild` — the same, built from `develop` and working branches as "Danbooru Personal Favorite Pages (dev)", which installs beside the release.

### Testing

- **The suite** (`npm test`, Node 22 `node:test` + jsdom + fake-indexeddb) runs the built bundle and drives it through the DOM: storage, import and merge rules, the list page, the panel, the save dialog, the daily checks and watches (some replayed from answers recorded on Danbooru), and sync against a fake of GitHub's Gist API.
- **Layout and touch** are out of jsdom's reach: computed CSS is checked in headless Chrome, and drags, real touch and the phone drawer by hand.
- **Manual check.** Trying a change in a userscript manager on Danbooru, on a PC and a phone, is still the floor for UI work.

---

## License

MIT. See [LICENSE](LICENSE) for details.
