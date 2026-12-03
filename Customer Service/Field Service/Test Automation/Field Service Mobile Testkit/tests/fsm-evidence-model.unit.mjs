import assert from 'node:assert/strict';
import {
  buildFsmEvidenceModel,
  renderFsmInsightsHtml,
} from '../src/lib/evidence/fsm-evidence-model.mjs';

const model = buildFsmEvidenceModel({
  reproduction: {
    test: { title: 'offline save', status: 'passed', expectedStatus: 'passed' },
    steps: [{
      sequence: 1,
      title: 'Save booking',
      status: 'completed',
      endedAt: '2026-09-01T10:00:01.000Z',
    }],
  },
  telemetry: {
    entries: [{
      timestamp: '2026-09-01T10:00:01.100Z',
      event: { EventName: 'FormSaveComplete', EventValues: { durationMs: 420 } },
    }, {
      timestamp: '2026-09-01T10:00:01.200Z',
      event: { EventName: 'NewShapeFromFutureBuild', EventValues: { sample: true, errorCount: 0 } },
    }],
  },
  console: {
    entries: [{
      timestamp: '2026-09-01T10:00:01.300Z',
      kind: 'console',
      level: 'warning',
      text: 'slow handler',
    }],
  },
  networkMeasurements: [{
    label: 'save',
    startedAt: '2026-09-01T10:00:00.000Z',
    endedAt: '2026-09-01T10:00:02.000Z',
    durationMs: 2000,
    summary: {
      totalAppBytes: 4096,
      appRxBytes: 3072,
      appTxBytes: 1024,
      webRequestCount: 3,
      webFailedRequestCount: 0,
    },
  }],
  device: {
    diff: {
      windowMs: 2000,
      mem: { availablePctAfter: 42.5, swapFreePctAfter: 80 },
      flags: {
        neighborPinnedCore: false,
        swapSaturated: false,
        memPressure: false,
        newHeavyProcess: false,
      },
      notes: [],
      cpu: [],
    },
  },
}, { now: new Date('2026-09-01T10:00:03.000Z') });

assert.equal(model.schemaVersion, 1);
assert.equal(model.facts.some((fact) => fact.kind === 'form-save'), true);
assert.equal(model.facts.some((fact) => fact.kind === 'unknown'), true);
assert.equal(model.summary.performance.totalAppBytes, 4096);
assert.equal(model.summary.deviceHealth.availablePctAfter, 42.5);
assert.equal(model.summary.outcome, 'pass');
assert.equal(model.summary.findings.some((finding) => finding.severity === 'failure'), false);

const sparse = buildFsmEvidenceModel({});
assert.equal(sparse.summary.evidenceCoverage.telemetry, false);
assert.equal(sparse.summary.findings.some((finding) => finding.title === 'No customer telemetry was supplied'), true);

const html = renderFsmInsightsHtml(model);
assert.match(html, /--cp-bg:/);
assert.match(html, /Dynamics 365 Field Service Mobile · Test intelligence/);
assert.match(html, /Sync &amp; network/);
assert.match(html, /Device health/);
assert.match(html, /NewShapeFromFutureBuild/);

console.log('FSM evidence model unit checks passed');
