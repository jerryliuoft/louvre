// Builds the portable Louvre.exe (no installer) and copies it to ./release.
//
//   npm run desktop:build
//
// The exe runs as-is from anywhere; it only needs the WebView2 runtime, which ships with Windows 11.
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.platform === 'win32' ? 'louvre.exe' : 'louvre';
const out = join(REPO, 'release', process.platform === 'win32' ? 'Louvre.exe' : 'Louvre');

execSync('npx tauri build --no-bundle', { cwd: REPO, stdio: 'inherit' });
mkdirSync(dirname(out), { recursive: true });
copyFileSync(join(REPO, 'src-tauri', 'target', 'release', exe), out);
console.log(`\nPortable app: ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);
