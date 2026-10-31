import { Injectable, signal, computed } from '@angular/core';
import { FileWithType } from '../models/file.model';
import { FileSystemService } from './file-system.service';
import { FaceRecognitionService } from './face-recognition.service';
import { DisplayService } from './display.service';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MoveFolderDialogComponent } from '../components/move-folder-dialog/move-folder-dialog.component';
import { get, set } from 'idb-keyval';

export interface RecentDirectory {
  name: string;
  handle: FileSystemDirectoryHandle;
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

  private async saveRecentDirectory(handle: FileSystemDirectoryHandle) {
    const current = this.recentDirectories();
    const filtered = current.filter((d: RecentDirectory) => d.name !== handle.name);
    const updated = [{ name: handle.name, handle }, ...filtered].slice(0, 10);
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

  private async saveMoveDestination(handle: FileSystemDirectoryHandle) {
    const current = this.moveDestinations();
    const resolvedPath = await this.resolveDirectoryDisplayPath(handle);
    const filtered = current.filter((d: RecentDirectory) => d.name !== handle.name);
    const updated = [{ name: handle.name, handle, fullPath: resolvedPath }, ...filtered].slice(
      0,
      10,
    );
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
      const handle = await this.fileSystemService.openDirectory();
      if (handle) {
        await this.saveMoveDestination(handle);
        await this.moveCurrentFolder(handle);
      }
    } catch (e) {
      console.error('Error picking move destination directory', e);
    }
  }

  async moveCurrentFolder(destRootHandle: FileSystemDirectoryHandle) {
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
      // 1. Prompt for rename/confirmation first (blocking — needs user input)
      const renameDialogRef = this.dialog.open(MoveFolderDialogComponent, {
        data: {
          folderName: currentSubPath.split('/').pop()!,
          destHandle: destRootHandle,
        },
        width: '400px',
      });

      const targetDirName = await renameDialogRef.afterClosed().toPromise();
      if (!targetDirName) {
        // User cancelled
        return;
      }

      const options: FileSystemHandlePermissionDescriptor = { mode: 'readwrite' };
      if ((await destRootHandle.queryPermission(options)) !== 'granted') {
        if ((await destRootHandle.requestPermission(options)) !== 'granted') {
          console.warn('Permission denied for move destination directory');
          return;
        }
      }

      let rootHandle: FileSystemDirectoryHandle | null = null;
      for (const recent of this.recentDirectories()) {
        if (recent.name === this.currentPath()) {
          rootHandle = recent.handle;
          break;
        }
      }

      if (!rootHandle) {
        console.error('Could not find root directory handle for move operation');
        return;
      }

      const parts = currentSubPath.split('/');
      const sourceDirName = parts.pop()!;
      const parentPath = parts.join('/');

      let sourceParentHandle = rootHandle;
      if (parentPath) {
        sourceParentHandle = await this.fileSystemService.getDirectoryHandleByPath(
          rootHandle,
          parentPath,
        );
      }

      // 2. Start the background move — UI stays interactive from here
      this.isMoving.set(true);
      this.moveFolderName.set(currentSubPath.split('/').pop() || currentSubPath);
      this.moveProgress.set({ current: 0, total: 0 });

      // Navigate away from the folder being moved immediately
      const newPathSegment = parentPath ? parentPath : this.currentPath();
      this.setNewDirectory(newPathSegment);

      // Remove the moved folder's files from the view right away
      const remainingFiles = this.files_raw().filter(
        (f: FileWithType) => !f.path.startsWith(currentSubPath + '/'),
      );
      this.updateFileList(remainingFiles);
      this.files_original.set([...remainingFiles]);

      // Fire-and-forget the actual file copy + delete
      this.executeMoveInBackground(
        sourceParentHandle,
        sourceDirName,
        destRootHandle,
        targetDirName,
        rootHandle,
        remainingFiles,
      );
    } catch (e) {
      console.error('Error starting move operation', e);
      this.isMoving.set(false);
      this.moveProgress.set(null);
      this.moveFolderName.set('');
    }
  }

  private async executeMoveInBackground(
    sourceParentHandle: FileSystemDirectoryHandle,
    sourceDirName: string,
    destRootHandle: FileSystemDirectoryHandle,
    targetDirName: string,
    rootHandle: FileSystemDirectoryHandle,
    remainingFiles: FileWithType[],
  ) {
    try {
      await this.fileSystemService.moveDirectory(
        sourceParentHandle,
        sourceDirName,
        destRootHandle,
        targetDirName,
        (copied, total) => {
          this.moveProgress.set({ current: copied, total });
        },
      );
      await this.saveMoveDestination(destRootHandle);

      const cacheKey = `dir_cache_${rootHandle.name}`;
      await set(cacheKey, this.files_raw());
      this.snackBar.open(
        `Successfully moved "${sourceDirName}" to "${destRootHandle.name}"`,
        'Close',
        { duration: 3500 },
      );
    } catch (e) {
      console.error('Error during background move', e);
      this.snackBar.open(`Failed to move folder "${sourceDirName}"`, 'Close', { duration: 4000 });
    } finally {
      this.moveProgress.set(null);
      this.isMoving.set(false);
      this.moveFolderName.set('');
    }
  }

  async pickNewDirectory() {
    this.isLoading.set(true);
    try {
      const handle = await this.fileSystemService.openDirectory();
      this.currentPath.set(handle.name);
      this.subPathFilter.set(''); // Reset filter on new root selection
      await this.saveRecentDirectory(handle);
      await this.loadDirectory(handle);
      this.setNewDirectory(handle.name);
    } catch (e) {
      console.error('Error picking directory', e);
    } finally {
      this.isLoading.set(false);
    }
  }

  async loadRecentDirectory(handle: FileSystemDirectoryHandle) {
    this.isLoading.set(true);
    try {
      // Check permission
      const options: FileSystemHandlePermissionDescriptor = { mode: 'readwrite' };
      if ((await handle.queryPermission(options)) !== 'granted') {
        if ((await handle.requestPermission(options)) !== 'granted') {
          console.warn('Permission denied for recent directory');
          return;
        }
      }

      this.currentPath.set(handle.name);
      this.subPathFilter.set(''); // Reset filter
      await this.saveRecentDirectory(handle); // bump to top
      await this.loadDirectory(handle);
      this.setNewDirectory(handle.name);
    } catch (e) {
      console.error('Error loading recent directory', e);
    } finally {
      this.isLoading.set(false);
    }
    this.displayService.pageIndex.set(0);
  }

  isMedia(filename: string): boolean {
    const parts = filename.split('.');
    if (parts.length > 1) {
      return parts.at(-1)!.toLocaleLowerCase() in this.SUPPORTED_FILETYPES();
    }
    return false;
  }

  async deleteFolder(folderPath: string) {
    try {
      this.isLoading.set(true);

      let rootHandle: FileSystemDirectoryHandle | null = null;
      for (const recent of this.recentDirectories()) {
        if (recent.name === this.currentPath()) {
          rootHandle = recent.handle;
          break;
        }
      }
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

  private async loadDirectory(dirHandle: FileSystemDirectoryHandle) {
    this.directoryOrdered.set([]);
    const cacheKey = `dir_cache_${dirHandle.name}`;

    // 1. Try Cache First
    try {
      const cached = await get<FileWithType[]>(cacheKey);
      if (cached && cached.length > 0) {
        this.files_original.set([...cached]);
        this.updateFileList(cached);
        // Kick off background sync for new files AND missing face embeddings
        this.backgroundSync(dirHandle, cacheKey, cached).catch((e) =>
          console.error('Background sync failed', e),
        );
        return;
      }
    } catch (e) {
      console.warn('Failed to read from cache', e);
    }

    // 2. Full Load if no cache (first time)
    await this.scanDirectoryAndCache(dirHandle, cacheKey);
  }

  private async scanDirectoryAndCache(dirHandle: FileSystemDirectoryHandle, cacheKey: string) {
    const files: FileWithType[] = [];

    for await (const entry of this.fileSystemService.readDirectory(dirHandle)) {
      files.push({
        name: entry.handle.name,
        path: entry.path,
        handle: entry.handle,
        parentHandle: entry.parentHandle,
      });
    }

    this.files_original.set([...files]);
    this.updateFileList(files);

    try {
      await set(cacheKey, files);
    } catch (e) {
      console.warn('Failed to cache directory', e);
    }
  }

  private async backgroundSync(
    dirHandle: FileSystemDirectoryHandle,
    cacheKey: string,
    cachedFiles: FileWithType[] = [],
  ) {
    const files: FileWithType[] = [];
    const cachedFileMap = new Map(cachedFiles.map((f) => [f.path, f]));

    for await (const entry of this.fileSystemService.readDirectory(dirHandle)) {
      const cachedMatch = cachedFileMap.get(entry.path);
      files.push({
        name: entry.handle.name,
        path: entry.path,
        handle: entry.handle,
        parentHandle: entry.parentHandle,
        faces: cachedMatch?.faces,
      });
    }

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

    // Find the handle for the current path
    let rootHandle: FileSystemDirectoryHandle | null = null;
    for (const recent of this.recentDirectories()) {
      if (recent.name === this.currentPath()) {
        rootHandle = recent.handle;
        break;
      }
    }

    if (!rootHandle) {
      console.warn('Could not find root directory handle for scanning faces');
      return;
    }

    const cacheKey = `dir_cache_${rootHandle.name}`;
    this.isScanningFaces.set(true);
    try {
      await this.backgroundFaceSync(rootHandle, cacheKey);
    } catch (e) {
      console.error('Manual face scan failed', e);
    } finally {
      this.isScanningFaces.set(false);
      this.scanProgress.set(null);
    }
  }

  async clearAllFaces() {
    this.isLoading.set(true);
    let rootHandle: FileSystemDirectoryHandle | null = null;
    for (const recent of this.recentDirectories()) {
      if (recent.name === this.currentPath()) {
        rootHandle = recent.handle;
        break;
      }
    }

    if (!rootHandle) {
      console.warn('Could not find root directory handle for clearing faces');
      this.isLoading.set(false);
      return;
    }

    const cacheKey = `dir_cache_${rootHandle.name}`;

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

  private async backgroundFaceSync(dirHandle: FileSystemDirectoryHandle, cacheKey: string) {
    if (!this.faceRecognitionService.isReady()) {
      await this.faceRecognitionService.initialize();
    }

    const currentFiles = [...this.files_raw()];
    let hasUpdates = false;

    // Filter to those missing `faces`
    const imagesToProcess = currentFiles.filter(
      (f) => f.name.match(/\.(jpg|jpeg|png|webp|avif)$/i) && !f.faces && f.handle,
    );
    this.scanProgress.set({ current: 0, total: imagesToProcess.length });
    let processedCount = 0;

    // We process sequentially or in small batches to avoid blocking the main thread too heavily
    for (let i = 0; i < currentFiles.length; i++) {
      const file = currentFiles[i];

      // Only process images (skip video for now since extracting individual frames is much heavier)
      const isImage = file.name.match(/\.(jpg|jpeg|png|webp|avif)$/i);

      if (isImage && !file.faces && file.handle) {
        try {
          const fileData = await file.handle.getFile();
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
