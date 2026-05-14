import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: 1,
  reporter: [['html', { open: 'never' }], ['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    actionTimeout: 10000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  // When running against real backend, start frontend only
  // Backend must be running separately: docker-compose up -d
  webServer: process.env.VITE_API_BASE_URL
    ? {
        command: 'npm run dev',
        port: 5173,
        reuseExistingServer: true,
        env: { VITE_API_BASE_URL: process.env.VITE_API_BASE_URL || 'http://localhost:8080' },
      }
    : {
        // Local json-server mode
        command: 'concurrently "json-server --watch db.json --port 3001" "vite"',
        port: 5173,
        reuseExistingServer: true,
      },
})
