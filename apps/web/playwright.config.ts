import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 20_000,
  // Both suites exercise one persistent desktop.
  workers: 1,
  grepInvert: /@local-browser/,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:35174', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'VIBEOS_PORT=8787 node scripts/start-e2e-server.mjs', url: 'http://127.0.0.1:8787/health', gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }, reuseExistingServer: false, timeout: 30_000 },
    { command: 'vite preview --host 127.0.0.1 --port 35174 --strictPort', url: 'http://127.0.0.1:35174', reuseExistingServer: false, timeout: 30_000 }
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } }]
});
