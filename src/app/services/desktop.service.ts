import { Injectable } from '@angular/core';
import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';
import { FileWithType, isVideo } from '../models/file.model';

interface MediaServerInfo {
  baseUrl: string;
  streamVideos: boolean;
}

/** Bridge to Louvre's Rust (Tauri) backend. */
@Injectable({
  providedIn: 'root',
})
export class DesktopService {
  /** Loopback HTTP server for thumbnails (all platforms) and `<video>` streaming (Linux). */
  private mediaServer: MediaServerInfo | null = null;
  private readonly mediaServerReady: Promise<void>;

  constructor() {
    this.mediaServerReady = invoke<MediaServerInfo | null>('media_server_info')
      .then((info) => {
        this.mediaServer = info;
      })
      .catch(() => {
        this.mediaServer = null;
      });
  }

  /** Native folder picker. Returns the absolute path, or null if cancelled. */
  pickFolder(): Promise<string | null> {
    return invoke<string | null>('pick_folder');
  }

  /** Confirms a remembered folder is still approved and exists; returns its canonical path. */
  async checkRoot(path: string): Promise<string> {
    await this.mediaServerReady;
    return invoke<string>('check_root', { path });
  }

  /** Recursively lists every file in a folder. */
  async scanDir(root: string): Promise<FileWithType[]> {
    await this.mediaServerReady;
    return invoke<FileWithType[]>('scan_dir', { root });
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
    if (this.mediaServer?.streamVideos && isVideo(absPath)) {
      return `${this.mediaServer.baseUrl}/file/${encodeURIComponent(absPath)}`;
    }
    return convertFileSrc(absPath);
  }

  /** Downscaled thumbnail URL for grid tiles (falls back to full media URL for videos). */
  thumbUrl(absPath: string): string {
    if (this.mediaServer && !isVideo(absPath)) {
      return `${this.mediaServer.baseUrl}/thumb/${encodeURIComponent(absPath)}`;
    }
    return this.mediaUrl(absPath);
  }
}
