import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { del, get, set } from 'idb-keyval';
import { firstValueFrom } from 'rxjs';
import {
  ConfirmDialogComponent,
  ConfirmDialogData,
} from '../components/confirm-dialog/confirm-dialog.component';
import { MoveFolderDialogComponent } from '../components/move-folder-dialog/move-folder-dialog.component';
import { FileWithType, isMedia } from '../models/file.model';
import {
  ROOT_DIR,
  basename,
  groupByDepth,
  isInside,
  isRootPath,
  joinPath,
  parentOf,
  shuffle,
} from '../utils/paths';
import { DesktopService } from './desktop.service';
import { DisplayService } from './display.service';

export interface RecentDirectory {
  name: string;
  absPath: string;
}

/** A folder (path relative to the root, or ROOT_DIR) and the files directly inside it. */
type DirectoryEntry = [string, FileWithType[]];

const MAX_RECENT = 10;

@Injectable({
  providedIn: 'root',
})
export class FilesService {
  private dialog = inject(MatDialog);
  private snackBar = inject(MatSnackBar);
  private displayService = inject(DisplayService);
  private desktop = inject(DesktopService);

  /** Name of the open root folder ('' until one is opened). */
  public currentPath = signal('');
  /** Absolute path of the open root folder. */
  public currentRootAbs = signal<string | null>(null);
  /** Subfolder being viewed, relative to the root. '' means the root itself. */
  public subPathFilter = signal('');
  /** Every file under the open root, in scan order. */
  private files = signal<FileWithType[]>([]);

  /** Every photo and video under the open root. The full-screen viewer steps through these. */
  public mediaFiles = computed(() => this.files().filter((f) => isMedia(f.name)));

  /** Photos and videos in the folder being viewed, including its subfolders. */
  public imagesOrdered = computed(() => {
    const filter = this.subPathFilter();
    const media = this.mediaFiles();
    return filter ? media.filter((f) => f.path.startsWith(filter + '/')) : media;
  });

  /** Folders in display order (shuffling reorders this list). */
  private directoryOrdered = signal<DirectoryEntry[]>([]);
  public displayedDirectories = computed(() => {
    const filter = this.subPathFilter();
    // Paths are relative to the root, so a prefix check is enough.
    const dirs = filter
      ? this.directoryOrdered().filter(([path]) => isInside(path, filter))
      : this.directoryOrdered();

    const depth = this.displayService.folderDepth();
    if (depth === null) return dirs;

    // Merge every folder deeper than `depth` levels below the current folder into its
    // ancestor at that depth, e.g. depth 1 at A shows A/a with everything in A/a/1, A/a/1/1...
    const keep = (filter ? filter.split('/').length : 0) + depth;
    return groupByDepth(dirs, keep);
  });
  /** Depth 0: one flat grid of items instead of folder groups. */
  public showFlatGrid = computed(() => this.displayService.folderDepth() === 0);
  /**
   * Media count when folder view has narrowed down to a single folder row (e.g. after clicking a
   * leaf folder chip or opening a flat directory), so the header paginator pages its items instead
   * of showing "1 of 1". Null when multiple (or zero) folders are displayed.
   */
  private singleFolderMediaCount = computed(() => {
    if (this.showFlatGrid()) return null;
    const dirs = this.displayedDirectories();
    if (dirs.length !== 1) return null;
    let count = 0;
    for (const file of dirs[0][1]) {
      if (isMedia(file.name)) count++;
    }
    return count;
  });
  /** True when folder view shows one folder and the header paginator steps through its media. */
  public isSingleFolderView = computed(() => this.singleFolderMediaCount() !== null);
  /** Number of entries the paginator pages through in the current view. */
  public pageableCount = computed(() => {
    if (this.showFlatGrid()) return this.imagesOrdered().length;
    return this.singleFolderMediaCount() ?? this.displayedDirectories().length;
  });
  public isLoading = signal(false);
  public isMoving = signal(false);
  public moveFolderName = signal('');
  public moveProgress = signal<{ current: number; total: number } | null>(null);
  public recentDirectories = signal<RecentDirectory[]>([]);
  public moveDestinations = signal<RecentDirectory[]>([]);

  constructor() {
    this.loadRecentDirectories();
    this.loadMoveDestinations();

    // Keep the page in range when the list shrinks (delete, move, new page size or depth),
    // so the view never lands on an empty page past the end.
    effect(() => {
      const size = this.displayService.pageSize();
      const lastPage = size ? Math.max(0, Math.ceil(this.pageableCount() / size) - 1) : 0;
      if (this.displayService.pageIndex() > lastPage) this.displayService.pageIndex.set(lastPage);
    });
  }

  private async loadRecentDirectories() {
    try {
      const recent = await get<RecentDirectory[]>('recent_directories');
      if (recent) this.recentDirectories.set(recent);
    } catch (e) {
      console.warn('Failed to load recent directories', e);
    }
  }

  /** The RecentDirectory entry for the currently open root folder. */
  private currentRoot(): RecentDirectory | undefined {
    const abs = this.currentRootAbs();
    return this.recentDirectories().find((d) => d.absPath === abs);
  }

  /** False once the user has opened a different folder, e.g. while `root` was still scanning. */
  private isOpen(root: RecentDirectory): boolean {
    return this.currentRootAbs() === root.absPath;
  }

  private cacheKeyFor(root: RecentDirectory): string {
    return `dir_cache_desktop_${root.absPath}`;
  }

  private async saveRecentDirectory(dir: RecentDirectory) {
    const updated = [dir, ...this.recentDirectories().filter((d) => d.absPath !== dir.absPath)];
    // Folders that fall off the list would otherwise keep their cached file list forever
    const dropped = updated.splice(MAX_RECENT);
    this.recentDirectories.set(updated);
    try {
      await set('recent_directories', updated);
      await Promise.all(dropped.map((d) => del(this.cacheKeyFor(d))));
    } catch (e) {
      console.warn('Failed to save recent directories', e);
    }
  }

  private async loadMoveDestinations() {
    try {
      const recent = await get<RecentDirectory[]>('move_destinations');
      if (recent) this.moveDestinations.set(recent);
    } catch (e) {
      console.warn('Failed to load move destinations', e);
    }
  }

  private async saveMoveDestination(dest: RecentDirectory) {
    const others = this.moveDestinations().filter((d) => d.absPath !== dest.absPath);
    const updated = [dest, ...others].slice(0, MAX_RECENT);
    this.moveDestinations.set(updated);
    try {
      await set('move_destinations', updated);
    } catch (e) {
      console.warn('Failed to save move destinations', e);
    }
  }

  /** True for the open root folder, which can't be moved or deleted from inside itself. */
  isRootFolder(folderPath: string): boolean {
    return isRootPath(folderPath);
  }

  /** Asks for a destination folder in the native picker and remembers it. */
  private async pickDestination(): Promise<RecentDirectory | null> {
    if (this.isMoving()) return null;
    try {
      const absPath = await this.desktop.pickFolder();
      if (!absPath) return null;
      const dest = { name: basename(absPath), absPath };
      await this.saveMoveDestination(dest);
      return dest;
    } catch (e) {
      this.snackBar.open(`Could not pick a destination: ${e}`, 'Close', { duration: 4000 });
      return null;
    }
  }

  async pickMoveDestination(folderPath: string) {
    const dest = await this.pickDestination();
    if (dest) await this.moveFolderTo(folderPath, dest);
  }

  /** Returns true if a destination was picked and the move started. */
  async pickFileMoveDestination(file: FileWithType): Promise<boolean> {
    const dest = await this.pickDestination();
    return dest ? this.moveFileTo(file, dest) : false;
  }

  /**
   * Moves a single file into `dest` (an OS move on the same drive). A file with the same
   * name already there is kept; the moved one gets a "name (1).ext" suffix.
   * Returns false if another move is still running.
   */
  moveFileTo(file: FileWithType, dest: RecentDirectory): boolean {
    if (this.isMoving()) return false;
    this.setFilesAndCache(this.files().filter((f) => f.path !== file.path));
    this.startMove(file.absPath, dest, null);
    return true;
  }

  /** Moves the folder at `folderPath` (relative to the root) into `dest`, after asking for its name. */
  async moveFolderTo(folderPath: string, dest: RecentDirectory) {
    if (this.isRootFolder(folderPath) || this.isMoving()) return;
    const srcAbs = this.folderAbsPath(folderPath);
    if (!srcAbs) return;

    // Confirm the name first (the folder can be renamed on the way)
    const dialogRef = this.dialog.open(MoveFolderDialogComponent, {
      data: {
        folderName: basename(folderPath),
        destName: dest.absPath,
        exists: (name: string) => this.desktop.pathExists(dest.absPath, name).catch(() => false),
      },
      width: '400px',
    });
    const newName: string | null | undefined = await firstValueFrom(dialogRef.afterClosed());
    if (!newName || this.isMoving()) return;

    this.leaveFolder(folderPath);
    this.removeFilesUnder(folderPath);
    this.startMove(srcAbs, dest, newName);
  }

  /** Runs a move in the background, with progress, so the UI stays usable meanwhile. */
  private startMove(srcAbs: string, dest: RecentDirectory, newName: string | null) {
    this.isMoving.set(true);
    this.moveFolderName.set(basename(srcAbs));
    this.moveProgress.set({ current: 0, total: 0 });
    this.runMove(srcAbs, dest, newName).finally(() => {
      this.moveProgress.set(null);
      this.isMoving.set(false);
      this.moveFolderName.set('');
    });
  }

  /** Moves a file or folder into `dest` (optionally renamed), then rescans the open root. */
  private async runMove(srcAbs: string, dest: RecentDirectory, newName: string | null) {
    const name = basename(srcAbs);
    try {
      // Progress messages can arrive after the move resolves; ignore those.
      await this.desktop.movePath(srcAbs, dest.absPath, newName, ({ done, total }) => {
        if (this.isMoving()) this.moveProgress.set({ current: done, total });
      });
      await this.saveMoveDestination(dest);
      this.snackBar.open(`Moved "${name}" to "${dest.name}"`, 'Close', { duration: 3500 });
    } catch (e) {
      this.snackBar.open(`Failed to move "${name}": ${e}`, 'Close', { duration: 5000 });
    }
    // Rescan so the view matches the disk (the destination may be inside this root,
    // or a failed cross-drive move may have left the source in place).
    await this.refreshCurrentRoot();
  }

  /** If the view is inside `folderPath` (about to be moved or deleted), steps out to its parent. */
  private leaveFolder(folderPath: string) {
    if (isInside(this.subPathFilter(), folderPath)) this.setNewDirectory(parentOf(folderPath));
  }

  /** Drops every file under `folderPath` from the view and the cache. */
  private removeFilesUnder(folderPath: string) {
    this.setFilesAndCache(this.files().filter((f) => !f.path.startsWith(folderPath + '/')));
  }

  private setFilesAndCache(files: FileWithType[]) {
    this.updateFileList(files);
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
      await this.syncWithDisk(root);
    } catch (e) {
      console.warn('Refresh after file operation failed', e);
    }
  }

  async pickNewDirectory() {
    this.isLoading.set(true);
    try {
      const absPath = await this.desktop.pickFolder();
      if (!absPath) return; // cancelled
      await this.openRoot({ name: basename(absPath), absPath });
    } catch (e) {
      this.snackBar.open(`Could not open the folder: ${e}`, 'Close', { duration: 4000 });
    } finally {
      this.isLoading.set(false);
    }
  }

  /** Reopens the app at a parent of the current folder, e.g. A\B when A\B\C is open. */
  async openParentFolder(absPath: string) {
    this.isLoading.set(true);
    try {
      const canon = await this.desktop.openParent(absPath);
      await this.openRoot({ name: basename(canon), absPath: canon });
    } catch (e) {
      this.snackBar.open(String(e), 'Close', { duration: 4000 });
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadRecentDirectory(dir: RecentDirectory) {
    this.isLoading.set(true);
    try {
      await this.desktop.checkRoot(dir.absPath);
      await this.openRoot(dir);
    } catch (e) {
      this.snackBar.open(String(e), 'Close', { duration: 4000 });
    } finally {
      this.isLoading.set(false);
    }
  }

  private async openRoot(root: RecentDirectory) {
    this.currentPath.set(root.name);
    this.currentRootAbs.set(root.absPath);
    this.setNewDirectory('');
    await this.saveRecentDirectory(root); // bump to top
    await this.loadDirectory(root);
  }

  /** Absolute path of a folder given its path relative to the root. */
  folderAbsPath(relativeFolder: string): string | null {
    const root = this.currentRootAbs();
    return root ? joinPath(root, relativeFolder) : null;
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

  /** Asks a yes/no question in a dialog. Resolves to true only if the user confirms. */
  private async confirm(data: ConfirmDialogData): Promise<boolean> {
    const dialogRef = this.dialog.open(ConfirmDialogComponent, { data, width: '420px' });
    return (await firstValueFrom(dialogRef.afterClosed())) === true;
  }

  /**
   * Asks first, then sends `absPath` to the Recycle Bin. If the Recycle Bin can't take it (some
   * external and network drives have none), offers to delete it permanently instead.
   * Returns false if the user backed out or the delete failed (after showing why).
   */
  private async confirmAndDelete(absPath: string, question: string): Promise<boolean> {
    const name = basename(absPath);
    if (!(await this.confirm({ title: 'Delete', message: question, confirmLabel: 'Delete' }))) {
      return false;
    }
    try {
      await this.desktop.deletePath(absPath);
      this.snackBar.open(`Moved "${name}" to the Recycle Bin`, 'Close', { duration: 3500 });
      return true;
    } catch (recycleError) {
      const permanently = await this.confirm({
        title: "Couldn't use the Recycle Bin",
        message: `"${name}" could not be moved to the Recycle Bin (${recycleError}). Delete it permanently instead? This can't be undone.`,
        confirmLabel: 'Delete permanently',
      });
      if (!permanently) return false;
      try {
        await this.desktop.deletePath(absPath, true);
        this.snackBar.open(`Deleted "${name}" permanently`, 'Close', { duration: 3500 });
        return true;
      } catch (e) {
        this.snackBar.open(`Could not delete "${name}": ${e}`, 'Close', { duration: 5000 });
        return false;
      }
    }
  }

  /** Deletes a subfolder (after confirming) and everything in it. */
  async deleteFolder(folderPath: string) {
    const abs = this.folderAbsPath(folderPath);
    if (!abs || this.isRootFolder(folderPath)) {
      this.snackBar.open("The opened folder itself can't be deleted here.", 'Close', {
        duration: 3500,
      });
      return;
    }
    const question = `Move the folder "${basename(abs)}" and all its contents to the Recycle Bin?`;
    if (!(await this.confirmAndDelete(abs, question))) return;
    this.leaveFolder(folderPath);
    this.removeFilesUnder(folderPath);
  }

  /** Deletes a file (after confirming). Returns false if nothing was deleted. */
  async deleteFile(file: FileWithType): Promise<boolean> {
    const question = `Move "${file.name}" to the Recycle Bin?`;
    if (!(await this.confirmAndDelete(file.absPath, question))) return false;
    this.setFilesAndCache(this.files().filter((f) => f.path !== file.path));
    return true;
  }

  /** Views a subfolder (path relative to the root); '' or '/' goes back to the root. */
  setNewDirectory(path: string) {
    this.displayService.pageIndex.set(0);
    this.subPathFilter.set(isRootPath(path) ? '' : path);
  }

  /** Views the folder that contains `file`. */
  goToFolder(file: FileWithType) {
    this.setNewDirectory(parentOf(file.path));
  }

  private async loadDirectory(root: RecentDirectory) {
    // Clear the previous folder's files so they never show under the new root
    this.directoryOrdered.set([]);
    this.files.set([]);

    // 1. Show the cached list right away, then pick up changes made since it was written
    try {
      const cached = await get<FileWithType[]>(this.cacheKeyFor(root));
      if (!this.isOpen(root)) return;
      if (cached && cached.length > 0) {
        this.updateFileList(cached);
        this.syncWithDisk(root).catch((e) => console.error('Background sync failed', e));
        return;
      }
    } catch (e) {
      console.warn('Failed to read from cache', e);
    }

    // 2. Nothing cached (first time): wait for the full scan
    await this.syncWithDisk(root);
  }

  /** Scans `root` on disk and, if it differs from what's shown, updates the view and the cache. */
  private async syncWithDisk(root: RecentDirectory) {
    const files = await this.desktop.scanDir(root.absPath);
    // The user may have opened another folder while this one was scanning
    if (!this.isOpen(root)) return;

    const shown = this.files();
    const isUnchanged =
      files.length === shown.length && files.every((file, i) => file.path === shown[i].path);
    if (isUnchanged) return;

    this.updateFileList(files);
    try {
      await set(this.cacheKeyFor(root), files);
    } catch (e) {
      console.warn('Failed to update cache', e);
    }
  }

  /** Replaces the file list and regroups it by folder, keeping the current (shuffled) folder order. */
  private updateFileList(files: FileWithType[]) {
    this.files.set(files);

    const byFolder = new Map<string, FileWithType[]>();
    for (const file of files) {
      const folder = parentOf(file.path) || ROOT_DIR;
      const group = byFolder.get(folder);
      if (group) group.push(file);
      else byFolder.set(folder, [file]);
    }

    // Folders already shown keep their position; new ones go to the end
    const ordered: DirectoryEntry[] = [];
    for (const [folder] of this.directoryOrdered()) {
      const group = byFolder.get(folder);
      if (group) {
        ordered.push([folder, group]);
        byFolder.delete(folder);
      }
    }
    for (const entry of byFolder) ordered.push(entry);
    this.directoryOrdered.set(ordered);
  }

  /** Shuffles the folder order. */
  randomize() {
    this.isLoading.set(true);
    // Timeout to yield the UI thread so the spinner shows
    setTimeout(() => {
      this.directoryOrdered.set(shuffle([...this.directoryOrdered()]));
      this.isLoading.set(false);
    }, 0);
  }
}
