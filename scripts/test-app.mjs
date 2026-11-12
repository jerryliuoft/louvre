// Launches Louvre against ./sample-media in an isolated test profile.
//
//   npm run desktop:test                # build a debug exe (frontend embedded, same CSP as release), then run it
//   npm run desktop:test -- --no-build  # reuse the last build
//   npm run desktop:test -- --keep      # keep the previous test profile (recent folders, caches)
//
// - The folder picker returns ./sample-media instead of opening a dialog (debug builds only).
// - WebView2 data lives in ./.test-profile, so your real recent folders and caches are untouched.
// - Remote debugging listens on http://127.0.0.1:9222; drive it with `node scripts/cdp.mjs`.
import { execSync, spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = join(REPO, 'sample-media');
const PROFILE = join(REPO, '.test-profile');
const EXE = join(
  REPO,
  'src-tauri',
  'target',
  'debug',
  process.platform === 'win32' ? 'louvre.exe' : 'louvre',
);
const args = process.argv.slice(2);

if (!existsSync(SAMPLES))
  execSync('node scripts/make-sample-media.mjs', { cwd: REPO, stdio: 'inherit' });
if (!args.includes('--no-build')) {
  execSync('npx tauri build --debug --no-bundle', { cwd: REPO, stdio: 'inherit' });
}
if (!args.includes('--keep')) rmSync(PROFILE, { recursive: true, force: true });

const app = spawn(EXE, [], {
  cwd: REPO,
  stdio: 'inherit',
  env: {
    ...process.env,
    LOUVRE_TEST_ROOT: SAMPLES,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222',
  },
});
console.log(`Louvre test app running (pid ${app.pid}); DevTools protocol on http://127.0.0.1:9222`);
app.on('exit', (code) => process.exit(code ?? 0));
