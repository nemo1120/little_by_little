# little by little — Habit Tracker

A local-first habit tracker prototype with a soft botanical visual style.

## Run locally

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Use it on more than one device

The page can be hosted with GitHub Pages from the public repository. History is stored separately, as `little-by-little.json` in a private repository, so the habits are not part of the public site.

1. Create a private repository and add a README so the repository has a first commit.
2. Create a fine-grained personal access token. Choose only that private repository, and set Contents to Read and write.
3. Push this project to a public repository and enable GitHub Pages from the **GitHub Actions** source. The included workflow publishes the site.
4. Open the site, choose **Sync devices**, and paste the username, private repository name, and token. The token stays in that browser. Repeat on each device.

A save reads the latest file first, then commits your changes, so a phone and a laptop do not overwrite each other.

## What's included in this first build

- Responsive desktop sidebar and compact mobile layout
- Botanical cream / sage / pastel visual system
- Weekly dashboard and per-habit contribution cells
- Create and edit habits with four goal types
- Flexible activity labels and multiple activity entries
- Manual duration entry and start / pause / resume / finish timer
- Persistent timer sessions (survive reloads)
- Per-habit sick-day marking
- Habit list, basic history graph, and simple insights
- IndexedDB persistence through Dexie, synced to a private GitHub repository when you connect a token
- JSON export

## Notes and current prototype limitations

- The app seeds a small set of example habits on first launch. You can edit or archive them and create your own.
- This is an early working prototype, not the completed v1 specification. The scoring rules for weekly frequency and sick-day adjustments will need a dedicated refinement pass and automated tests before relying on long-term statistics.
- JSON import, historical goal versioning, full annual graph filters, PWA install/offline caching, and richer analytics are not implemented yet. History syncs through the private GitHub file when Sync devices is connected.
- The initial history graph is a 26-week overview.
- This browser keeps a copy in IndexedDB. With Sync devices connected, that copy is also committed to the private GitHub file. Export my data still downloads a backup.
# little_by_little
