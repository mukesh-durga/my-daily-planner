// First run, Me (profile, targets, appearance), theme editor, backup / restore / reset.
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildFixtureBackup } from '../fixture';
import { emptyData, freezeClock, open, seedBlank, seedFixture, seedServer, writeFixtureFile } from './helpers';
import { cssVar, dialog, goTab, saved, serverRecords, toastWith } from './support';

const EMBER = '#FF560D';
const ARCTIC = '#3B9DFF';
const ROSE = '#FF4D7E';

test.beforeEach(async ({ page }) => {
  await freezeClock(page);
});

test.describe('first run', () => {
  test.beforeEach(async ({ request }) => {
    await seedServer(request, emptyData());
  });

  test('an empty database opens Setup with a suggested name, and it can be skipped', async ({ page, request }) => {
    await open(page, 'today');
    const setup = page.getByTestId('setup');
    await expect(setup).toBeVisible();
    await expect(setup).toHaveAccessibleName('Make it yours');
    await expect(setup.getByTestId('setup-name')).toHaveValue('Mukesh');
    await expect(setup.getByTestId('setup-name')).toBeFocused();
    await expect(setup.getByTestId('setup-year')).toHaveValue('2027');
    await expect(setup.getByTestId('setup-timezone')).toHaveValue('America/New_York');
    // Escape does not dismiss it by accident
    await page.keyboard.press('Escape');
    await expect(setup).toBeVisible();
    // only a default settings record exists until the user decides; no name is assumed
    const first = await serverRecords(request);
    expect(first.settings.length).toBeLessThanOrEqual(1);
    if (first.settings[0]) expect(first.settings[0]).toMatchObject({ onboardingDone: false, name: '' });

    await setup.getByTestId('setup-skip').click();
    await expect(setup).toBeHidden();
    await expect(page.getByTestId('greeting')).toContainText('Good afternoon');
    await expect(page.getByTestId('day-percent')).toHaveText('0');

    // skipping creates no sample data, and Setup does not come back
    await saved(page);
    const rec = await serverRecords(request);
    expect(rec.settings).toHaveLength(1);
    expect(rec.settings[0].onboardingDone).toBe(true);
    for (const [name, list] of Object.entries(rec)) if (name !== 'settings') expect(list, name).toHaveLength(0);
    await page.reload();
    await expect(page.getByTestId('today')).toBeVisible();
    await expect(page.getByTestId('setup')).toHaveCount(0);
  });

  test('Start planning applies name, week start, targets and starter habits', async ({ page, request }) => {
    await open(page, 'today');
    const setup = page.getByTestId('setup');
    await setup.getByTestId('setup-name').fill('Ada');
    await setup.getByRole('radio', { name: 'Sunday' }).click();
    await setup.getByRole('button', { name: 'Increase Water target in glasses' }).click();
    await setup.getByTestId('setup-habits').fill('Stretch\nRead before bed\nstretch');
    await setup.getByTestId('setup-start').click();
    await expect(setup).toBeHidden();

    await expect(page.getByTestId('greeting')).toHaveText('Good afternoon, Ada.');
    await expect(page.getByTestId('water-target')).toHaveText('/9');
    await expect(page.getByTestId('habit-item')).toHaveText(['Stretch', 'Read before bed']); // duplicate line dropped
    await expect(page.getByTestId('habits-count')).toHaveText('0/2 today');
    await goTab(page, 'week');
    await expect(page.getByTestId('week-range')).toHaveText('DEC 13 – 19');

    await saved(page);
    expect((await serverRecords(request)).settings[0]).toMatchObject({ name: 'Ada', weekStart: 0, onboardingDone: true, timeZone: 'America/New_York' });
    await page.reload();
    await expect(page.getByTestId('setup')).toHaveCount(0);
    await expect(page.getByTestId('week-range')).toHaveText('DEC 13 – 19');
  });

  test('Setup can restore a backup instead', async ({ page }, testInfo) => {
    await open(page, 'today');
    await page.getByTestId('setup-restore-input').setInputFiles(writeFixtureFile(testInfo.outputPath('files')));
    await expect(page.getByTestId('restore-preview')).toBeVisible();
    await page.getByTestId('restore-confirm').click();
    await expect(page.getByTestId('setup')).toHaveCount(0);
    await expect(page.getByTestId('greeting')).toHaveText('Good afternoon, Alex.');
    await expect(page.getByTestId('day-percent')).toHaveText('54');
  });
});

test.describe('Me', () => {
  test.beforeEach(async ({ page, request }) => {
    await seedFixture(request);
    await open(page, 'me');
  });

  test('changing the name updates the greeting', async ({ page }) => {
    await expect(page.getByTestId('me-name')).toHaveValue('Alex');
    await page.getByTestId('me-name').fill('Priya');
    await page.getByTestId('me-name').press('Enter');
    await goTab(page, 'today');
    await expect(page.getByTestId('greeting')).toHaveText('Good afternoon, Priya.');

    // and the other way: the greeting is a shortcut to the same setting
    await page.getByTestId('greeting-name').click();
    const d = dialog(page, 'What should I call you?');
    await d.getByRole('textbox').fill('Sam');
    await d.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('greeting')).toHaveText('Good afternoon, Sam.');
    await goTab(page, 'me');
    await expect(page.getByTestId('me-name')).toHaveValue('Sam');
    await saved(page);
    await page.reload();
    await expect(page.getByTestId('me-name')).toHaveValue('Sam');
  });

  test('24-hour format changes the header clock and every time', async ({ page }) => {
    const clock = page.locator('.header .clock b');
    await expect(clock).toHaveText(/^1:2\dpm$/);
    await page.getByRole('radio', { name: '24-hour' }).click();
    await expect(clock).toHaveText(/^13:2\d$/);
    await expect(page.getByRole('radio', { name: '24-hour' })).toHaveAttribute('aria-checked', 'true');

    await goTab(page, 'today');
    await expect(page.getByTestId('nextup')).toHaveText('Next up: Pick up the dry cleaning at 16:30.');
    await expect(page.locator('[data-testid="plan-item"][data-title="Walk"] .t')).toHaveText('18:00');
    await goTab(page, 'week');
    await expect(page.locator('.wk-gutter .wk-hour').nth(15)).toHaveText('15:00');

    await saved(page);
    await page.reload();
    await expect(clock).toHaveText(/^13:2\d$/);
    await goTab(page, 'me');
    await page.getByRole('radio', { name: '12-hour' }).click();
    await expect(clock).toHaveText(/^1:2\dpm$/);
  });

  test('date format', async ({ page }) => {
    await page.getByRole('radio', { name: '15 Dec 2026' }).click();
    await goTab(page, 'notes');
    await page.getByTestId('journal-item').click();
    await expect(page.getByTestId('journal-entry').first()).toContainText('Tue, 15 Dec 2026');
  });

  test('week start', async ({ page }) => {
    await expect(page.getByTestId('me-weekstart')).toHaveValue('1');
    await page.getByTestId('me-weekstart').selectOption({ label: 'Sunday' });
    await goTab(page, 'week');
    await expect(page.getByTestId('week-range')).toHaveText('DEC 13 – 19');
    await expect(page.getByTestId('day-col').first()).toHaveAttribute('data-date', '2026-12-13');
    await expect(page.locator('.wk-day .wk-dow').first()).toHaveText('Sun');
    // habit dots on Today follow the same week
    await goTab(page, 'today');
    await expect(page.getByTestId('habit-dot').first()).toHaveAttribute('data-date', '2026-12-13');
    // Saturday start crosses back a week
    await goTab(page, 'me');
    await page.getByTestId('me-weekstart').selectOption({ label: 'Saturday' });
    await goTab(page, 'week');
    await expect(page.getByTestId('week-range')).toHaveText('DEC 12 – 18');
  });

  test('planning year shows in the navigation', async ({ page }) => {
    const nav = page.locator('nav.nav button[data-tab="year"]');
    await expect(nav).toHaveText('2027'); // automatic: next year during December
    await expect(page.getByTestId('me-year-auto')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('me-year').fill('2028');
    await page.getByTestId('me-year').press('Enter');
    await expect(nav).toHaveText('2028');
    await expect(page.getByTestId('me-year-auto')).toHaveAttribute('aria-pressed', 'false');
    await goTab(page, 'year');
    await expect(page.getByRole('heading', { name: 'My word for 2028' })).toBeVisible();
    await expect(page.getByTestId('year-word')).toHaveValue('');
    await expect(page.getByRole('heading', { name: '2028 goals' })).toBeVisible();
    await saved(page);
    await page.reload();
    await expect(nav).toHaveText('2028');

    // nonsense is rejected, Automatic goes back to the suggestion
    await goTab(page, 'me');
    await page.getByTestId('me-year').fill('12');
    await page.getByTestId('me-year').press('Enter');
    await expect(page.getByTestId('me-year')).toHaveValue('2028');
    await page.getByTestId('me-year-auto').click();
    await expect(nav).toHaveText('2027');
    await goTab(page, 'year');
    await expect(page.getByTestId('year-word')).toHaveValue('Steady');
  });

  test('targets change Today and the score', async ({ page, request }) => {
    const water = page.getByTestId('target-water');
    await expect(water.getByRole('textbox')).toHaveValue('8');
    await water.getByRole('button', { name: 'Increase Water target in glasses' }).click();
    await expect(water.getByRole('textbox')).toHaveValue('9');

    const move = page.getByTestId('target-move');
    await move.getByRole('textbox').fill('40');
    await move.getByRole('textbox').press('Enter');
    await expect(move.getByRole('textbox')).toHaveValue('40');

    const sleep = page.getByTestId('target-sleep');
    await sleep.getByRole('switch', { name: 'Count sleep toward the daily score' }).click();
    await expect(sleep).toContainText('not scored');

    await goTab(page, 'today');
    await expect(page.getByTestId('water-target')).toHaveText('/9');
    await expect(page.getByTestId('move-target')).toHaveText('goal 40 min');
    // plan 3/6, top3 1/3, habits 1/4, water 5/9, move 20/40, reading 10/20; sleep left out → 2.639 / 6 = 44%
    await expect(page.getByTestId('day-percent')).toHaveText('44');
    await page.getByTestId('day-ring').click();
    await expect(page.getByTestId('breakdown').locator('[data-part="sleep"] .meta')).toHaveText('off');
    await page.keyboard.press('Escape');

    // earlier days keep the targets they had
    await page.getByTestId('day-prev').click();
    await expect(page.getByTestId('water-target')).toHaveText('/8');
    await expect(page.getByTestId('move-target')).toHaveText('goal 30 min');

    await saved(page);
    const targets = (await serverRecords(request)).targets;
    expect(targets.find((t) => t.kind === 'water' && t.from === '2026-12-15')).toMatchObject({ value: 9, enabled: true });
    expect(targets.find((t) => t.kind === 'sleep' && t.from === '2026-12-15')).toMatchObject({ enabled: false });
  });

  test('theme preset switch persists across reload', async ({ page }) => {
    expect(await cssVar(page, '--accent')).toBe(EMBER);
    await expect(page.getByTestId('me-theme-name')).toHaveText('Ember Orange');
    await page.getByTestId('me-preset-arctic').click();
    await expect(page.getByTestId('me-theme-name')).toHaveText('Arctic Blue');
    await expect(page.getByTestId('me-preset-arctic')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => cssVar(page, '--accent')).toBe(ARCTIC);
    // a real element picks the colour up
    await expect(page.getByTestId('backup-download')).toHaveCSS('background-color', 'rgb(59, 157, 255)');

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('me-theme-name')).toHaveText('Arctic Blue');
    expect(await cssVar(page, '--accent')).toBe(ARCTIC);
    expect(await cssVar(page, '--bg')).toBe('#06080B');
  });
});

test.describe('theme editor', () => {
  test.beforeEach(async ({ page, request }) => {
    await seedFixture(request);
    await open(page, 'today');
  });

  test('live preview, cancel restores, apply persists, reset', async ({ page, request }) => {
    const editor = page.getByTestId('theme-editor');
    const openEditor = () => page.getByRole('button', { name: 'Colors and theme' }).click();

    // live preview of a preset, without saving
    await openEditor();
    await expect(editor).toBeVisible();
    await expect(editor.getByTestId('theme-preset-ember')).toHaveAttribute('aria-pressed', 'true');
    await editor.getByTestId('theme-preset-rose').click();
    await expect.poll(() => cssVar(page, '--accent')).toBe(ROSE);
    await expect(editor.getByTestId('theme-accent')).toHaveValue(ROSE);
    await expect(page.getByTestId('sort-it')).toHaveCSS('background-color', 'rgb(255, 77, 126)');
    expect((await serverRecords(request)).settings[0].themePreset).toBe('ember');

    // Cancel puts the saved theme back
    await editor.getByTestId('theme-cancel').click();
    await expect(editor).toBeHidden();
    await expect.poll(() => cssVar(page, '--accent')).toBe(EMBER);

    // so does Escape, after a custom colour and a slider
    await openEditor();
    await editor.getByTestId('theme-accent').fill('#00FF88');
    await editor.getByTestId('theme-radius').fill('24');
    await expect.poll(() => cssVar(page, '--accent')).toBe('#00FF88');
    await expect.poll(() => cssVar(page, '--radius')).toBe('24px');
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    await expect.poll(() => cssVar(page, '--accent')).toBe(EMBER);
    expect(await cssVar(page, '--radius')).not.toBe('24px');
    await saved(page);
    expect((await serverRecords(request)).settings[0]).toMatchObject({ themePreset: 'ember', themeOverrides: {} });

    // an unreadable contrast is called out
    await openEditor();
    await expect(editor.getByTestId('theme-contrast-ok')).toBeVisible();
    await editor.getByTestId('theme-text').fill('#151412');
    await expect(editor.getByTestId('theme-contrast-warnings')).toBeVisible();
    await editor.getByTestId('theme-cancel').click();

    // Apply saves preset + overrides
    await openEditor();
    await editor.getByTestId('theme-preset-emerald').click();
    await editor.getByTestId('theme-accent').fill('#00FF88');
    await expect(editor.locator('.theme-head .meta')).toHaveText('Emerald Green · customized · live preview');
    await editor.getByTestId('theme-apply').click();
    await expect(editor).toBeHidden();
    expect(await cssVar(page, '--accent')).toBe('#00FF88');
    await saved(page);
    expect((await serverRecords(request)).settings[0]).toMatchObject({ themePreset: 'emerald', themeOverrides: { accent: '#00FF88' } });
    await page.reload();
    await expect(page.getByTestId('today')).toBeVisible();
    expect(await cssVar(page, '--accent')).toBe('#00FF88');
    expect(await cssVar(page, '--bg')).toBe('#060A08');
    await goTab(page, 'me');
    await expect(page.getByTestId('me-theme-name')).toHaveText('Emerald Green');
    await expect(page.locator('.me-appearance .card-head .meta')).toHaveText('customized');

    // Reset to default previews Ember; it only sticks after Apply
    await page.getByTestId('me-customize').click();
    await expect(editor.getByTestId('theme-accent')).toHaveValue('#00FF88');
    await editor.getByTestId('theme-reset').click();
    await expect.poll(() => cssVar(page, '--accent')).toBe(EMBER);
    await expect(editor.getByTestId('theme-preset-ember')).toHaveAttribute('aria-pressed', 'true');
    await editor.getByTestId('theme-apply').click();
    await expect(page.getByTestId('me-theme-name')).toHaveText('Ember Orange');
    await saved(page);
    await page.reload();
    expect(await cssVar(page, '--accent')).toBe(EMBER);
    expect((await serverRecords(request)).settings[0]).toMatchObject({ themePreset: 'ember', themeOverrides: {} });
  });
});

test.describe('backup, restore, reset', () => {
  test('download a backup: a complete, valid JSON file', async ({ page, request }) => {
    await seedFixture(request);
    await open(page, 'me');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-download').click()]);
    expect(download.suggestedFilename()).toBe('planner-backup-2026-12-15-server.json');
    const backup = JSON.parse(readFileSync(await download.path(), 'utf8'));
    const fixture = buildFixtureBackup();

    expect(backup).toMatchObject({ app: fixture.app, kind: 'backup', schemaVersion: fixture.schemaVersion, mode: 'server' });
    expect(backup.exportedAt).toMatch(/^2026-12-15T18:2\d/);
    // every collection, every record, identical to what was stored
    expect(Object.keys(backup.data).sort()).toEqual(Object.keys(fixture.data).sort());
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
    for (const [name, list] of Object.entries(fixture.data as Record<string, Array<{ id: string }>>)) {
      expect(backup.counts[name], name).toBe(list.length);
      expect([...backup.data[name]].sort(byId), name).toEqual(JSON.parse(JSON.stringify([...list].sort(byId))));
    }
    expect(backup.data.settings[0].name).toBe('Alex');
    expect(backup.data.tasks.find((t: { id: string }) => t.id === 'walk').rrule).toMatchObject({ freq: 'daily' });

    await expect(toastWith(page, 'Backup downloaded: planner-backup-2026-12-15-server.json')).toBeVisible();
    await expect(page.getByTestId('backup-last')).toContainText('Dec 15');
    await saved(page);
    expect((await serverRecords(request)).settings[0].lastBackupAt).toMatch(/^2026-12-15T18:2\d/);
  });

  test('download → wipe → restore from that file brings everything back', async ({ page, request }, testInfo) => {
    await seedFixture(request);
    await open(page, 'me');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-download').click()]);
    const file = testInfo.outputPath('roundtrip.json');
    await download.saveAs(file);

    await seedBlank(request);
    await page.reload();
    await goTab(page, 'today');
    await expect(page.getByTestId('plan-count')).toHaveText('0 of 0');

    await goTab(page, 'me');
    await page.getByTestId('restore-input').setInputFiles(file);
    const preview = page.getByTestId('restore-preview');
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('roundtrip.json');
    await expect(preview).toContainText('Local database (SQLite)');
    await expect(preview).toContainText('Alex');
    await expect(preview.locator('tr[data-collection="tasks"] td').first()).toHaveText('15');
    await expect(preview.locator('tr[data-collection="tasks"] td').nth(1)).toHaveText('0');
    await expect(preview).toContainText('This replaces everything currently in the planner');
    await page.getByTestId('restore-confirm').click();
    await expect(toastWith(page, 'Restored')).toBeVisible();
    await expect(preview).toBeHidden();

    await goTab(page, 'today');
    await expect(page.getByTestId('greeting')).toHaveText('Good afternoon, Alex.');
    await expect(page.getByTestId('day-percent')).toHaveText('54');
    await expect(page.getByTestId('plan-count')).toHaveText('3 of 6');
    await page.reload();
    await expect(page.getByTestId('day-percent')).toHaveText('54');
    expect((await serverRecords(request)).tasks).toHaveLength(15);
  });

  test('restore preview can be cancelled without changing anything', async ({ page, request }, testInfo) => {
    await seedBlank(request, 'Robin');
    await open(page, 'me');
    const before = await request.get('/api/revision').then((r) => r.json());
    await page.getByTestId('restore-input').setInputFiles(writeFixtureFile(testInfo.outputPath('files')));
    const modal = dialog(page, 'Restore this backup?');
    await expect(modal.getByTestId('restore-preview')).toContainText('fixture-backup.json');
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByTestId('me-name')).toHaveValue('Robin');
    expect(await request.get('/api/revision').then((r) => r.json())).toEqual(before);
    expect((await serverRecords(request)).tasks).toHaveLength(0);

    // the safety snapshot taken by a real restore is listed afterwards
    await page.getByTestId('restore-input').setInputFiles(writeFixtureFile(testInfo.outputPath('files')));
    await page.getByTestId('restore-confirm').click();
    await expect(page.getByTestId('me-name')).toHaveValue('Alex');
    await expect(page.getByTestId('snapshot-row').filter({ hasText: 'Before a restore' }).first()).toBeVisible();
  });

  test('corrupted and foreign files are rejected with a reason, data untouched', async ({ page, request }, testInfo) => {
    await seedFixture(request);
    await open(page, 'me');
    const dir = testInfo.outputPath('bad');
    mkdirSync(dir, { recursive: true });
    const good = JSON.stringify(buildFixtureBackup());
    const write = (name: string, text: string) => {
      const p = join(dir, name);
      writeFileSync(p, text);
      return p;
    };
    const tampered = JSON.parse(good);
    tampered.data.completions.push({ ...tampered.data.completions[0], id: 'ghost@once', taskId: 'ghost', occ: 'once' });
    const future = JSON.parse(good);
    future.schemaVersion = 999;
    const cases: Array<[string, string, RegExp]> = [
      ['truncated.json', good.slice(0, Math.floor(good.length / 2)), /not valid JSON/],
      ['empty.json', '', /The file is empty/],
      ['other-app.json', JSON.stringify({ app: 'something-else', kind: 'backup', schemaVersion: 1, data: {} }), /not a My Daily Planner backup/],
      ['array.json', '[1,2,3]', /Not a planner backup/],
      ['future.json', JSON.stringify(future), /newer planner/],
      ['dangling.json', JSON.stringify(tampered), /completion points to a missing task/],
    ];

    const before = await serverRecords(request);
    const revision = await request.get('/api/revision').then((r) => r.json());
    for (const [name, text, reason] of cases) {
      await page.getByTestId('restore-input').setInputFiles(write(name, text));
      const err = page.getByTestId('restore-error');
      await expect(err, name).toContainText('Nothing was changed.');
      await expect(err, name).toContainText(name);
      await expect(err, name).toContainText(reason);
      await expect(page.getByTestId('restore-preview'), name).toHaveCount(0);
    }
    expect(await request.get('/api/revision').then((r) => r.json())).toEqual(revision);
    expect(await serverRecords(request)).toEqual(before);

    await page.getByTestId('restore-error').getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByTestId('restore-error')).toHaveCount(0);
    await goTab(page, 'today');
    await expect(page.getByTestId('day-percent')).toHaveText('54');

    // a good file after a bad one still works
    await goTab(page, 'me');
    await page.getByTestId('restore-input').setInputFiles(write('bad-again.json', '{'));
    await expect(page.getByTestId('restore-error')).toBeVisible();
    await page.getByTestId('restore-input').setInputFiles(write('good.json', good));
    await expect(page.getByTestId('restore-error')).toHaveCount(0);
    await expect(page.getByTestId('restore-preview')).toBeVisible();
  });

  test('reset needs the typed confirmation', async ({ page, request }) => {
    await seedFixture(request);
    await open(page, 'me');
    await page.getByTestId('reset-app').click();
    const modal = dialog(page, 'Reset the planner?');
    const confirm = modal.getByTestId('reset-confirm');
    const input = modal.getByTestId('reset-confirm-input');
    await expect(confirm).toBeDisabled();

    for (const wrong of ['reset', 'RESE', 'RESET!', 'yes']) {
      await input.fill(wrong);
      await expect(confirm, wrong).toBeDisabled();
      await input.press('Enter');
    }
    await expect(modal).toBeVisible();
    expect((await serverRecords(request)).tasks).toHaveLength(15);

    // cancelling keeps everything
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(modal).toBeHidden();
    expect((await serverRecords(request)).tasks).toHaveLength(15);

    await page.getByTestId('reset-app').click();
    await expect(input).toHaveValue('');
    await input.fill('RESET');
    await expect(confirm).toBeEnabled();
    await confirm.click();

    // back to first run, empty, with a safety snapshot of what was there
    await expect(page.getByTestId('setup')).toBeVisible();
    await saved(page);
    const rec = await serverRecords(request);
    for (const [name, list] of Object.entries(rec)) if (name !== 'settings') expect(list, name).toHaveLength(0);
    expect(rec.settings).toHaveLength(1);
    expect(rec.settings[0]).toMatchObject({ name: '', onboardingDone: false, themePreset: 'ember' });
    await expect(page.getByTestId('setup-name')).toHaveValue('Mukesh');
    const snaps = await request.get('/api/snapshots').then((r) => r.json());
    const snap = snaps.find((s: { reason: string }) => s.reason === 'before reset');
    expect(snap, JSON.stringify(snaps)).toBeTruthy();
    const kept = JSON.parse((await request.get(`/api/snapshots/${encodeURIComponent(snap.id)}`).then((r) => r.json())).text);
    expect(kept.data.tasks).toHaveLength(15);
    await page.reload();
    await expect(page.getByTestId('setup')).toBeVisible();
    expect(await cssVar(page, '--accent')).toBe(EMBER);
  });
});
