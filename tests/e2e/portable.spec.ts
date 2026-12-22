// Portable mode for real: dist/Planner.html opened from disk (file://) in Google Chrome
// on a persistent profile. No server is involved anywhere in this file.
import { expect, test, type Page } from '@playwright/test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkBackupText } from '../../src/domain/backup';
import { APP_ID, COLLECTIONS, SCHEMA_VERSION } from '../../src/domain/types';
import { buildFixtureBackup, FIXTURE_CLOCK } from '../fixture';
import { PLANNER_HTML, writeFixtureFile } from './helpers';
import {
  addListItem, completeSetup, countAll, downloadBackupTo, expectSaved, FILE_URL, goTab, launchFile, normalize, removeDir,
  restoreThroughUi, tempDir, writeJournal, type FileSession,
} from './portable-helpers';

let profile: string;
let work: string;
let session: FileSession | null = null;

test.beforeEach(() => {
  expect(existsSync(PLANNER_HTML), 'dist/Planner.html is missing — run "npm run build" first').toBe(true);
  profile = tempDir('profile');
  work = tempDir('files');
});

test.afterEach(async () => {
  await session?.context.close().catch(() => {});
  session = null;
  removeDir(profile);
  removeDir(work);
});

/** Everything the app stored in this profile's IndexedDB, read without going through the app. */
async function readIdb(page: Page): Promise<{ revision: number; records: Record<string, unknown[]> }> {
  return page.evaluate(
    () =>
      new Promise<{ revision: number; records: Record<string, unknown[]> }>((resolve, reject) => {
        const open = indexedDB.open('not-another-planner');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['records', 'meta']);
          const rows = tx.objectStore('records').getAll();
          const rev = tx.objectStore('meta').get('revision');
          tx.oncomplete = () => {
            const records: Record<string, unknown[]> = {};
            for (const row of rows.result as Array<{ c: string; v: unknown }>) (records[row.c] ??= []).push(row.v);
            db.close();
            resolve({ revision: Number(rev.result ?? 0), records });
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

const onlyLocal = (urls: string[]) => urls.filter((u) => !/^(file|data|blob):/.test(u));

async function displayFontLoaded(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const faces = [...document.fonts].filter((f) => f.family.replace(/["']/g, '') === 'Bebas Neue');
    const el = document.querySelector('[data-testid="bigdate"]');
    return {
      check: document.fonts.check('32px "Bebas Neue"'),
      faces: faces.length,
      loaded: faces.filter((f) => f.status === 'loaded').length,
      used: el ? getComputedStyle(el).fontFamily : '',
    };
  });
}

test('opens from file:// with first-run setup, browser storage, zero network requests and real fonts', async () => {
  session = await launchFile(profile);
  const { page, requests } = session;

  expect(page.url().startsWith('file://')).toBe(true);
  expect(page.url()).toContain('/dist/Planner.html');

  // first run: the setup dialog, suggesting the owner's name, on an empty planner
  await expect(page.getByTestId('setup')).toBeVisible();
  await expect(page.getByTestId('setup-name')).toHaveValue('Mukesh');
  await expect(page.getByTestId('list-item')).toHaveCount(0);
  await expect(page.getByTestId('plan-item')).toHaveCount(0);
  await completeSetup(page);
  await expect(page.getByTestId('greeting-name')).toContainText('Mukesh');

  // no sample data was created: only the settings row and the four default targets
  const stored = await readIdb(page);
  expect(Object.keys(stored.records).sort()).toEqual(['settings', 'targets']);
  expect(stored.records.settings).toHaveLength(1);
  expect(stored.records.settings[0]).toMatchObject({ name: 'Mukesh', onboardingDone: true, timeZone: 'America/New_York' });

  // fonts are inlined and really loaded
  const font = await displayFontLoaded(page);
  expect(font.faces).toBeGreaterThan(0);
  expect(font.loaded).toBe(font.faces);
  expect(font.check).toBe(true);
  expect(font.used).toContain('Bebas Neue');
  const bodyFonts = await page.evaluate(() => [...document.fonts].map((f) => `${f.family.replace(/["']/g, '')}:${f.status}`));
  for (const family of ['Inter', 'IBM Plex Mono', 'Oswald']) expect(bodyFonts.some((f) => f.startsWith(`${family}:loaded`)), `${family} loaded`).toBe(true);

  // Me names the storage mode honestly
  await goTab(page, 'me');
  await expect(page.getByTestId('me-storage-mode')).toHaveText('This browser (portable file)');
  await expect(page.locator('.me-storage')).toContainText('IndexedDB');
  await expect(page.locator('.me-storage')).not.toContainText('SQLite file');
  await expect(page.getByTestId('me-save-state')).toHaveText('Saved');
  await expect(page.getByTestId('backup-reminder')).toContainText('never downloaded a backup');

  // visit every tab, then prove nothing ever left the machine
  for (const tab of ['week', 'year', 'notes', 'today'] as const) await goTab(page, tab);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests[0].split('#')[0]).toBe(FILE_URL);
  expect(onlyLocal(requests)).toEqual([]);
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
  expect(onlyLocal(resources)).toEqual([]);
});

test('data persists across a browser relaunch and the app works fully offline', async () => {
  session = await launchFile(profile);
  await completeSetup(session.page);
  await addListItem(session.page, 'Renew passport');
  await writeJournal(session.page, 'First line from the portable file.');
  await goTab(session.page, 'notes');
  await session.page.getByTestId('note-new').click();
  await session.page.getByTestId('note-title').fill('Packing list');
  await session.page.getByTestId('note-body').fill('Charger\nPassport');
  await session.page.getByTestId('note-body').blur();
  await expect(session.page.getByTestId('note-save-state')).toHaveAttribute('data-state', 'saved');
  await expectSaved(session.page);
  const before = await readIdb(session.page);
  await session.context.close();

  // relaunch Chrome on the same profile
  session = await launchFile(profile);
  let { page } = session;
  await expect(page.getByTestId('setup')).toHaveCount(0);
  await expect(page.getByTestId('list-item').filter({ hasText: 'Renew passport' })).toBeVisible();
  await expect(page.getByTestId('journal-input')).toHaveValue('First line from the portable file.');
  await goTab(page, 'notes');
  await expect(page.getByTestId('note-item').filter({ hasText: 'Packing list' })).toBeVisible();
  const after = await readIdb(page);
  expect(after.revision).toBe(before.revision);
  expect(normalize(after.records)).toEqual(normalize(before.records));

  // offline: reload and keep working
  await session.context.setOffline(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await page.reload();
  await page.locator('.header').waitFor();
  await expect(page.locator('.fatal')).toHaveCount(0);
  await goTab(page, 'today');
  await expect(page.getByTestId('list-item').filter({ hasText: 'Renew passport' })).toBeVisible();
  await addListItem(page, 'Written while offline');
  await page.getByTestId('water-plus').click();
  await expect(page.getByTestId('water-count')).toHaveText('1');
  await expectSaved(page);
  for (const tab of ['week', 'year', 'notes', 'me'] as const) await goTab(page, tab);
  await expect(page.getByTestId('me-storage-mode')).toHaveText('This browser (portable file)');
  await expect(page.getByTestId('me-save-state')).toHaveText('Saved');
  const font = await displayFontLoaded(page);
  expect(font.loaded).toBeGreaterThan(0);
  expect(font.loaded).toBe(font.faces);
  expect(onlyLocal(session.requests)).toEqual([]);
  await session.context.close();

  // what was written offline is still there after another relaunch
  session = await launchFile(profile);
  page = session.page;
  await expect(page.getByTestId('list-item').filter({ hasText: 'Written while offline' })).toBeVisible();
  await expect(page.getByTestId('list-item').filter({ hasText: 'Renew passport' })).toBeVisible();
  await expect(page.getByTestId('water-count')).toHaveText('1');
  await expect(page.getByTestId('list-count')).toHaveText('2 open');
});

test('exports a valid, complete backup file in file mode', async () => {
  session = await launchFile(profile, { hash: 'today' });
  const { page } = session;
  await completeSetup(page);
  await addListItem(page, 'Book flights');
  await writeJournal(page, 'Exported from the portable file.');
  await expectSaved(page);
  const stored = await readIdb(page);

  await goTab(page, 'me');
  await expect(page.getByTestId('backup-last')).toHaveText('Last backup: never');
  const { text, backup, suggested } = await downloadBackupTo(page, work, 'export.json');
  expect(suggested).toMatch(/^planner-backup-\d{4}-\d{2}-\d{2}-browser\.json$/);

  const check = checkBackupText(text);
  expect(check.ok).toBe(true);
  if (!check.ok) return;
  expect(backup.app).toBe(APP_ID);
  expect(backup.kind).toBe('backup');
  expect(backup.schemaVersion).toBe(SCHEMA_VERSION);
  expect(backup.mode).toBe('browser');
  expect(Number.isNaN(Date.parse(backup.exportedAt))).toBe(false);
  expect(Object.keys(backup.data).sort()).toEqual([...COLLECTIONS].sort());
  for (const c of COLLECTIONS) expect(backup.counts[c], `count of ${c}`).toBe(backup.data[c].length);
  expect(check.summary.name).toBe('Mukesh');
  expect(check.summary.total).toBe(countAll(stored.records));
  expect((backup.data.tasks as Array<{ title: string }>).map((t) => t.title)).toEqual(['Book flights']);
  expect((backup.data.journal as Array<{ text: string }>).map((j) => j.text)).toEqual(['Exported from the portable file.']);
  // the file holds exactly what IndexedDB held at the moment of export
  expect(normalize(backup.data)).toEqual(normalize(stored.records));

  // the export is recorded, and the reminder goes away
  await expect(page.getByTestId('backup-last')).not.toHaveText('Last backup: never');
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  expect(onlyLocal(session.requests)).toEqual([]);
});

test('restores the reference fixture through the UI in file mode and shows the reference numbers', async () => {
  const fixtureFile = writeFixtureFile(work);
  session = await launchFile(profile, { clock: FIXTURE_CLOCK });
  const { page } = session;
  await completeSetup(page);
  await addListItem(page, 'Will be replaced by the restore');

  await goTab(page, 'me');
  await page.getByTestId('restore-input').setInputFiles(fixtureFile);
  const preview = page.getByTestId('restore-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('fixture-backup.json');
  await expect(preview.locator('tr[data-collection="tasks"] td').first()).toHaveText(String(buildFixtureBackup().data.tasks.length));
  await expect(preview.locator('tr[data-collection="tasks"] td').nth(1)).toHaveText('1');
  // nothing is replaced before the confirmation
  expect((await readIdb(page)).records.tasks).toHaveLength(1);
  await page.getByTestId('restore-confirm').click();
  await expect(preview).toHaveCount(0);
  await expectSaved(page);

  await goTab(page, 'today');
  await expect(page.getByTestId('today')).toHaveAttribute('data-date', '2026-12-15');
  await expect(page.getByTestId('day-percent')).toHaveText('54');
  await expect(page.getByTestId('day-ring')).toHaveAttribute('aria-label', /^54% of today done/);
  await expect(page.getByTestId('plan-count')).toHaveText('3 of 6');
  await expect(page.getByTestId('list-item').filter({ hasText: 'Will be replaced by the restore' })).toHaveCount(0);

  // IndexedDB now holds exactly the fixture, and it survives a relaunch
  expect(normalize((await readIdb(page)).records)).toEqual(normalize(buildFixtureBackup().data));
  // a safety snapshot of the replaced data was kept
  await goTab(page, 'me');
  await expect(page.getByTestId('snapshot-row')).toHaveCount(1);
  await expect(page.getByTestId('snapshot-row')).toContainText('Before a restore');
  await session.context.close();

  session = await launchFile(profile, { clock: FIXTURE_CLOCK });
  await expect(session.page.getByTestId('setup')).toHaveCount(0);
  await expect(session.page.getByTestId('day-percent')).toHaveText('54');
  await expect(session.page.getByTestId('plan-count')).toHaveText('3 of 6');
  expect(onlyLocal(session.requests)).toEqual([]);
});

test('rejects corrupted and foreign backup files and leaves existing data untouched', async () => {
  session = await launchFile(profile);
  const { page } = session;
  await completeSetup(page);
  await addListItem(page, 'Must survive a bad restore');
  await writeJournal(page, 'Still here.');
  await expectSaved(page);
  const before = await readIdb(page);

  const good = JSON.stringify(buildFixtureBackup());
  const orphan = buildFixtureBackup();
  orphan.data.completions = [...orphan.data.completions, { id: 'ghost@once', taskId: 'ghost', occ: 'once', day: '2026-12-15', doneAt: '2026-12-15T17:00:00.000Z' }];
  const badRecord = buildFixtureBackup();
  badRecord.data.tasks = [...badRecord.data.tasks, { id: 'broken', title: 42 }];
  const cases: Array<[string, string, RegExp]> = [
    ['garbage.json', '\u0000\u0001 not json at all }{', /not valid JSON/],
    ['truncated.json', good.slice(0, Math.floor(good.length / 2)), /not valid JSON/],
    ['empty.json', '   ', /empty/],
    ['foreign.json', JSON.stringify({ app: 'some-other-app', kind: 'backup', schemaVersion: 1, data: {} }), /not a My Daily Planner backup/],
    ['array.json', '[1,2,3]', /Not a planner backup/],
    ['future.json', JSON.stringify({ ...buildFixtureBackup(), schemaVersion: SCHEMA_VERSION + 1 }), /newer planner/],
    ['orphan.json', JSON.stringify(orphan), /completion points to a missing task/],
    ['bad-record.json', JSON.stringify(badRecord), /Section “tasks”, record \d+/],
  ];

  await goTab(page, 'me');
  for (const [name, text, reason] of cases) {
    const file = join(work, name);
    writeFileSync(file, text);
    await page.getByTestId('restore-input').setInputFiles(file);
    const error = page.getByTestId('restore-error');
    await expect(error, name).toBeVisible();
    await expect(error, name).toContainText('Nothing was changed.');
    await expect(error, name).toContainText(name);
    await expect(error, name).toContainText(reason);
    await expect(page.getByTestId('restore-preview'), name).toHaveCount(0);
    await expect(page.getByTestId('restore-confirm'), name).toHaveCount(0);
    const now = await readIdb(page);
    expect(now.revision, name).toBe(before.revision);
    expect(normalize(now.records), name).toEqual(normalize(before.records));
  }
  await expect(page.getByTestId('snapshot-row')).toHaveCount(0); // no restore was even started
  await expect(page.getByTestId('me-save-state')).toHaveText('Saved');

  // still intact in the UI, also after a reload
  await page.reload();
  await page.locator('.header').waitFor();
  await goTab(page, 'today');
  await expect(page.getByTestId('list-item').filter({ hasText: 'Must survive a bad restore' })).toBeVisible();
  await expect(page.getByTestId('journal-input')).toHaveValue('Still here.');
  expect(normalize((await readIdb(page)).records)).toEqual(normalize(before.records));

  // a good file is still accepted afterwards (the rejection did not break the flow)
  await goTab(page, 'me');
  await restoreThroughUi(page, writeFixtureFile(work));
  expect(normalize((await readIdb(page)).records)).toEqual(normalize(buildFixtureBackup().data));
});
