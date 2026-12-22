// Builds release/My Daily Planner.app (local server + SQLite, needs Node.js on the Mac)
// and release/My Daily Planner - share.zip (the single portable file plus a short note).
// Run with: npm run app
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'release');
const NAME = 'My Daily Planner';
const APP = join(OUT, `${NAME}.app`);
const HTML = join(ROOT, 'dist', 'Planner.html');
const SERVER = join(ROOT, 'build', 'server.mjs');
const version = JSON.parse(execFileSync('node', ['-p', 'JSON.stringify(require("./package.json").version)'], { cwd: ROOT, encoding: 'utf8' }));

for (const f of [HTML, SERVER]) if (!existsSync(f)) throw new Error(`Missing ${f}. Run "npm run build" first.`);

const ICNS = join(OUT, '.AppIcon.icns');
rmSync(ICNS, { force: true });

/** nodes: { arm64: path, x86_64: path } to bundle Node.js, or {} to use the Mac's own. */
async function buildApp(APP, nodes) {
rmSync(APP, { recursive: true, force: true });
mkdirSync(join(APP, 'Contents', 'MacOS'), { recursive: true });
mkdirSync(join(APP, 'Contents', 'Resources'), { recursive: true });
cpSync(HTML, join(APP, 'Contents', 'Resources', 'Planner.html'));
cpSync(SERVER, join(APP, 'Contents', 'Resources', 'server.mjs'));

// ── icon: the header mark on its orange tile, rendered by Chrome, packed by iconutil ──
const iconHtml = `<!doctype html><html><body style="margin:0;background:transparent">
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF7A2E"/><stop offset="1" stop-color="#F04A05"/></linearGradient>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#g)"/>
  <g transform="translate(512 512) scale(24) translate(-12 -12)" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round">
    <path d="M12 2.5c.8 5.3 3.4 8 8.7 8.7v1.6c-5.3.8-8 3.4-8.7 8.7-.8-5.3-3.4-8-8.7-8.7v-1.6c5.3-.8 8-3.4 8.7-8.7z"/>
  </g>
</svg></body></html>`;
const tmp = join(OUT, '.icon');
  if (!existsSync(ICNS)) {
rmSync(tmp, { recursive: true, force: true });
const iconset = join(tmp, 'icon.iconset');
mkdirSync(iconset, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(iconHtml);
await page.screenshot({ path: join(tmp, 'icon-1024.png'), omitBackground: true });
await browser.close();
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const px = size * scale;
    const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`;
    execFileSync('sips', ['-z', String(px), String(px), join(tmp, 'icon-1024.png'), '--out', join(iconset, name)], { stdio: 'ignore' });
  }
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', ICNS]);
rmSync(tmp, { recursive: true, force: true });
  }
  cpSync(ICNS, join(APP, 'Contents', 'Resources', 'AppIcon.icns'));
  for (const [arch, bin] of Object.entries(nodes)) {
    cpSync(bin, join(APP, 'Contents', 'Resources', `node-${arch}`));
    chmodSync(join(APP, 'Contents', 'Resources', `node-${arch}`), 0o755);
  }

writeFileSync(join(APP, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${NAME}</string>
  <key>CFBundleDisplayName</key><string>${NAME}</string>
  <key>CFBundleIdentifier</key><string>local.my-daily-planner</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>planner</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
`);

// The launcher: start the bundled server if it is not already running, then open the planner.
// The server keeps running quietly in the background (loopback only) until logout or `Stop`.
writeFileSync(join(APP, 'Contents', 'MacOS', 'planner'), `#!/bin/bash
RES="$(cd "$(dirname "\${BASH_SOURCE[0]}")/../Resources" && pwd)"
PORT="\${PLANNER_PORT:-4178}"
URL="http://127.0.0.1:$PORT"
LOG_DIR="$HOME/Library/Logs/My Daily Planner"
mkdir -p "$LOG_DIR"

say_error() { /usr/bin/osascript -e "display dialog \\"$1\\" with title \\"My Daily Planner\\" buttons {\\"OK\\"} default button 1 with icon caution" >/dev/null 2>&1; }
is_up() { /usr/bin/curl -s -m 2 "$URL/api/health" 2>/dev/null | /usr/bin/grep -q '"app":"not-another-planner"'; }
open_planner() {
  if [ -d "/Applications/Google Chrome.app" ]; then /usr/bin/open -na "Google Chrome" --args --app="$URL" --window-size=1280,860
  else /usr/bin/open "$URL"; fi
}

if is_up; then open_planner; exit 0; fi

if /usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  say_error "Another program is already using port $PORT, so the planner cannot start. Quit that program and open the planner again."
  exit 1
fi

NODE=""
[ -x "$RES/node-$(uname -m)" ] && NODE="$RES/node-$(uname -m)"
[ -z "$NODE" ] && for c in "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node" "$HOME/.asdf/shims/node" "$HOME/.local/share/mise/shims/node" "$HOME/.nodenv/shims/node"; do
  if [ -n "$c" ] && [ -x "$c" ]; then NODE="$c"; break; fi
done
if [ -z "$NODE" ] && [ -d "$HOME/.nvm/versions/node" ]; then
  newest="$(ls -1 "$HOME/.nvm/versions/node" | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -n 1)"
  [ -x "$HOME/.nvm/versions/node/$newest/bin/node" ] && NODE="$HOME/.nvm/versions/node/$newest/bin/node"
fi
if [ -z "$NODE" ]; then
  say_error "My Daily Planner needs Node.js, which was not found on this Mac. Install the LTS version from nodejs.org, then open the planner again."
  exit 1
fi
if ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  say_error "My Daily Planner needs Node.js 22.13 or newer. This Mac has $("$NODE" -v). Install the LTS version from nodejs.org, then open the planner again."
  exit 1
fi

PLANNER_PORT="$PORT" PLANNER_HTML="$RES/Planner.html" nohup "$NODE" "$RES/server.mjs" >>"$LOG_DIR/server.log" 2>&1 &
disown

for _ in $(seq 1 240); do
  if is_up; then open_planner; exit 0; fi
  sleep 0.25
done
say_error "The planner did not start. Details are in ~/Library/Logs/My Daily Planner/server.log. Your data was not changed."
exit 1
`);
chmodSync(join(APP, 'Contents', 'MacOS', 'planner'), 0o755);

  // Ad-hoc signature so macOS treats the bundle as one unit (this is not Apple notarisation).
  execFileSync('codesign', ['--force', '--deep', '-s', '-', APP], { stdio: 'ignore' });
}

await buildApp(APP, {});

// ── the copy to share: one HTML file, no install, starts empty ──
const share = join(OUT, 'share');
rmSync(share, { recursive: true, force: true });
mkdirSync(share, { recursive: true });
cpSync(HTML, join(share, `${NAME}.html`));
writeFileSync(join(share, 'Read me first.txt'), `MY DAILY PLANNER

How to open
  Double-click "My Daily Planner.html". It opens in your web browser
  (Chrome, Safari, Edge or Firefox; Mac or Windows). Nothing to install.
  It works without internet.

First time
  It asks for your name and a few preferences. It starts completely empty.

Where your data is
  Only on your computer, inside the browser you opened the file with.
  Nothing is sent anywhere. There is no account.

Three things to know
  1. Keep the file in one place (for example your Documents folder) and
     always open it with the same browser. If you move the file or switch
     browser, the planner there starts empty.
  2. Make a backup now and then: Me > Backup & restore > Download backup.
     To get everything back, use "Restore from file" on the same screen.
  3. Clearing your browser's site data also clears the planner, so
     download a backup first.

Tip
  Bookmark the page, or keep the tab pinned, so it is one click away.
`);
const zip = join(OUT, `${NAME} - share.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-q', '-r', '-X', zip, '.'], { cwd: share });

// ── the Mac app to give away: same app with Node.js inside, so nothing has to be installed ──
// Official Node.js builds for Apple silicon and Intel, checked against the published SHA-256 list.
const cache = join(OUT, '.node-cache');
mkdirSync(cache, { recursive: true });
const BASE = 'https://nodejs.org/dist/latest-v22.x';
const sums = execFileSync('curl', ['-fsSL', `${BASE}/SHASUMS256.txt`], { encoding: 'utf8' });
const nodes = {};
for (const [arch, tag] of [['arm64', 'darwin-arm64'], ['x86_64', 'darwin-x64']]) {
  const line = sums.split('\n').find((l) => l.endsWith(`-${tag}.tar.gz`));
  if (!line) throw new Error(`No Node.js build listed for ${tag}.`);
  const [sha, file] = line.trim().split(/\s+/);
  const tgz = join(cache, file);
  if (!existsSync(tgz)) execFileSync('curl', ['-fsSL', `${BASE}/${file}`, '-o', tgz]);
  const got = execFileSync('shasum', ['-a', '256', tgz], { encoding: 'utf8' }).split(' ')[0];
  if (got !== sha) { rmSync(tgz); throw new Error(`Checksum mismatch for ${file}.`); }
  const dir = join(cache, file.replace('.tar.gz', ''));
  if (!existsSync(join(dir, 'bin', 'node'))) execFileSync('tar', ['-xzf', tgz, '-C', cache, `${file.replace('.tar.gz', '')}/bin/node`]);
  nodes[arch] = join(dir, 'bin', 'node');
  console.log(`Node:  ${file}`);
}
const give = join(OUT, 'for-mac', NAME);
rmSync(join(OUT, 'for-mac'), { recursive: true, force: true });
mkdirSync(give, { recursive: true });
await buildApp(join(give, `${NAME}.app`), nodes);
writeFileSync(join(give, 'Read me first.txt'), `MY DAILY PLANNER for Mac

Install
  1. Drag "My Daily Planner" to your Desktop or Applications folder.
  2. Open it. The first time, macOS will say it cannot check the app,
     because it was made by a friend and not bought from the App Store:
       - Click Done (not Move to Trash).
       - Open System Settings > Privacy & Security, scroll down, and
         click "Open Anyway" next to My Daily Planner. Confirm.
       - On older macOS: right-click the app, choose Open, then Open.
     You only do this once.

Using it
  Opening the app opens your planner in a window. Nothing else to
  install, no account, and it works without internet.
  The first time it asks for your name. It starts completely empty.

Your data
  Stays on this Mac only, in
    ~/Library/Application Support/Not Another Planner/
  Nothing is sent anywhere. Moving or replacing the app does not touch it.
  A backup is kept automatically each day you use it. You can also
  download one yourself: Me > Backup & restore > Download backup.

Good to know
  The planner keeps running quietly in the background after you close
  the window, so it opens instantly next time. It stops when you log out
  or restart.
`);
const giveZip = join(OUT, `${NAME} for Mac.zip`);
rmSync(giveZip, { force: true });
execFileSync('ditto', ['-c', '-k', '--keepParent', give, giveZip]);

console.log(`App:   ${APP}`);
console.log(`Mac:   ${giveZip}`);
console.log(`Share: ${zip}`);
