import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const server = 'http://127.0.0.1:39187';
const web = 'http://127.0.0.1:35173';
const executablePath = process.env.VIBEOS_CHROMIUM_PATH;

// Intentionally limited to the offline desktop slice; no live provider or shared state.
export default defineConfig({
  testDir: './tests',
  testMatch: 'os.spec.ts',
  grep: /@local-browser/,
  timeout: 25_000,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: web,
    viewport: { width: 1280, height: 720 },
    serviceWorkers: 'block',
    launchOptions: executablePath ? { executablePath } : { channel: 'chromium' },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/start-e2e-server.mjs',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
      env: { VIBEOS_AGENT_MODE: 'deterministic', VIBEOS_HOST: '127.0.0.1', VIBEOS_PORT: '39187' },
      url: `${server}/health`,
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 35173 --strictPort',
      env: { VITE_DESKTOP_INTRO: readFileSync(new URL('../../world/templates/journal/intro.json', import.meta.url), 'utf8'), VITE_VIBEOS_HTTP: server, VITE_VIBEOS_SOCKET: 'ws://127.0.0.1:39187' },
      url: web,
      reuseExistingServer: false,
    },
  ],
});
