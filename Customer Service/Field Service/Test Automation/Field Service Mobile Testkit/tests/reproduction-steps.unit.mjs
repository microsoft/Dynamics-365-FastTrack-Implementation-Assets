import assert from 'node:assert/strict';
import { readPlaywrightReproduction } from '../src/lib/evidence/reproduction-steps.mjs';

const reproduction = readPlaywrightReproduction({
  title: 'mobile journey',
  file: 'tests/mobile.spec.mjs',
  retry: 0,
  status: 'failed',
  expectedStatus: 'passed',
  titlePath: () => ['tests/mobile.spec.mjs', 'mobile journey'],
  _steps: [{
    category: 'fixture',
    title: 'fsm',
    steps: [{
      category: 'test.step',
      title: 'open Booking',
      startWallTime: Date.parse('2026-08-24T16:00:00.250Z'),
      endWallTime: Date.parse('2026-08-24T16:00:01.000Z'),
      location: { file: 'tests/mobile.spec.mjs', line: 10, column: 3 },
      steps: [],
    }, {
      category: 'test.step',
      title: 'open push notification',
      error: { message: 'Record Is Unavailable', stack: 'stack' },
      location: { file: 'tests/mobile.spec.mjs', line: 20, column: 3 },
      steps: [],
    }],
  }],
}, {
  now: new Date('2026-08-24T16:00:02.000Z'),
});

assert.equal(reproduction.steps.length, 2);
assert.equal(reproduction.steps[0].status, 'completed');
assert.equal(reproduction.steps[0].durationMs, 750);
assert.equal(reproduction.steps[1].status, 'failed');
assert.equal(reproduction.activeStep.title, 'open push notification');
assert.equal(reproduction.test.status, 'failed');
assert.equal(reproduction.truncated, false);

console.log('reproduction step unit checks passed');
