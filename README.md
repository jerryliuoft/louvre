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
- Detect faces and search for people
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
- `npm run desktop:build` builds an installer into `src-tauri/target/release/bundle/`
- `cd src-tauri && cargo test` runs the backend tests

The backend lives in `src-tauri/`. It can only touch folders you picked in the native folder dialog.
