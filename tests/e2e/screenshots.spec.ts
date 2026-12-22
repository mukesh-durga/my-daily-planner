// QA screenshots of the reference fixture. Output: qa/*.png
import { test } from '@playwright/test';
import { freezeClock, open, seedFixture, shot } from './helpers';

const SIZES = [
  { name: '1140', width: 1140, height: 750 },
  { name: '1440', width: 1440, height: 900 },
];

test.beforeEach(async ({ page, request }) => {
  await seedFixture(request);
  await freezeClock(page);
});

for (const s of SIZES) {
  test(`today, week, year @${s.name}`, async ({ page }) => {
    await page.setViewportSize({ width: s.width, height: s.height });
    for (const tab of ['today', 'week', 'year']) {
      await open(page, tab);
      await shot(page, `${tab}-${s.name}`);
      if (tab !== 'week') await shot(page, `${tab}-${s.name}-full`, true);
    }
  });
}

test('notes and me @1440', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'notes');
  await shot(page, 'notes-1440');
  await open(page, 'me');
  await shot(page, 'me-1440-full', true);
});

test('tablet 768 and phone 390', async ({ page }) => {
  for (const [w, h] of [[768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const tab of ['today', 'week', 'year', 'notes', 'me']) {
      await open(page, tab);
      await shot(page, `${tab}-${w}`, tab === 'today');
    }
  }
});
