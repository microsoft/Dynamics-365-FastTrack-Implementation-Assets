import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  deleteRuns,
  finalizeRunManifest,
  listRuns,
  resolveRunDir,
  runIncidentsDir,
  searchRuns,
  selectRunsForDeletion,
} from '../src/lib/evidence/run-folder.mjs';
import { persistSystemError } from '../src/lib/evidence/system-error-store.mjs';

const runsRoot = mkdtempSync(path.join(os.tmpdir(), 'fsm-runs-'));
process.env.FSM_RUNS_DIR = runsRoot;

try {
  const passing = { title: 'passes', status: 'passed', expectedStatus: 'passed', duration: 5 };
  const failing = { title: 'fails <badly>', status: 'failed', expectedStatus: 'passed', duration: 9 };

  const passDir = resolveRunDir(passing, { runsRoot, now: new Date('2026-01-01T10:00:00Z') });
  assert.equal(resolveRunDir(passing), passDir, 'run dir is stable per test');
  const failDir = resolveRunDir(failing, { runsRoot, now: new Date('2026-01-02T10:00:00Z') });
  assert.equal(path.dirname(runIncidentsDir(failing)), failDir);

  await persistSystemError({
    stepTitle: 'boom',
    error: new Error('kaboom'),
    testInfo: failing,
    now: new Date('2026-01-02T10:01:00Z'),
  });
  writeFileSync(path.join(failDir, 'fsm-telemetry.json'), '{}');
  finalizeRunManifest(passing);
  finalizeRunManifest(failing);

  const manifest = JSON.parse(readFileSync(path.join(failDir, 'run-manifest.json'), 'utf8'));
  assert.equal(manifest.incidents.length, 1);
  assert.equal(manifest.incidents[0].message, 'kaboom');

  const runs = listRuns({ runsRoot });
  assert.equal(runs.length, 2);
  assert.equal(runs[0].failed, true);
  assert.equal(searchRuns('kaboom', { runsRoot }).length, 1);

  assert.equal(selectRunsForDeletion({ runsRoot }).length, 0, 'no selector deletes nothing');
  const failedOnly = selectRunsForDeletion({ runsRoot, failedOnly: true });
  assert.equal(failedOnly.length, 1);
  assert.equal(deleteRuns(failedOnly).applied, false);
  assert.ok(existsSync(failDir), 'dry run keeps the folder');
  deleteRuns(failedOnly, { apply: true });
  assert.equal(existsSync(failDir), false, 'deleting a run leaves no orphans');
  assert.ok(existsSync(passDir));

  const old = selectRunsForDeletion({ runsRoot, olderThanDays: 30, now: Date.parse('2026-06-01T00:00:00Z') });
  assert.equal(old.length, 1);
} finally {
  rmSync(runsRoot, { recursive: true, force: true });
}

console.log('run folder unit checks passed');
