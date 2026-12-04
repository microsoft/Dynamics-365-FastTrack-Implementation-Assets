import assert from 'node:assert/strict';
import {
  OFFLINE_PROFILE_EXECUTION_MODES,
  buildOfflineProfileExecutionPlan,
  normalizeOfflineProfileExecutionMode,
} from '../src/lib/index.mjs';

assert.equal(normalizeOfflineProfileExecutionMode('report'), OFFLINE_PROFILE_EXECUTION_MODES.ANALYZE);
assert.equal(normalizeOfflineProfileExecutionMode('benchmark'), OFFLINE_PROFILE_EXECUTION_MODES.BENCHMARK_FETCHXML);
assert.equal(normalizeOfflineProfileExecutionMode('validate'), OFFLINE_PROFILE_EXECUTION_MODES.VALIDATE_CANDIDATE);
assert.throws(() => normalizeOfflineProfileExecutionMode('automatic-production-tuning'), /Unsupported offline-profile mode/);

{
  const plan = buildOfflineProfileExecutionPlan('analyze');
  assert.equal(plan.writePolicy, 'read-only');
  assert.equal(plan.deviceRequirement, 'optional');
  assert.equal(plan.approvalRequired, false);
  assert.equal(plan.productionProfileWritesAllowed, false);
}

{
  const plan = buildOfflineProfileExecutionPlan('benchmark-fetchxml');
  assert.equal(plan.writePolicy, 'approved-duplicate-profile-only');
  assert.equal(plan.approvalRequired, true);
  assert.equal(plan.comparisonPolicy.singleCandidateWithAllSelectedChanges, true);
  assert.equal(plan.comparisonPolicy.measuredSignalsOnly, true);
  assert.equal(plan.comparisonPolicy.promotionAllowed, false);
  assert.deepEqual(plan.syncTypes.map((item) => item.id), [
    'initial',
    'grid',
    'delta',
    'single-record',
  ]);
  assert.equal(plan.syncTypes.every((item) => item.measurements.includes('sync-errors')), true);
}

{
  const plan = buildOfflineProfileExecutionPlan('validate-candidate');
  assert.deepEqual(plan.decisionValues, ['promote', 'revise', 'reject']);
  assert.equal(plan.stages.some((item) => item.id === 'primary-journey'), true);
  assert.equal(plan.stages.some((item) => item.id === 'reconnect-upsync'), true);
  assert.equal(plan.productionProfileWritesAllowed, false);
}

console.log('offline profile execution mode unit checks passed');
