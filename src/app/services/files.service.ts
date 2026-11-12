import { Injectable, signal, computed } from '@angular/core';
import { FileWithType } from '../models/file.model';
import { DisplayService } from './display.service';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MoveFolderDialogComponent } from '../components/move-folder-dialog/move-folder-dialog.component';
import { get, set } from 'idb-keyval';
import { firstValueFrom } from 'rxjs';
import { DesktopService } from './desktop.service';

export interface RecentDirectory {
  name: string;
  absPath: string;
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
  /** Absolute path of the open root folder. */
  public currentRootAbs = signal<string | null>(null);
  public subPathFilter = signal<string>('');
  private files_raw = signal<FileWithType[]>([]);
  public files_original = signal<FileWithType[]>([]);

  public imagesOrdered = computed(() => {
    const filter = this.subPathFilter();
    const raw_files = this.files_raw();

    if (!filter || filter === '/' || filter === this.currentPath()) {
      return raw_files.filter((f) => this.isMedia(f.name));
    }
    // Only return images that live exactly inside the filtered subfolder
    // Only return images that live exactly inside the filtered subfolder
    // OR any of its nested folders.
    return raw_files.filter((f) => this.isMedia(f.name) && f.path.startsWith(filter + '/'));
  });

  public directoryOrdered = signal<[string, FileWithType[]][]>([]);
  public displayedDirectories = computed(() => {
    const filter = this.subPathFilter();
    const atRoot = !filter || filter === '/' || filter === this.currentPath();
    // Only directories that are the selected subfolder or inside it. Paths are
    // relative to the root, so a prefix check is enough.
    const dirs = atRoot
      ? this.directoryOrdered()
      : this.directoryOrdered().filter(
          ([path]) => path === filter || path.startsWith(filter + '/'),
        );

    const depth = this.displayService.folderDepth();
    if (depth === null) return dirs;

    // Merge every folder deeper than `depth` levels below the current folder into its
    // ancestor at that depth, e.g. depth 1 at A shows A/a with everything in A/a/1, A/a/1/1...
    // Groups keep the order of their first folder, so shuffling still works.
    const keep = (atRoot ? 0 : filter.split('/').length) + depth;
    const groups = new Map<string, FileWithType[]>();
    for (const [path, files] of dirs) {
      const key = path === '/' ? path : path.split('/').slice(0, keep).join('/');
      const group = groups.get(key);
      if (group) group.push(...files);
      else groups.set(key, [...files]);
    }
    return Array.from(groups.entries());
  });
  /** Depth 0: one flat grid of items instead of folder groups. */
  public showFlatGrid = computed(() => this.displayService.folderDepth() === 0);
  /** Number of entries the paginator pages through in the current view. */
  public pageableCount = computed(() =>
    !this.showFlatGrid() ? this.displayedDirectories().length : this.imagesOrdered().length,
  );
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
    const abs = this.currentRootAbs();
    return this.recentDirectories().find((d) => d.absPath === abs);
  }

  private cacheKeyFor(root: RecentDirectory): string {
    return `dir_cache_desktop_${root.absPath}`;
  }

  private async saveRecentDirectory(dir: RecentDirectory) {
    const current = this.recentDirectories();
    const filtered = current.filter((d) => d.absPath !== dir.absPath);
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
    const filtered = current.filter((d) => d.absPath !== dest.absPath);
    const updated = [dest, ...filtered].slice(0, 10);
    this.moveDestinations.set(updated);
    try {
      await set('move_destinations', updated);
    } catch (e) {
      console.warn('Failed to save move destinations', e);
    }
  }

  /** True for the open root folder, which can't be moved from inside itself. */
  isRootFolder(folderPath: string): boolean {
    return !folderPath || folderPath === '/' || folderPath === this.currentPath();
  }

  /** Asks for a destination folder in the native picker and remembers it. */
  private async pickDestination(): Promise<RecentDirectory | null> {
    if (this.isMoving()) {
      console.warn('A move operation is already in progress.');
      return null;
    }
    try {
      const absPath = await this.desktop.pickFolder();
      if (!absPath) return null;
      const dest = { name: this.basename(absPath), absPath };
      await this.saveMoveDestination(dest);
      return dest;
    } catch (e) {
      console.error('Error picking move destination directory', e);
      return null;
    }
  }

  async pickMoveDestination(folderPath: string) {
    const dest = await this.pickDestination();
    if (dest) await this.moveFolderTo(folderPath, dest);
  }

  async pickFileMoveDestination(file: FileWithType) {
    const dest = await this.pickDestination();
    if (dest) this.moveFileTo(file, dest);
  }

  /**
   * Moves a single file into `dest` (an OS move on the same drive). A file with the same
   * name already there is kept; the moved one gets a "name (1).ext" suffix.
   */
  moveFileTo(file: FileWithType, dest: RecentDirectory) {
    if (this.isMoving()) {
      console.warn('A move operation is already in progress.');
      return;
    }
    this.isMoving.set(true);
    this.moveFolderName.set(file.name);
    this.moveProgress.set({ current: 0, total: 0 });
    this.setFilesAndCache(this.files_raw().filter((f) => f.path !== file.path));
    this.runMove(file.absPath, dest, null).finally(() => {
      this.moveProgress.set(null);
      this.isMoving.set(false);
      this.moveFolderName.set('');
    });
  }

  /** Moves the folder at `folderPath` (relative to the root) into `dest`. */
  async moveFolderTo(folderPath: string, dest: RecentDirectory) {
    if (this.isRootFolder(folderPath)) {
      console.error('Cannot move the root directory.');
      return;
    }

    if (this.isMoving()) {
      console.warn('A move operation is already in progress.');
      return;
    }

    try {
      // 1. Prompt for rename/confirmation first (blocking — needs user input)
      const renameDialogRef = this.dialog.open(MoveFolderDialogComponent, {
        data: {
          folderName: folderPath.split('/').pop()!,
          destName: dest.absPath,
          exists: (name: string) => this.desktop.pathExists(dest.absPath, name).catch(() => false),
        },
        width: '400px',
      });

      const targetDirName = await firstValueFrom(renameDialogRef.afterClosed());
      if (!targetDirName) {
        // User cancelled
        return;
      }

      const parts = folderPath.split('/');
      const sourceDirName = parts.pop()!;
      const parentPath = parts.join('/');
      const srcAbs = this.folderAbsPath(folderPath);
      if (!srcAbs) return;

      // 2. Start the background move — UI stays interactive from here
      this.isMoving.set(true);
      this.moveFolderName.set(sourceDirName);
      this.moveProgress.set({ current: 0, total: 0 });

      // If we're viewing the moved folder (or something inside it), step out to its parent
      const filter = this.subPathFilter();
      if (filter === folderPath || filter.startsWith(folderPath + '/')) {
        this.setNewDirectory(parentPath ? parentPath : this.currentPath());
      }

      // Remove the moved folder's files from the view right away
      this.removeFilesUnder(folderPath);

      // Fire-and-forget the actual move
      this.runMove(srcAbs, dest, targetDirName).finally(() => {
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

  /** Moves a file or folder into `dest` (optionally renamed), then rescans the open root. */
  private async runMove(srcAbs: string, dest: RecentDirectory, newName: string | null) {
    const sourceDirName = this.basename(srcAbs);
    try {
      // Progress messages can arrive after the move resolves; ignore those.
      await this.desktop.movePath(srcAbs, dest.absPath, newName, ({ done, total }) => {
        if (this.isMoving()) this.moveProgress.set({ current: done, total });
      });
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

  /** Re-scans the open root and updates the view if anything changed. */
  private async refreshCurrentRoot() {
    const root = this.currentRoot();
    if (!root) return;
    try {
      await this.backgroundSync(root, this.cacheKeyFor(root), this.files_raw());
    } catch (e) {
      console.warn('Refresh after file operation failed', e);
    }
  }

  async pickNewDirectory() {
    this.isLoading.set(true);
    try {
      const absPath = await this.desktop.pickFolder();
      if (!absPath) return; // cancelled
      await this.openRoot({ name: this.basename(absPath), absPath });
    } catch (e) {
      console.error('Error picking directory', e);
    } finally {
      this.isLoading.set(false);
    }
  }

  /** Reopens the app at a parent of the current folder, e.g. A\B when A\B\C is open. */
  async openParentFolder(absPath: string) {
    this.isLoading.set(true);
    try {
      const canon = await this.desktop.openParent(absPath);
      await this.openRoot({ name: this.basename(canon), absPath: canon });
      this.displayService.pageIndex.set(0);
    } catch (e) {
      this.snackBar.open(String(e), 'Close', { duration: 4000 });
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadRecentDirectory(dir: RecentDirectory) {
    this.isLoading.set(true);
    try {
      try {
        await this.desktop.checkRoot(dir.absPath);
      } catch (e) {
        this.snackBar.open(String(e), 'Close', { duration: 4000 });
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
    this.currentRootAbs.set(root.absPath);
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

  /** Absolute path of a folder given its path relative to the root. */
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
    try {
      await this.desktop.openPath(file.absPath);
    } catch (e) {
      this.snackBar.open(`Could not open "${file.name}": ${e}`, 'Close', { duration: 4000 });
    }
  }

  /** Opens a folder in Explorer (inside it, unlike revealInExplorer which selects it in its parent). */
  async openFolder(absPath: string | null) {
    if (!absPath) return;
    try {
      await this.desktop.openPath(absPath);
    } catch (e) {
      this.snackBar.open(`Could not open folder: ${e}`, 'Close', { duration: 4000 });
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
        // Pick up files added or removed since the cache was written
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

  /** Lists every file under a root using the Rust scanner. */
  private async scanFiles(root: RecentDirectory): Promise<FileWithType[]> {
    return this.desktop.scanDir(root.absPath);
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
    const files = await this.scanFiles(root);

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
    try {
      await this.desktop.deletePath(file.absPath);
      this.setFilesAndCache(this.files_raw().filter((f) => f.path !== file.path));
    } catch (e) {
      this.snackBar.open(`Could not delete "${file.name}": ${e}`, 'Close', { duration: 5000 });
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
