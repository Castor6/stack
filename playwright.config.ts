import { defineConfig, devices } from '@playwright/test'
const baseURL = 'http://127.0.0.1:' + (process.env.STACK_TEST_PORT || 3321)
const projects = [
  { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
  { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
  { name: 'webkit', use: { ...devices['iPhone 14'], browserName: 'webkit' as const } },
]
const selected = (process.env.STACK_BROWSERS || 'chromium').split(',')
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 65_000,
  expect: { timeout: 10000 },
  reporter: 'list',
  use: { baseURL, screenshot: 'only-on-failure', trace: 'off', actionTimeout: 12000 },
  projects: projects.filter((p) => selected.includes(p.name)),
  globalSetup: './tests/serve.ts',
})
