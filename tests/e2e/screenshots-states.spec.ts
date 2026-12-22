// QA screenshots of transient states (dialogs, previews, themes) with the reference fixture. Output: qa/*.png
import { expect, test } from '@playwright/test';
import { buildFixtureBackup } from '../fixture';
import { freezeClock, open, seedFixture, seedServer, shot, writeFixtureFile } from './helpers';
import { cssVar, dialog } from './support';

test.use({ viewport: { width: 1140, height: 750 } });

test.beforeEach(async ({ page, request }) => {
  await seedFixture(request);
  await freezeClock(page);
});

test('theme-editor', async ({ page }) => {
  await open(page, 'today');
  await page.getByRole('button', { name: 'Colors and theme' }).click();
  await expect(page.getByTestId('theme-editor')).toBeVisible();
  await shot(page, 'theme-editor');
});

test('task-create (capture review)', async ({ page }) => {
  await open(page, 'today');
  const input = page.getByTestId('capture-input');
  await input.fill(`${await input.inputValue()}\ncall the bank at 5`);
  await page.getByTestId('sort-it').click();
  await expect(dialog(page, 'Check before sorting').getByTestId('review-row')).toHaveCount(4);
  await expect(page.getByTestId('review-issue')).toBeVisible();
  await shot(page, 'task-create');
});

test('task-edit', async ({ page }) => {
  await open(page, 'today');
  await page.locator('[data-testid="plan-item"][data-title="Lunch with Sam"] .plan-title').click();
  await expect(dialog(page, 'Edit item').getByLabel('What')).toHaveValue('Lunch with Sam');
  await shot(page, 'task-edit');
});

test('habit-create', async ({ page }) => {
  await open(page, 'today');
  await page.getByTestId('habit-add').click();
  await dialog(page, 'New habit').getByTestId('habit-title').fill('Stretch for ten minutes');
  await dialog(page, 'New habit').getByRole('button', { name: 'Sun' }).click();
  await shot(page, 'habit-create');
});

test('goal-create', async ({ page }) => {
  await open(page, 'year');
  await page.getByTestId('goal-add').click();
  const d = dialog(page, 'New goal for 2027');
  await d.getByTestId('goal-title-input').fill('Learn Spanish');
  await d.getByTestId('goal-description-input').fill('Enough to order dinner and ask for directions in Valencia.');
  await d.getByTestId('goal-area-input').selectOption('Growth');
  await d.getByTestId('goal-steps-input').fill('Pick a course\nPractise 15 minutes a day\nBook the trip');
  await shot(page, 'goal-create');
});

test('backup-restore (preview)', async ({ page }, testInfo) => {
  await open(page, 'me');
  await page.getByTestId('restore-input').setInputFiles(writeFixtureFile(testInfo.outputPath('files')));
  await expect(page.getByTestId('restore-preview')).toBeVisible();
  await shot(page, 'backup-restore');
});

test('plan-with-claude', async ({ page }) => {
  await open(page, 'year');
  await page.getByTestId('plan-claude').click();
  await expect(dialog(page, 'Plan 2027 with Claude').getByTestId('prompt-text')).toHaveValue(/STEADY/);
  await shot(page, 'plan-with-claude');
});

for (const [preset, accent] of [['arctic', '#3B9DFF'], ['emerald', '#1FCF7C']] as const) {
  test(`today-theme-${preset}`, async ({ page, request }) => {
    const data = buildFixtureBackup().data as Record<string, any[]>;
    data.settings = [{ ...data.settings[0], themePreset: preset, themeOverrides: {} }];
    await seedServer(request, data);
    await open(page, 'today');
    expect(await cssVar(page, '--accent')).toBe(accent);
    await shot(page, `today-theme-${preset}`);
  });
}
