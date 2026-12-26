import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MIN_INLINE_FOLDER_PAGE_SIZE,
  computeFolderSlice,
  inlineFolderPageSize,
  slicePage,
} from './pagination.ts';

test('slicePage returns one page when pageSize > 0 and everything when pageSize is 0', () => {
  const items = [1, 2, 3, 4, 5];
  assert.deepEqual(slicePage(items, 0, 2), [1, 2]);
  assert.deepEqual(slicePage(items, 2, 2), [5]);
  assert.deepEqual(slicePage(items, 0, 0), [1, 2, 3, 4, 5]);
});

test('inlineFolderPageSize enforces a sensible minimum even when global pageSize is 0 or 1', () => {
  assert.equal(inlineFolderPageSize(0), MIN_INLINE_FOLDER_PAGE_SIZE);
  assert.equal(inlineFolderPageSize(1), MIN_INLINE_FOLDER_PAGE_SIZE);
  assert.equal(inlineFolderPageSize(200), 200);
});

test('computeFolderSlice caps collapsed folders to previewSize and reports hiddenCount', () => {
  const items = Array.from({ length: 24 }, (_, i) => i);
  const slice = computeFolderSlice(items, {
    previewSize: 5,
    inlinePage: undefined,
    folderPageSize: 50,
    streamLimit: 24,
  });
  assert.equal(slice.shown.length, 5);
  assert.equal(slice.hiddenCount, 19);
  assert.equal(slice.expanded, false);
  assert.equal(slice.hasMoreToStream, false);
});

test('computeFolderSlice pages huge expanded folders with bounded DOM size', () => {
  const items = Array.from({ length: 120 }, (_, i) => i);

  const first = computeFolderSlice(items, {
    previewSize: 5,
    inlinePage: 0,
    folderPageSize: 50,
    streamLimit: 24,
  });
  assert.equal(first.expanded, true);
  assert.equal(first.shown.length, 50);
  assert.equal(first.rangeStart, 1);
  assert.equal(first.rangeEnd, 50);
  assert.equal(first.hasPrevPage, false);
  assert.equal(first.hasNextPage, true);
  assert.equal(first.nextPageCount, 50);
  assert.equal(first.totalPages, 3);

  // Out-of-range inlinePage (e.g. after deleting items) clamps to the last page
  const last = computeFolderSlice(items, {
    previewSize: 5,
    inlinePage: 99,
    folderPageSize: 50,
    streamLimit: 24,
  });
  assert.equal(last.page, 2);
  assert.equal(last.shown.length, 20);
  assert.equal(last.rangeStart, 101);
  assert.equal(last.rangeEnd, 120);
  assert.equal(last.hasPrevPage, true);
  assert.equal(last.hasNextPage, false);
  assert.equal(last.nextPageCount, 0);
});

test('computeFolderSlice drops expanded state when everything already fits in previewSize', () => {
  const items = [1, 2, 3, 4];
  const slice = computeFolderSlice(items, {
    previewSize: 5,
    inlinePage: 0,
    folderPageSize: 50,
    streamLimit: 24,
  });
  assert.equal(slice.expanded, false);
  assert.equal(slice.shown.length, 4);
  assert.equal(slice.hiddenCount, 0);
});

test('computeFolderSlice streams progressively when previewSize is 0 ("all")', () => {
  const items = Array.from({ length: 5000 }, (_, i) => i);
  const initial = computeFolderSlice(items, {
    previewSize: 0,
    inlinePage: undefined,
    folderPageSize: 50,
    streamLimit: 24,
  });
  assert.equal(initial.shown.length, 24);
  assert.equal(initial.hasMoreToStream, true);

  const done = computeFolderSlice(items, {
    previewSize: 0,
    inlinePage: undefined,
    folderPageSize: 50,
    streamLimit: 5000,
  });
  assert.equal(done.shown.length, 5000);
  assert.equal(done.hasMoreToStream, false);
});
