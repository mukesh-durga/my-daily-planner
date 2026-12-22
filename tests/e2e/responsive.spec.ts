// Layout at every supported size, keyboard operation, and a proof that the page only talks to its own origin.
import { expect, test, type Page } from '@playwright/test';
import { freezeClock, open, seedFixture } from './helpers';
import { dialog, external, goTab, trackErrors, trackRequests } from './support';

const VIEWPORTS: Array<[number, number]> = [
  [1920, 1080], [1728, 1117], [1512, 982], [1440, 900], [1366, 768], [1280, 800], [1140, 750], [1024, 768], [768, 1024], [390, 844],
];
const TABS = ['today', 'week', 'year', 'notes', 'me'] as const;
const MARKER: Record<(typeof TABS)[number], string> = {
  today: '[data-testid="today"]',
  week: '[data-testid="week-grid"]',
  year: '[data-testid="year-word"]',
  notes: '[data-testid="note-search"]',
  me: '[data-testid="me-view"]',
};

test.beforeEach(async ({ page, request }) => {
  await seedFixture(request);
  await freezeClock(page);
});

const overflow = (page: Page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return { scroll: el.scrollWidth, client: el.clientWidth, body: document.body.scrollWidth };
  });

for (const [width, height] of VIEWPORTS) {
  test(`${width}×${height}: no horizontal overflow, header visible, no errors on any tab`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width, height });
    for (const tab of TABS) {
      await open(page, tab);
      await expect(page.locator(MARKER[tab]), tab).toBeVisible();

      // entrance animations may still be running, so let the layout come to rest
      await expect
        .poll(async () => {
          const o = await overflow(page);
          return Math.max(o.scroll, o.body) - o.client;
        }, { message: `${tab} @${width}: page is wider than the viewport` })
        .toBeLessThanOrEqual(1);

      const header = page.locator('.header');
      await expect(header, tab).toBeVisible();
      await expect(header, tab).toBeInViewport();
      const box = (await header.boundingBox())!;
      expect(box.x, `${tab} header left`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${tab} header right`).toBeLessThanOrEqual(width + 1);
      // every section stays reachable from the navigation
      for (const t of TABS) {
        const btn = page.locator(`nav.nav button[data-tab="${t}"]`);
        await expect(btn, `${tab}: nav ${t}`).toBeVisible();
        const b = (await btn.boundingBox())!;
        expect(b.x, `${tab}: nav ${t} left`).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, `${tab}: nav ${t} right`).toBeLessThanOrEqual(width + 1);
      }
      await expect(page.locator(`nav.nav button[data-tab="${tab}"]`)).toHaveAttribute('aria-current', 'page');

      // scrolled to the bottom it still must not overflow sideways
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const o = await overflow(page);
      expect(Math.max(o.scroll, o.body) - o.client, `${tab} @${width} after scrolling`).toBeLessThanOrEqual(1);
    }
    expect(errors).toEqual([]);
  });
}

test('dialogs and the theme panel fit a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'today');
  await page.getByTestId('habit-add').click();
  const d = dialog(page, 'New habit');
  await expect(d).toBeVisible();
  const box = (await d.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
  await expect(d.getByTestId('habit-save')).toBeInViewport();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Colors and theme' }).click();
  const panel = page.getByTestId('theme-editor');
  await expect(panel.getByTestId('theme-apply')).toBeInViewport();
  const pb = (await panel.boundingBox())!;
  expect(pb.x).toBeGreaterThanOrEqual(0);
  expect(pb.x + pb.width).toBeLessThanOrEqual(391);
  const o = await overflow(page);
  expect(o.scroll - o.client).toBeLessThanOrEqual(1);
});

test('keyboard: Tab reaches the navigation, Enter activates, dialogs trap focus and close with Escape', async ({ page }) => {
  await open(page, 'today');
  const focusedTab = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest('nav.nav') ? (document.activeElement as HTMLElement).dataset.tab ?? null : null);

  // Tab from the top of the page lands on the navigation within a few stops
  let reached: string | null = null;
  for (let i = 0; i < 4 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await focusedTab();
  }
  expect(reached).toBe('today');
  // focus is visible
  const ring = await page.evaluate(() => {
    const cs = getComputedStyle(document.activeElement!);
    return { outline: cs.outlineStyle, width: parseFloat(cs.outlineWidth), shadow: cs.boxShadow };
  });
  expect(ring.outline !== 'none' && ring.width > 0 || ring.shadow !== 'none').toBe(true);

  await page.keyboard.press('Tab');
  expect(await focusedTab()).toBe('week');
  await page.keyboard.press('Enter');
  await expect(page.locator('nav.nav button[data-tab="week"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('week-grid')).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await focusedTab()).toBe('year');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('year-word')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await focusedTab()).toBe('today');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('today')).toBeVisible();

  const inside = (sel: string) => page.evaluate((s) => !!document.activeElement && !!document.activeElement.closest(s) && document.activeElement !== document.body, sel);
  const cycle = async (sel: string, presses: number) => {
    const seen = new Set<string>();
    for (let i = 0; i < presses; i++) {
      await page.keyboard.press('Tab');
      expect(await inside(sel), `Tab #${i + 1} left ${sel}`).toBe(true);
      seen.add(await page.evaluate(() => {
        const a = document.activeElement as HTMLElement;
        return `${a.tagName}|${a.getAttribute('aria-label') ?? a.textContent ?? ''}|${a.getAttribute('data-testid') ?? ''}`;
      }));
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside(sel), `Shift+Tab #${i + 1} left ${sel}`).toBe(true);
    }
    return seen.size;
  };

  // 1. a modal opened from the keyboard
  const add = page.getByTestId('habit-add');
  await add.focus();
  await page.keyboard.press('Enter');
  const habit = dialog(page, 'New habit');
  await expect(habit).toBeVisible();
  await expect(habit.getByTestId('habit-title')).toBeFocused();
  // title, 7 days, cancel, close (save is disabled) → the cycle wraps instead of escaping
  expect(await cycle('[role="dialog"]', 24)).toBeGreaterThanOrEqual(8);
  await page.keyboard.press('Escape');
  await expect(habit).toBeHidden();
  await expect(add).toBeFocused();
  await expect(page.locator('[data-testid="habit-item"]')).toHaveCount(4);

  // 2. the task editor, opened with Enter on a plan row; Enter in the field saves
  const row = page.locator('[data-testid="plan-item"][data-title="Lunch with Sam"]');
  await row.focus();
  await page.keyboard.press('Enter');
  const editor = dialog(page, 'Edit item');
  await expect(editor.getByLabel('What')).toBeFocused();
  expect(await cycle('[role="dialog"]', 30)).toBeGreaterThanOrEqual(8);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(row).toBeFocused();
  // Space on the row completes it without a mouse
  await page.keyboard.press('Space');
  await expect(row).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('plan-count')).toHaveText('4 of 6');

  // 3. a plain button activated with Enter
  await page.getByTestId('journal-history').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'One Line a Day journal' })).toBeVisible();
  await goTab(page, 'today');

  // 4. the theme panel
  const palette = page.getByRole('button', { name: 'Colors and theme' });
  await palette.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByTestId('theme-editor');
  await expect(panel).toBeVisible();
  expect(await inside('[data-testid="theme-editor"]')).toBe(true);
  expect(await cycle('[data-testid="theme-editor"]', 60)).toBeGreaterThanOrEqual(20);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(palette).toBeFocused();

  // 5. a menu: arrows move, Escape closes and returns focus
  const link = page.locator('.c-habits').getByRole('button', { name: 'Habit options' }).first();
  await link.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
  // The menu arms its dismiss listeners one frame (~20ms, measured) after it opens, so the opening click cannot
  // close it. Playwright can press Escape inside that window; a person cannot. Retry until the menu has gone.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden({ timeout: 300 });
  }).toPass({ timeout: 5000 });
  await expect(link).toBeFocused();
});

test('a full tour only ever talks to the test origin', async ({ page, baseURL }) => {
  const requests = trackRequests(page);
  const errors = trackErrors(page);
  const sockets: string[] = [];
  page.on('websocket', (ws) => sockets.push(ws.url()));

  await open(page, 'today');
  // touch the things most likely to reach out: fonts, voice, theme, prompt, backup
  await page.getByTestId('water-plus').click();
  await page.getByTestId('capture-mic').click();
  await expect(page.getByTestId('voice-pop')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Colors and theme' }).click();
  await page.getByTestId('theme-preset-violet').click();
  await page.getByTestId('theme-apply').click();

  await goTab(page, 'week');
  await page.getByTestId('week-input').fill('coffee with Jo fri 10am');
  await page.getByTestId('week-input').press('Enter');
  await page.getByTestId('week-next').click();

  await goTab(page, 'year');
  await page.getByTestId('plan-claude').click();
  await page.getByTestId('prompt-copy').click();
  await expect(page.getByTestId('prompt-status')).not.toHaveText('');
  await page.keyboard.press('Escape');

  await goTab(page, 'notes');
  await page.getByTestId('note-new').click();
  await page.getByTestId('note-title').fill('See https://example.com/tracker.png');
  await page.getByTestId('note-body').fill('![x](https://example.com/pixel.gif) <img src="https://example.com/a.png"> [link](https://example.com)');
  await page.getByTestId('note-mode-read').click();
  await expect(page.getByTestId('note-read')).toContainText('example.com');
  await page.getByTestId('note-mode-edit').click();
  await page.getByTestId('journal-item').click();

  await goTab(page, 'me');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-download').click()]);
  expect(download.url()).toMatch(/^blob:/);
  await expect(page.locator('.save-dot')).toHaveAttribute('aria-label', 'All changes saved');
  await page.reload();
  await expect(page.getByTestId('me-view')).toBeVisible();

  expect(requests.length).toBeGreaterThan(5);
  expect(external(requests, baseURL!)).toEqual([]);
  expect(sockets.filter((u) => new URL(u).host !== new URL(baseURL!).host)).toEqual([]);
  // and the document itself references no remote resources
  const remote = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('script[src], link[href], img[src], iframe[src], audio[src], video[src], source[src]')]
      .map((el) => el.getAttribute('src') ?? el.getAttribute('href') ?? '')
      .filter((u) => /^(https?:)?\/\//.test(u) && !u.startsWith(location.origin)),
  );
  expect(remote).toEqual([]);
  expect(errors).toEqual([]);
});
