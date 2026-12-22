import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildFixtureBackup, FIXTURE_CLOCK } from '../fixture';

export const ROOT = resolve(import.meta.dirname, '../..');
export const QA = join(ROOT, 'qa');
export const PLANNER_HTML = join(ROOT, 'dist/Planner.html');
const HEADERS = { 'X-Planner': '1', 'Content-Type': 'application/json' };

export function emptyData(): Record<string, unknown[]> {
  const data = buildFixtureBackup().data as Record<string, unknown[]>;
  return Object.fromEntries(Object.keys(data).map((k) => [k, []]));
}

/** Replace the isolated test database (server mode) with the given records. */
export async function seedServer(request: APIRequestContext, data: Record<string, unknown[]>) {
  const { revision } = await (await request.get('/api/revision')).json();
  const res = await request.post('/api/replace', { headers: HEADERS, data: { baseRevision: revision, data, reason: 'restore' } });
  expect(res.ok(), await res.text()).toBeTruthy();
}

export const seedFixture = (request: APIRequestContext) => seedServer(request, buildFixtureBackup().data as Record<string, unknown[]>);

/** An empty planner that has finished first-run setup. */
export async function seedBlank(request: APIRequestContext, name = 'Mukesh') {
  const data = emptyData();
  data.settings = [{ ...(buildFixtureBackup().data.settings[0] as object), name, captureDraft: '', currentBookId: null, lastBackupAt: null }];
  await seedServer(request, data);
}

/** Freeze the page clock at the reference moment (Tue Dec 15 2026, 1:27pm New York). */
export async function freezeClock(page: Page, at: string = FIXTURE_CLOCK) {
  await page.clock.install({ time: new Date(at) });
}

export async function open(page: Page, hash = 'today') {
  await page.goto(`/#${hash}`);
  await page.locator('.header').waitFor();
  await page.evaluate(() => document.fonts.ready);
}

export async function shot(page: Page, name: string, fullPage = false) {
  mkdirSync(QA, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(QA, `${name}.png`), fullPage });
}

export function writeFixtureFile(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, 'fixture-backup.json');
  writeFileSync(p, JSON.stringify(buildFixtureBackup()));
  return p;
}
