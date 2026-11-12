// Generates a throwaway folder of sample photos and videos for testing Louvre,
// so manual and automated tests never need your real files.
//
//   npm run sample-media            # creates ./sample-media (skips files that exist)
//   npm run sample-media -- --force # wipes and recreates it
//
// Requires ffmpeg on PATH. Each video plays a different tone so you can hear
// which one is making sound.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'sample-media');

if (process.argv.includes('--force')) rmSync(ROOT, { recursive: true, force: true });

try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
} catch {
  console.error('ffmpeg was not found on PATH. Install it (e.g. `winget install Gyan.FFmpeg`).');
  process.exit(1);
}

const SOURCES = ['testsrc2', 'smptebars', 'rgbtestsrc', 'mandelbrot', 'testsrc', 'pal75bars'];
const SIZES = ['1600x1000', '900x1400', '1200x1200', '1920x1080', '800x1200'];
let made = 0;

function ffmpeg(out, args) {
  if (existsSync(out)) return;
  mkdirSync(dirname(out), { recursive: true });
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, out]);
  made++;
}

function photo(rel, i) {
  const src = SOURCES[i % SOURCES.length];
  const size = SIZES[i % SIZES.length];
  // Shift the hue per image so neighbours look different.
  ffmpeg(join(ROOT, rel), [
    '-f',
    'lavfi',
    '-i',
    `${src}=s=${size}`,
    '-vf',
    `hue=h=${(i * 47) % 360}`,
    '-frames:v',
    '1',
    '-q:v',
    '4',
  ]);
}

function video(rel, i, seconds = 6) {
  const size = i % 2 ? '720x1280' : '1280x720';
  const tone = [220, 330, 440, 550, 660, 880][i % 6];
  ffmpeg(join(ROOT, rel), [
    '-f',
    'lavfi',
    '-i',
    `testsrc2=s=${size}:r=30:d=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${tone}:duration=${seconds}`,
    '-vf',
    `hue=h=${(i * 60) % 360}`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'veryfast',
    '-c:a',
    'aac',
    '-shortest',
  ]);
}

const pad = (n) => String(n).padStart(2, '0');

for (let i = 1; i <= 24; i++) photo(`Photos/photo-${pad(i)}.jpg`, i);
for (let i = 1; i <= 8; i++) photo(`Photos/Trip 2024/Day 1/beach-${pad(i)}.jpg`, i + 30);
for (let i = 1; i <= 6; i++) photo(`Photos/Trip 2024/Day 2/city-${pad(i)}.png`, i + 40);
for (let i = 1; i <= 6; i++)
  video(`Videos/clip-${pad(i)}-${[220, 330, 440, 550, 660, 880][i % 6]}hz.mp4`, i);
photo('Mixed/café ☕ photo.jpg', 50);
photo('Mixed/name with  spaces.jpg', 51);
video('Mixed/short clip.mp4', 52, 3);
photo('top-level.jpg', 53);

const notes = join(ROOT, 'Mixed', 'notes.txt');
if (!existsSync(notes))
  writeFileSync(notes, 'A non-media file. Louvre should ignore it in the grid.\n');

console.log(`${made} file(s) generated in ${ROOT}`);
