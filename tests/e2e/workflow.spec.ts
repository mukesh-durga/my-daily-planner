// The core loop: capture → plan → Top 3 → complete → reopen → reschedule → persisted.
import { expect, test } from '@playwright/test';
import { freezeClock, open, seedBlank, seedFixture } from './helpers';
import { dialog, goTab, planItem, saved, serverRecords, toastWith, weekEvent } from './support';

test.beforeEach(async ({ page }) => {
  await freezeClock(page);
});

test('capture → plan → week → Top 3 → complete → reopen → reschedule → reload', async ({ page, request }) => {
  await seedBlank(request);
  await open(page, 'today');
  await expect(page.getByTestId('day-percent')).toHaveText('0');

  // 1. natural-language capture
  await page.getByTestId('capture-input').fill('finish report today 3pm');
  await page.getByTestId('sort-it').click();
  await expect(page.getByTestId('sorted')).toContainText('Finish report');
  await expect(page.getByTestId('sorted')).toContainText('Today · 3pm');
  await page.getByTestId('sorted-done').click();
  await expect(page.getByTestId('capture-input')).toHaveValue('');

  // 2. it is on Today's plan …
  const row = planItem(page, 'Finish report');
  await expect(row).toBeVisible();
  await expect(row.locator('.t')).toHaveText('3pm');
  await expect(page.getByTestId('plan-count')).toHaveText('0 of 1');
  await expect(page.getByTestId('nextup')).toHaveText('Next up: Finish report at 3pm.');

  // … and on Week
  await goTab(page, 'week');
  const block = weekEvent(page, '2026-12-15', 'Finish report');
  await expect(block).toHaveAttribute('data-time', '15:00');
  await expect(block).toHaveAttribute('data-done', 'false');

  // 3. add it to Top 3 (linked, not copied)
  await goTab(page, 'today');
  await page.getByTestId('top3-link').click();
  await page.getByRole('menuitem', { name: 'Finish report' }).click();
  const pri = page.getByTestId('top3-item').filter({ hasText: 'Finish report' });
  await expect(pri).toHaveAttribute('data-linked', 'true');
  await expect(pri).toHaveAttribute('data-done', 'false');
  await expect(page.getByTestId('top3-count')).toHaveText('0/3');

  // 4. complete it once → plan, Top 3, score and Week all agree
  await row.getByRole('checkbox', { name: 'Complete: Finish report' }).click();
  await expect(row).toHaveAttribute('data-done', 'true');
  await expect(pri).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('plan-count')).toHaveText('1 of 1');
  await expect(page.getByTestId('top3-count')).toHaveText('1/3');
  // plan 1/1 + top3 1/1 + four empty trackers → 2 of 6 parts
  await expect(page.getByTestId('day-percent')).toHaveText('33');
  await goTab(page, 'week');
  await expect(block).toHaveAttribute('data-done', 'true');

  // 5. reopen it from Top 3 → everything flips back
  await goTab(page, 'today');
  await page.getByRole('checkbox', { name: 'Reopen priority: Finish report' }).click();
  await expect(row).toHaveAttribute('data-done', 'false');
  await expect(pri).toHaveAttribute('data-done', 'false');
  await expect(page.getByTestId('plan-count')).toHaveText('0 of 1');
  await expect(page.getByTestId('day-percent')).toHaveText('0');

  // 6. reschedule in the editor: tomorrow 4:30pm
  await row.locator('.plan-title').click();
  const editor = dialog(page, 'Edit item');
  await expect(editor.getByLabel('What')).toHaveValue('Finish report');
  await editor.getByRole('button', { name: /^Date: Tue, Dec 15, 2026/ }).click();
  await page.locator('.popover').getByRole('button', { name: 'Tomorrow' }).click();
  await expect(editor.getByRole('button', { name: /^Date: Wed, Dec 16, 2026/ })).toBeVisible();
  const time = editor.getByRole('textbox', { name: 'Time', exact: true });
  await time.fill('4:30pm');
  await time.press('Enter');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  await expect(row).toHaveCount(0);

  await goTab(page, 'week');
  const moved = weekEvent(page, '2026-12-16', 'Finish report');
  await expect(moved).toHaveAttribute('data-time', '16:30');
  await expect(weekEvent(page, '2026-12-15', 'Finish report')).toHaveCount(0);

  // 7. persisted: server has it, and a reload shows the same thing
  await saved(page);
  const tasks = (await serverRecords(request)).tasks;
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ title: 'Finish report', date: '2026-12-16', time: '16:30' });

  await page.reload();
  await expect(weekEvent(page, '2026-12-16', 'Finish report')).toHaveAttribute('data-time', '16:30');
  await goTab(page, 'today');
  await expect(planItem(page, 'Finish report')).toHaveCount(0);
  await page.getByTestId('day-next').click();
  await expect(planItem(page, 'Finish report').locator('.t')).toHaveText('4:30pm');
});

test('multi-line capture sorts a recurring item, a dated item and a list item', async ({ page, request }) => {
  await seedBlank(request);
  await open(page, 'today');
  await page.getByTestId('capture-input').fill('walk every day 6pm\nbuy flowers\ndentist fri 3pm for 45 min');
  await page.getByTestId('capture-input').press('ControlOrMeta+Enter');

  const sorted = page.getByTestId('sorted').locator('.sorted-row');
  await expect(sorted).toHaveCount(3);
  await expect(toastWith(page, 'Sorted 3: 2 scheduled, 1 to The List')).toBeVisible();

  // recurring item is on today's plan, the loose thought is on The List
  await expect(planItem(page, 'Walk').locator('.t')).toHaveText('6pm');
  await expect(planItem(page, 'Walk').locator('.plan-sub')).toBeVisible();
  await expect(page.locator('[data-testid="list-item"][data-title="Buy flowers"]')).toBeVisible();
  await expect(page.getByTestId('list-count')).toHaveText('1 open');
  await expect(planItem(page, 'Buy flowers')).toHaveCount(0);

  // week: one Walk per remaining day (Tue 15 → Sun 20), dentist on Friday for 45 minutes
  await goTab(page, 'week');
  for (const d of ['15', '16', '17', '18', '19', '20']) await expect(weekEvent(page, `2026-12-${d}`, 'Walk')).toHaveAttribute('data-time', '18:00');
  await expect(weekEvent(page, '2026-12-14', 'Walk')).toHaveCount(0);
  const dentist = weekEvent(page, '2026-12-18', 'Dentist');
  await expect(dentist).toHaveAttribute('data-time', '15:00');
  await expect(dentist).toHaveAttribute('data-duration', '45');

  // stored as ONE series, not six copies
  await saved(page);
  const tasks = (await serverRecords(request)).tasks;
  expect(tasks).toHaveLength(3);
  expect(tasks.find((t) => t.title === 'Walk').rrule).toMatchObject({ freq: 'daily' });
  expect(tasks.find((t) => t.title === 'Buy flowers').date).toBeNull();
});

test('ambiguous input opens a review that keeps the typed text', async ({ page, request }) => {
  await seedBlank(request);
  await open(page, 'today');
  const typed = 'call the bank at 5\nbuy stamps';
  await page.getByTestId('capture-input').fill(typed);
  await page.getByTestId('sort-it').click();

  const review = dialog(page, 'Check before sorting');
  await expect(review).toBeVisible();
  await expect(review.getByLabel('Line 1')).toHaveValue('call the bank at 5');
  await expect(review.getByLabel('Line 2')).toHaveValue('buy stamps');
  await expect(review.getByTestId('review-issue')).toHaveCount(1);
  await expect(review.getByTestId('review-issue')).toContainText('morning or evening?');
  await expect(review.getByTestId('review-confirm')).toBeDisabled();

  // backing out changes nothing and loses nothing
  await review.getByRole('button', { name: 'Back to editing' }).click();
  await expect(review).toBeHidden();
  await expect(page.getByTestId('capture-input')).toHaveValue(typed);
  await expect(page.getByTestId('plan-item')).toHaveCount(0);
  await expect(page.getByTestId('list-item')).toHaveCount(0);

  // the unsorted draft even survives a reload
  await page.getByTestId('capture-input').blur();
  await saved(page);
  await page.reload();
  await expect(page.getByTestId('capture-input')).toHaveValue(typed);

  // answer the question → sorted
  await page.getByTestId('sort-it').click();
  await review.getByTestId('review-issue').getByRole('button', { name: '5pm' }).click();
  await expect(review.getByTestId('review-issue')).toHaveCount(0);
  await expect(review.getByTestId('review-dest').first()).toHaveText('Today · 5pm');
  await review.getByTestId('review-confirm').click();
  await expect(planItem(page, 'Call the bank').locator('.t')).toHaveText('5pm');
  await expect(page.locator('[data-testid="list-item"][data-title="Buy stamps"]')).toBeVisible();
});

test('the plan field flags an unreadable time and keeps the text', async ({ page, request }) => {
  await seedBlank(request);
  await open(page, 'today');
  await page.getByTestId('plan-input').fill('standup at 25:99');
  await page.getByTestId('plan-input').press('Enter');
  await expect(page.getByTestId('plan-issue')).toBeVisible();
  await expect(page.getByTestId('plan-input')).toHaveValue('standup at 25:99');
  await expect(page.getByTestId('plan-item')).toHaveCount(0);
});

test('double submit never duplicates', async ({ page, request }) => {
  await seedBlank(request);
  await open(page, 'today');

  // two clicks in the same task, before anything can re-render
  await page.getByTestId('capture-input').fill('pay rent today 5pm');
  await page.getByTestId('sort-it').evaluate((b: HTMLButtonElement) => {
    b.click();
    b.click();
  });
  await expect(planItem(page, 'Pay rent')).toHaveCount(1);

  // Enter hammered on the plan field
  const input = page.getByTestId('plan-input');
  await input.fill('water plants 6pm');
  await input.evaluate((el: HTMLInputElement) => {
    el.form!.requestSubmit();
    el.form!.requestSubmit();
  });
  await input.press('Enter');
  await input.press('Enter');
  await expect(planItem(page, 'Water plants')).toHaveCount(1);
  await expect(page.getByTestId('plan-count')).toHaveText('0 of 2');

  await saved(page);
  expect((await serverRecords(request)).tasks).toHaveLength(2);
});

test.describe('recurring items', () => {
  test.beforeEach(async ({ page, request }) => {
    await seedFixture(request);
    await open(page, 'week');
    await expect(page.getByTestId('week-range')).toHaveText('DEC 14 – 20');
  });

  test('edit only this occurrence', async ({ page }) => {
    await weekEvent(page, '2026-12-16', 'Walk').click();
    const editor = dialog(page, 'Edit item');
    await editor.getByLabel('What').fill('Long walk');
    await editor.getByRole('button', { name: 'Save' }).click();
    await dialog(page, 'Edit repeating item').getByRole('button', { name: 'Only this one' }).click();
    await expect(editor).toBeHidden();

    await expect(weekEvent(page, '2026-12-16', 'Long walk')).toHaveAttribute('data-time', '18:00');
    await expect(weekEvent(page, '2026-12-16', 'Walk')).toHaveCount(0);
    for (const d of ['14', '15', '17', '18', '19', '20']) {
      await expect(weekEvent(page, `2026-12-${d}`, 'Walk')).toHaveCount(1);
      await expect(weekEvent(page, `2026-12-${d}`, 'Long walk')).toHaveCount(0);
    }
  });

  test('edit this and following', async ({ page }) => {
    await weekEvent(page, '2026-12-18', 'Walk').click();
    const editor = dialog(page, 'Edit item');
    const time = editor.getByRole('textbox', { name: 'Time', exact: true });
    await time.fill('7pm');
    await time.press('Enter');
    await editor.getByRole('button', { name: 'Save' }).click();
    await dialog(page, 'Edit repeating item').getByRole('button', { name: 'This and following' }).click();
    await expect(editor).toBeHidden();

    for (const d of ['14', '15', '16', '17']) await expect(weekEvent(page, `2026-12-${d}`, 'Walk')).toHaveAttribute('data-time', '18:00');
    for (const d of ['18', '19', '20']) await expect(weekEvent(page, `2026-12-${d}`, 'Walk')).toHaveAttribute('data-time', '19:00');
    await page.getByTestId('week-next').click();
    await expect(weekEvent(page, '2026-12-23', 'Walk')).toHaveAttribute('data-time', '19:00');
    await page.getByTestId('week-prev').click();
    await page.getByTestId('week-prev').click();
    await expect(weekEvent(page, '2026-12-09', 'Walk')).toHaveAttribute('data-time', '18:00');
  });

  test('edit the whole series', async ({ page }) => {
    await weekEvent(page, '2026-12-17', 'Morning pages').click();
    const editor = dialog(page, 'Edit item');
    await editor.getByLabel('What').fill('Journal pages');
    await editor.getByRole('button', { name: 'Save' }).click();
    await dialog(page, 'Edit repeating item').getByRole('button', { name: 'Whole series' }).click();
    await expect(editor).toBeHidden();

    for (const d of ['14', '15', '16', '17', '18', '19', '20']) {
      await expect(weekEvent(page, `2026-12-${d}`, 'Journal pages')).toHaveCount(1);
      await expect(weekEvent(page, `2026-12-${d}`, 'Morning pages')).toHaveCount(0);
    }
    await page.getByTestId('week-prev').click();
    await expect(weekEvent(page, '2026-12-08', 'Journal pages')).toHaveCount(1);
    // history is kept: Monday's completion still belongs to the renamed series
    await page.getByTestId('week-this').click();
    await expect(weekEvent(page, '2026-12-14', 'Journal pages')).toHaveAttribute('data-done', 'true');
  });

  test('delete one occurrence, then undo from the toast', async ({ page, request }) => {
    await weekEvent(page, '2026-12-17', 'Walk').click();
    await dialog(page, 'Edit item').getByRole('button', { name: 'Delete' }).click();
    await dialog(page, 'Delete repeating item').getByRole('button', { name: 'Only this one' }).click();

    await expect(weekEvent(page, '2026-12-17', 'Walk')).toHaveCount(0);
    for (const d of ['16', '18']) await expect(weekEvent(page, `2026-12-${d}`, 'Walk')).toHaveCount(1);
    await saved(page);
    expect((await serverRecords(request)).tasks.some((t) => t.id === 'walk')).toBe(true);

    const toast = toastWith(page, 'Removed');
    await expect(toast).toBeVisible();
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(weekEvent(page, '2026-12-17', 'Walk')).toHaveCount(1);
    await expect(toast).toBeHidden();
  });
});

test('undo toast restores a deleted list item', async ({ page, request }) => {
  await seedFixture(request);
  await open(page, 'today');
  const item = page.locator('[data-testid="list-item"][data-title="Order filters"]');
  await expect(page.getByTestId('list-count')).toHaveText('4 open');
  const row = page.locator('.c-list .row').filter({ has: item });
  await row.hover();
  await row.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(item).toHaveCount(0);
  await expect(page.getByTestId('list-count')).toHaveText('3 open');

  const toast = toastWith(page, 'Task deleted');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(item).toBeVisible();
  await expect(page.getByTestId('list-count')).toHaveText('4 open');
  await saved(page);
  expect((await serverRecords(request)).tasks.some((t) => t.title === 'Order filters')).toBe(true);
});
