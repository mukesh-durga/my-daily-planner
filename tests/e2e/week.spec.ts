// Week calendar: navigation, natural-language entry, create / edit, real-mouse drag and resize, keyboard moves.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { freezeClock, open, seedFixture } from './helpers';
import { dialog, goTab, planItem, saved, serverRecords, settle, toastWith, weekEvent } from './support';

const col = (page: Page, date: string) => page.locator(`[data-testid="day-col"][data-date="${date}"]`);

/** Viewport point for a minute-of-day inside a day column (x at the given fraction of its width). */
async function pointAt(page: Page, date: string, minute: number, xFrac = 0.5) {
  const box = (await col(page, date).boundingBox())!;
  return { x: box.x + box.width * xFrac, y: box.y + (minute / 1440) * box.height };
}

async function centre(l: Locator) {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
}

test.beforeEach(async ({ page, request }) => {
  await seedFixture(request);
  await freezeClock(page);
  await open(page, 'week');
  await expect(page.getByTestId('week-range')).toHaveText('DEC 14 – 20');
  await settle(page.getByTestId('day-col').last());
});

test('shows the reference week', async ({ page }) => {
  await expect(page.getByTestId('day-col')).toHaveCount(7);
  await expect(page.getByTestId('day-col').first()).toHaveAttribute('data-date', '2026-12-14');
  await expect(col(page, '2026-12-15')).toHaveClass(/today/);
  await expect(page.getByTestId('now-line')).toHaveCount(1);
  await expect(weekEvent(page, '2026-12-18', 'Dentist')).toHaveAttribute('data-time', '15:00');
  await expect(weekEvent(page, '2026-12-19', 'Call Mom')).toHaveAttribute('data-duration', '30');
  await expect(weekEvent(page, '2026-12-15', 'Team call')).toHaveAttribute('data-done', 'true');
  for (const d of ['14', '16', '18']) await expect(weekEvent(page, `2026-12-${d}`, 'Gym')).toHaveCount(1);
  for (const d of ['15', '17', '19', '20']) await expect(weekEvent(page, `2026-12-${d}`, 'Gym')).toHaveCount(0);
  for (const d of ['19', '20']) await expect(weekEvent(page, `2026-12-${d}`, 'Deep work')).toHaveCount(0);
});

test('previous / next / this week, across the year boundary', async ({ page }) => {
  const range = page.getByTestId('week-range');
  await expect(page.getByTestId('week-this')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('week-prev').click();
  await expect(range).toHaveText('DEC 7 – 13');
  await expect(page.getByTestId('week-this')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('now-line')).toHaveCount(0);

  await page.getByTestId('week-this').click();
  await expect(range).toHaveText('DEC 14 – 20');

  await page.getByTestId('week-next').click();
  await expect(range).toHaveText('DEC 21 – 27');
  await page.getByTestId('week-next').click();
  await expect(range).toHaveText('DEC 28 – JAN 3');
  await expect(page.getByTestId('day-col').nth(4)).toHaveAttribute('data-date', '2027-01-01');
  await expect(col(page, '2027-01-01')).toHaveAccessibleName('Friday, Jan 1');
  // series keep going into the new year
  await expect(weekEvent(page, '2027-01-01', 'Gym')).toHaveAttribute('data-time', '07:00');
  await expect(weekEvent(page, '2027-01-02', 'Walk')).toHaveCount(1);

  // an item typed for a January date lands in 2027
  await page.getByTestId('week-input').fill('brunch jan 2 11am');
  await page.getByTestId('week-input').press('Enter');
  await expect(weekEvent(page, '2027-01-02', 'Brunch')).toHaveAttribute('data-time', '11:00');

  await page.getByTestId('week-next').click();
  await expect(range).toHaveText('JAN 4 – 10');
  await expect(page.getByTestId('day-col').first()).toHaveAttribute('data-date', '2027-01-04');
  await page.getByTestId('week-prev').click();
  await page.getByTestId('week-prev').click();
  await expect(range).toHaveText('DEC 21 – 27');
  await page.getByTestId('week-this').click();
  await expect(range).toHaveText('DEC 14 – 20');
});

test('natural-language entry', async ({ page, request }) => {
  const input = page.getByTestId('week-input');
  await input.fill('haircut thu 4pm for 45 min');
  await input.press('Enter');
  const ev = weekEvent(page, '2026-12-17', 'Haircut');
  await expect(ev).toHaveAttribute('data-time', '16:00');
  await expect(ev).toHaveAttribute('data-duration', '45');
  await expect(input).toHaveValue('');
  await expect(toastWith(page, /^Added · Thu Dec 17 · 4pm–4:45pm/)).toBeVisible();

  // a repeating line becomes one series
  await input.fill('pilates every mon wed 8am');
  await input.press('Enter');
  // today is Tuesday, so the first one is Wednesday
  await expect(weekEvent(page, '2026-12-16', 'Pilates')).toHaveAttribute('data-time', '08:00');
  await expect(weekEvent(page, '2026-12-14', 'Pilates')).toHaveCount(0);
  await page.getByTestId('week-next').click();
  for (const d of ['21', '23']) await expect(weekEvent(page, `2026-12-${d}`, 'Pilates')).toHaveCount(1);
  await page.getByTestId('week-this').click();

  // an unreadable time is flagged, the text stays, nothing is created
  await input.fill('call plumber at 25:99');
  await input.press('Enter');
  await expect(page.getByTestId('week-issue')).toBeVisible();
  await expect(input).toHaveValue('call plumber at 25:99');
  await page.getByTestId('week-issue').getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByTestId('week-issue')).toBeHidden();
  await expect(input).toHaveValue('call plumber at 25:99');

  await saved(page);
  const tasks = (await serverRecords(request)).tasks;
  expect(tasks.filter((t) => t.title === 'Pilates')).toHaveLength(1);
  expect(tasks.some((t) => /plumber/i.test(t.title))).toBe(false);
});

test('undo from the Added toast removes the new item', async ({ page }) => {
  await page.getByTestId('week-input').fill('haircut thu 4pm');
  await page.getByTestId('week-input').press('Enter');
  await expect(weekEvent(page, '2026-12-17', 'Haircut')).toHaveCount(1);
  await toastWith(page, /^Added/).getByRole('button', { name: 'Undo' }).click();
  await expect(weekEvent(page, '2026-12-17', 'Haircut')).toHaveCount(0);
});

test('click an empty slot to create', async ({ page }) => {
  // Saturday 1:10pm → a one-hour block starting on the half hour before
  const p = await pointAt(page, '2026-12-19', 13 * 60 + 10);
  await page.mouse.click(p.x, p.y);
  const editor = dialog(page, 'New item');
  await expect(editor.getByRole('button', { name: /^Date: Sat, Dec 19, 2026/ })).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('1pm');
  await editor.getByLabel('What').fill('Pottery class');
  await editor.getByRole('button', { name: 'Add' }).click();
  await expect(editor).toBeHidden();

  const ev = weekEvent(page, '2026-12-19', 'Pottery class');
  await expect(ev).toHaveAttribute('data-time', '13:00');
  await expect(ev).toHaveAttribute('data-duration', '60');

  // cancelling creates nothing
  const q = await pointAt(page, '2026-12-20', 12 * 60 + 40);
  await page.mouse.click(q.x, q.y);
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('12:30pm');
  await editor.getByLabel('What').fill('Never mind');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(page.getByTestId('event').filter({ hasText: 'Never mind' })).toHaveCount(0);
});

test('click a block to edit it', async ({ page }) => {
  await weekEvent(page, '2026-12-18', 'Dentist').click();
  const editor = dialog(page, 'Edit item');
  await expect(editor.getByLabel('What')).toHaveValue('Dentist');
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('3pm');
  await editor.getByLabel('What').fill('Dentist (cleaning)');
  await editor.getByLabel('Length').selectOption('90');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  const ev = weekEvent(page, '2026-12-18', 'Dentist (cleaning)');
  await expect(ev).toHaveAttribute('data-duration', '90');
  await expect(ev).toHaveAccessibleName('Dentist (cleaning), Fri Dec 18, 3pm – 4:30pm');
});

test('drag to move snaps to 15 minutes; a drag does not open the editor', async ({ page, request }) => {
  const ev = weekEvent(page, '2026-12-18', 'Dentist'); // Fri 3pm–4pm
  const from = await centre(ev);
  const hour = (await col(page, '2026-12-18').boundingBox())!.height / 24;
  const thu = await pointAt(page, '2026-12-17', 0);

  // one column left, 1h 37m down → 4:37pm snaps to 4:30pm
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 20, from.y + 10, { steps: 3 });
  await expect(page.locator('.wk-ghost')).toBeVisible();
  await page.mouse.move(thu.x, from.y + hour * (97 / 60), { steps: 8 });
  await expect(page.locator('.wk-ghost')).toContainText('4:30pm – 5:30pm');
  await page.mouse.up();

  const moved = weekEvent(page, '2026-12-17', 'Dentist');
  await expect(moved).toHaveAttribute('data-time', '16:30');
  await expect(moved).toHaveAttribute('data-duration', '60');
  await expect(weekEvent(page, '2026-12-18', 'Dentist')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // a second, small nudge: 20 minutes down → 4:50pm snaps to 4:45pm
  await settle(moved);
  const again = await centre(moved);
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x, again.y + hour * (20 / 60), { steps: 6 });
  await page.mouse.up();
  await expect(moved).toHaveAttribute('data-time', '16:45');

  // Escape during a drag cancels it
  await settle(moved);
  const third = await centre(moved);
  await page.mouse.move(third.x, third.y);
  await page.mouse.down();
  await page.mouse.move(third.x, third.y + hour * 2, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(moved).toHaveAttribute('data-time', '16:45');

  await saved(page);
  expect((await serverRecords(request)).tasks.find((t) => t.id === 'dentist')).toMatchObject({ date: '2026-12-17', time: '16:45', durationMin: 60 });
});

test('drag the bottom edge to resize', async ({ page, request }) => {
  const ev = weekEvent(page, '2026-12-18', 'Dentist'); // 3pm–4pm
  const handle = await centre(ev.getByTestId('event-resize'));
  // pull the edge to 5:07pm → 2h 07m snaps to 2h (ends 5pm)
  const target = await pointAt(page, '2026-12-18', 17 * 60 + 7);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x, handle.y + 12, { steps: 3 });
  await page.mouse.move(handle.x, target.y, { steps: 8 });
  await expect(page.locator('.wk-ghost')).toContainText('3pm – 5pm');
  await page.mouse.up();
  await expect(ev).toHaveAttribute('data-duration', '120');
  await expect(ev).toHaveAttribute('data-time', '15:00');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // shrink: never below 15 minutes, even when dragged above the start
  await settle(ev); // the block animates to its new height
  const handle2 = await centre(ev.getByTestId('event-resize'));
  const above = await pointAt(page, '2026-12-18', 14 * 60);
  await page.mouse.move(handle2.x, handle2.y);
  await page.mouse.down();
  await page.mouse.move(handle2.x, above.y, { steps: 10 });
  await page.mouse.up();
  await expect(ev).toHaveAttribute('data-duration', '15');
  await expect(ev).toHaveAttribute('data-time', '15:00');

  await saved(page);
  expect((await serverRecords(request)).tasks.find((t) => t.id === 'dentist')).toMatchObject({ date: '2026-12-18', time: '15:00', durationMin: 15 });
});

test('keyboard: Alt+arrows move, Alt+Shift+arrows resize, focus stays on the block', async ({ page }) => {
  const key = 'dentist@once';
  const ev = page.locator(`[data-testid="event"][data-key="${key}"]`);
  await ev.focus();

  await page.keyboard.press('Alt+ArrowDown');
  await expect(ev).toHaveAttribute('data-time', '15:15');
  await expect(ev).toBeFocused();
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(ev).toHaveAttribute('data-time', '14:45');

  await page.keyboard.press('Alt+ArrowLeft');
  await expect(ev).toHaveAttribute('data-date', '2026-12-17');
  await expect(ev).toBeFocused();
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(ev).toHaveAttribute('data-date', '2026-12-19');

  await page.keyboard.press('Alt+Shift+ArrowDown');
  await expect(ev).toHaveAttribute('data-duration', '75');
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await expect(ev).toHaveAttribute('data-duration', '45');
  await expect(ev).toHaveAttribute('data-time', '14:45');
  await expect(page.locator('.wk .sr-only[aria-live]')).toHaveText('Dentist now 2:45pm – 3:30pm');

  // past the last visible day → the calendar follows the block
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.getByTestId('week-range')).toHaveText('DEC 21 – 27');
  await expect(ev).toHaveAttribute('data-date', '2026-12-21');
  await expect(ev).toBeFocused();

  // Enter opens the editor, Delete removes (with undo)
  await page.keyboard.press('Enter');
  await expect(dialog(page, 'Edit item').getByLabel('What')).toHaveValue('Dentist');
  await page.keyboard.press('Escape');
  await expect(dialog(page, 'Edit item')).toBeHidden();
  await ev.focus();
  await page.keyboard.press('Delete');
  await expect(ev).toHaveCount(0);
  await toastWith(page, 'Removed').getByRole('button', { name: 'Undo' }).click();
  await expect(ev).toHaveCount(1);
});

test('all-day item', async ({ page }) => {
  await expect(page.getByTestId('allday-item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add an item on Wednesday, Dec 16' }).click();
  const editor = dialog(page, 'New item');
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('');
  await editor.getByLabel('What').fill('Rent due');
  await editor.getByRole('button', { name: 'Add' }).click();

  const chip = page.locator('[data-testid="allday-item"][data-date="2026-12-16"]');
  await expect(chip).toHaveText('Rent due');
  await expect(chip).toHaveAccessibleName('Rent due, Wed Dec 16, all day');
  await expect(weekEvent(page, '2026-12-16', 'Rent due')).toHaveCount(0);

  // typed without a time → also all day
  await page.getByTestId('week-input').fill("mom's birthday dec 19");
  await page.getByTestId('week-input').press('Enter');
  await expect(page.locator('[data-testid="allday-item"][data-date="2026-12-19"]')).toHaveText(/mom's birthday/i);

  // giving it a time moves it onto the grid
  await chip.click();
  const edit = dialog(page, 'Edit item');
  const time = edit.getByRole('textbox', { name: 'Time', exact: true });
  await time.fill('9am');
  await time.press('Enter');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(chip).toHaveCount(0);
  await expect(weekEvent(page, '2026-12-16', 'Rent due')).toHaveAttribute('data-time', '09:00');
});

test('changes made on Week show up on Today', async ({ page }) => {
  await expect(weekEvent(page, '2026-12-15', 'Lunch with Sam')).toHaveAttribute('data-done', 'false');

  // new item for today, typed on Week
  await page.getByTestId('week-input').fill('review budget today 5pm');
  await page.getByTestId('week-input').press('Enter');
  await expect(weekEvent(page, '2026-12-15', 'Review budget')).toHaveCount(1);

  // all-day item for today
  await page.getByRole('button', { name: 'Add an item on Tuesday, Dec 15' }).click();
  await dialog(page, 'New item').getByLabel('What').fill('Pay rent');
  await dialog(page, 'New item').getByRole('button', { name: 'Add' }).click();

  // move the dentist from Friday onto today with the keyboard, and complete lunch from the block menu
  const dentist = page.locator('[data-testid="event"][data-key="dentist@once"]');
  await dentist.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Alt+ArrowLeft');
  await expect(dentist).toHaveAttribute('data-date', '2026-12-15');
  await weekEvent(page, '2026-12-15', 'Lunch with Sam').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Mark done' }).click();
  await expect(weekEvent(page, '2026-12-15', 'Lunch with Sam')).toHaveAttribute('data-done', 'true');

  await goTab(page, 'today');
  await expect(page.getByTestId('plan-count')).toHaveText('4 of 9');
  await expect(planItem(page, 'Review budget').locator('.t')).toHaveText('5pm');
  await expect(planItem(page, 'Dentist').locator('.t')).toHaveText('3pm');
  await expect(planItem(page, 'Pay rent').locator('.t')).toHaveText('');
  await expect(planItem(page, 'Lunch with Sam')).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('nextup')).toHaveText('Next up: Dentist at 3pm.');

  // and the other way round
  await planItem(page, 'Review budget').getByRole('checkbox').click();
  await goTab(page, 'week');
  await expect(weekEvent(page, '2026-12-15', 'Review budget')).toHaveAttribute('data-done', 'true');
});
