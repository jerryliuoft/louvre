import { Injectable, signal, computed } from '@angular/core';
import { FileWithType } from '../models/file.model';
import { FileSystemService } from './file-system.service';
import { FaceRecognitionService } from './face-recognition.service';
import { DisplayService } from './display.service';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MoveFolderDialogComponent } from '../components/move-folder-dialog/move-folder-dialog.component';
import { get, set } from 'idb-keyval';
import { firstValueFrom } from 'rxjs';
import { DesktopService } from './desktop.service';

export interface RecentDirectory {
  name: string;
  handle?: FileSystemDirectoryHandle; // browser build
  absPath?: string; // desktop build
  fullPath?: string;
}

@Injectable({
  providedIn: 'root',
})
export class FilesService {
  // put all types as lowercase
  public SUPPORTED_FILETYPES = signal({
    jpg: true,
    png: true,
    apng: true,
    avif: true,
    gif: true,
    jpeg: true,
    svg: true,
    webp: true,
    webm: true,
    mp4: true,
    mkv: true,
    ogg: true,
    mov: true,
  });

  public currentPath = signal<string>('undefined');
  /** Absolute path of the open root folder (desktop app only). */
  public currentRootAbs = signal<string | null>(null);
  public subPathFilter = signal<string>('');
  private files_raw = signal<FileWithType[]>([]);
  public files_original = signal<FileWithType[]>([]);
  public targetFaceDescriptor = signal<Float32Array | null>(null);

  public isScanningFaces = signal(false);
  public scanProgress = signal<{ current: number; total: number } | null>(null);

  public imagesOrdered = computed(() => {
    const filter = this.subPathFilter();
    let raw_files = this.files_raw();

    // Apply face filter if set
    const targetFace = this.targetFaceDescriptor();
    if (targetFace) {
      raw_files = raw_files.filter((f) => {
        const descriptorsToSearch = f.faces?.map((face: any) => face.descriptor);
        if (!descriptorsToSearch) return false;
        return this.faceRecognitionService.hasMatch(targetFace, descriptorsToSearch);
      });
    }

    if (!filter || filter === '/' || filter === this.currentPath()) {
      return raw_files.filter((f) => this.isMedia(f.name));
    }
    // Only return images that live exactly inside the filtered subfolder
    // Only return images that live exactly inside the filtered subfolder
    // OR any of its nested folders.
    return raw_files.filter((f) => this.isMedia(f.name) && f.path.startsWith(filter + '/'));
  });

  public uniqueFaces = computed(() => {
    // Generate a unique list of face descriptors for the side panel gallery
    // O(n*m) simple clustering, where n is faces and m is unique faces
    const unique: { descriptor: Float32Array; file: FileWithType; box?: any; count: number }[] = [];
    const files = this.files_original(); // We extract faces from all files in the root dir

    for (const file of files) {
      if (file.faces && file.faces.length > 0) {
        for (const face of file.faces) {
          // Check if this descriptor matches any we already found
          const matchIndex = unique.findIndex(
            (u) =>
              this.faceRecognitionService.computeSimilarity(face.descriptor, u.descriptor) > 0.55,
          );
          if (matchIndex === -1) {
            // New unique face found
            unique.push({ descriptor: face.descriptor, file, box: face.box, count: 1 });
          } else {
            // Known face found, increment count
            unique[matchIndex].count++;
          }
        }
      }
    }

    // Sort by most frequent faces
    unique.sort((a, b) => b.count - a.count);

    return unique;
  });

  public directoryOrdered = signal<[string, FileWithType[]][]>([]);
  public displayedDirectories = computed(() => {
    const filter = this.subPathFilter();
    const dirs = this.directoryOrdered();
    if (!filter || filter === '/' || filter === this.currentPath()) {
      return dirs;
    }
    // Only return directories that strictly match the selected subfolder
    // or are children of it. Since the chips build up absolute relative
    // paths from the root, we check if the path starts with the filter.
    return dirs.filter(([path, _]) => path === filter || path.startsWith(filter + '/'));
  });
  public currentFolderName = computed(() => {
    const filter = this.subPathFilter();
    if (!filter) return '';
    const parts = filter.split('/');
    return parts[parts.length - 1];
  });
  public isLoading = signal(false);
  public isMoving = signal(false);
  public moveFolderName = signal('');
  public moveProgress = signal<{ current: number; total: number } | null>(null);
  public recentDirectories = signal<RecentDirectory[]>([]);
  public moveDestinations = signal<RecentDirectory[]>([]);

  constructor(
    private fileSystemService: FileSystemService,
    private faceRecognitionService: FaceRecognitionService,
    private dialog: MatDialog,
    private displayService: DisplayService,
    private snackBar: MatSnackBar,
    public desktop: DesktopService,
  ) {
    this.loadRecentDirectories();
    this.loadMoveDestinations();
  }

  private async loadRecentDirectories() {
    try {
      const recent = await get<RecentDirectory[]>('recent_directories');
      if (recent) {
        this.recentDirectories.set(recent);
      }
    } catch (e) {
      console.warn('Failed to load recent directories', e);
    }
  }

  /** The RecentDirectory entry for the currently open root folder. */
  private currentRoot(): RecentDirectory | undefined {
    if (this.desktop.isDesktop) {
      const abs = this.currentRootAbs();
      return this.recentDirectories().find((d) => d.absPath === abs);
    }
    return this.recentDirectories().find((d) => d.name === this.currentPath());
  }

  private cacheKeyFor(root: RecentDirectory): string {
    return root.absPath ? `dir_cache_desktop_${root.absPath}` : `dir_cache_${root.name}`;
  }

  private async saveRecentDirectory(dir: RecentDirectory) {
    const current = this.recentDirectories();
    const key = (d: RecentDirectory) => d.absPath ?? d.name;
    const filtered = current.filter((d: RecentDirectory) => key(d) !== key(dir));
    const updated = [dir, ...filtered].slice(0, 10);
    this.recentDirectories.set(updated);
    try {
      await set('recent_directories', updated);
    } catch (e) {
      console.warn('Failed to save recent directories', e);
    }
  }

  private async loadMoveDestinations() {
    try {
      const recent = await get<RecentDirectory[]>('move_destinations');
      if (recent) {
        this.moveDestinations.set(recent);
      }
    } catch (e) {
      console.warn('Failed to load move destinations', e);
    }
  }

  private async saveMoveDestination(dest: RecentDirectory) {
    const current = this.moveDestinations();
    if (dest.handle && !dest.fullPath) {
      dest = { ...dest, fullPath: await this.resolveDirectoryDisplayPath(dest.handle) };
    }
    const key = (d: RecentDirectory) => d.absPath ?? d.name;
    const filtered = current.filter((d: RecentDirectory) => key(d) !== key(dest));
    const updated = [dest, ...filtered].slice(0, 10);
    this.moveDestinations.set(updated);
    try {
      await set('move_destinations', updated);
    } catch (e) {
      console.warn('Failed to save move destinations', e);
    }
  }

  private async resolveDirectoryDisplayPath(
    targetHandle: FileSystemDirectoryHandle,
  ): Promise<string | undefined> {
    for (const recent of this.recentDirectories()) {
      if (!recent.handle) continue;
      try {
        if (await recent.handle.isSameEntry(targetHandle)) {
          return recent.name;
        }

        const relativePath = await recent.handle.resolve(targetHandle);
        if (relativePath) {
          const suffix = relativePath.join('/');
          return suffix ? `${recent.name}/${suffix}` : recent.name;
        }
      } catch {
        // Ignore handles that cannot be resolved due to permission or relationship.
      }
    }

    return undefined;
  }

  async pickMoveDestination() {
    if (this.isMoving()) {
      console.warn('A move operation is already in progress.');
      return;
    }
    try {
      let dest: RecentDirectory;
      if (this.desktop.isDesktop) {
        const absPath = await this.desktop.pickFolder();
        if (!absPath) return;
        dest = { name: this.basename(absPath), absPath, fullPath: absPath };
      } else {
        const handle = await this.fileSystemService.openDirectory();
        if (!handle) return;
        dest = { name: handle.name, handle };
      }
      await this.saveMoveDestination(dest);
      await this.moveCurrentFolder(dest);
    } catch (e) {
      console.error('Error picking move destination directory', e);
    }
  }

  async moveCurrentFolder(dest: RecentDirectory) {
    const currentSubPath = this.subPathFilter();
    if (
      !currentSubPath ||
      currentSubPath === '' ||
      currentSubPath === '/' ||
      currentSubPath === this.currentPath()
    ) {
      console.error('Cannot move the root directory.');
      return;
    }

    if (this.isMoving()) {
      console.warn('A move operation is already in progress.');
      return;
    }

    try {
      const destHandle = dest.handle;
      const destAbs = dest.absPath;
      const exists = (name: string): Promise<boolean> =>
        destAbs
          ? this.desktop.pathExists(destAbs, name).catch(() => false)
          : destHandle
            ? this.fileSystemService.exists(destHandle, name)
            : Promise.resolve(false);

      // 1. Prompt for rename/confirmation first (blocking — needs user input)
      const renameDialogRef = this.dialog.open(MoveFolderDialogComponent, {
        data: {
          folderName: currentSubPath.split('/').pop()!,
          destName: dest.fullPath || dest.name,
          exists,
        },
        width: '400px',
      });

      const targetDirName = await firstValueFrom(renameDialogRef.afterClosed());
      if (!targetDirName) {
        // User cancelled
        return;
      }

      const parts = currentSubPath.split('/');
      const sourceDirName = parts.pop()!;
      const parentPath = parts.join('/');

      let startMove: () => Promise<void>;
      if (this.desktop.isDesktop) {
        const srcAbs = this.folderAbsPath(currentSubPath);
        if (!srcAbs || !destAbs) return;
        startMove = () => this.desktopMove(srcAbs, dest, targetDirName);
      } else {
        if (!destHandle) return;
        const options: FileSystemHandlePermissionDescriptor = { mode: 'readwrite' };
        if ((await destHandle.queryPermission(options)) !== 'granted') {
          if ((await destHandle.requestPermission(options)) !== 'granted') {
            console.warn('Permission denied for move destination directory');
            return;
          }
        }

        const rootHandle = this.currentRoot()?.handle;
        if (!rootHandle) {
          console.error('Could not find root directory handle for move operation');
          return;
        }

        let sourceParentHandle = rootHandle;
        if (parentPath) {
          sourceParentHandle = await this.fileSystemService.getDirectoryHandleByPath(
            rootHandle,
            parentPath,
          );
        }
        startMove = () =>
          this.webMove(
            sourceParentHandle,
            sourceDirName,
            dest,
            destHandle,
            targetDirName,
            rootHandle,
          );
      }

      // 2. Start the background move — UI stays interactive from here
      this.isMoving.set(true);
      this.moveFolderName.set(sourceDirName);
      this.moveProgress.set({ current: 0, total: 0 });

      // Navigate away from the folder being moved immediately
      this.setNewDirectory(parentPath ? parentPath : this.currentPath());

      // Remove the moved folder's files from the view right away
      this.removeFilesUnder(currentSubPath);

      // Fire-and-forget the actual move
      startMove().finally(() => {
        this.moveProgress.set(null);
        this.isMoving.set(false);
        this.moveFolderName.set('');
      });
    } catch (e) {
      console.error('Error starting move operation', e);
      this.isMoving.set(false);
      this.moveProgress.set(null);
      this.moveFolderName.set('');
    }
  }

  private async desktopMove(srcAbs: string, dest: RecentDirectory, targetDirName: string) {
    const sourceDirName = this.basename(srcAbs);
    try {
      await this.desktop.movePath(srcAbs, dest.absPath!, targetDirName, ({ done, total }) =>
        this.moveProgress.set({ current: done, total }),
      );
      await this.saveMoveDestination(dest);
      this.snackBar.open(`Moved "${sourceDirName}" to "${dest.name}"`, 'Close', {
        duration: 3500,
      });
    } catch (e) {
      console.error('Error during move', e);
      this.snackBar.open(`Failed to move "${sourceDirName}": ${e}`, 'Close', { duration: 5000 });
    }
    // Rescan so the view matches the disk (the destination may be inside this root,
    // or a failed cross-drive move may have left the source in place).
    await this.refreshCurrentRoot();
  }

  private async webMove(
    sourceParentHandle: FileSystemDirectoryHandle,
    sourceDirName: string,
    dest: RecentDirectory,
    destHandle: FileSystemDirectoryHandle,
    targetDirName: string,
    rootHandle: FileSystemDirectoryHandle,
  ) {
    try {
      await this.fileSystemService.moveDirectory(
        sourceParentHandle,
        sourceDirName,
        destHandle,
        targetDirName,
        (copied, total) => {
          this.moveProgress.set({ current: copied, total });
        },
      );
      await this.saveMoveDestination(dest);

      const cacheKey = `dir_cache_${rootHandle.name}`;
      await set(cacheKey, this.files_raw());
      this.snackBar.open(`Successfully moved "${sourceDirName}" to "${destHandle.name}"`, 'Close', {
        duration: 3500,
      });
    } catch (e) {
      console.error('Error during background move', e);
      this.snackBar.open(`Failed to move folder "${sourceDirName}"`, 'Close', { duration: 4000 });
    }
  }

  /** Drops every file under `folderPath` from the view and the cache. */
  private removeFilesUnder(folderPath: string) {
    const remaining = this.files_raw().filter(
      (f: FileWithType) => !f.path.startsWith(folderPath + '/'),
    );
    this.setFilesAndCache(remaining);
  }

  private setFilesAndCache(files: FileWithType[]) {
    this.updateFileList(files);
    this.files_original.set([...files]);
    const root = this.currentRoot();
    if (root) {
      set(this.cacheKeyFor(root), files).catch((e) => console.warn('Failed to update cache', e));
    }
  }

  /** Re-scans the open root (fast on desktop) and updates the view if anything changed. */
  private async refreshCurrentRoot() {
    const root = this.currentRoot();
    if (!root) return;
    try {
      await this.backgroundSync(root, this.cacheKeyFor(root), this.files_raw());
    } catch (e) {
      console.warn('Refresh after file operation failed', e);
    }
  }

  /** Renames a file on disk (desktop only). Returns the updated file, or null on failure. */
  async renameFile(file: FileWithType, newName: string): Promise<FileWithType | null> {
    if (!file.absPath) return null;
    try {
      const newAbs = await this.desktop.renamePath(file.absPath, newName);
      const slash = file.path.lastIndexOf('/');
      const finalName = this.basename(newAbs);
      const updated: FileWithType = {
        ...file,
        name: finalName,
        path: slash > -1 ? `${file.path.substring(0, slash)}/${finalName}` : finalName,
        absPath: newAbs,
      };
      this.setFilesAndCache(this.files_raw().map((f) => (f.path === file.path ? updated : f)));
      return updated;
    } catch (e) {
      this.snackBar.open(`Could not rename "${file.name}": ${e}`, 'Close', { duration: 5000 });
      return null;
    }
  }

  /** Renames a folder on disk (desktop only), keeping the current view pointed at it. */
  async renameFolder(folderPath: string, newName: string): Promise<boolean> {
    const abs = this.folderAbsPath(folderPath);
    if (!abs || !folderPath || folderPath === '/' || folderPath === this.currentPath()) {
      return false;
    }
    try {
      const newAbs = await this.desktop.renamePath(abs, newName);
      const finalName = this.basename(newAbs);
      const slash = folderPath.lastIndexOf('/');
      const newFolderPath =
        slash > -1 ? `${folderPath.substring(0, slash)}/${finalName}` : finalName;
      const oldPrefix = folderPath + '/';
      const sep = newAbs.includes('\\') ? '\\' : '/';

      const files = this.files_raw().map((f) => {
        if (!f.path.startsWith(oldPrefix)) return f;
        const rest = f.path.substring(oldPrefix.length);
        return {
          ...f,
          path: `${newFolderPath}/${rest}`,
          absPath: newAbs + sep + rest.split('/').join(sep),
        };
      });
      this.directoryOrdered.update((dirs) =>
        dirs.map(([p, fs]) => [
          p === folderPath || p.startsWith(oldPrefix)
            ? newFolderPath + p.substring(folderPath.length)
            : p,
          fs,
        ]),
      );
      this.setFilesAndCache(files);

      const filter = this.subPathFilter();
      if (filter === folderPath || filter.startsWith(oldPrefix)) {
        this.subPathFilter.set(newFolderPath + filter.substring(folderPath.length));
      }
      return true;
    } catch (e) {
      this.snackBar.open(`Could not rename folder: ${e}`, 'Close', { duration: 5000 });
      return false;
    }
  }

  async pickNewDirectory() {
    this.isLoading.set(true);
    try {
      let root: RecentDirectory;
      if (this.desktop.isDesktop) {
        const absPath = await this.desktop.pickFolder();
        if (!absPath) return; // cancelled
        root = { name: this.basename(absPath), absPath, fullPath: absPath };
      } else {
        const handle = await this.fileSystemService.openDirectory();
        root = { name: handle.name, handle };
      }
      await this.openRoot(root);
    } catch (e) {
      console.error('Error picking directory', e);
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadRecentDirectory(dir: RecentDirectory) {
    this.isLoading.set(true);
    try {
      if (this.desktop.isDesktop && dir.absPath) {
        try {
          await this.desktop.checkRoot(dir.absPath);
        } catch (e) {
          this.snackBar.open(String(e), 'Close', { duration: 4000 });
          return;
        }
      } else if (dir.handle) {
        // Check permission
        const options: FileSystemHandlePermissionDescriptor = { mode: 'readwrite' };
        if ((await dir.handle.queryPermission(options)) !== 'granted') {
          if ((await dir.handle.requestPermission(options)) !== 'granted') {
            console.warn('Permission denied for recent directory');
            return;
          }
        }
      } else {
        return;
      }
      await this.openRoot(dir);
    } catch (e) {
      console.error('Error loading recent directory', e);
    } finally {
      this.isLoading.set(false);
    }
    this.displayService.pageIndex.set(0);
  }

  private async openRoot(root: RecentDirectory) {
    this.currentPath.set(root.name);
    this.currentRootAbs.set(root.absPath ?? null);
    this.subPathFilter.set(''); // Reset filter on new root selection
    await this.saveRecentDirectory(root); // bump to top
    await this.loadDirectory(root);
    this.setNewDirectory(root.name);
  }

  private basename(p: string): string {
    return (
      p
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() || p
    );
  }

  /** Absolute path of a folder given its path relative to the root (desktop only). */
  folderAbsPath(relativeFolder: string): string | null {
    const root = this.currentRootAbs();
    if (!root) return null;
    const rel =
      !relativeFolder || relativeFolder === '/' || relativeFolder === this.currentPath()
        ? ''
        : relativeFolder;
    return this.desktop.join(root, rel);
  }

  async openInDefaultApp(file: FileWithType) {
    if (!file.absPath) return;
    try {
      await this.desktop.openPath(file.absPath);
    } catch (e) {
      this.snackBar.open(`Could not open "${file.name}": ${e}`, 'Close', { duration: 4000 });
    }
  }

  async revealInExplorer(absPath: string | null | undefined) {
    if (!absPath) return;
    try {
      await this.desktop.revealPath(absPath);
    } catch (e) {
      this.snackBar.open(`Could not show in Explorer: ${e}`, 'Close', { duration: 4000 });
    }
  }

  isMedia(filename: string): boolean {
    const parts = filename.split('.');
    if (parts.length > 1) {
      return parts.at(-1)!.toLocaleLowerCase() in this.SUPPORTED_FILETYPES();
    }
    return false;
  }

  async deleteFolder(folderPath: string) {
    if (this.desktop.isDesktop) {
      const abs = this.folderAbsPath(folderPath);
      if (!abs || !folderPath || folderPath === '/' || folderPath === this.currentPath()) {
        this.snackBar.open("The opened folder itself can't be deleted here.", 'Close', {
          duration: 3500,
        });
        return;
      }
      this.isLoading.set(true);
      try {
        await this.desktop.deletePath(abs);
        this.removeFilesUnder(folderPath);
        this.snackBar.open(`Moved "${this.basename(abs)}" to the Recycle Bin`, 'Close', {
          duration: 3500,
        });
      } catch (e) {
        this.snackBar.open(`Could not delete folder: ${e}`, 'Close', { duration: 5000 });
      } finally {
        this.isLoading.set(false);
      }
      return;
    }
    try {
      this.isLoading.set(true);

      const rootHandle = this.currentRoot()?.handle ?? null;
      if (!rootHandle) {
        console.error('Could not find root directory handle');
        return;
      }

      const parts = folderPath.split('/');
      const dirName = parts.pop()!;
      const parentPath = parts.join('/');

      let parentHandle = rootHandle;
      if (parentPath) {
        parentHandle = await this.fileSystemService.getDirectoryHandleByPath(
          rootHandle,
          parentPath,
        );
      }

      await parentHandle.removeEntry(dirName, { recursive: true });

      const remaining = this.files_raw().filter(
        (f: FileWithType) => !f.path.startsWith(folderPath + '/'),
      );
      this.updateFileList(remaining);
      this.files_original.set([...remaining]);

      const cacheKey = `dir_cache_${rootHandle.name}`;
      await set(cacheKey, remaining);
    } catch (e) {
      console.error('Failed to delete folder', e);
    } finally {
      this.isLoading.set(false);
    }
  }

  setNewDirectory(path: string) {
    this.displayService.pageIndex.set(0);
    if (path === this.currentPath() || path === 'undefined') {
      this.subPathFilter.set(''); // Root level
    } else {
      // Since the router passes the full relative path, we can just set it
      this.subPathFilter.set(path);
    }
  }

  goToFolder(file: FileWithType) {
    const lastSlash = file.path.lastIndexOf('/');
    const folderPath = lastSlash > -1 ? file.path.substring(0, lastSlash) : this.currentPath();
    this.setNewDirectory(folderPath);
  }

  private async loadDirectory(root: RecentDirectory) {
    this.directoryOrdered.set([]);
    const cacheKey = this.cacheKeyFor(root);

    // 1. Try Cache First
    try {
      const cached = await get<FileWithType[]>(cacheKey);
      if (cached && cached.length > 0) {
        this.files_original.set([...cached]);
        this.updateFileList(cached);
        // Kick off background sync for new files AND missing face embeddings
        this.backgroundSync(root, cacheKey, cached).catch((e) =>
          console.error('Background sync failed', e),
        );
        return;
      }
    } catch (e) {
      console.warn('Failed to read from cache', e);
    }

    // 2. Full Load if no cache (first time)
    await this.scanDirectoryAndCache(root, cacheKey);
  }

  /** Lists every file under a root: the Rust scanner on desktop, the File System Access API in the browser. */
  private async scanFiles(root: RecentDirectory): Promise<FileWithType[]> {
    const files: FileWithType[] = [];
    if (root.absPath) {
      await this.desktop.scanDir(root.absPath, (batch) => {
        for (const e of batch) files.push({ name: e.name, path: e.path, absPath: e.absPath });
      });
    } else if (root.handle) {
      for await (const entry of this.fileSystemService.readDirectory(root.handle)) {
        files.push({
          name: entry.handle.name,
          path: entry.path,
          handle: entry.handle,
          parentHandle: entry.parentHandle,
        });
      }
    }
    return files;
  }

  private async scanDirectoryAndCache(root: RecentDirectory, cacheKey: string) {
    const files = await this.scanFiles(root);

    this.files_original.set([...files]);
    this.updateFileList(files);

    try {
      await set(cacheKey, files);
    } catch (e) {
      console.warn('Failed to cache directory', e);
    }
  }

  private async backgroundSync(
    root: RecentDirectory,
    cacheKey: string,
    cachedFiles: FileWithType[] = [],
  ) {
    const cachedFileMap = new Map(cachedFiles.map((f) => [f.path, f]));
    const files = (await this.scanFiles(root)).map((f) => ({
      ...f,
      faces: cachedFileMap.get(f.path)?.faces,
    }));

    // Replace the files
    const isUnchanged =
      files.length === cachedFiles.length &&
      files.every((file, idx) => file.path === cachedFiles[idx]?.path);

    if (isUnchanged) {
      return;
    }

    this.files_original.set([...files]);
    this.updateFileList(files);

    try {
      await set(cacheKey, files);
    } catch (e) {
      console.warn('Failed to update cache', e);
    }
  }

  async startFaceScan() {
    if (this.isScanningFaces()) return;

    const root = this.currentRoot();
    if (!root) {
      console.warn('Could not find root directory for scanning faces');
      return;
    }

    const cacheKey = this.cacheKeyFor(root);
    this.isScanningFaces.set(true);
    try {
      await this.backgroundFaceSync(cacheKey);
    } catch (e) {
      console.error('Manual face scan failed', e);
    } finally {
      this.isScanningFaces.set(false);
      this.scanProgress.set(null);
    }
  }

  async clearAllFaces() {
    this.isLoading.set(true);
    const root = this.currentRoot();
    if (!root) {
      console.warn('Could not find root directory for clearing faces');
      this.isLoading.set(false);
      return;
    }

    const cacheKey = this.cacheKeyFor(root);

    const currentFiles = [...this.files_raw()];
    for (let i = 0; i < currentFiles.length; i++) {
      currentFiles[i] = { ...currentFiles[i], faces: undefined };
    }

    this.files_original.set([...currentFiles]);
    this.updateFileList(currentFiles);

    try {
      await set(cacheKey, currentFiles);
    } catch (e) {
      console.warn('Failed to update cache after clearing faces', e);
    }
    this.isLoading.set(false);
  }

  private async backgroundFaceSync(cacheKey: string) {
    if (!this.faceRecognitionService.isReady()) {
      await this.faceRecognitionService.initialize();
    }

    const currentFiles = [...this.files_raw()];
    let hasUpdates = false;

    // Filter to those missing `faces`
    const imagesToProcess = currentFiles.filter(
      (f) => f.name.match(/\.(jpg|jpeg|png|webp|avif)$/i) && !f.faces && (f.handle || f.absPath),
    );
    this.scanProgress.set({ current: 0, total: imagesToProcess.length });
    let processedCount = 0;

    // We process sequentially or in small batches to avoid blocking the main thread too heavily
    for (let i = 0; i < currentFiles.length; i++) {
      const file = currentFiles[i];

      // Only process images (skip video for now since extracting individual frames is much heavier)
      const isImage = file.name.match(/\.(jpg|jpeg|png|webp|avif)$/i);

      if (isImage && !file.faces && (file.handle || file.absPath)) {
        try {
          const fileData = file.absPath
            ? await this.desktop.readFile(file.absPath, file.name)
            : await file.handle!.getFile();
          const faces = await this.faceRecognitionService.extractFacesFromFile(fileData);

          currentFiles[i] = {
            ...file,
            faces: faces,
          };
          hasUpdates = true;
        } catch (e) {
          console.warn(`Failed to process faces for ${file.name}`, e);
          // Mark as empty array so we don't try again next time
          currentFiles[i] = { ...file, faces: [] };
          hasUpdates = true;
        } finally {
          processedCount++;
          this.scanProgress.set({ current: processedCount, total: imagesToProcess.length });
        }
      }
    }

    if (hasUpdates) {
      this.files_original.set([...currentFiles]);
      this.updateFileList(currentFiles);
      try {
        // Wait until IDB saves
        await set(cacheKey, currentFiles);
      } catch (e) {
        console.warn('Failed to cache face embeddings', e);
      }
    }
  }

  private updateFileList(files: FileWithType[]) {
    this.files_raw.set(files);

    // Populate the precomputed maps
    const imageByPath = new Map<string, FileWithType[]>();
    files.forEach((img) => {
      // Extract directory path from relative path
      // entry.path is like "folder/file.jpg" or "file.jpg"
      const lastSlash = img.path.lastIndexOf('/');
      const parentDir = lastSlash > -1 ? img.path.substring(0, lastSlash) : '/';

      const existing_images = imageByPath.get(parentDir) ?? [];
      imageByPath.set(parentDir, [...existing_images, img]);
    });

    const currentOrdered = this.directoryOrdered();
    if (currentOrdered.length === 0) {
      this.directoryOrdered.set(Array.from(imageByPath.entries()));
    } else {
      const updatedEntries: [string, FileWithType[]][] = [];
      const seenDirs = new Set<string>();

      for (const [dirPath] of currentOrdered) {
        if (imageByPath.has(dirPath)) {
          updatedEntries.push([dirPath, imageByPath.get(dirPath)!]);
          seenDirs.add(dirPath);
        }
      }

      for (const [dirPath, dirFiles] of imageByPath.entries()) {
        if (!seenDirs.has(dirPath)) {
          updatedEntries.push([dirPath, dirFiles]);
        }
      }

      this.directoryOrdered.set(updatedEntries);
    }
  }

  randomize() {
    this.isLoading.set(true);
    // Timeout to yield UI thread
    setTimeout(() => {
      this.randomizeDirecotires();
      this.isLoading.set(false);
    }, 0);
  }

  async deleteFile(file: FileWithType) {
    if (file.absPath) {
      try {
        await this.desktop.deletePath(file.absPath);
        this.setFilesAndCache(this.files_raw().filter((f) => f.path !== file.path));
      } catch (e) {
        this.snackBar.open(`Could not delete "${file.name}": ${e}`, 'Close', { duration: 5000 });
      }
      return;
    }
    if (!file.parentHandle || !file.name) {
      console.error('Cannot delete file without parent handle and name');
      return;
    }
    try {
      await file.parentHandle.removeEntry(file.name);
      // Update state
      const remaining = this.files_raw().filter((f: FileWithType) => f !== file);
      this.updateFileList(remaining);
      this.files_original.update((original: FileWithType[]) =>
        original.filter((f: FileWithType) => f !== file),
      );
    } catch (e) {
      console.error('Failed to delete file', e);
    }
  }

  randomizeDirecotires() {
    const newOrder = Array.from(this.directoryOrdered());
    this.shuffle(newOrder);
    this.directoryOrdered.set(newOrder);
  }

  // from https://stackoverflow.com/questions/2450954/how-to-randomize-shuffle-a-javascript-array
  // Fisher-Yates SHuffle

  private shuffle(array: any[]) {
    let currentIndex = array.length;

    // While there remain elements to shuffle...
    while (currentIndex != 0) {
      // Pick a remaining element...
      let randomIndex = Math.floor(Math.random() * currentIndex);
      currentIndex--;

      // And swap it with the current element.
      [array[currentIndex], array[randomIndex]] = [array[randomIndex], array[currentIndex]];
    }
  }
}
