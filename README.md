# Stillnote

An offline-first notes and checklists app built with Vue 3, Vite, and TypeScript. Use it at [stillnote.baniamin.com](https://stillnote.baniamin.com/).

## Use

Create notes, search across titles, text, and checklists, and organize them in folders or pin them. Press **Ctrl/Command + K** to search or **Ctrl/Command + Shift + N** to start a note.

Use **Switch to light mode** or **Switch to dark mode** in the sidebar. Stillnote remembers the selected theme in that browser.

Sign in on each device with the same username and password to sync your library. The same account also signs you in to [Stillpage](https://stillpage.baniamin.com/), and Stillpage accounts work here; the two apps share the account tables in one D1 database but keep separate sessions, so you sign in to each app once. Each account has its own library. A signed-in device can keep editing its cached library offline and sync automatically when it reconnects. If two devices change the same note before syncing, Stillnote saves a conflict copy with the other text. Open the copy and choose **Compare with original** to pick lines from either version, preview the result and save it. Saving updates the original and moves the copy to Trash. The sync badge shows when changes have reached the server.

Existing notes stay in the browser's local library. After signing in, choose **Import local notes** to copy them to your account. If the notes were entered at another hostname or in another browser profile, download a JSON backup there and restore it from the signed-in workspace. Sign-in is optional for a local-only library. With username and password only, there is no email-based password reset.

**Export** downloads one note as Markdown or plain text, or opens the browser's print dialog to save a PDF. **Export all notes** offers a combined PDF, Markdown or text file for active notes. **Backup & restore** exports a JSON file with all notes, checklists, folders and Trash. Imports merge missing items and keep the more recently edited version of a matching note.

## Develop

Use Node.js 22.12 or newer. Run `npm ci`, then `npm test` and `npm run build`.

For the complete local app, apply the migrations with `npx wrangler d1 migrations apply stillnote-db --local`, then run `npx wrangler dev` to serve the built app, API and test database together. Rebuild after UI changes. `npm run dev` provides Vite UI development for the local-only workspace.

To test offline editing, visit the built app online, wait for offline mode to become available, and then simulate an offline reload. To test sync, sign in to the same account from two browser profiles.

## Deploy

Cloudflare Workers Builds is connected to `MasterBen00/stillnote`. Pushes to `main` build from the repository root with `npm run build` and deploy with `npx wrangler deploy`. Other branches use Cloudflare Preview builds. Apply new D1 migrations before a deployment with `npx wrangler d1 migrations apply stillnote-db --remote`.

Cloudflare serves the Vue assets and the account APIs on one Worker. D1 stores accounts and sessions, and stores each synced note and folder separately. Devices exchange changes in batches, so the old 1.8 MB limit on the entire library no longer applies. An individual record above the per-note sync limit stays on the device and can still be exported. A storage-free Durable Object handles password hashing, and IndexedDB holds the local library and account replicas on each browser.

## Licence

The code is open source under the [MIT licence](LICENSE).
