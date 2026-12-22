import { defineConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Real Google Chrome, an isolated temp database, a fixed port that is NOT the everyday one.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 4190);
// One throwaway folder per port, reused between runs (every test seeds its own data).
const dataDir = process.env.PLANNER_E2E_DATA ?? join(tmpdir(), `planner-e2e-${E2E_PORT}`);
mkdirSync(dataDir, { recursive: true });
process.env.PLANNER_E2E_DATA = dataDir;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    channel: 'chrome',
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    viewport: { width: 1140, height: 750 },
    timezoneId: 'America/New_York',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node build/server.mjs',
    url: `http://127.0.0.1:${E2E_PORT}/api/health`,
    reuseExistingServer: false,
    env: { PLANNER_PORT: String(E2E_PORT), PLANNER_DATA_DIR: dataDir },
  },
});
