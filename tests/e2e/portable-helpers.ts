// Shared by portable.spec.ts, transfer.spec.ts and restart.spec.ts:
// real file:// profiles, privately spawned servers, and backup comparison.
import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkBackupText, type BackupFile } from '../../src/domain/backup';
import { COLLECTIONS } from '../../src/domain/types';
import { PLANNER_HTML, ROOT } from './helpers';

export const FILE_URL = pathToFileURL(PLANNER_HTML).href;
export const API_HEADERS = { 'X-Planner': '1', 'Content-Type': 'application/json' };

// ── temp dirs ────────────────────────────────────────────────────────────────

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `planner-${prefix}-`));
}

export function removeDir(dir: string) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

// ── portable (file://) mode ──────────────────────────────────────────────────

export interface FileSession {
  context: BrowserContext;
  page: Page;
  /** every request URL the browser context issued */
  requests: string[];
}

/** Real Google Chrome on a persistent profile, opening dist/Planner.html straight from disk. */
export async function launchFile(profileDir: string, opts: { hash?: string; clock?: string } = {}): Promise<FileSession> {
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chrome',
    viewport: { width: 1140, height: 750 },
    timezoneId: 'America/New_York',
    locale: 'en-US',
    acceptDownloads: true,
  });
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  const page = context.pages()[0] ?? (await context.newPage());
  if (opts.clock) await page.clock.install({ time: new Date(opts.clock) });
  await page.goto(`${FILE_URL}#${opts.hash ?? 'today'}`);
  await page.locator('.header').waitFor();
  await page.evaluate(() => document.fonts.ready);
  return { context, page, requests };
}

// ── shared UI steps (identical in both storage modes) ────────────────────────

export async function goTab(page: Page, tab: 'today' | 'week' | 'year' | 'notes' | 'me') {
  await page.locator(`nav.nav button[data-tab="${tab}"]`).click();
  await expect(page.locator(`nav.nav button[data-tab="${tab}"]`)).toHaveAttribute('aria-current', 'page');
}

/** The header indicator reports that every change reached storage. */
export async function expectSaved(page: Page) {
  await expect(page.locator('.header .save-dot')).toHaveAttribute('aria-label', 'All changes saved', { timeout: 15_000 });
}

export async function completeSetup(page: Page) {
  await expect(page.getByTestId('setup')).toBeVisible();
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('setup')).toHaveCount(0);
  await expectSaved(page);
}

export async function addListItem(page: Page, title: string) {
  await page.getByTestId('list-input').fill(title);
  await page.getByTestId('list-input').press('Enter');
  await expect(page.getByTestId('list-item').filter({ hasText: title })).toBeVisible();
}

export async function writeJournal(page: Page, text: string) {
  await page.getByTestId('journal-input').fill(text);
  await page.getByTestId('journal-input').blur();
  await expect(page.getByTestId('journal-state')).toHaveText('saved', { timeout: 15_000 });
}

/** Me → Download backup. Returns the saved path and the parsed, validated file. */
export async function downloadBackupTo(page: Page, dir: string, name: string): Promise<{ path: string; text: string; backup: BackupFile; suggested: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-download').click()]);
  const path = join(dir, name);
  await download.saveAs(path);
  const text = readFileSync(path, 'utf8');
  const check = checkBackupText(text);
  if (!check.ok) throw new Error(`Downloaded backup is not valid: ${check.error}`);
  await expectSaved(page); // the lastBackupAt stamp written right after the export
  return { path, text, backup: JSON.parse(text) as BackupFile, suggested: download.suggestedFilename() };
}

/** Choose a file in a restore input, check the preview, confirm the replacement. */
export async function restoreThroughUi(page: Page, file: string, inputTestId = 'restore-input') {
  await page.getByTestId(inputTestId).setInputFiles(file);
  await expect(page.getByTestId('restore-preview')).toBeVisible();
  await page.getByTestId('restore-confirm').click();
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);
  await expectSaved(page);
}

// ── comparing record sets ────────────────────────────────────────────────────

type Records = Record<string, unknown[]>;

/** Every collection present, records ordered by id: storage order is not part of the data. */
export function normalize(data: Partial<Records>, opts: { ignoreSettingsStamps?: boolean } = {}): Records {
  const out: Records = {};
  for (const c of COLLECTIONS) {
    const list = [...((data[c] ?? []) as Array<{ id: string }>)].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    out[c] = c === 'settings' && opts.ignoreSettingsStamps ? list.map((s) => ({ ...s, lastBackupAt: null, updatedAt: null })) : list;
  }
  return out;
}

export function countAll(data: Partial<Records>): number {
  return COLLECTIONS.reduce((n, c) => n + (data[c]?.length ?? 0), 0);
}

// ── privately spawned servers ────────────────────────────────────────────────

export interface Spawned {
  proc: ChildProcess;
  pid: number;
  port: number;
  url: string;
  dataDir: string;
  output: () => string;
  exited: Promise<number | null>;
}

export async function isUp(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function waitUp(url: string, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await isUp(url)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server at ${url} did not answer within ${timeoutMs} ms`);
}

export async function waitDown(url: string, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (!(await isUp(url))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server at ${url} is still answering after ${timeoutMs} ms`);
}

function track(proc: ChildProcess, port: number, dataDir: string): Spawned {
  let out = '';
  proc.stdout?.on('data', (d: Buffer) => (out += d.toString()));
  proc.stderr?.on('data', (d: Buffer) => (out += d.toString()));
  const exited = new Promise<number | null>((done) => proc.once('exit', (code) => done(code)));
  return { proc, pid: proc.pid!, port, url: `http://127.0.0.1:${port}`, dataDir, output: () => out, exited };
}

/** `node build/server.mjs` on its own port and data directory. Never the everyday port or data. */
export async function startServer(port: number, dataDir: string): Promise<Spawned> {
  const proc = spawn(process.execPath, [join(ROOT, 'build/server.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PLANNER_PORT: String(port), PLANNER_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const s = track(proc, port, dataDir);
  await Promise.race([
    waitUp(s.url),
    s.exited.then((code) => {
      throw new Error(`Server exited early (code ${code}): ${s.output()}`);
    }),
  ]);
  return s;
}

/** `node scripts/planner.mjs --no-open` (the everyday launcher) with a private port and data directory. */
export function startLauncher(port: number, dataDir: string): Spawned {
  const proc = spawn(process.execPath, [join(ROOT, 'scripts/planner.mjs'), '--no-open'], {
    cwd: ROOT,
    env: { ...process.env, PLANNER_PORT: String(port), PLANNER_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return track(proc, port, dataDir);
}

/** Stop a process this test started (by pid) and wait until it is gone. */
export async function stop(s: Spawned, signal: NodeJS.Signals = 'SIGTERM') {
  if (s.proc.exitCode !== null || s.proc.signalCode !== null) return; // already gone; the port may belong to its successor
  s.proc.kill(signal);
  const gone = await Promise.race([s.exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 5000))]);
  if (!gone) {
    s.proc.kill('SIGKILL');
    await s.exited;
  }
  await waitDown(s.url);
}

// ── raw API access to a privately spawned server ─────────────────────────────

export async function apiGet<T = any>(url: string, path: string): Promise<T> {
  const res = await fetch(url + path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return (await res.json()) as T;
}

export async function apiPost(url: string, path: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(url + path, { method: 'POST', headers: API_HEADERS, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export async function apiReplace(url: string, data: Records) {
  const { revision } = await apiGet<{ revision: number }>(url, '/api/revision');
  const res = await apiPost(url, '/api/replace', { baseRevision: revision, data, reason: 'restore' });
  expect(res.status, JSON.stringify(res.json)).toBe(200);
}
