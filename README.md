# Louvre

![splash image](promo.jpg)
Offline photo/video viewer with the ability to shuffle.

## Features

- Completely offline, no server needed
- No ads, no install (portable), and its free
- Shuffle!
- Parse nested folders, and show images inside each folder
- Pageless scrolling
- Show image on computer
- No unknown third party scripts, only first party Angular + PWA File System Access API
- Supports: jpg, png, mp4, gif, and more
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

## Installation instruction

You can access the hosted version of the app at [https://louvre-f710a.web.app](https://louvre-f710a.web.app).
It can also be installed as a web app using Chrome's app install feature. (Tested for Chrome).

## Desktop app (Tauri)

Louvre can also run as a native desktop app with a small Rust backend. It scans folders much faster,
streams photos and videos straight from disk, and can open any file in your default app or show it in
Explorer.

- Prerequisites: [Rust](https://rustup.rs) and, on Windows, the MSVC build tools (WebView2 ships with Windows 11)
- `npm run desktop` starts the app in dev mode with hot reload
- `npm run desktop:build` builds an installer into `src-tauri/target/release/bundle/`

The backend lives in `src-tauri/`. It can only touch folders you picked in the native folder dialog.

## Developers note

- npm run for list of commands
- npm make to build
