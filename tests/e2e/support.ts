// Shared helpers for the functional specs (kept apart from helpers.ts so parallel authors never collide).
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

/** Wait until the store reports that every change has reached the server. */
export async function saved(page: Page) {
  await expect(page.locator('.save-dot')).toHaveAttribute('aria-label', 'All changes saved');
}

/** Records currently stored by the test server, by collection. */
export async function serverRecords(request: APIRequestContext): Promise<Record<string, any[]>> {
  const res = await request.get('/api/state');
  expect(res.ok()).toBeTruthy();
  return (await res.json()).records;
}

/** Switch tab through the real navigation. */
export async function goTab(page: Page, tab: 'today' | 'week' | 'year' | 'notes' | 'me') {
  await page.locator(`nav.nav button[data-tab="${tab}"]`).click();
  await expect(page.locator(`nav.nav button[data-tab="${tab}"]`)).toHaveAttribute('aria-current', 'page');
}

/** A timed block on the week grid, by day and exact title. */
export function weekEvent(page: Page, date: string, title: string): Locator {
  return page.locator(`[data-testid="event"][data-date="${date}"]`).filter({ has: page.locator('.wk-ev-title').getByText(title, { exact: true }) });
}

export function planItem(page: Page, title: string): Locator {
  return page.locator(`[data-testid="plan-item"][data-title="${title}"]`);
}

export function toastWith(page: Page, text: string | RegExp): Locator {
  return page.locator('.toast').filter({ hasText: text });
}

export function dialog(page: Page, name: string | RegExp): Locator {
  return page.getByRole('dialog', { name });
}

/** Collect console errors and uncaught page errors. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** Collect every request URL the page makes. */
export function trackRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  return urls;
}

/** Requests that left the test origin (data:, blob: and about: never touch the network). */
export function external(urls: string[], baseURL: string): string[] {
  const origin = new URL(baseURL).origin;
  return urls.filter((u) => !/^(data|blob|about):/.test(u) && new URL(u).origin !== origin);
}

export async function cssVar(page: Page, name: string): Promise<string> {
  return page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
}

export async function dayPercent(page: Page): Promise<number> {
  return Number(await page.getByTestId('day-percent').innerText());
}

/** Wait for entrance animations to finish: the element's box must stop changing before we measure it for mouse work. */
export async function settle(l: Locator) {
  let prev = '';
  await expect(async () => {
    const b = await l.boundingBox();
    const cur = JSON.stringify(b);
    const same = cur === prev;
    prev = cur;
    expect(same).toBe(true);
  }).toPass({ intervals: [120], timeout: 5000 });
}
