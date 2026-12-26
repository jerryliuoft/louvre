# Louvre code health audit — 2026-11-13

Scope: the whole repository (Angular 22 frontend, Rust/Tauri backend, scripts, config).
Every fix below was verified in the debug test app against `sample-media/`, never against real folders.

## Result

| Check                                  | Before                   | After                      |
| -------------------------------------- | ------------------------ | -------------------------- |
| Frontend build (`ng build`, strict TS) | passes                   | passes                     |
| Unused-code check (`noUnusedLocals`)   | passes, but not enforced | passes, enforced in config |
| Formatting (`npm run format:check`)    | **42 files flagged**     | clean                      |
| Frontend unit tests                    | **none**                 | 12 pass (`npm test`)       |
| Rust `cargo fmt` / `cargo clippy`      | clean                    | clean                      |
| Rust tests                             | 5 pass                   | 8 pass                     |
| `npm audit`                            | 0 vulnerabilities        | 0 vulnerabilities          |
| JS bundle (initial)                    | 955.7 kB                 | 928 kB                     |
| Global CSS                             | 30.1 kB                  | 23.2 kB                    |
| Portable exe                           | 11.2 MB                  | 6.1 MB                     |

## Bugs found and fixed

### High

0. **Moving a folder to another drive could leave a second copy of some files** (found after the
   first pass, from a real move). The move copied the whole folder, then deleted the source in one
   go. If any file could not be deleted (open in Louvre's own video player, or read-only), the
   delete stopped partway and everything not yet deleted existed twice. The move now goes file by
   file: copy, delete the original, and if the original can't be deleted the copy is removed
   again. Files in use stay in the source only and are named in the message. Read-only files are
   moved. A same-drive folder with an open file inside now moves everything else instead of
   failing outright. Covered by 3 new backend tests (8 in total).
1. **Delete confirmation never appeared.** Inside Tauri, `window.confirm` is replaced by an async
   function that needs a dialog permission the app doesn't grant. It showed nothing, threw a
   background error, and its return value always counted as "yes". Files and folders were sent to
   the Recycle Bin with no confirmation. Replaced with an in-app confirm dialog
   (`components/confirm-dialog`). Cancel now really cancels.
2. **Delete on drives without a Recycle Bin just failed.** Now, if the Recycle Bin refuses the item,
   the app explains why and offers "Delete permanently" (a second, explicit confirmation).
3. **A subfolder named like the opened folder was treated as the opened folder.** With `Photos`
   open, clicking `Photos/Photos` showed the root, "Open in Explorer" opened the wrong folder, and
   it could not be moved or deleted. The root is no longer identified by its name.
4. **A slow scan could overwrite the wrong folder.** Opening folder B while folder A was still
   scanning let A's file list replace B's view. Scan results are now dropped unless their folder
   is still the open one. The previous folder's files are also cleared immediately on open.
5. **The viewer stepped onto non-media files.** Next/previous and the filmstrip walked every file,
   so a `.txt` or `.zip` showed as a broken image. The viewer now steps through photos and videos
   only.

### Medium

6. **Deleting the folder you were viewing left an empty "Welcome" screen.** It now steps out to the
   parent, as moving already did.
7. **Paging could land past the end.** "No limit" page size plus the → key kept increasing the page
   number, and changing page size or deleting items could leave an empty page. The page number is
   now reset on page-size change and clamped whenever the list shrinks.
8. **Corrupt saved settings crashed startup.** Settings are now parsed defensively, with defaults
   for anything missing or malformed.
9. **Very large folders could crash grouping.** Folder grouping used `push(...files)`, which fails
   beyond roughly 100k files, and rebuilt each folder's array once per file (quadratic). Both fixed.
10. **Two viewer tooltips never showed** (`mat-tooltip` instead of `matTooltip`) on "Go to
    containing folder" and "Delete".
11. **"Other files" tiles were laid out sideways.** They used CSS classes that don't exist; the
    icon and file name now stack as intended.
12. **Old folder caches were never removed.** A folder that falls off the 10 recent folders now has
    its cached file list deleted.

### Performance

13. The viewer searched the full file list three or more times on every render. It is now computed
    once per change.
14. Two Material themes were loaded (the first fully overridden by the second). Removed the unused
    one: 7 kB less CSS, identical look.

## New behaviour you asked for during the audit

- **Viewer stays open after delete or move** and shows the next item (previous one if it was the
  last). Verified with repeated deletes in a row.
- **A grid video opens in the viewer at its current playhead** instead of restarting. Moving to
  another item starts that one from the beginning.
- Arrow keys are ignored by the viewer while a confirmation dialog is open on top of it.

## Security hardening

- Production Content Security Policy tightened: dropped `wasm-unsafe-eval` (only face recognition
  needed it), `blob:`/`data:` network access, and the dev-server websocket. Added `object-src
'none'`, `base-uri 'self'`, `form-action 'none'`. The websocket stays allowed in dev only
  (`devCsp`).
- No change needed in the backend path checks: every command validates against approved roots.

## Cleanup

- One source of truth for file types (`models/file.model.ts`); the video list was copied in four
  places, three of them typed `any`.
- Pure path logic moved to `utils/paths.ts` and covered by tests.
- Removed dead code: unused methods, imports, styles, a duplicate file-list signal, an Escape
  handler that could never fire, and the `'undefined'` string used as a placeholder folder name.
- `files.service.ts`: 634 → 514 lines (with the new confirm and fallback logic), same public behaviour.
- Fixed typos in identifiers (`randomizeDirecotires`, `mainIamge`, `$hghlight-color-alt`).
- Accessibility: correct `aria-label`s in the viewer, `alt` text on images.
- `.gitattributes` forces LF line endings. This is what made Prettier flag 42 files and made
  formatting runs show ~30 files as modified.
- Rust: release profile with LTO, one codegen unit, `panic = "abort"` and symbol stripping; removed
  the mobile-only library types.

## Not changed (for you to decide)

| Item                                                                                                   | Why it was left                                                    |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Start Menu "Louvre" shortcut opens the **old Chrome web app**, not this desktop app                    | It's outside the repo. This may be the build you were testing.     |
| Old 2024 install leftovers in `%LOCALAPPDATA%\louvre`                                                  | Outside the repo.                                                  |
| Branches `feat/tauri-desktop` (same commit as `main`) and `master` (initial commit only)               | Deleting branches is your call.                                    |
| `main` is ahead of `origin/main`; nothing pushed                                                       | You said not to push yet.                                          |
| No CI workflow                                                                                         | Would run on GitHub once pushed; easy to add when you want it.     |
| No ESLint                                                                                              | Strict TypeScript and unused-code checks cover most of it for now. |
| `cargo audit` not installed, so Rust dependencies weren't scanned for advisories                       | Needs a tool install on your machine.                              |
| Patch updates available (Angular 22.2.6, Material 22.2.7, Prettier 3.10); TypeScript 7 is a major bump | Low value now; TypeScript 7 needs Angular support first.           |
| Approved folders are remembered forever (list only grows)                                              | Works as designed; a "forget folder" action would be a feature.    |
| Empty folders show the "Welcome to Louvre" screen                                                      | Cosmetic; changing it is a design choice.                          |
| Grid videos are drawn in a square box before they load                                                 | Existing look; not clearly a bug.                                  |
| README GIFs make up most of the repository size                                                        | They're your showcase.                                             |

## Not verified

- The native folder picker (the test app bypasses it by design).
- The "Delete permanently" fallback on a real drive without a Recycle Bin (no such drive here; the
  code path is the same backend call with `permanent = true`).
- Behaviour on your real folders.
