import assert from 'node:assert/strict';
import { createDryRunBenchmarkFixtures } from '../src/lib/benchmarking/offline-profile-dry-run.mjs';
import { runFetchXmlBenchmarkWorkflow } from '../src/lib/benchmarking/offline-profile-benchmark-runner.mjs';

const fx = createDryRunBenchmarkFixtures();
const report = await runFetchXmlBenchmarkWorkflow({
  org: { orgUrl: 'https://dry-run.crm.dynamics.com' },
  sourceProfileName: 'Source',
  approvalEvidence: 'unit-test approval',
  switcher: fx.switcher,
  driver: fx.driver,
  prepare: fx.prepare,
  applyMutation: fx.applyMutation,
  deleteCopy: fx.deleteCopy,
  deleteStale: fx.deleteStale,
});

assert.deepEqual(fx.log, ['clone:clone-only', 'mutate:inspection-latematerialize', 'delete:copy-id']);
assert.equal(report.workingCopy.cleanup.deleted, true);
assert.equal(report.measurements.length, 8);
assert.equal(report.promotionAllowed, false);
assert.equal(report.nextGate, 'validate-candidate');
assert.deepEqual(report.restore, { restored: true, profileId: 'original-id' });
assert.equal(fx.getAssigned(), 'original-id');
assert.equal(fx.switcherCalls.at(-1), 'restore');

await assert.rejects(
  () => runFetchXmlBenchmarkWorkflow({ sourceProfileName: 'S', switcher: fx.switcher, driver: fx.driver, prepare: fx.prepare }),
  /approval evidence/,
);

const failing = createDryRunBenchmarkFixtures();
failing.driver.triggerSync = async () => { throw new Error('boom'); };
await assert.rejects(
  () => runFetchXmlBenchmarkWorkflow({
    sourceProfileName: 'S', approvalEvidence: 'ok',
    switcher: failing.switcher, driver: failing.driver, prepare: failing.prepare,
    applyMutation: failing.applyMutation, deleteCopy: failing.deleteCopy, deleteStale: failing.deleteStale,
  }),
  /boom/,
);
assert.ok(failing.log.includes('delete:copy-id'), 'working copy must be deleted after failure');
assert.equal(failing.getAssigned(), 'original-id', 'profile must be restored after failure');

const ordered = createDryRunBenchmarkFixtures();
const order = [];
await runFetchXmlBenchmarkWorkflow({
  org: {}, sourceProfileName: 'S', approvalEvidence: 'ok',
  switcher: { ...ordered.switcher, restore: async () => { order.push('membership'); return ordered.switcher.restore(); } },
  driver: ordered.driver, prepare: ordered.prepare, applyMutation: ordered.applyMutation,
  deleteStale: ordered.deleteStale,
  deleteCopy: async (...args) => { order.push('delete'); return ordered.deleteCopy(...args); },
  closeApp: async () => { order.push('close'); },
  restoreApp: async () => { order.push('relink'); return { restored: true }; },
  settleApp: async () => { order.push('settle'); return { ok: true }; },
});
const tail = order.slice(order.lastIndexOf('membership') - 1);
assert.deepEqual(tail.slice(0, 5), ['close', 'membership', 'relink', 'delete', 'settle'], 'restore must run with FSM closed: membership, relink, delete, then reopen');

console.log('offline-profile-benchmark-runner unit checks passed');
