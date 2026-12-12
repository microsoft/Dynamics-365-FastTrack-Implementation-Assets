import assert from 'node:assert/strict';
import { aggregateEvidence, compareJourneyEvidence, createSpecJourney } from '../src/lib/benchmarking/offline-profile-spec-journey.mjs';
import { decideCandidate } from '../src/lib/benchmarking/offline-profile-decision.mjs';

const summary = (failures, bytes) => ({
  test: 'usage',
  findings: failures.map((title) => ({ severity: 'failure', title })),
  performance: { totalAppBytes: bytes, totalActionMs: 1000, failedRequests: 0 },
});

const journeyFor = (exitCode, summaries) => createSpecJourney({
  specs: ['tests/usage.spec.mjs'],
  runSpecs: async () => ({ exitCode }),
  readSummaries: async () => summaries,
  now: () => 1,
});

const baseline = await journeyFor(0, [summary([], 1000)])({ profile: { role: 'baseline' } });
assert.equal(baseline.ok, true);
assert.equal(baseline.evidence.totalAppBytes, 1000);

const broken = await journeyFor(0, [summary(['Form failed to open'], 900)])({ profile: { role: 'candidate' } });
assert.equal(broken.ok, false, 'a failure finding fails the journey even when Playwright exits 0');
assert.equal((await journeyFor(1, [summary([], 1)])({ profile: {} })).ok, false);

const comparison = compareJourneyEvidence(baseline, broken);
assert.equal(comparison.bytes.delta, -100);
assert.deepEqual(comparison.newFailures.map((f) => f.title), ['Form failed to open']);

// A candidate that passes Playwright but surfaces a new evidence failure is a regression.
const quiet = { ok: true, evidence: aggregateEvidence([summary([], 1000)]) };
const loud = { ok: true, evidence: aggregateEvidence([summary(['Missing field'], 1000)]) };
const comparisons = [{ syncType: 'initial', durationRatio: 0.5, totalBytesRatio: 0.5 }];
assert.equal(decideCandidate({ comparisons, journeys: { baseline: quiet, candidate: loud } }).classification, 'functional-regression');
assert.equal(decideCandidate({ comparisons, journeys: { baseline: quiet, candidate: quiet } }).classification, 'measured-improvement');

assert.throws(() => createSpecJourney({ specs: [] }), /at least one spec/);
console.log('offline-profile-spec-journey unit tests passed');
