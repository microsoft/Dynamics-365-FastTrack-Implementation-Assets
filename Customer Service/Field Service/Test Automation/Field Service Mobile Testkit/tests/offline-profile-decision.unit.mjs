import assert from 'node:assert/strict';
import { decideCandidate } from '../src/lib/benchmarking/offline-profile-decision.mjs';
import { createDryRunBenchmarkFixtures } from '../src/lib/benchmarking/offline-profile-dry-run.mjs';
import { runFetchXmlBenchmarkWorkflow } from '../src/lib/benchmarking/offline-profile-benchmark-runner.mjs';

const cmp = (durationRatio, totalBytesRatio, extra = {}) => [
  { syncType: 'initial', durationRatio, totalBytesRatio, baselineSyncErrors: 0, candidateSyncErrors: 0, ...extra },
];
const pass = { ok: true };

const classify = (input) => decideCandidate(input).classification;
assert.equal(classify({ comparisons: cmp(0.5, 0.5), journeys: { baseline: { ok: false }, candidate: pass } }), 'blocked');
assert.equal(classify({ comparisons: cmp(0.5, 0.5), journeys: { baseline: pass, candidate: { ok: false } } }), 'functional-regression');
assert.equal(classify({ comparisons: cmp(0.5, 0.5, { candidateSyncErrors: 1 }), journeys: { baseline: pass, candidate: pass } }), 'functional-regression');
assert.equal(classify({ comparisons: cmp(1.3, 0.9), journeys: { baseline: pass, candidate: pass } }), 'performance-regression');
assert.equal(classify({ comparisons: cmp(0.98, 1.02), journeys: { baseline: pass, candidate: pass } }), 'no-material-change');
assert.equal(classify({ comparisons: [], journeys: { baseline: pass, candidate: pass } }), 'insufficient-evidence');

const improved = decideCandidate({ comparisons: cmp(0.6, 0.8), journeys: { baseline: pass, candidate: pass } });
assert.equal(improved.classification, 'measured-improvement');
assert.equal(improved.recommendation, 'promote');
assert.equal(improved.promotionAllowed, false);

const fx = createDryRunBenchmarkFixtures();
const roles = [];
const report = await runFetchXmlBenchmarkWorkflow({
  org: {},
  sourceProfileName: 'Source',
  approvalEvidence: 'test',
  switcher: fx.switcher,
  driver: fx.driver,
  prepare: fx.prepare,
  applyMutation: fx.applyMutation,
  deleteCopy: fx.deleteCopy,
  deleteStale: fx.deleteStale,
  journey: async ({ profile }) => {
    roles.push(profile.role);
    if (profile.role === 'candidate') throw new Error('Record is unavailable');
    return { ok: true };
  },
});
assert.deepEqual(roles, ['baseline', 'candidate']);
assert.equal(report.mode, 'validate-candidate');
assert.equal(report.journeys.candidate.ok, false);
assert.equal(report.decision.recommendation, 'reject');
assert.equal(report.restore.restored, true);

console.log('offline-profile-decision unit checks passed');
