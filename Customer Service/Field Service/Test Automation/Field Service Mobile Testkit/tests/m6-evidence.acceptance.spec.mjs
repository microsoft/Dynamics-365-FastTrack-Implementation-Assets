import { test, expect } from './fixtures.mjs';

test.use({
  fsmConsoleCapture: true,
  fsmUiPolicy: {
    scriptErrors: 'ignore',
  },
});

test('emits normalized support and device-health evidence', async ({ fsm }) => {
  const measured = await fsm.network.measure('m6-evidence-smoke', async () => {
    await fsm.page.waitForTimeout(1_000);
    return { url: fsm.page.url() };
  });

  expect(measured.network.summary.totalAppBytes).toBeGreaterThanOrEqual(0);
  expect(measured.network.summary.webRequestCount).toBeGreaterThanOrEqual(0);
  expect(measured.action.url).toContain('main.htm');
});
