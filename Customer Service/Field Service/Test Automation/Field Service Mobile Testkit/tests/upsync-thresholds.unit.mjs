import assert from 'node:assert/strict';
import {
  evaluateUpsyncSummary,
  failedThresholds,
  renderUpsyncThresholdMarkdown,
  summariseUpsyncResults,
} from './lib/upsync-thresholds.mjs';

const summary = [
  {
    mode: 'plain',
    condition: 'good',
    n: 3,
    saveReturnMs: { p50: 240, p95: 800 },
    homeReturnMs: { p50: 900, p95: 2_500 },
    bookingBOpenMs: { p50: 700, p95: 3_500 },
    upsyncConfirmedMs: { p50: 1_800, p95: 4_000 },
  },
  {
    mode: 'plain',
    condition: 'good',
    n: 3,
    saveReturnMs: { p50: 2_200, p95: 3_000 },
    homeReturnMs: { p50: 800, p95: 1_000 },
    bookingBOpenMs: { p50: 800, p95: 1_000 },
    upsyncConfirmedMs: { p50: 10_000, p95: 16_000 },
  },
];

const evaluated = evaluateUpsyncSummary(summary);
assert.equal(evaluated[0].status, 'WARN');
assert.equal(evaluated[0].metrics.bookingBOpenMs.status, 'WARN');
assert.equal(evaluated[1].status, 'FAIL');
assert.deepEqual(
  failedThresholds(evaluated).map((f) => f.metric).sort(),
  ['saveReturnMs', 'upsyncConfirmedMs']
);
assert.match(renderUpsyncThresholdMarkdown(evaluated), /FSM_UPSYNC_ENFORCE_THRESHOLDS=1/);

const smoke = summariseUpsyncResults([
  {
    ok: true,
    mode: 'plain',
    condition: 'good',
    saveReturnMs: 100,
    homeReturnMs: 200,
    bookingBOpenMs: 300,
    upsyncConfirmedMs: 400,
  },
], {
  modes: ['plain'],
  conditions: ['good', 'offline'],
  reps: 1,
});
assert.equal(smoke.length, 2);
assert.equal(smoke[0].n, 1);
assert.equal(smoke[0].saveReturnMs.p95, 100);
assert.equal(smoke[1].missingN, 1);

const smokeEvaluated = evaluateUpsyncSummary(smoke);
assert.equal(smokeEvaluated[0].status, 'INSUFFICIENT_DATA');
assert.equal(smokeEvaluated[1].status, 'INCOMPLETE');
assert.deepEqual(
  failedThresholds(smokeEvaluated).map((failure) => failure.status),
  ['INSUFFICIENT_DATA', 'INCOMPLETE'],
);

const offline = summariseUpsyncResults([
  {
    ok: true,
    mode: 'plain',
    condition: 'offline',
    saveReturnMs: 100,
    homeReturnMs: 200,
    bookingBOpenMs: 300,
    upsyncConfirmedMs: 30_000,
    upsyncAfterReconnectMs: 10_000,
  },
  {
    ok: true,
    mode: 'plain',
    condition: 'offline',
    saveReturnMs: 110,
    homeReturnMs: 210,
    bookingBOpenMs: 310,
    upsyncConfirmedMs: 31_000,
    upsyncAfterReconnectMs: 11_000,
  },
  {
    ok: true,
    mode: 'plain',
    condition: 'offline',
    saveReturnMs: 120,
    homeReturnMs: 220,
    bookingBOpenMs: 320,
    upsyncConfirmedMs: 32_000,
    upsyncAfterReconnectMs: 12_000,
  },
], {
  modes: ['plain'],
  conditions: ['offline'],
  reps: 3,
});
const offlineEvaluated = evaluateUpsyncSummary(offline);
assert.equal(offline[0].upsyncAfterReconnectMs.p95, 12_000);
assert.equal(offlineEvaluated[0].metrics.upsyncConfirmedMs.status, 'N/A');
assert.equal(offlineEvaluated[0].metrics.upsyncAfterReconnectMs.status, 'OK');

offline[0].saveReturnMs.p95 = 2_900;
const calibratedOffline = evaluateUpsyncSummary(offline);
assert.equal(calibratedOffline[0].metrics.saveReturnMs.status, 'WARN');
assert.equal(calibratedOffline[0].metrics.saveReturnMs.failP95Ms, 5_000);

const injected = evaluateUpsyncSummary([{
  ...summary[0],
  mode: 'inject',
  condition: 'very-slow',
  saveReturnMs: { p50: 1_100, p95: 2_660 },
}]);
assert.equal(injected[0].metrics.saveReturnMs.status, 'WARN');
assert.equal(injected[0].metrics.saveReturnMs.failP95Ms, 3_000);
