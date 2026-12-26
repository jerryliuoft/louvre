// Unit tests for the pure helpers. Run with `npm test` (Node's built-in test runner, no extra packages).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMedia, isVideo } from '../models/file.model.ts';
import {
  ancestorsOf,
  basename,
  groupByDepth,
  isInside,
  isRootPath,
  joinPath,
  parentOf,
  separatorOf,
  shuffle,
} from './paths.ts';

test('isMedia accepts photos and videos in any letter case, and nothing else', () => {
  for (const name of ['a.jpg', 'A.JPEG', 'clip.Mp4', 'x.y.webp', 'movie.mkv']) {
    assert.equal(isMedia(name), true, name);
  }
  for (const name of ['notes.txt', 'archive.zip', 'jpg', 'no-extension', '']) {
    assert.equal(isMedia(name), false, name);
  }
});

test('isVideo is true only for video types', () => {
  assert.equal(isVideo('clip.MOV'), true);
  assert.equal(isVideo('photo.png'), false);
  assert.equal(isVideo('mp4'), false);
});

test('isRootPath treats "" and "/" as the open folder', () => {
  assert.equal(isRootPath(''), true);
  assert.equal(isRootPath('/'), true);
  assert.equal(isRootPath('Photos'), false);
});

test('a subfolder named like the root is still a subfolder', () => {
  // Root "Photos" containing "Photos": the old code compared names and mistook it for the root.
  assert.equal(isRootPath('Photos'), false);
  assert.equal(joinPath('D:\\Photos', 'Photos'), 'D:\\Photos\\Photos');
});

test('separatorOf and basename handle Windows and Unix paths', () => {
  assert.equal(separatorOf('D:\\Photos'), '\\');
  assert.equal(separatorOf('/home/me'), '/');
  assert.equal(basename('D:\\Photos\\Trip 2024\\'), 'Trip 2024');
  assert.equal(basename('/home/me/pics'), 'pics');
  assert.equal(basename('a/b/c'), 'c');
});

test('parentOf returns the folder of a relative path', () => {
  assert.equal(parentOf('a/b/c.jpg'), 'a/b');
  assert.equal(parentOf('c.jpg'), '');
  assert.equal(parentOf('a'), '');
});

test('joinPath uses the root separator', () => {
  assert.equal(joinPath('D:\\Photos', 'Trip/Day 1'), 'D:\\Photos\\Trip\\Day 1');
  assert.equal(joinPath('D:\\Photos\\', 'Trip'), 'D:\\Photos\\Trip');
  assert.equal(joinPath('/home/me', 'a/b'), '/home/me/a/b');
  assert.equal(joinPath('D:\\Photos', ''), 'D:\\Photos');
  assert.equal(joinPath('D:\\Photos', '/'), 'D:\\Photos');
});

test('isInside matches the folder and its descendants, not look-alike siblings', () => {
  assert.equal(isInside('a/b', 'a/b'), true);
  assert.equal(isInside('a/b/c', 'a/b'), true);
  assert.equal(isInside('a/bc', 'a/b'), false);
  assert.equal(isInside('', 'a'), false);
});

test('groupByDepth merges deeper folders into their ancestor and keeps order', () => {
  const dirs: [string, string[]][] = [
    ['b/x', ['3']],
    ['/', ['0']],
    ['a', ['1']],
    ['a/x/y', ['2']],
    ['b', ['4']],
  ];
  assert.deepEqual(groupByDepth(dirs, 1), [
    ['b', ['3', '4']],
    ['/', ['0']],
    ['a', ['1', '2']],
  ]);
  assert.deepEqual(groupByDepth(dirs, 2), [
    ['b/x', ['3']],
    ['/', ['0']],
    ['a', ['1']],
    ['a/x', ['2']],
    ['b', ['4']],
  ]);
  // The input is left untouched
  assert.deepEqual(dirs[0], ['b/x', ['3']]);
});

test('groupByDepth copes with a folder larger than the argument limit of a call', () => {
  const big = Array.from({ length: 300_000 }, (_, i) => i);
  const grouped = groupByDepth<number>(
    [
      ['a', [0]],
      ['a/x', big],
    ],
    1,
  );
  assert.equal(grouped[0][1].length, 300_001);
});

test('ancestorsOf lists parent folders; the drive is not clickable', () => {
  assert.deepEqual(ancestorsOf('D:\\A\\B\\C'), [
    { name: 'D:', absPath: 'D:\\', clickable: false },
    { name: 'A', absPath: 'D:\\A', clickable: true },
    { name: 'B', absPath: 'D:\\A\\B', clickable: true },
  ]);
  assert.deepEqual(ancestorsOf('/home/me'), [
    { name: '/', absPath: '/', clickable: false },
    { name: 'home', absPath: '/home', clickable: true },
  ]);
});

test('shuffle keeps every element', () => {
  const items = Array.from({ length: 50 }, (_, i) => i);
  assert.deepEqual(
    [...shuffle([...items])].sort((a, b) => a - b),
    items,
  );
});
