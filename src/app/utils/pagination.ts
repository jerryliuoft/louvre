/** Pure pagination and progressive-rendering helpers for large folders. */

/** Items appended per animation frame when scrolling an uncapped ("all" / "no limit") grid. */
export const SCROLL_BATCH_SIZE = 60;

/** Initial items rendered per folder when "Folder preview size" is "all" in multi-folder view. */
export const INITIAL_FOLDER_STREAM_SIZE = 24;

/** Folders appended per animation frame when "Page size" is "no limit" in multi-folder view. */
export const FOLDER_STREAM_BATCH_SIZE = 20;

/** Minimum items per inline page when expanding a single folder inside multi-folder view. */
export const MIN_INLINE_FOLDER_PAGE_SIZE = 50;

/** Non-media files shown initially per folder before offering "+N more" (e.g. sidecar JSON/XMP). */
export const OTHER_FILES_PREVIEW_SIZE = 20;

/** Non-media files added per "Show more" click. */
export const OTHER_FILES_BATCH_SIZE = 100;

export interface FolderSlice<T> {
  shown: T[];
  total: number;
  /** 1-based index of the first shown item (0 when empty). */
  rangeStart: number;
  /** 1-based index of the last shown item. */
  rangeEnd: number;
  /** Collapsed preview: items hidden behind "+N more". */
  hiddenCount: number;
  /** True when this folder has been expanded inline beyond its preview size. */
  expanded: boolean;
  /** Clamped 0-based inline page index when expanded. */
  page: number;
  /** Total inline pages when expanded. */
  totalPages: number;
  hasPrevPage: boolean;
  hasNextPage: boolean;
  /** Items on the next inline page, for the end-of-grid "Next N" card. */
  nextPageCount: number;
  /** True when uncapped streaming still has items left below the fold. */
  hasMoreToStream: boolean;
}

/** Slices `items` to one page, or returns a shallow copy when `pageSize` is 0 ("no limit"). */
export function slicePage<T>(items: readonly T[], pageIndex: number, pageSize: number): T[] {
  if (pageSize <= 0) return items.slice();
  const start = Math.max(0, pageIndex) * pageSize;
  return items.slice(start, start + pageSize);
}

/** Page size used when expanding a folder inline inside multi-folder view. */
export function inlineFolderPageSize(globalPageSize: number): number {
  return Math.max(MIN_INLINE_FOLDER_PAGE_SIZE, globalPageSize);
}

/**
 * Computes which items of a folder row to render in multi-folder view:
 * - `previewSize === 0` ("all"): streams progressively up to `streamLimit` as the user scrolls.
 * - `inlinePage === undefined`: shows the `previewSize` preview plus a `+hiddenCount more` count.
 * - `inlinePage >= 0`: shows one bounded inline page (`folderPageSize` items) so even a 100k-item
 *   folder keeps DOM size constant and never buries the folders below it.
 */
export function computeFolderSlice<T>(
  items: readonly T[],
  options: {
    previewSize: number;
    inlinePage: number | undefined;
    folderPageSize: number;
    streamLimit: number;
  },
): FolderSlice<T> {
  const total = items.length;

  if (options.previewSize <= 0) {
    const shown = items.slice(0, Math.max(0, options.streamLimit));
    return {
      shown,
      total,
      rangeStart: shown.length ? 1 : 0,
      rangeEnd: shown.length,
      hiddenCount: 0,
      expanded: false,
      page: 0,
      totalPages: 1,
      hasPrevPage: false,
      hasNextPage: false,
      nextPageCount: 0,
      hasMoreToStream: shown.length < total,
    };
  }

  // If everything already fits in the preview, collapse controls are unnecessary
  if (options.inlinePage === undefined || total <= options.previewSize) {
    const shown = items.slice(0, options.previewSize);
    return {
      shown,
      total,
      rangeStart: shown.length ? 1 : 0,
      rangeEnd: shown.length,
      hiddenCount: Math.max(0, total - shown.length),
      expanded: false,
      page: 0,
      totalPages: 1,
      hasPrevPage: false,
      hasNextPage: false,
      nextPageCount: 0,
      hasMoreToStream: false,
    };
  }

  const size = Math.max(1, options.folderPageSize);
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(0, options.inlinePage), totalPages - 1);
  const start = page * size;
  const end = Math.min(total, start + size);
  const shown = items.slice(start, end);
  const hasNextPage = end < total;

  return {
    shown,
    total,
    rangeStart: shown.length ? start + 1 : 0,
    rangeEnd: end,
    hiddenCount: 0,
    expanded: true,
    page,
    totalPages,
    hasPrevPage: page > 0,
    hasNextPage,
    nextPageCount: hasNextPage ? Math.min(size, total - end) : 0,
    hasMoreToStream: false,
  };
}
