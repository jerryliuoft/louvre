import { Injectable } from '@angular/core';
import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';

export interface ScanEntry {
  name: string;
  /** Path relative to the scanned root, forward slashes. */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
}

/** Bridge to Louvre's Rust (Tauri) backend. */
@Injectable({
  providedIn: 'root',
})
export class DesktopService {
  /** Native folder picker. Returns the absolute path, or null if cancelled. */
  pickFolder(): Promise<string | null> {
    return invoke<string | null>('pick_folder');
  }

  /** Confirms a remembered folder is still approved and exists; returns its canonical path. */
  checkRoot(path: string): Promise<string> {
    return invoke<string>('check_root', { path });
  }

  /** Recursively lists every file in a folder. */
  scanDir(root: string): Promise<ScanEntry[]> {
    return invoke<ScanEntry[]>('scan_dir', { root });
  }

  /** Approves a parent of an opened folder (clicked in the path bar). Returns its canonical path. */
  openParent(path: string): Promise<string> {
    return invoke<string>('open_parent', { path });
  }

  /** Opens a file or folder with the OS default app. */
  openPath(path: string): Promise<void> {
    return invoke('open_path', { path });
  }

  /** Shows a file or folder selected in Explorer. */
  revealPath(path: string): Promise<void> {
    return invoke('reveal_path', { path });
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

  /** Joins a root's absolute path with a relative forward-slash path. */
  join(root: string, relative: string): string {
    if (!relative || relative === '/') return root;
    const sep = root.includes('\\') ? '\\' : '/';
    return root.replace(/[\\/]+$/, '') + sep + relative.split('/').join(sep);
  }
}
