// Year (word, ratings, wheel, heatmap, goals, Plan with Claude) and Notes (editor, list, trash, journal history).
import { expect, test, type Page } from '@playwright/test';
import { freezeClock, open, seedFixture } from './helpers';
import { dialog, external, goTab, saved, serverRecords, toastWith, trackRequests } from './support';

test.beforeEach(async ({ page, request }) => {
  await seedFixture(request);
  await freezeClock(page);
});

test.describe('Year', () => {
  test('reference figures', async ({ page }) => {
    await open(page, 'year');
    await expect(page.locator('nav.nav button[data-tab="year"]')).toHaveText('2027');
    await expect(page.getByTestId('year-word')).toHaveValue('Steady');
    await expect(page.getByTestId('year-line')).toHaveValue('Small things, done every day.');
    await expect(page.getByTestId('wheel-avg')).toHaveText('avg 6.6');
    await expect(page.getByTestId('wheel-lowest')).toHaveText('Lowest right now: Fun. Start there.');
    await expect(page.getByTestId('heat-count')).toHaveText('37 logged');
    await expect(page.locator('[data-testid="goal"][data-goal-title="Run a 5K"]').getByTestId('goal-progress')).toHaveText('2 / 4');
    await expect(page.locator('[data-testid="goal"][data-goal-title="Read 12 books"]').getByTestId('goal-progress')).toHaveText('3 / 5');
  });

  test('edit the word and its line', async ({ page, request }) => {
    await open(page, 'year');
    const word = page.getByTestId('year-word');
    await word.fill('Focus');
    await word.press('Enter');
    await page.getByTestId('year-line').fill('One thing at a time.');
    await page.getByTestId('year-line').blur();

    // Escape reverts an edit in progress
    await word.fill('Chaos');
    await word.press('Escape');
    await expect(word).toHaveValue('Focus');

    await saved(page);
    expect((await serverRecords(request)).yearPlans.find((p) => p.year === 2027)).toMatchObject({ word: 'Focus', line: 'One thing at a time.' });
    await page.reload();
    await expect(page.getByTestId('year-word')).toHaveValue('Focus');
    await expect(page.getByTestId('year-line')).toHaveValue('One thing at a time.');
  });

  test('rating an area updates the average and the lowest area', async ({ page }) => {
    await open(page, 'year');
    await expect(page.getByTestId('rating-Fun')).toHaveAttribute('data-value', '4');

    // Fun 4 → 10: mean 53/8 → 59/8, Body and Money (6) are now the lowest
    await page.getByTestId('rating-Fun-10').click();
    await expect(page.getByTestId('rating-Fun')).toHaveAttribute('data-value', '10');
    await expect(page.getByTestId('rating-Fun-10')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('wheel-avg')).toHaveText('avg 7.4');
    await expect(page.getByTestId('wheel-lowest')).toContainText('Body');
    await expect(page.getByTestId('wheel-lowest')).toContainText('Money');
    await expect(page.getByTestId('wheel-lowest')).not.toContainText('Fun');

    // Body 6 → 2
    await page.getByTestId('rating-Body-2').click();
    await expect(page.getByTestId('wheel-avg')).toHaveText('avg 6.9');
    await expect(page.getByTestId('wheel-lowest')).toHaveText('Lowest right now: Body. Start there.');
    await expect(page.getByTestId('wheel')).toHaveAccessibleName(/Body 2/);

    // keyboard: arrow keys step the focused group
    await page.getByTestId('rating-Body-2').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('rating-Body')).toHaveAttribute('data-value', '3');

    // tapping the current value clears it; an unrated area is left out of the mean
    await page.getByTestId('rating-Body-3').click();
    await expect(page.getByTestId('rating-Body')).toHaveAttribute('data-value', '');
    await expect(page.getByTestId('wheel-avg')).toHaveText('avg 7.6'); // 53/7

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('rating-Fun')).toHaveAttribute('data-value', '10');
    await expect(page.getByTestId('wheel-avg')).toHaveText('avg 7.6');
  });

  test('heatmap shows the history year', async ({ page }) => {
    await open(page, 'year');
    const cells = page.getByTestId('heat-cell');
    await expect(cells).toHaveCount(365); // 2026
    await expect(page.getByTestId('heat-count')).toHaveText('37 logged');
    const cell = (date: string) => page.locator(`[data-testid="heat-cell"][data-date="${date}"]`);
    await expect(cell('2026-12-15')).toHaveAccessibleName(/^Tue, Dec 15, today: (?!Nothing)/);
    await expect(cell('2026-12-15')).toHaveAttribute('aria-current', 'date');
    await expect(cell('2026-11-08')).toHaveAccessibleName('Sun, Nov 8: Nothing logged');
    await expect(cell('2026-11-08')).toHaveAttribute('data-level', '0');
    await expect(cell('2026-11-09')).not.toHaveAttribute('data-level', '0');
    await expect(cell('2026-12-16')).toHaveAccessibleName('Wed, Dec 16: Nothing logged yet');
    await expect(page.locator('[data-testid="heat-cell"]:not([data-level="0"])')).toHaveCount(37);

    // logging something on a new day adds to the count
    await goTab(page, 'today');
    await page.getByTestId('day-prev').click();
    for (let i = 0; i < 38; i++) await page.getByTestId('day-prev').click(); // Nov 6
    await expect(page.getByTestId('bigdate')).toHaveText(/NOV\s*6/);
    await page.getByTestId('water-plus').click();
    await goTab(page, 'year');
    await expect(page.getByTestId('heat-count')).toHaveText('38 logged');
    await expect(cell('2026-11-06')).toHaveAccessibleName('Fri, Nov 6: water');
  });

  test('add a goal with steps and tick progress', async ({ page, request }) => {
    await open(page, 'year');
    await page.getByTestId('goal-add').click();
    const d = dialog(page, 'New goal for 2027');

    // a goal needs a name
    await d.getByTestId('goal-save').click();
    await expect(d.getByRole('alert')).toHaveText('Give the goal a name.');

    await d.getByTestId('goal-title-input').fill('Learn Spanish');
    await d.getByTestId('goal-description-input').fill('For the trip in June.');
    await d.getByTestId('goal-area-input').selectOption('Growth');
    await d.getByTestId('goal-steps-input').fill('Buy a textbook\nPractise daily');
    await d.getByTestId('goal-save').click();
    await expect(d).toBeHidden();

    const goal = page.locator('[data-testid="goal"][data-goal-title="Learn Spanish"]');
    await expect(goal.getByTestId('goal-progress')).toHaveText('0 / 2');
    await expect(goal.locator('.goal-area')).toHaveText('Growth');
    await expect(goal.getByTestId('goal-step')).toHaveCount(2);

    await goal.getByTestId('goal-step-input').fill('Book a week in Valencia');
    await goal.getByTestId('goal-step-input').press('Enter');
    await expect(goal.getByTestId('goal-step')).toHaveCount(3);
    await expect(goal.getByTestId('goal-progress')).toHaveText('0 / 3');

    await goal.getByRole('checkbox', { name: 'Buy a textbook, not done' }).click();
    await expect(goal.getByTestId('goal-progress')).toHaveText('1 / 3');
    await expect(goal).toHaveAccessibleName('Learn Spanish, 1 of 3 done');
    await goal.getByRole('checkbox', { name: 'Practise daily, not done' }).click();
    await goal.getByRole('checkbox', { name: 'Book a week in Valencia, not done' }).click();
    await expect(goal.getByTestId('goal-progress')).toHaveText('3 / 3');
    await expect(goal).toHaveClass(/complete/);
    await goal.getByRole('checkbox', { name: 'Practise daily, done' }).click();
    await expect(goal.getByTestId('goal-progress')).toHaveText('2 / 3');
    await expect(goal).not.toHaveClass(/complete/);

    await saved(page);
    const rec = await serverRecords(request);
    const g = rec.goals.find((x) => x.title === 'Learn Spanish');
    expect(g).toMatchObject({ year: 2027, area: 'Growth' });
    expect(rec.goalSteps.filter((s) => s.goalId === g.id && s.done)).toHaveLength(2);
    await page.reload();
    await expect(page.locator('[data-testid="goal"][data-goal-title="Learn Spanish"]').getByTestId('goal-progress')).toHaveText('2 / 3');
  });

  test('Plan with Claude: preview, copy, and nothing leaves this machine', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const requests = trackRequests(page);
    await open(page, 'year');

    await page.getByTestId('plan-claude').click();
    const d = dialog(page, 'Plan 2027 with Claude');
    await expect(d).toBeVisible();
    const text = d.getByTestId('prompt-text');
    await expect(text).toHaveValue(/MY WORD FOR 2027\nSTEADY\n/);
    await expect(text).toHaveValue(/Small things, done every day\./);
    await expect(text).toHaveValue(/Run a 5K/);
    await expect(text).toHaveValue(/Lowest area: Fun \(4\/10\)/);
    await expect(text).toHaveJSProperty('readOnly', true);

    // the reflection is part of what gets copied
    await d.getByTestId('prompt-reflection').fill('More mornings outside, fewer late nights.');
    await expect(text).toHaveValue(/More mornings outside, fewer late nights\./);

    const before = requests.length;
    await d.getByTestId('prompt-copy').click();
    await expect(d.getByTestId('prompt-status')).toHaveText('Copied. Paste it into a new Claude chat.');
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toBe(await text.inputValue());
    expect(clip.length).toBeGreaterThan(200);

    await d.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(d).toBeHidden();
    await saved(page);

    // copying only saved the reflection to the local server; no other host was contacted at any point
    const after = requests.slice(before);
    expect(after.every((u) => new URL(u).pathname.startsWith('/api/'))).toBe(true);
    expect(requests.length).toBeGreaterThan(0);
    expect(external(requests, baseURL!)).toEqual([]);
    expect(requests.every((u) => /^(data|blob):/.test(u) || new URL(u).hostname === '127.0.0.1')).toBe(true);

    // the reflection is remembered
    await page.getByTestId('plan-claude').click();
    await expect(d.getByTestId('prompt-reflection')).toHaveValue('More mornings outside, fewer late nights.');
  });
});

test.describe('Notes', () => {
  const item = (page: Page, title: string) => page.locator(`[data-testid="note-item"][data-title="${title}"]`);

  async function newNote(page: Page, title: string, body: string) {
    await page.getByTestId('note-new').click();
    await expect(page.getByTestId('note-title')).toBeFocused();
    await page.getByTestId('note-title').fill(title);
    await page.getByTestId('note-title').press('Enter');
    await expect(page.getByTestId('note-body')).toBeFocused();
    await page.getByTestId('note-body').fill(body);
    await expect(page.getByTestId('note-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(item(page, title)).toBeVisible();
  }

  test('create, autosave, reload', async ({ page, request }) => {
    await open(page, 'notes');
    await expect(page.getByTestId('note-item')).toHaveCount(0);
    await expect(page.getByText('Nothing here yet.')).toBeVisible();

    await page.getByTestId('note-new').click();
    await page.getByTestId('note-title').fill('Trip ideas');
    await page.getByTestId('note-title').press('Enter');
    await page.getByTestId('note-body').pressSequentially('Lisbon in spring');
    await expect(page.getByTestId('note-save-state')).toHaveAttribute('data-state', 'saving');
    await expect(page.getByTestId('note-save-state')).toHaveAttribute('data-state', 'saved');
    await expect(item(page, 'Trip ideas').locator('.note-item-preview')).toHaveText('Lisbon in spring');
    await expect(page.locator('.notes-list .card-head .meta')).toHaveText('1 note');

    await saved(page);
    expect((await serverRecords(request)).notes).toMatchObject([{ title: 'Trip ideas', body: 'Lisbon in spring' }]);
    await page.reload();
    await expect(item(page, 'Trip ideas')).toBeVisible();
    await expect(page.getByTestId('note-title')).toHaveValue('Trip ideas');
    await expect(page.getByTestId('note-body')).toHaveValue('Lisbon in spring');
  });

  test('typing then leaving straight away still saves', async ({ page }) => {
    await open(page, 'notes');
    await page.getByTestId('note-new').click();
    await page.getByTestId('note-title').fill('Quick');
    await page.getByTestId('note-title').press('Enter');
    await page.getByTestId('note-body').pressSequentially('gone in a flash');
    await page.locator('nav.nav button[data-tab="today"]').click();
    await saved(page);
    await page.reload();
    await goTab(page, 'notes');
    await expect(page.getByTestId('note-body')).toHaveValue('gone in a flash');
  });

  test('rename, pin, search', async ({ page }) => {
    await open(page, 'notes');
    await newNote(page, 'Trip ideas', 'Lisbon in spring');
    await newNote(page, 'Groceries', 'milk, eggs, coffee');
    await newNote(page, 'Books to read', 'Middlemarch');

    // rename from the list menu
    await item(page, 'Trip ideas').hover();
    await item(page, 'Trip ideas').getByRole('button', { name: 'Actions for Trip ideas' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await expect(page.getByTestId('note-title')).toBeFocused();
    await expect(page.getByTestId('note-title')).toHaveValue('Trip ideas');
    await page.keyboard.type('Travel ideas');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Travel ideas')).toBeVisible();
    await expect(item(page, 'Trip ideas')).toHaveCount(0);

    // pin: moves under "Pinned", ahead of newer notes
    await expect(page.getByTestId('note-item').first()).toHaveAttribute('data-title', 'Travel ideas');
    await item(page, 'Groceries').locator('.note-hit').click();
    await page.getByTestId('note-pin').click();
    await expect(item(page, 'Groceries')).toHaveAttribute('data-pinned', 'true');
    await expect(page.getByRole('heading', { name: 'Pinned' })).toBeVisible();
    await expect(page.getByTestId('note-item').first()).toHaveAttribute('data-title', 'Groceries');
    await expect(page.getByTestId('note-pin')).toHaveAttribute('aria-pressed', 'true');

    // search matches titles and bodies, case-insensitively
    const search = page.getByTestId('note-search');
    await search.fill('LISBON');
    await expect(page.getByTestId('note-item')).toHaveCount(1);
    await expect(item(page, 'Travel ideas')).toBeVisible();
    await search.fill('groc');
    await expect(page.getByTestId('note-item')).toHaveCount(1);
    await expect(item(page, 'Groceries')).toBeVisible();
    await search.fill('zzzz');
    await expect(page.getByTestId('note-item')).toHaveCount(0);
    await expect(page.getByText('No matches')).toBeVisible();
    await expect(page.getByTestId('journal-item')).toBeHidden();
    // the journal is searched too
    await search.fill('brooklyn');
    await expect(page.getByTestId('journal-item')).toContainText('1 match');
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(page.getByTestId('note-item')).toHaveCount(3);

    // unpin
    await page.getByTestId('note-pin').click();
    await expect(page.getByRole('heading', { name: 'Pinned' })).toHaveCount(0);
  });

  test('delete → trash → restore, and delete forever', async ({ page, request }) => {
    await open(page, 'notes');
    await newNote(page, 'Keep me', 'important');
    await newNote(page, 'Scratch', 'throwaway');
    await expect(page.getByTestId('note-trash-toggle')).toHaveText('Trash (0)');

    await item(page, 'Keep me').locator('.note-hit').click();
    await page.getByTestId('note-delete').click();
    await expect(item(page, 'Keep me')).toHaveCount(0);
    await expect(toastWith(page, 'Note moved to trash')).toBeVisible();
    await expect(page.getByTestId('note-trash-toggle')).toHaveText('Trash (1)');
    await expect(page.getByTestId('note-title')).toHaveValue('Scratch');

    await page.getByTestId('note-trash-toggle').click();
    await expect(page.getByRole('heading', { name: 'Trash' })).toBeVisible();
    await expect(item(page, 'Keep me')).toBeVisible();
    await expect(item(page, 'Scratch')).toHaveCount(0);
    await page.getByTestId('note-restore').click();
    await expect(toastWith(page, 'Note restored')).toBeVisible();
    await expect(page.getByTestId('note-trash-toggle')).toHaveText('Trash (0)');
    await expect(item(page, 'Keep me')).toBeVisible();
    await expect(page.getByTestId('note-title')).toHaveValue('Keep me');
    await expect(page.getByTestId('note-body')).toHaveValue('important');

    // delete forever asks first
    await item(page, 'Scratch').locator('.note-hit').click();
    await page.getByTestId('note-delete').click();
    await page.getByTestId('note-trash-toggle').click();
    await page.getByTestId('note-delete-forever').click();
    const confirm = dialog(page, 'Delete forever?');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(item(page, 'Scratch')).toBeVisible();
    await page.getByTestId('note-delete-forever').click();
    await confirm.getByRole('button', { name: 'Delete forever' }).click();
    await expect(page.getByTestId('note-trash-toggle')).toHaveText('Trash (0)');

    await saved(page);
    const notes = (await serverRecords(request)).notes;
    expect(notes.map((n) => n.title)).toEqual(['Keep me']);
    expect(notes[0].deletedAt).toBeNull();
  });

  test('formatting toolbar and checklists', async ({ page }) => {
    await open(page, 'notes');
    await page.getByTestId('note-new').click();
    await page.getByTestId('note-title').fill('Packing');
    const body = page.getByTestId('note-body');

    // bold wraps the selection, and unwraps it again
    await body.fill('passport');
    await body.selectText();
    await page.getByRole('button', { name: 'Bold (⌘B)' }).click();
    await expect(body).toHaveValue('**passport**');
    await page.getByRole('button', { name: 'Bold (⌘B)' }).click();
    await expect(body).toHaveValue('passport');
    await body.press('ControlOrMeta+b');
    await expect(body).toHaveValue('**passport**');

    // checklist on several lines at once; Enter continues the list
    await body.fill('pack bags\nbook hotel');
    await body.selectText();
    await page.getByRole('button', { name: 'Checklist' }).click();
    await expect(body).toHaveValue('- [ ] pack bags\n- [ ] book hotel');
    await body.press('ControlOrMeta+ArrowDown');
    await body.press('Enter');
    await body.pressSequentially('charge **camera**');
    await expect(body).toHaveValue('- [ ] pack bags\n- [ ] book hotel\n- [ ] charge **camera**');

    // Enter on an empty item ends the list; then a heading on its own line
    await body.press('Enter');
    await expect(body).toHaveValue('- [ ] pack bags\n- [ ] book hotel\n- [ ] charge **camera**\n- [ ] ');
    await body.press('Enter');
    await expect(body).toHaveValue('- [ ] pack bags\n- [ ] book hotel\n- [ ] charge **camera**\n');
    await body.pressSequentially('Later');
    await page.getByRole('button', { name: 'Heading' }).click();
    await expect(body).toHaveValue(/\n# Later$/);

    // read mode renders it; ticking a box writes back to the note
    await page.getByTestId('note-mode-read').click();
    const read = page.getByTestId('note-read');
    await expect(read.getByRole('checkbox')).toHaveCount(3);
    await expect(read.locator('strong')).toHaveText('camera');
    await expect(read.locator('.md-h')).toHaveText('Later');
    await expect(page.getByRole('button', { name: 'Checklist' })).toBeDisabled();
    await read.getByRole('checkbox').nth(1).check();
    await expect(read.locator('.md-check.done')).toHaveText('book hotel');
    await expect(page.getByTestId('note-save-state')).toHaveAttribute('data-state', 'saved');

    await page.getByTestId('note-mode-edit').click();
    await expect(page.getByTestId('note-body')).toHaveValue('- [ ] pack bags\n- [x] book hotel\n- [ ] charge **camera**\n# Later');
    // user text is rendered as text, never as markup
    await page.getByTestId('note-body').fill('<img src=x onerror="window.__xss=1"> <b>bold?</b>');
    await page.getByTestId('note-mode-read').click();
    await expect(page.getByTestId('note-read')).toContainText('<img src=x onerror="window.__xss=1"> <b>bold?</b>');
    await expect(page.getByTestId('note-read').locator('img, b')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    await page.getByTestId('note-mode-edit').click();
  });

  test('journal history shows One Line a Day entries, both ways', async ({ page }) => {
    await open(page, 'today');
    await page.getByTestId('journal-input').fill('Finished the test suite.');
    await expect(page.getByTestId('journal-state')).toHaveText('saved');
    await page.getByTestId('journal-history').click();

    await expect(page.locator('nav.nav button[data-tab="notes"]')).toHaveAttribute('aria-current', 'page');
    const pane = page.getByRole('region', { name: 'One Line a Day journal' });
    await expect(pane).toBeVisible();
    await expect(pane.locator('.card-head .meta')).toHaveText('10 entries');
    const entries = pane.getByTestId('journal-entry');
    await expect(entries).toHaveCount(10);
    // newest first, grouped by month
    await expect(entries.first()).toHaveAttribute('data-date', '2026-12-15');
    await expect(entries.first().getByTestId('journal-entry-text')).toHaveValue('Finished the test suite.');
    await expect(entries.first()).toContainText('Tue, Dec 15, 2026');
    await expect(entries.last()).toHaveAttribute('data-date', '2026-11-09');
    await expect(pane.getByRole('heading', { name: /December 2026/ })).toBeVisible();
    await expect(pane.getByRole('heading', { name: /November 2026/ })).toBeVisible();
    await expect(page.getByTestId('journal-item')).toContainText('10 entries');
    await expect(page.getByTestId('journal-item')).toContainText('Finished the test suite.');

    // editing a line here changes what Today shows
    await entries.first().getByTestId('journal-entry-text').fill('Finished the test suite. Slept well.');
    await entries.first().getByTestId('journal-entry-text').blur();
    await goTab(page, 'today');
    await expect(page.getByTestId('journal-input')).toHaveValue('Finished the test suite. Slept well.');

    // a line added for another date appears in the history
    await goTab(page, 'notes');
    await page.getByTestId('journal-item').click();
    await pane.getByRole('button', { name: /^Journal date: / }).click();
    await page.locator('.popover').getByRole('button', { name: 'Tue, Dec 8, 2026' }).click();
    await pane.getByTestId('journal-add-text').fill('A line for last week.');
    await pane.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(pane.getByTestId('journal-entry')).toHaveCount(11);
    await expect(pane.locator('[data-testid="journal-entry"][data-date="2026-12-08"]').getByTestId('journal-entry-text')).toHaveValue('A line for last week.');
  });
});
