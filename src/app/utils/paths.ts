/** Pure path helpers. Relative paths use forward slashes; absolute paths keep the OS separator. */

/** Key of the group holding files that sit directly in the open folder. */
export const ROOT_DIR = '/';

/** True for the open folder itself ('' or '/'), as opposed to one of its subfolders. */
export function isRootPath(relativeFolder: string): boolean {
  return !relativeFolder || relativeFolder === ROOT_DIR;
}

const BACKSLASH = '\\';
const SEPARATOR = /[\\/]/;
const TRAILING_SEPARATORS = /[\\/]+$/;

/** Separator used by an absolute path (backslash on Windows). */
export function separatorOf(absPath: string): string {
  return absPath.includes(BACKSLASH) ? BACKSLASH : '/';
}

/** Last segment of an absolute or relative path, ignoring trailing separators. */
export function basename(path: string): string {
  return path.replace(TRAILING_SEPARATORS, '').split(SEPARATOR).pop() || path;
}

/** Folder part of a relative file path: "a/b/c.jpg" -> "a/b", "c.jpg" -> "". */
export function parentOf(relativePath: string): string {
  const lastSlash = relativePath.lastIndexOf('/');
  return lastSlash === -1 ? '' : relativePath.substring(0, lastSlash);
}

/** Joins a root's absolute path with a relative forward-slash path. */
export function joinPath(root: string, relative: string): string {
  if (isRootPath(relative)) return root;
  const sep = separatorOf(root);
  return root.replace(TRAILING_SEPARATORS, '') + sep + relative.split('/').join(sep);
}

/** True if `path` is `folder` or lies inside it (both relative). */
export function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + '/');
}

/**
 * Merges folders deeper than `keep` path segments into their ancestor at that depth, e.g. with
 * keep = 1, "a", "a/x" and "a/x/y" all end up in "a". Groups keep the order of their first
 * folder, so a shuffled list stays shuffled.
 */
export function groupByDepth<T>(dirs: [string, T[]][], keep: number): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const [path, files] of dirs) {
    const key = path === ROOT_DIR ? path : path.split('/').slice(0, keep).join('/') || ROOT_DIR;
    const group = groups.get(key);
    // No spread into push(): a folder can hold more files than a call can take arguments
    if (group) for (const file of files) group.push(file);
    else groups.set(key, [...files]);
  }
  return Array.from(groups.entries());
}

/**
 * The folders above an absolute path, outermost first. The first one is the drive (or the Unix
 * root) and isn't clickable: scanning a whole drive would take forever.
 */
export function ancestorsOf(
  absPath: string,
): { name: string; absPath: string; clickable: boolean }[] {
  const sep = separatorOf(absPath);
  const parts = absPath.replace(TRAILING_SEPARATORS, '').split(SEPARATOR).slice(0, -1); // drop the folder itself
  return parts.map((name, i) => ({
    name: name || sep, // a leading "" means a Unix root
    absPath: parts.slice(0, i + 1).join(sep) + (i === 0 ? sep : ''),
    clickable: i > 0,
  }));
}

/** Fisher-Yates shuffle, in place. */
export function shuffle<T>(array: T[]): T[] {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}
