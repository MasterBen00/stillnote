# Stillnote

A standalone, offline-first notes and checklists app built with Vue 3, Vite, and TypeScript. Notes and folders are stored in IndexedDB. Cloudflare serves the built files as static assets.

## Develop

Use Node.js 22.12 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for search, export, and restore checks.

To test the service worker, run `npm run build` and `npm run preview`. Visit the preview once online and wait for the offline-ready notice before simulating an offline reload.

## Deploy to Cloudflare

Run `npx wrangler login` if needed, then `npm run deploy`. Wrangler publishes the contents of `dist/` under the `stillnote` Worker name and configures [stillnote.baniamin.com](https://stillnote.baniamin.com/) as its custom domain. The configuration is assets-only.

Cloudflare Workers Builds is connected to `MasterBen00/stillnote`. Pushes to `main` build from the repository root with `npm run build` and deploy with `npx wrangler deploy`. Other branches use Cloudflare Preview builds.

## Use

**New note** opens a blank editor and focuses the title. Search covers titles, note text, and checklist items across folders. Press **Ctrl/Command + K** to focus search or **Ctrl/Command + Shift + N** to create a note. Move a note from its folder menu, or export that note as Markdown from its actions menu. Trashed notes can be restored from Trash.

**Backup & restore** downloads a versioned JSON file containing all notes, checklists, folders, and Trash. Import merges missing items and uses the more recently edited version when the same note appears twice. Keep backups somewhere you control. Browser data is specific to the browser profile and site address, and clearing site data also clears the library.
