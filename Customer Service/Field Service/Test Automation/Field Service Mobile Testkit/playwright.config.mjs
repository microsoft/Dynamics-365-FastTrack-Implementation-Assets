// playwright.config.mjs — @playwright/test runner for the FSM mobile scenarios.
//
// The test engine is @playwright/test; the transport is CDP into the Android System
// WebView via chromium.connectOverCDP (NOT a Playwright-launched browser, NOT
// Appium). Each test connects to the device inside the `fsm` fixture
// (tests/fixtures.mjs); Playwright never launches its own browser here.
//
// We manage our own trace + screenshots against the CDP-connected context (see
// the fixture), so the built-in `trace`/`screenshot` use-options are left off.

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  // One real device on the bench — never parallelise across it.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Board load + offline sync are 120 s-class operations.
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
});
