import { readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const groups = await Promise.all(entries.map(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? collect(path) : /\.test\.tsx?$/.test(entry.name) ? [relative(root, path)] : [];
  }));
  return groups.flat();
}
const files = (await collect(resolve(root, 'src'))).sort();
if (files.length === 0) throw new Error('No frontend test files found');
// Puppeteer does not discover a locally-installed Chrome on Windows by default.
// Keep browser tests runnable from the normal `npm test` entry point without
// requiring contributors to export a machine-specific variable first.
const windowsChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const testEnv = { ...process.env };
if (!testEnv.PUPPETEER_EXECUTABLE_PATH && process.platform === 'win32' && existsSync(windowsChrome)) {
  testEnv.PUPPETEER_EXECUTABLE_PATH = windowsChrome;
}
// Some legacy browser fixtures read CHROME_PATH directly rather than
// Puppeteer's variable. Keep both names aligned so `npm test` is the one
// reliable command for every browser fixture on Windows.
if (!testEnv.CHROME_PATH && process.platform === 'win32' && existsSync(windowsChrome)) {
  testEnv.CHROME_PATH = windowsChrome;
}
const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=2', '--test-timeout=120000', ...files], {
  cwd: root, stdio: 'inherit', shell: false, env: testEnv,
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = signal ? 1 : code ?? 1; });
