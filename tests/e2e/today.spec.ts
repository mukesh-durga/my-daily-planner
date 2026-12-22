// Today dashboard: reference figures and every tracker card.
import { expect, test, type Page } from '@playwright/test';
import { freezeClock, open, seedBlank, seedFixture } from './helpers';
import { dialog, saved, serverRecords, toastWith } from './support';

const habit = (page: Page, title: string) => page.locator('.c-habits .row').filter({ has: page.locator(`[data-testid="habit-item"][data-title="${title}"]`) });

test.describe('with the reference fixture', () => {
  test.beforeEach(async ({ page, request }) => {
    await seedFixture(request);
    await freezeClock(page);
    await open(page, 'today');
  });

  test('reference figures', async ({ page }) => {
    await expect(page.getByTestId('weekday')).toHaveText('Tuesday');
    await expect(page.getByTestId('bigdate')).toHaveText(/DEC\s*15/);
    await expect(page.getByTestId('greeting')).toHaveText('Good afternoon, Alex.');
    await expect(page.getByTestId('day-percent')).toHaveText('54');
    await expect(page.getByTestId('plan-count')).toHaveText('3 of 6');
    await expect(page.getByTestId('top3-count')).toHaveText('1/3');
    await expect(page.getByTestId('habits-count')).toHaveText('1/4 today');
    await expect(page.getByTestId('nextup')).toHaveText('Next up: Pick up the dry cleaning at 4:30pm.');
    await expect(page.locator('[data-testid="plan-item"][data-now="true"]')).toHaveAttribute('data-title', 'Lunch with Sam');
    await expect(page.getByTestId('countdown')).toHaveText('17 days to 2027');
    await expect(page.getByTestId('water-count')).toHaveText('5');
    await expect(page.getByTestId('water-target')).toHaveText('/8');
    await expect(page.getByTestId('sleep-hours')).toHaveText('7.5h');
    await expect(page.getByTestId('sleep-avg')).toHaveText('7 night avg 7.8h');
    await expect(page.getByTestId('move-total')).toHaveText('20');
    await expect(page.getByTestId('pages-today')).toHaveText('10');
    await expect(page.getByTestId('list-count')).toHaveText('4 open');
    await expect(page.getByTestId('habit-streak')).toHaveText(['1d', '5d', '4d', '5d']);
    await expect(page.locator('[data-testid="counter"][data-name="No soda"]').getByTestId('counter-days')).toHaveText('16 days');
    await expect(page.locator('.header .clock b')).toHaveText('1:27pm');

    // the ring explains itself
    await page.getByTestId('day-ring').click();
    const bd = page.getByTestId('breakdown');
    await expect(bd.locator('[data-part="plan"] .meta')).toHaveText('3 / 6 done');
    await expect(bd.locator('[data-part="water"] .meta')).toHaveText('5 / 8 glasses');
    await expect(bd.locator('[data-part="sleep"] .meta')).toHaveText('7.5 / 8 h');
  });

  test('water + and −', async ({ page, request }) => {
    await expect(page.getByTestId('day-percent')).toHaveText('54');
    await page.getByTestId('water-plus').click();
    await page.getByTestId('water-plus').click();
    await page.getByTestId('water-plus').click();
    await expect(page.getByTestId('water-count')).toHaveText('8');
    // water went from 5/8 to 8/8: +3/8 of one of seven parts (54.46% → 59.82%)
    await expect(page.getByTestId('day-percent')).toHaveText('60');
    await page.getByTestId('water-minus').click();
    await expect(page.getByTestId('water-count')).toHaveText('7');
    await page.getByTestId('water-glass').click();
    await expect(page.getByTestId('water-count')).toHaveText('8');
    await saved(page);
    expect((await serverRecords(request)).water.find((w) => w.date === '2026-12-15').count).toBe(8);
  });

  test('water cannot go below zero', async ({ page }) => {
    for (let i = 0; i < 5; i++) await page.getByTestId('water-minus').click();
    await expect(page.getByTestId('water-count')).toHaveText('0');
    await expect(page.getByTestId('water-minus')).toBeDisabled();
  });

  test('sleep log: steps and exact entry', async ({ page }) => {
    await page.getByTestId('sleep-plus').click();
    await expect(page.getByTestId('sleep-hours')).toHaveText('7.75h');
    await page.getByTestId('sleep-minus').click();
    await page.getByTestId('sleep-minus').click();
    await expect(page.getByTestId('sleep-hours')).toHaveText('7.25h');

    await page.getByTestId('sleep-hours').click();
    const d = dialog(page, 'Sleep last night');
    await d.getByRole('textbox').fill('8:30');
    await d.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('sleep-hours')).toHaveText('8.5h');
    await expect(page.locator('[data-testid="sleep-bar"][data-date="2026-12-15"]')).toHaveAttribute('data-hours', '8.5');
    // mean of 7.1 7.8 8.5 6.6 8.1 9.0 8.5
    await expect(page.getByTestId('sleep-avg')).toHaveText('7 night avg 7.9h');

    // nonsense is rejected and changes nothing
    await page.getByTestId('sleep-hours').click();
    await d.getByRole('textbox').fill('plenty');
    await d.getByRole('button', { name: 'Save' }).click();
    await expect(toastWith(page, 'doesn’t look like a number of hours')).toBeVisible();
    await expect(page.getByTestId('sleep-hours')).toHaveText('8.5h');
  });

  test('move +10, +5 and undo', async ({ page }) => {
    await page.getByTestId('move-10').click();
    await expect(page.getByTestId('move-total')).toHaveText('30');
    await page.getByTestId('move-5').click();
    await expect(page.getByTestId('move-total')).toHaveText('35');
    await page.getByTestId('move-undo').click();
    await expect(page.getByTestId('move-total')).toHaveText('30');
    await page.getByTestId('move-undo').click();
    await expect(page.getByTestId('move-total')).toHaveText('20');
  });

  test('habits: check one, add one through the dialog', async ({ page, request }) => {
    const read = habit(page, 'Read before bed');
    await read.getByRole('checkbox', { name: 'Complete habit: Read before bed' }).click();
    await expect(page.getByTestId('habits-count')).toHaveText('2/4 today');
    await expect(read.getByTestId('habit-streak')).toHaveText('6d');
    await expect(read.locator('[data-testid="habit-dot"][data-date="2026-12-15"]')).toHaveAttribute('data-done', 'true');

    await page.getByTestId('habit-add').click();
    const d = dialog(page, 'New habit');
    await expect(d.getByTestId('habit-save')).toBeDisabled();
    await d.getByTestId('habit-title').fill('Stretch');
    // weekdays only: leave out Sat and Sun
    await d.getByRole('button', { name: 'Sat' }).click();
    await d.getByRole('button', { name: 'Sun' }).click();
    await d.getByTestId('habit-save').click();
    await expect(d).toBeHidden();

    const stretch = habit(page, 'Stretch');
    await expect(stretch).toBeVisible();
    await expect(stretch.getByTestId('habit-streak')).toHaveText('0d');
    await expect(page.getByTestId('habits-count')).toHaveText('2/5 today');
    await stretch.getByRole('checkbox', { name: 'Complete habit: Stretch' }).click();
    await expect(page.getByTestId('habits-count')).toHaveText('3/5 today');
    await expect(stretch.getByTestId('habit-streak')).toHaveText('1d');

    await saved(page);
    const h = (await serverRecords(request)).habits.find((x) => x.title === 'Stretch');
    expect(h.schedules.at(-1).days).toEqual([1, 2, 3, 4, 5]);
  });

  test('reading pages', async ({ page }) => {
    await expect(page.getByTestId('book-title')).toHaveText('Atomic Habits');
    await page.getByTestId('pages-plus').click();
    await expect(page.getByTestId('pages-today')).toHaveText('11');
    await page.getByTestId('pages-plus5').click();
    await expect(page.getByTestId('pages-today')).toHaveText('16');
    await page.getByTestId('pages-minus').click();
    await expect(page.getByTestId('pages-today')).toHaveText('15');

    await page.getByTestId('pages-today').click();
    const d = dialog(page, /Pages of/);
    await d.getByRole('spinbutton').fill('22');
    await d.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('pages-today')).toHaveText('22');
  });

  test('The List: add and complete', async ({ page }) => {
    await page.getByTestId('list-input').fill('buy stamps');
    await page.getByTestId('list-input').press('Enter');
    const item = page.locator('[data-testid="list-item"][data-title="Buy stamps"]');
    await expect(item).toBeVisible();
    await expect(page.getByTestId('list-input')).toHaveValue('');
    await expect(page.getByTestId('list-count')).toHaveText('5 open');
    // a list item is not part of today's plan
    await expect(page.getByTestId('plan-count')).toHaveText('3 of 6');

    await page.getByRole('checkbox', { name: 'Complete: Buy stamps' }).click();
    await expect(page.getByTestId('list-count')).toHaveText('4 open');
    await expect(item).toHaveCount(0);
    await page.getByTestId('list-toggle-done').click();
    await expect(item).toHaveAttribute('data-done', 'true');
    await page.getByRole('checkbox', { name: 'Reopen: Buy stamps' }).click();
    await expect(page.getByTestId('list-count')).toHaveText('5 open');
  });

  test('streak counter: add and reset', async ({ page }) => {
    await page.getByTestId('counter-add').click();
    const d = dialog(page, 'New streak');
    await d.getByTestId('counter-name').fill('No sugar');
    await d.getByTestId('counter-save').click();
    const fresh = page.locator('[data-testid="counter"][data-name="No sugar"]');
    await expect(fresh.getByTestId('counter-days')).toHaveText('0 days');

    const soda = page.locator('[data-testid="counter"][data-name="No soda"]');
    await soda.hover();
    await soda.getByRole('button', { name: 'Streak options' }).click();
    await page.getByRole('menuitem', { name: 'Reset to day 0…' }).click();
    const confirm = dialog(page, 'Reset “No soda”?');
    await expect(confirm).toContainText('keeps 16 days in its history');
    await confirm.getByRole('button', { name: 'Reset' }).click();
    await expect(soda.getByTestId('counter-days')).toHaveText('0 days');

    // the reset is undoable
    await toastWith(page, 'Streak reset').getByRole('button', { name: 'Undo' }).click();
    await expect(soda.getByTestId('counter-days')).toHaveText('16 days');
  });

  test('One Line a Day autosaves and survives a reload', async ({ page, request }) => {
    const line = 'Wrote the tests, then went for a walk.';
    await page.getByTestId('journal-input').fill(line);
    await expect(page.getByTestId('journal-state')).toHaveText('saving…');
    await expect(page.getByTestId('journal-state')).toHaveText('saved');
    await saved(page);
    expect((await serverRecords(request)).journal.find((j) => j.date === '2026-12-15').text).toBe(line);
    await page.reload();
    await expect(page.getByTestId('journal-input')).toHaveValue(line);
  });

  test('a journal line typed just before leaving is not lost', async ({ page }) => {
    await page.getByTestId('journal-input').fill('Typed and left immediately.');
    await page.locator('nav.nav button[data-tab="week"]').click();
    await page.locator('nav.nav button[data-tab="today"]').click();
    await expect(page.getByTestId('journal-input')).toHaveValue('Typed and left immediately.');
  });

  test('mood and energy', async ({ page }) => {
    await expect(page.getByTestId('mood-4')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('energy-3')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('mood-5').click();
    await page.getByTestId('energy-1').click();
    await expect(page.getByTestId('mood-5')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('mood-4')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('energy-1')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.c-mood .card-head .meta')).toHaveText('great');
    await expect(page.locator('.c-energy .card-head .meta')).toHaveText('drained');

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('mood-5')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('energy-1')).toHaveAttribute('aria-checked', 'true');

    // tapping the selected level clears it
    await page.getByTestId('mood-5').click();
    await expect(page.locator('.c-mood [role="radio"][aria-checked="true"]')).toHaveCount(0);
  });

  test('day arrows work for every weekday (short names sit over the big date)', async ({ page }) => {
    // regression: the big date's glyph box used to cover the arrows and open the calendar instead
    const expected = ['2026-12-14', '2026-12-13', '2026-12-12', '2026-12-11', '2026-12-10', '2026-12-09', '2026-12-08'];
    for (const d of expected) {
      await page.getByTestId('day-prev').click();
      await expect(page.getByTestId('today')).toHaveAttribute('data-date', d);
      await expect(page.locator('.popover')).toHaveCount(0);
    }
    for (let i = 0; i < 9; i++) await page.getByTestId('day-next').click();
    await expect(page.getByTestId('today')).toHaveAttribute('data-date', '2026-12-17');
    await expect(page.getByTestId('greeting')).toHaveText('In 2 days.');
    // the big date itself still opens the calendar
    await page.getByTestId('bigdate').click();
    await page.locator('.popover').getByRole('button', { name: 'Today', exact: true }).click();
    await expect(page.getByTestId('today')).toHaveAttribute('data-date', '2026-12-15');
  });

  test('another day has its own numbers', async ({ page }) => {
    await page.getByTestId('day-prev').click();
    await expect(page.getByTestId('weekday')).toHaveText('Monday');
    await expect(page.getByTestId('greeting')).toHaveText('Yesterday.');
    await expect(page.getByTestId('plan-count')).toHaveText('4 of 4');
    await expect(page.getByTestId('sleep-hours')).toHaveText('9h');
    await page.getByTestId('back-today').click();
    await expect(page.getByTestId('plan-count')).toHaveText('3 of 6');
  });
});

test('the score ring follows each tracker (empty planner)', async ({ page, request }) => {
  await seedBlank(request);
  await freezeClock(page);
  await open(page, 'today');
  const pct = page.getByTestId('day-percent');
  await expect(pct).toHaveText('0');
  await expect(page.getByTestId('nextup')).toHaveText('Nothing scheduled yet. Type a plan below.');

  // four parts apply (water, sleep, move, reading), each worth a quarter
  for (let i = 0; i < 4; i++) await page.getByTestId('water-plus').click();
  await expect(pct).toHaveText('13'); // 4/8 of a quarter
  for (let i = 0; i < 4; i++) await page.getByTestId('water-plus').click();
  await expect(pct).toHaveText('25');
  await page.getByTestId('water-plus').click(); // over the goal is capped
  await expect(page.getByTestId('water-count')).toHaveText('9');
  await expect(pct).toHaveText('25');

  await page.getByTestId('sleep-plus').click(); // first tap lands on the 8h goal
  await expect(page.getByTestId('sleep-hours')).toHaveText('8h');
  await expect(pct).toHaveText('50');

  await page.getByTestId('move-10').click();
  await page.getByTestId('move-10').click();
  await page.getByTestId('move-10').click();
  await expect(pct).toHaveText('75');

  await page.getByTestId('book-input').fill('Dune');
  await page.getByTestId('book-input').press('Enter');
  await expect(page.getByTestId('book-title')).toHaveText('Dune');
  for (let i = 0; i < 4; i++) await page.getByTestId('pages-plus5').click();
  await expect(pct).toHaveText('100');

  // a habit that is due and not done pulls the average down, checking it restores it
  await page.getByRole('button', { name: 'Add a habit' }).click();
  await page.getByTestId('habit-title').fill('Meditate');
  await page.getByTestId('habit-title').press('Enter');
  await expect(pct).toHaveText('80');
  await page.getByRole('checkbox', { name: 'Complete habit: Meditate' }).click();
  await expect(pct).toHaveText('100');

  // a standalone priority counts too
  await page.getByTestId('top3-input').fill('Ship it');
  await page.getByTestId('top3-input').press('Enter');
  await expect(pct).toHaveText('83');
  await page.getByRole('checkbox', { name: 'Complete priority: Ship it' }).click();
  await expect(pct).toHaveText('100');
  await expect(page.getByTestId('day-ring')).toHaveAccessibleName(/^100% of today done/);

  await saved(page);
  await page.reload();
  await expect(pct).toHaveText('100');
});
