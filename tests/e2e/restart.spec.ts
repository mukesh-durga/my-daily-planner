// Server mode durability, honesty about failed saves, snapshots, network hardening,
// multi-tab consistency and the everyday launcher. Every test starts its OWN server
// process on a private port with a private temp data directory (never the config's
// webServer, never the everyday port 4178 or its data).
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { checkBackupText } from '../../src/domain/backup';
import { buildFixtureBackup } from '../fixture';
import { ROOT } from './helpers';
import {
  addListItem, apiGet, apiPost, apiReplace, completeSetup, countAll, expectSaved, goTab, normalize, removeDir, startLauncher, startServer,
  stop, tempDir, waitDown, waitUp, writeJournal, type Spawned,
} from './portable-helpers';

const PORT_A = 4193;
const PORT_B = 4194;
const PORT_LAUNCHER = 4196;

const servers: Spawned[] = [];
const dirs: string[] = [];
const contexts: BrowserContext[] = [];

function dir(prefix: string): string {
  const d = tempDir(prefix);
  dirs.push(d);
  return d;
}

async function serve(port: number, dataDir: string): Promise<Spawned> {
  const s = await startServer(port, dataDir);
  servers.push(s);
  return s;
}

async function openPage(browser: Browser, url: string, context?: BrowserContext): Promise<Page> {
  const ctx = context ?? (await browser.newContext({ baseURL: url }));
  if (!context) contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto(`${url}/#today`);
  await page.locator('.header').waitFor();
  return page;
}

test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => {});
  for (const s of servers.splice(0)) await stop(s).catch(() => {});
  for (const d of dirs.splice(0)) removeDir(d);
});

/** A blank planner that finished setup, written through the API of a private server. */
async function seedBlankAt(url: string) {
  const data = Object.fromEntries(Object.keys(buildFixtureBackup().data).map((k) => [k, [] as unknown[]]));
  data.settings = [{ ...(buildFixtureBackup().data.settings[0] as object), captureDraft: '', currentBookId: null, lastBackupAt: null }];
  await apiReplace(url, data);
}

function rawTask(id: string, title: string, order: number) {
  const at = new Date().toISOString();
  return { id, title, notes: '', date: null, time: null, durationMin: null, rrule: null, order, source: '', createdAt: at, updatedAt: at };
}

const titles = (records: Record<string, unknown[]>) => ((records.tasks ?? []) as Array<{ title: string }>).map((t) => t.title).sort();

test('data written through the UI survives a clean stop, a hard kill and restarts — no reset, no demo data', async ({ browser }) => {
  const dataDir = join(dir('restart'), 'data');
  let server = await serve(PORT_A, dataDir);

  // a brand-new database is empty: first run, nothing invented
  expect(countAll((await apiGet(server.url, '/api/state')).records)).toBe(0);
  const page = await openPage(browser, server.url);
  await expect(page.getByTestId('setup-name')).toHaveValue('Mukesh');
  await completeSetup(page);
  await expect(page.getByTestId('list-item')).toHaveCount(0);
  await expect(page.getByTestId('plan-item')).toHaveCount(0);
  await addListItem(page, 'Survives a restart');
  await writeJournal(page, 'Written before the server stopped.');
  await expectSaved(page);
  await goTab(page, 'me');
  await expect(page.getByTestId('me-storage-mode')).toHaveText('Local database (SQLite)');
  await expect(page.locator('.me-storage')).toContainText(join(dataDir, 'planner.sqlite'));
  const before = await apiGet(server.url, '/api/state');
  expect(Object.keys(before.records).filter((c) => before.records[c].length).sort()).toEqual(['journal', 'settings', 'targets', 'tasks']);
  expect(titles(before.records)).toEqual(['Survives a restart']);

  // clean stop → start on the same data directory
  await stop(server);
  expect(server.output()).toContain('Your data is saved');
  expect(existsSync(join(dataDir, 'planner.sqlite'))).toBe(true);
  server = await serve(PORT_A, dataDir);
  let after = await apiGet(server.url, '/api/state');
  expect(after.revision).toBe(before.revision);
  expect(normalize(after.records)).toEqual(normalize(before.records));

  await page.goto(`${server.url}/#today`);
  await page.locator('.header').waitFor();
  await expect(page.getByTestId('setup')).toHaveCount(0);
  await expect(page.getByTestId('greeting-name')).toContainText('Mukesh');
  await expect(page.getByTestId('list-item')).toHaveCount(1);
  await expect(page.getByTestId('list-item').filter({ hasText: 'Survives a restart' })).toBeVisible();
  await expect(page.getByTestId('journal-input')).toHaveValue('Written before the server stopped.');

  // hard kill right after the UI reports "saved": the acknowledged write must be on disk
  await addListItem(page, 'Acknowledged just before a crash');
  await expectSaved(page);
  await stop(server, 'SIGKILL');
  server = await serve(PORT_A, dataDir);
  after = await apiGet(server.url, '/api/state');
  expect(titles(after.records)).toEqual(['Acknowledged just before a crash', 'Survives a restart']);
  expect(after.revision).toBe(before.revision + 1);
  await page.reload();
  await page.locator('.header').waitFor();
  await expect(page.getByTestId('setup')).toHaveCount(0);
  await expect(page.getByTestId('list-item')).toHaveCount(2);
  await expect(page.getByTestId('list-count')).toHaveText('2 open');
});

test('a failed write is shown as NOT saved, never as saved, and saving recovers when the server returns', async ({ browser }) => {
  const dataDir = join(dir('failed-write'), 'data');
  let server = await serve(PORT_A, dataDir);
  await seedBlankAt(server.url);
  const page = await openPage(browser, server.url);
  await addListItem(page, 'Saved while the server was up');
  await expectSaved(page);
  const revisionBefore = (await apiGet(server.url, '/api/revision')).revision;

  // record every state the save indicator goes through from here on
  await page.evaluate(() => {
    const dot = document.querySelector('.header .save-dot')!;
    const seen: string[] = ((window as any).__saveStates = []);
    new MutationObserver(() => seen.push(dot.getAttribute('aria-label') ?? '')).observe(dot, { attributes: true, attributeFilter: ['aria-label'] });
  });

  await stop(server, 'SIGKILL');
  await addListItem(page, 'Typed while the server was down');

  const banner = page.locator('.banner.error');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Not saved.');
  await expect(banner).toContainText('only in this window');
  await expect(banner).toContainText('not reachable');
  await expect(page.locator('.header .save-dot')).toHaveAttribute('aria-label', /^Not saved: /);
  await expect(page.locator('.header .save-dot')).toHaveClass(/error/);
  await writeJournalWhileDown(page);
  await goTab(page, 'me');
  await expect(page.getByTestId('me-save-state')).toHaveText('Not saved');
  await expect(page.locator('.me-storage .me-error')).toContainText('NOT SAVED.');
  // a manual retry against a dead server still does not claim success
  await banner.getByRole('button', { name: 'Retry' }).click();
  await page.waitForTimeout(1500);
  await expect(banner).toBeVisible();
  await expect(page.getByTestId('me-save-state')).toHaveText('Not saved');
  const seenWhileDown: string[] = await page.evaluate(() => (window as any).__saveStates);
  expect(seenWhileDown.length).toBeGreaterThan(0);
  expect(seenWhileDown).not.toContain('All changes saved');
  // the unsaved edit is still on screen (kept in this window) …
  await goTab(page, 'today');
  await expect(page.getByTestId('list-item').filter({ hasText: 'Typed while the server was down' })).toBeVisible();
  await expect(page.getByTestId('journal-state')).toHaveText('not saved');

  // … and the server comes back on the same database, which never saw it
  server = await serve(PORT_A, dataDir);
  const stateBack = await apiGet(server.url, '/api/state');
  expect(stateBack.revision).toBe(revisionBefore);
  expect(titles(stateBack.records)).toEqual(['Saved while the server was up']);

  // saving recovers (Retry button, or the automatic retry if it got there first)
  await banner.getByRole('button', { name: 'Retry' }).click({ timeout: 5000 }).catch(() => {});
  await expect(banner).toHaveCount(0, { timeout: 45_000 });
  await expectSaved(page);
  await expect(page.getByTestId('journal-state')).toHaveText('saved');
  const recovered = await apiGet(server.url, '/api/state');
  expect(titles(recovered.records)).toEqual(['Saved while the server was up', 'Typed while the server was down']);
  expect((recovered.records.journal as Array<{ text: string }>).map((j) => j.text)).toEqual(['Typed during the outage.']);
  await page.reload();
  await page.locator('.header').waitFor();
  await expect(page.getByTestId('list-item')).toHaveCount(2);
  await expect(page.getByTestId('journal-input')).toHaveValue('Typed during the outage.');
});

async function writeJournalWhileDown(page: Page) {
  await page.getByTestId('journal-input').fill('Typed during the outage.');
  await page.getByTestId('journal-input').blur();
  await expect(page.getByTestId('journal-state')).toHaveText('not saved');
}

test('automatic and safety snapshots are written as real backup files and retention is bounded', async ({ browser }) => {
  const dataDir = join(dir('snapshots'), 'data');
  const backups = join(dataDir, 'backups');
  let server = await serve(PORT_A, dataDir);
  const snapshotFiles = () => readdirSync(backups).filter((n) => /^planner-snapshot-.*\.json$/.test(n)).sort();
  const dailies = () => snapshotFiles().filter((n) => n.endsWith('-daily.json'));

  // an empty database has nothing to protect yet
  expect(snapshotFiles()).toEqual([]);

  // the first real write of the day produces the automatic daily snapshot
  const page = await openPage(browser, server.url);
  await completeSetup(page);
  await addListItem(page, 'In the first snapshot era');
  await expectSaved(page);
  expect(dailies()).toHaveLength(1);
  const now = new Date();
  const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  expect(dailies()[0]).toMatch(/^planner-snapshot-\d{8}-\d{6}-daily\.json$/);
  const dailyText = readFileSync(join(backups, dailies()[0]), 'utf8');
  const dailyCheck = checkBackupText(dailyText);
  expect(dailyCheck.ok).toBe(true);
  expect(JSON.parse(dailyText).mode).toBe('server');
  expect(statSync(join(backups, dailies()[0])).mode & 0o077).toBe(0); // private to the user
  // more writes on the same day do not pile up dailies
  await addListItem(page, 'Second write, same day');
  await expectSaved(page);
  expect(dailies()).toHaveLength(1);

  // a restart on the same day does not add another daily either
  await stop(server);
  server = await serve(PORT_A, dataDir);
  expect(dailies()).toHaveLength(1);
  await stop(server);

  // plant 20 older dailies and unrelated files, then make the server prune
  const realDaily = dailies()[0];
  const planted: string[] = [];
  for (let d = 1; d <= 20; d++) {
    const name = `planner-snapshot-202601${String(d).padStart(2, '0')}-030000-daily.json`;
    writeFileSync(join(backups, name), dailyText);
    planted.push(name);
  }
  writeFileSync(join(backups, 'my-own-notes.txt'), 'keep me');
  writeFileSync(join(backups, 'planner-snapshot-not-a-real-one.json'), '{}');
  server = await serve(PORT_A, dataDir);

  const made: string[] = [];
  for (let i = 0; i < 13; i++) {
    const res = await apiPost(server.url, '/api/snapshots', { reason: 'manual' });
    expect(res.status).toBe(200);
    expect(res.json.id).toMatch(/^planner-snapshot-\d{8}-\d{6}-manual\.json$/);
    made.push(res.json.id);
  }
  expect(new Set(made).size).toBe(13); // never overwrites an earlier snapshot

  // retention: newest 14 dailies, newest 10 of everything else; unrelated files untouched
  const keptDaily = dailies().filter((n) => /^planner-snapshot-\d{8}-\d{6}-daily\.json$/.test(n));
  expect(keptDaily).toHaveLength(14);
  expect(keptDaily).toContain(realDaily);
  expect(realDaily).toContain(`planner-snapshot-${today}-`);
  expect(keptDaily.filter((n) => n !== realDaily)).toEqual(planted.slice(-13));
  expect(keptDaily).not.toContain(planted[0]);
  const manual = snapshotFiles().filter((n) => n.endsWith('-manual.json'));
  expect(manual).toEqual(made.slice(-10).sort());
  expect(readFileSync(join(backups, 'my-own-notes.txt'), 'utf8')).toBe('keep me');
  expect(existsSync(join(backups, 'planner-snapshot-not-a-real-one.json'))).toBe(true);
  expect(readdirSync(backups).filter((n) => n.startsWith('.tmp-'))).toEqual([]);

  // the API lists exactly the valid files and never serves anything outside the folder
  const listed: Array<{ id: string }> = await apiGet(server.url, '/api/snapshots');
  expect(listed.map((s) => s.id).sort()).toEqual([...keptDaily, ...manual].sort());
  for (const bad of ['..%2Fplanner.sqlite', 'planner-snapshot-not-a-real-one.json', 'my-own-notes.txt']) {
    const res = await fetch(`${server.url}/api/snapshots/${bad}`);
    expect(res.status, bad).toBe(400);
  }

  // a restore takes a safety snapshot of what it replaces, and the newest manual one restores through the UI
  const beforeRestore = (await apiGet(server.url, '/api/state')).records;
  await apiReplace(server.url, buildFixtureBackup().data as Record<string, unknown[]>);
  const safety = snapshotFiles().filter((n) => n.endsWith('-before-restore.json'));
  expect(safety).toHaveLength(1);
  const safetyCheck = checkBackupText(readFileSync(join(backups, safety[0]), 'utf8'));
  expect(safetyCheck.ok).toBe(true);
  if (safetyCheck.ok) expect(normalize(safetyCheck.backup.data)).toEqual(normalize(beforeRestore));

  // This page still shows what it loaded before the API restore above. Restoring from such a
  // stale window is refused in plain words and replaces nothing …
  await goTab(page, 'me');
  const row = page.getByTestId('snapshot-row').filter({ hasText: 'Before a restore' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /^Restore / }).click();
  await expect(page.getByTestId('restore-preview')).toBeVisible();
  const revisionBefore = (await apiGet(server.url, '/api/revision')).revision;
  await page.getByTestId('restore-confirm').click();
  const failure = page.getByTestId('restore-preview').getByRole('alert');
  await expect(failure).toContainText('Restore failed. Nothing was replaced.');
  await expect(failure).toContainText('changed in another window');
  await expect(failure).toContainText('Reload this page');
  expect((await apiGet(server.url, '/api/revision')).revision).toBe(revisionBefore);
  expect(normalize((await apiGet(server.url, '/api/state')).records)).toEqual(normalize(buildFixtureBackup().data));
  expect(snapshotFiles().filter((n) => n.endsWith('-before-restore.json'))).toHaveLength(1); // the refused attempt left no snapshot behind

  // … and after a reload the same snapshot restores through the UI
  await page.reload();
  await page.locator('.header').waitFor();
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /^Restore / }).click();
  await expect(page.getByTestId('restore-preview')).toBeVisible();
  await page.getByTestId('restore-confirm').click();
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);
  await expectSaved(page);
  expect(snapshotFiles().filter((n) => n.endsWith('-before-restore.json'))).toHaveLength(2);
  expect(normalize((await apiGet(server.url, '/api/state')).records)).toEqual(normalize(beforeRestore));
  // still bounded after all of that
  expect(dailies().length).toBeLessThanOrEqual(14);
  expect(snapshotFiles().filter((n) => !n.endsWith('-daily.json') && n !== 'planner-snapshot-not-a-real-one.json').length).toBeLessThanOrEqual(10);
});

interface RawResponse {
  status: number;
  body: string;
}

function raw(port: number, method: string, path: string, headers: Record<string, string>, body?: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...(body !== undefined ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}), ...headers } }, (res) => {
      let text = '';
      res.on('data', (d: Buffer) => (text += d.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(1500, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

test('the server listens on loopback only and refuses foreign, header-less and malformed mutations', async () => {
  const server = await serve(PORT_A, join(dir('hardening'), 'data'));
  await seedBlankAt(server.url);
  const start = await apiGet(server.url, '/api/state');
  const good = { Host: `127.0.0.1:${PORT_A}`, 'X-Planner': '1', 'Content-Type': 'application/json' };
  const commit = (n: number) => JSON.stringify({ baseRevision: start.revision, ops: [{ c: 'tasks', id: `evil-${n}`, v: rawTask(`evil-${n}`, `Injected ${n}`, n) }] });
  const replace = JSON.stringify({ baseRevision: start.revision, data: {}, reason: 'reset' });

  // bound to 127.0.0.1 only
  const listening = execFileSync('lsof', ['-nP', '-a', '-p', String(server.pid), '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.includes('(LISTEN)'));
  expect(listening).toHaveLength(1);
  expect(listening[0]).toContain(`TCP 127.0.0.1:${PORT_A} (LISTEN)`);
  expect(await canConnect('127.0.0.1', PORT_A)).toBe(true);
  expect(await canConnect('::1', PORT_A)).toBe(false);
  const lan = Object.values(networkInterfaces()).flat().filter((i) => i && !i.internal && i.family === 'IPv4').map((i) => i!.address);
  for (const address of lan) expect(await canConnect(address, PORT_A), `reachable on ${address}`).toBe(false);

  const rejected: Array<[string, Promise<RawResponse>, number, RegExp]> = [
    ['foreign Origin', raw(PORT_A, 'POST', '/api/commit', { ...good, Origin: 'https://evil.example' }, commit(1)), 403, /Cross-origin/],
    ['Origin on another local port', raw(PORT_A, 'POST', '/api/commit', { ...good, Origin: 'http://127.0.0.1:9999' }, commit(2)), 403, /Cross-origin/],
    ['Origin "null" (file:// page or sandboxed frame)', raw(PORT_A, 'POST', '/api/commit', { ...good, Origin: 'null' }, commit(3)), 403, /Cross-origin/],
    ['foreign Host (DNS rebinding)', raw(PORT_A, 'POST', '/api/commit', { ...good, Host: `evil.example:${PORT_A}` }, commit(4)), 403, /Host/],
    ['Host without the port', raw(PORT_A, 'POST', '/api/commit', { ...good, Host: 'evil.example' }, commit(5)), 403, /Host/],
    ['missing X-Planner header', raw(PORT_A, 'POST', '/api/commit', { Host: good.Host, 'Content-Type': 'application/json' }, commit(6)), 403, /X-Planner/],
    ['wrong X-Planner value', raw(PORT_A, 'POST', '/api/commit', { ...good, 'X-Planner': 'yes' }, commit(7)), 403, /X-Planner/],
    ['form content type (simple cross-site POST)', raw(PORT_A, 'POST', '/api/commit', { ...good, 'Content-Type': 'text/plain' }, commit(8)), 415, /Content-Type/],
    ['foreign Origin on replace', raw(PORT_A, 'POST', '/api/replace', { ...good, Origin: 'https://evil.example' }, replace), 403, /Cross-origin/],
    ['header-less replace', raw(PORT_A, 'POST', '/api/replace', { Host: good.Host, 'Content-Type': 'application/json' }, replace), 403, /X-Planner/],
    ['header-less snapshot', raw(PORT_A, 'POST', '/api/snapshots', { Host: good.Host, 'Content-Type': 'application/json' }, '{}'), 403, /X-Planner/],
    ['invalid record', raw(PORT_A, 'POST', '/api/commit', good, JSON.stringify({ baseRevision: start.revision, ops: [{ c: 'tasks', id: 'x', v: { id: 'x', title: 7 } }] })), 400, /Rejected/],
    ['unknown collection', raw(PORT_A, 'POST', '/api/commit', good, JSON.stringify({ baseRevision: start.revision, ops: [{ c: 'secrets', id: 'x', v: { id: 'x' } }] })), 400, /Rejected/],
    ['not JSON', raw(PORT_A, 'POST', '/api/commit', good, '{nope'), 400, /JSON/],
    ['other verb', raw(PORT_A, 'DELETE', '/api/state', good), 405, /not allowed/],
    ['cross-origin read', raw(PORT_A, 'GET', '/api/state', { Host: good.Host, Origin: 'https://evil.example' }), 403, /Cross-origin/],
    ['read with a foreign Host', raw(PORT_A, 'GET', '/api/state', { Host: 'evil.example' }), 403, /Host/],
  ];
  for (const [name, pending, status, message] of rejected) {
    const res = await pending;
    expect(res.status, name).toBe(status);
    expect(res.body, name).toMatch(message);
  }

  // none of it changed anything
  const after = await apiGet(server.url, '/api/state');
  expect(after.revision).toBe(start.revision);
  expect(normalize(after.records)).toEqual(normalize(start.records));

  // no permissive CORS, and the page itself forbids outside connections
  const state = await fetch(`${server.url}/api/state`);
  expect(state.headers.get('access-control-allow-origin')).toBeNull();
  const html = await fetch(`${server.url}/`);
  expect(html.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(html.headers.get('content-security-policy')).toContain("connect-src 'self'");

  // the same mutation with the app's own headers (and its own Origin) is accepted
  const ok = await raw(PORT_A, 'POST', '/api/commit', { ...good, Origin: `http://127.0.0.1:${PORT_A}` }, commit(99));
  expect(ok.status).toBe(200);
  expect(titles((await apiGet(server.url, '/api/state')).records)).toEqual(['Injected 99']);
});

test('two tabs on one server stay in sync, and a stale write is merged or rejected — never silently lost', async ({ browser }) => {
  const server = await serve(PORT_B, join(dir('tabs'), 'data'));
  await seedBlankAt(server.url);
  const context = await browser.newContext({ baseURL: server.url });
  contexts.push(context);
  const a = await openPage(browser, server.url, context);
  const b = await openPage(browser, server.url, context);
  const item = (page: Page, text: string) => page.getByTestId('list-item').filter({ hasText: text });

  // A → B without reloading B
  await addListItem(a, 'Typed in tab A');
  await expectSaved(a);
  await expect(item(b, 'Typed in tab A')).toBeVisible();
  // B → A, building on A's change
  await addListItem(b, 'Typed in tab B');
  await expectSaved(b);
  await expect(item(a, 'Typed in tab B')).toBeVisible();
  await a.getByTestId('water-plus').click();
  await expect(b.getByTestId('water-count')).toHaveText('1');
  await b.getByTestId('water-plus').click();
  await expect(a.getByTestId('water-count')).toHaveText('2');
  await expectSaved(a);
  await expectSaved(b);

  // a write neither tab was told about (another window / device): both tabs are now stale
  const stale = (await apiGet(server.url, '/api/revision')).revision;
  const outside = await apiPost(server.url, '/api/commit', { baseRevision: stale, ops: [{ c: 'tasks', id: 'outside-1', v: rawTask('outside-1', 'Written behind both tabs', 50) }] });
  expect(outside.status).toBe(200);

  // a raw write based on the old revision is refused outright and changes nothing
  const refused = await apiPost(server.url, '/api/commit', { baseRevision: stale, ops: [{ c: 'tasks', id: 'outside-2', v: rawTask('outside-2', 'Stale raw write', 51) }] });
  expect(refused.status).toBe(409);
  expect(refused.json.revision).toBe(stale + 1);
  expect(titles((await apiGet(server.url, '/api/state')).records)).not.toContain('Stale raw write');

  // tab A edits on top of its stale copy: the edit is merged with the outside write, nothing is dropped
  await addListItem(a, 'Typed in stale tab A');
  await expectSaved(a);
  await expect(a.locator('.banner.error')).toHaveCount(0);
  await expect(item(a, 'Written behind both tabs')).toBeVisible();
  await expect(item(a, 'Typed in tab B')).toBeVisible();
  for (const text of ['Typed in tab A', 'Typed in tab B', 'Written behind both tabs', 'Typed in stale tab A']) await expect(item(b, text)).toBeVisible();

  // simultaneous edits in both tabs: both land
  await Promise.all([addListItem(a, 'Race from A'), addListItem(b, 'Race from B')]);
  await expectSaved(a);
  await expectSaved(b);
  await expect(item(a, 'Race from B')).toBeVisible();
  await expect(item(b, 'Race from A')).toBeVisible();

  const final = await apiGet(server.url, '/api/state');
  expect(titles(final.records)).toEqual(['Race from A', 'Race from B', 'Typed in stale tab A', 'Typed in tab A', 'Typed in tab B', 'Written behind both tabs'].sort());
  expect((final.records.water as Array<{ count: number }>)[0].count).toBe(2);
  // a full reload of either tab shows the same six items
  await b.reload();
  await b.locator('.header').waitFor();
  await expect(b.getByTestId('list-item')).toHaveCount(6);
  await expect(a.getByTestId('list-item')).toHaveCount(6);
});

/** Mirrors scripts/planner.mjs: would the launcher rebuild dist/ and build/ before starting? */
function launcherWouldRebuild(): boolean {
  const newest = (path: string): number => {
    let st;
    try {
      st = statSync(path);
    } catch {
      return 0;
    }
    if (!st.isDirectory()) return st.mtimeMs;
    return Math.max(0, ...readdirSync(path).filter((n) => n !== '.DS_Store' && n !== 'node_modules').map((n) => newest(join(path, n))));
  };
  const html = join(ROOT, 'dist/Planner.html');
  const bundle = join(ROOT, 'build/server.mjs');
  if (!existsSync(html) || !existsSync(bundle)) return true;
  const built = Math.min(statSync(html).mtimeMs, statSync(bundle).mtimeMs);
  return Math.max(...['src', 'server', 'index.html', 'vite.config.ts', 'package.json', 'scripts/build-server.mjs'].map((s) => newest(join(ROOT, s)))) > built;
}

test('the launcher starts the planner once; a second launch finds it instead of starting another server or database', async () => {
  // The launcher rebuilds when sources are newer than the build. That would rewrite dist/ under
  // other running tests, so this check only runs against an up-to-date build.
  test.skip(launcherWouldRebuild(), 'sources are newer than the build: run "npm run build" first (the launcher would rebuild dist/ mid-run)');

  const base = dir('launcher');
  const dataDir = join(base, 'data');
  const otherDir = join(base, 'second-launch-data');
  const url = `http://127.0.0.1:${PORT_LAUNCHER}`;
  const env = { ...process.env, PLANNER_PORT: String(PORT_LAUNCHER) };

  // something else already owns the port: the launcher refuses, and creates no database
  const squatter = createServer((_req, res) => res.end('not the planner'));
  await new Promise<void>((done) => squatter.listen(PORT_LAUNCHER, '127.0.0.1', done));
  try {
    const blocked = spawnSync(process.execPath, [join(ROOT, 'scripts/planner.mjs'), '--no-open'], { cwd: ROOT, env: { ...env, PLANNER_DATA_DIR: dataDir }, encoding: 'utf8', timeout: 30_000 });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain(`Port ${PORT_LAUNCHER} on 127.0.0.1 is in use by another program`);
    expect(existsSync(dataDir)).toBe(false);
  } finally {
    squatter.closeAllConnections();
    await new Promise((done) => squatter.close(done));
  }

  // first launch: starts the server in the foreground on the private port and data directory
  const launcher = startLauncher(PORT_LAUNCHER, dataDir);
  servers.push(launcher);
  await Promise.race([
    waitUp(url, 30_000),
    launcher.exited.then((code) => {
      throw new Error(`Launcher exited early (code ${code}): ${launcher.output()}`);
    }),
  ]);
  await expect.poll(() => launcher.output()).toContain('Stop       press Ctrl+C');
  expect(launcher.output()).toContain(`Planner    ${url}`);
  expect(launcher.output()).toContain(`Database   ${join(dataDir, 'planner.sqlite')}`);
  expect(launcher.output()).not.toContain('Building the planner');
  expect(existsSync(join(dataDir, 'planner.sqlite'))).toBe(true);
  const info = await apiGet(url, '/api/info');
  expect(info.location).toBe(join(dataDir, 'planner.sqlite'));
  await seedBlankAt(url);
  const before = await apiGet(url, '/api/state');

  // second launch while it runs (even pointed at another data directory): detects the instance and exits cleanly
  const second = spawnSync(process.execPath, [join(ROOT, 'scripts/planner.mjs'), '--no-open'], { cwd: ROOT, env: { ...env, PLANNER_DATA_DIR: otherDir }, encoding: 'utf8', timeout: 30_000 });
  expect(second.status, second.stdout + second.stderr).toBe(0);
  expect(second.stdout).toContain('The planner is already running.');
  expect(second.stdout).toContain(`Planner    ${url}`);
  expect(second.stdout).toContain(`Database   ${join(dataDir, 'planner.sqlite')}`);
  expect(second.stderr).not.toMatch(/EADDRINUSE|Error/);
  expect(existsSync(otherDir)).toBe(false); // no second database anywhere

  // the first instance is alive and unharmed, and it is the only listener on the port
  expect(launcher.proc.exitCode).toBeNull();
  const after = await apiGet(url, '/api/state');
  expect(after.revision).toBe(before.revision);
  expect(normalize(after.records)).toEqual(normalize(before.records));
  const listeners = execFileSync('lsof', ['-nP', `-iTCP:${PORT_LAUNCHER}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).split('\n').filter((l) => l.includes('(LISTEN)'));
  expect(listeners).toHaveLength(1);
  expect(listeners[0]).toContain(`TCP 127.0.0.1:${PORT_LAUNCHER} (LISTEN)`);

  // Ctrl+C / closing the window stops the launcher and the server it started
  launcher.proc.kill('SIGINT');
  await launcher.exited;
  await waitDown(url);
  expect(launcher.output()).toContain('Your data is saved');
});
