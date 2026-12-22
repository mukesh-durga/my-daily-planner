// One backup format, two stores: move real data file:// (IndexedDB) ⇄ server (SQLite)
// through the UI in both directions, and prove an export restores losslessly into a
// brand-new server database.
import { expect, test, type APIRequestContext } from '@playwright/test';
import { join } from 'node:path';
import { buildFixtureBackup } from '../fixture';
import { open, seedBlank, seedFixture } from './helpers';
import {
  addListItem, apiGet, completeSetup, countAll, downloadBackupTo, expectSaved, goTab, launchFile, normalize, removeDir,
  startServer, stop, tempDir, writeJournal, type FileSession, type Spawned,
} from './portable-helpers';

const FRESH_PORT = 4195; // a second, empty server database just for this file

let profile: string;
let work: string;
let session: FileSession | null = null;
let fresh: Spawned | null = null;
let freshDir: string | null = null;

test.beforeEach(() => {
  profile = tempDir('profile');
  work = tempDir('files');
});

test.afterEach(async () => {
  await session?.context.close().catch(() => {});
  session = null;
  if (fresh) await stop(fresh).catch(() => {});
  fresh = null;
  if (freshDir) removeDir(freshDir);
  freshDir = null;
  removeDir(profile);
  removeDir(work);
});

async function serverRecords(request: APIRequestContext): Promise<Record<string, unknown[]>> {
  return (await (await request.get('/api/state')).json()).records;
}

test('file mode → backup file → SQLite server: every record arrives unchanged', async ({ page, request }) => {
  // 1. build real data in the portable file
  session = await launchFile(profile);
  const f = session.page;
  await f.getByTestId('setup-name').fill('Portable Mukesh');
  await f.getByTestId('setup-habits').fill('Stretch\nRead before bed');
  await completeSetup(f);
  await addListItem(f, 'Carry me to SQLite');
  await addListItem(f, 'Second loose item');
  await f.getByTestId('plan-input').fill('lunch with Sam 1pm');
  await f.getByTestId('plan-input').press('Enter');
  await expect(f.getByTestId('plan-item').filter({ hasText: /lunch with Sam/i })).toBeVisible();
  await f.getByLabel('Complete: Lunch with Sam').click();
  await expect(f.getByTestId('plan-item').filter({ hasText: /lunch with Sam/i })).toHaveAttribute('data-done', 'true');
  await f.getByTestId('water-plus').click();
  await f.getByTestId('water-plus').click();
  await f.getByTestId('move-10').click();
  await f.getByTestId('mood-4').click();
  await writeJournal(f, 'Written in file mode — ünïcödé “quotes” 🚀 <b>not html</b>');
  await goTab(f, 'notes');
  await f.getByTestId('note-new').click();
  await f.getByTestId('note-title').fill('Transfer note');
  await f.getByTestId('note-body').fill('# Heading\n- [ ] a checklist line\n\nplain text');
  await f.getByTestId('note-body').blur();
  await expectSaved(f);

  // 2. download the backup from file mode
  await goTab(f, 'me');
  const exported = await downloadBackupTo(f, work, 'from-file.json');
  expect(exported.backup.mode).toBe('browser');
  expect(exported.suggested).toMatch(/-browser\.json$/);
  const d = exported.backup.data as Record<string, Array<Record<string, unknown>>>;
  expect(d.tasks.map((t) => t.title).sort()).toEqual(['Carry me to SQLite', 'Lunch with Sam', 'Second loose item'].sort());
  expect(d.habits.map((h) => h.title).sort()).toEqual(['Read before bed', 'Stretch']);
  expect(d.notes.map((n) => n.title)).toEqual(['Transfer note']);
  expect(d.journal).toHaveLength(1);
  expect(d.water).toHaveLength(1);
  expect(d.moves).toHaveLength(1);
  expect(d.checkins).toHaveLength(1);
  expect(d.completions).toHaveLength(1);
  await session.context.close();
  session = null;

  // 3. restore it into the SQLite server through the UI (the server holds different data first)
  await seedBlank(request, 'Server Person');
  await open(page, 'today');
  await addListItem(page, 'Server-only item, replaced by the restore');
  await expectSaved(page);
  await goTab(page, 'me');
  await expect(page.getByTestId('me-storage-mode')).toHaveText('Local database (SQLite)');
  await page.getByTestId('restore-input').setInputFiles(exported.path);
  await expect(page.getByTestId('restore-preview')).toContainText('Portable file (this browser)');
  await expect(page.getByTestId('restore-preview')).toContainText('Portable Mukesh');
  await page.getByTestId('restore-confirm').click();
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);
  await expectSaved(page);

  // 4. SQLite now holds exactly the records that were in the file — no field ignored
  const records = await serverRecords(request);
  expect(countAll(records)).toBe(countAll(exported.backup.data));
  expect(normalize(records)).toEqual(normalize(exported.backup.data));

  // 5. and the UI shows them after a full reload from the database
  await open(page, 'today');
  await expect(page.getByTestId('greeting-name')).toContainText('Portable Mukesh');
  await expect(page.getByTestId('list-item').filter({ hasText: 'Carry me to SQLite' })).toBeVisible();
  await expect(page.getByTestId('list-item').filter({ hasText: 'Server-only item' })).toHaveCount(0);
  await expect(page.getByTestId('journal-input')).toHaveValue('Written in file mode — ünïcödé “quotes” 🚀 <b>not html</b>');
  await expect(page.getByTestId('water-count')).toHaveText('2');
  await expect(page.getByTestId('move-total')).toHaveText('10');

  // 6. exporting again from the server yields the same data section, now labelled as a server backup
  await goTab(page, 'me');
  const again = await downloadBackupTo(page, work, 'from-server.json');
  expect(again.backup.mode).toBe('server');
  expect(normalize(again.backup.data)).toEqual(normalize(exported.backup.data));
});

test('SQLite server → backup file → fresh file-mode profile: every record arrives unchanged', async ({ page, request }) => {
  // 1. the server holds the reference fixture plus one edit made through the UI
  await seedFixture(request);
  await open(page, 'today');
  await addListItem(page, 'Added on the server before export');
  await expectSaved(page);
  const original = await serverRecords(request);
  expect(countAll(original)).toBe(countAll(buildFixtureBackup().data) + 1);

  // 2. download the backup from the server UI
  await goTab(page, 'me');
  const exported = await downloadBackupTo(page, work, 'from-server.json');
  expect(exported.backup.mode).toBe('server');
  expect(exported.suggested).toMatch(/-server\.json$/);
  expect(normalize(exported.backup.data)).toEqual(normalize(original));

  // 3. restore into a brand-new portable profile, straight from first-run setup
  session = await launchFile(profile);
  const f = session.page;
  await expect(f.getByTestId('setup')).toBeVisible();
  await f.getByTestId('setup-restore-input').setInputFiles(exported.path);
  await expect(f.getByTestId('restore-preview')).toContainText('Local database (SQLite)');
  await f.getByTestId('restore-confirm').click();
  await expect(f.getByTestId('restore-preview')).toHaveCount(0);
  await expect(f.getByTestId('setup')).toHaveCount(0); // the fixture has finished onboarding
  await expectSaved(f);
  await expect(f.getByTestId('list-item').filter({ hasText: 'Added on the server before export' })).toBeVisible();

  // 4. export from file mode and compare with what the server had
  await goTab(f, 'me');
  await expect(f.getByTestId('me-storage-mode')).toHaveText('This browser (portable file)');
  const back = await downloadBackupTo(f, work, 'from-file.json');
  expect(back.backup.mode).toBe('browser');
  expect(countAll(back.backup.data)).toBe(countAll(original));
  expect(normalize(back.backup.data)).toEqual(normalize(original));
  expect(session.requests.filter((u) => !/^(file|data|blob):/.test(u))).toEqual([]);

  // 5. it is still all there after relaunching the profile
  await session.context.close();
  session = await launchFile(profile);
  await expect(session.page.getByTestId('setup')).toHaveCount(0);
  await expect(session.page.getByTestId('list-item').filter({ hasText: 'Added on the server before export' })).toBeVisible();
  await goTab(session.page, 'me');
  const relaunched = await downloadBackupTo(session.page, work, 'from-file-2.json');
  // The only difference is the stamp the previous export itself wrote (settings.lastBackupAt
  // and the settings row's updatedAt); everything else must be identical.
  expect(normalize(relaunched.backup.data)).not.toEqual(normalize(original));
  expect(normalize(relaunched.backup.data, { ignoreSettingsStamps: true })).toEqual(normalize(original, { ignoreSettingsStamps: true }));
});

test('export → restore into a fresh server database → the data equals the original', async ({ page, request, browser }) => {
  // the original: fixture + edits through the UI
  await seedFixture(request);
  await open(page, 'today');
  await addListItem(page, 'Persistence leg item');
  await page.getByTestId('water-plus').click();
  await expectSaved(page);
  const original = await serverRecords(request);

  await goTab(page, 'me');
  const exported = await downloadBackupTo(page, work, 'original.json');
  expect(normalize(exported.backup.data)).toEqual(normalize(original));

  // a completely fresh database in its own directory, served by its own process
  freshDir = tempDir('fresh-db');
  fresh = await startServer(FRESH_PORT, join(freshDir, 'data'));
  expect(countAll((await apiGet(fresh.url, '/api/state')).records)).toBe(0);

  const context = await browser.newContext({ baseURL: fresh.url });
  try {
    const p = await context.newPage();
    await p.goto('/#today');
    await p.locator('.header').waitFor();
    await expect(p.getByTestId('setup')).toBeVisible(); // empty database → first run, no demo data
    await p.getByTestId('setup-restore-input').setInputFiles(exported.path);
    await expect(p.getByTestId('restore-preview')).toBeVisible();
    await p.getByTestId('restore-confirm').click();
    await expect(p.getByTestId('restore-preview')).toHaveCount(0);
    await expect(p.getByTestId('setup')).toHaveCount(0);
    await expectSaved(p);

    // the fresh database equals the export, record for record
    const restored = (await apiGet(fresh.url, '/api/state')).records;
    expect(countAll(restored)).toBe(countAll(original));
    expect(normalize(restored)).toEqual(normalize(exported.backup.data));
    expect(normalize(restored)).toEqual(normalize(original));

    // survives a restart of that server, and a second export is byte-for-byte the same data
    const dir = fresh.dataDir;
    await stop(fresh);
    fresh = await startServer(FRESH_PORT, dir);
    expect(normalize((await apiGet(fresh.url, '/api/state')).records)).toEqual(normalize(original));
    await p.goto('/#today');
    await p.locator('.header').waitFor();
    await expect(p.getByTestId('list-item').filter({ hasText: 'Persistence leg item' })).toBeVisible();
    await goTab(p, 'me');
    const second = await downloadBackupTo(p, work, 'second.json');
    expect(second.backup.counts).toEqual(exported.backup.counts);
    expect(normalize(second.backup.data)).toEqual(normalize(exported.backup.data));
  } finally {
    await context.close();
  }

  // the original server was not touched by any of this, apart from the export's own lastBackupAt stamp
  expect(normalize(await serverRecords(request), { ignoreSettingsStamps: true })).toEqual(normalize(original, { ignoreSettingsStamps: true }));
});
