// `npm run planner` — the everyday command.
// Builds when the sources are newer than the build, then either opens the browser
// on an already running planner or starts the local server in the foreground.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ID = 'not-another-planner';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = join(root, 'dist', 'Planner.html');
const bundle = join(root, 'build', 'server.mjs');
const noOpen = process.argv.includes('--no-open');

const portText = process.env.PLANNER_PORT ?? '4178';
const port = Number(portText);
if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65535) {
  console.error(`PLANNER_PORT must be a port number, got "${portText}".`);
  process.exit(1);
}
const url = `http://127.0.0.1:${port}`;

function newestMtime(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === 'node_modules') continue;
    newest = Math.max(newest, newestMtime(join(path, entry.name)));
  }
  return newest;
}

function needsBuild() {
  if (!existsSync(html) || !existsSync(bundle)) return 'no build yet';
  const built = Math.min(statSync(html).mtimeMs, statSync(bundle).mtimeMs);
  const sources = ['src', 'server', 'index.html', 'vite.config.ts', 'package.json', join('scripts', 'build-server.mjs')];
  const newest = Math.max(...sources.map((s) => newestMtime(join(root, s))));
  return newest > built ? 'sources changed' : null;
}

function runBuild(why) {
  console.log(`Building the planner (${why}) …`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = spawnSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit' });
  if (r.error || r.status !== 0) {
    console.error(`\nThe build failed${r.error ? ` (${r.error.message})` : ''}. Nothing was started and your data was not touched.`);
    process.exit(1);
  }
  if (!existsSync(html) || !existsSync(bundle)) {
    console.error('\nThe build finished but dist/Planner.html or build/server.mjs is missing.');
    process.exit(1);
  }
}

/** true when something accepts TCP connections on the port. */
function portBusy() {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (busy) => {
      socket.destroy();
      done(busy);
    };
    socket.setTimeout(1500, () => finish(true));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function getJson(path) {
  try {
    const res = await fetch(url + path, { signal: AbortSignal.timeout(2000), cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function isPlanner() {
  const health = await getJson('/api/health');
  return !!health && health.app === APP_ID && health.ok === true;
}

function openBrowser() {
  if (noOpen) return;
  if (process.platform !== 'darwin') {
    console.log(`Open ${url} in your browser.`);
    return;
  }
  const child = spawn('open', [url], { stdio: 'ignore', detached: true });
  child.on('error', () => console.log(`Open ${url} in your browser.`));
  child.unref();
}

async function describe() {
  const info = await getJson('/api/info');
  console.log('');
  console.log(`  Planner    ${url}`);
  if (info?.location) console.log(`  Database   ${info.location}`);
  if (info?.backupsLocation) console.log(`  Backups    ${info.backupsLocation}`);
}

// 1. build when missing or older than the sources
const why = needsBuild();
if (why) runBuild(why);

// 2. already running? then just open it. Never start a second server or another database.
if (await portBusy()) {
  if (await isPlanner()) {
    console.log('The planner is already running.');
    await describe();
    if (why) console.log('\n  Note: the app was rebuilt. Reload the page; restart the planner to pick up server changes.');
    console.log('');
    openBrowser();
    process.exit(0);
  }
  console.error(
    `Port ${port} on 127.0.0.1 is in use by another program, so the planner cannot start there.\n` +
      `Quit that program (find it with: lsof -nP -iTCP:${port} -sTCP:LISTEN) and try again,\n` +
      'or choose another port for this run:  PLANNER_PORT=4180 npm run planner\n' +
      'Nothing was started and no other database was used.',
  );
  process.exit(1);
}

// 3. start the server in the foreground
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bundle], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PLANNER_PORT: String(port) },
});

let exited = false;
child.on('exit', (code, signal) => {
  exited = true;
  process.exit(code ?? (signal ? 0 : 1));
});
child.on('error', (e) => {
  console.error(`Could not start the planner server: ${e.message}`);
  process.exit(1);
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (!exited) child.kill(signal === 'SIGHUP' ? 'SIGTERM' : signal);
  });
}

let ready = false;
for (let i = 0; i < 100 && !exited; i++) {
  if (await isPlanner()) {
    ready = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 100));
}
if (!ready) {
  if (!exited) {
    console.error('The planner server did not answer within 10 seconds. Stopping it.');
    child.kill('SIGTERM');
  }
  process.exitCode = 1;
} else {
  await describe();
  console.log('  Stop       press Ctrl+C here, or close this Terminal window');
  console.log('');
  openBrowser();
}
