# Louvre

![splash image](promo.jpg)
Offline photo/video viewer with the ability to shuffle.

## Features

- Desktop app for Windows (macOS and Linux supported by Tauri), completely offline, no ads, free
- Shuffle!
- Parse nested folders, and show images inside each folder
- Pageless scrolling
- Supports: jpg, png, mp4, gif, and more
- Open any file in its default app, or show it in Explorer
- Move, rename, and delete files and folders (deletes go to the Recycle Bin)
- Folder depth: see every item in one grid, or group subfolders 1, 2 or 3 levels deep
- Migrate and organize folders

## Feature showcase

### Display all images in nested folders

![photoview](README/photoView.gif)

### Preview folder images

![folderview](README/folderview.gif)

### Shuffle images shuffle folders

![shuffle](README/shuffle.gif)

### Pageless / infinite scrolling or paged

![pageless](README/pageless.gif)

### Video playback support

![video](README/video.gif)

### Image preview

![imageview](README/imageview.gif)

#### And much more

## Development

Louvre is an Angular UI running inside a [Tauri](https://tauri.app) desktop shell with a small Rust backend.

- Prerequisites: Node.js, [Rust](https://rustup.rs) and, on Windows, the MSVC build tools (WebView2 ships with Windows 11)
- `npm install`
- `npm run desktop` starts the app in dev mode with hot reload
- `npm run desktop:build` builds the portable `release/Louvre.exe` (no installer; it only needs WebView2, which ships with Windows 11)
- `npm test` runs the frontend unit tests (Node's built-in test runner, Node 24 or newer)
- `cd src-tauri && cargo test` runs the backend tests
- `npm run format:check` checks formatting; `npm run format` fixes it

The backend lives in `src-tauri/`. It can only touch folders you picked in the native folder dialog.

## Testing with sample data

Never test against your real photos. Instead:

```bash
npm run desktop:test
```

This generates `sample-media/` (photos, nested folders, unicode names, and videos that each play a different tone) with ffmpeg, builds a debug exe with the frontend embedded (same CSP as the installed app), and launches it:

- The folder button opens `sample-media/` directly instead of showing the picker (debug builds only).
- It uses its own WebView2 profile in `.test-profile/`, so your recent folders and caches are untouched. Pass `-- --keep` to reuse it, `-- --no-build` to skip rebuilding.
- Remote debugging is on port 9222. `node scripts/cdp.mjs eval "<js>"` runs JS in the page and `node scripts/cdp.mjs shot out.png` takes a screenshot.

Regenerate the samples with `npm run sample-media -- --force`.
