import { Injectable } from '@angular/core';
import { Channel, convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';

export interface ScanEntry {
  name: string;
  /** Path relative to the scanned root, forward slashes. */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
}

/**
 * Bridge to the Rust backend when Louvre runs as the Tauri desktop app.
 * In the browser/PWA build `isDesktop` is false and nothing here is called.
 */
@Injectable({
  providedIn: 'root',
})
export class DesktopService {
  readonly isDesktop = isTauri();

  /** Native folder picker. Returns the absolute path, or null if cancelled. */
  pickFolder(): Promise<string | null> {
    return invoke<string | null>('pick_folder');
  }

  /** Confirms a remembered folder is still approved and exists; returns its canonical path. */
  checkRoot(path: string): Promise<string> {
    return invoke<string>('check_root', { path });
  }

  /** Recursively scans a folder, streaming results in batches. Resolves with the total count. */
  scanDir(root: string, onBatch: (entries: ScanEntry[]) => void): Promise<number> {
    const channel = new Channel<ScanEntry[]>();
    channel.onmessage = onBatch;
    return invoke<number>('scan_dir', { root, onBatch: channel });
  }

  /** Opens a file or folder with the OS default app. */
  openPath(path: string): Promise<void> {
    return invoke('open_path', { path });
  }

  /** Shows a file or folder selected in Explorer. */
  revealPath(path: string): Promise<void> {
    return invoke('reveal_path', { path });
  }

  /** Renames a file or folder in place. Resolves with the new absolute path. */
  renamePath(path: string, newName: string): Promise<string> {
    return invoke<string>('rename_path', { path, newName });
  }

  /** Whether `name` already exists inside `dir`. */
  pathExists(dir: string, name: string): Promise<boolean> {
    return invoke<boolean>('path_exists', { dir, name });
  }

  /**
   * Moves a file or folder into `destDir` (optionally renamed). Same-drive moves are instant;
   * cross-drive moves copy with progress. Existing folders are merged; clashing files are kept as copies.
   */
  movePath(
    src: string,
    destDir: string,
    newName: string | null,
    onProgress: (p: { done: number; total: number }) => void,
  ): Promise<string> {
    const channel = new Channel<{ done: number; total: number }>();
    channel.onmessage = onProgress;
    return invoke<string>('move_path', { src, destDir, newName, onProgress: channel });
  }

  /** Deletes a file or folder: to the Recycle Bin unless `permanent`. */
  deletePath(path: string, permanent = false): Promise<void> {
    return invoke('delete_path', { path, permanent });
  }

  /** URL the webview can load directly from disk (streams, supports video seeking). */
  mediaUrl(absPath: string): string {
    return convertFileSrc(absPath);
  }

  /** Reads a file into a File object, e.g. for face detection. */
  async readFile(absPath: string, name: string): Promise<File> {
    const res = await fetch(this.mediaUrl(absPath));
    if (!res.ok) throw new Error(`Failed to read ${absPath}: ${res.status}`);
    return new File([await res.blob()], name);
  }

  /** Joins a root's absolute path with a relative forward-slash path. */
  join(root: string, relative: string): string {
    if (!relative || relative === '/') return root;
    const sep = root.includes('\\') ? '\\' : '/';
    return root.replace(/[\\/]+$/, '') + sep + relative.split('/').join(sep);
  }
}
