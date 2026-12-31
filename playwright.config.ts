import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PORT ?? 4317);
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  timeout: 20_000,
  use: { baseURL: `http://localhost:${port}` },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: `pnpm preview --port ${port} --strictPort --bypass-lock`, port, reuseExistingServer: false },
});
