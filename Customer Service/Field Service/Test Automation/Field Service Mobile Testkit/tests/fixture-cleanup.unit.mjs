import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FixtureCleanup } from './lib/fixture-cleanup.mjs';

const cleanup = new FixtureCleanup();
const calls = [];
cleanup.add('device', async () => calls.push('device'));
cleanup.add('browser', async () => {
  calls.push('browser');
  throw new Error('disconnect failed');
});
cleanup.add('network', async () => {
  calls.push('network');
  throw new Error('restore failed');
});
await assert.rejects(() => cleanup.run(), (error) => {
  assert.ok(error instanceof AggregateError);
  assert.deepEqual(error.errors.map((item) => item.message), [
    'network: restore failed',
    'browser: disconnect failed',
  ]);
  return true;
});
assert.deepEqual(calls, ['network', 'browser', 'device']);
await cleanup.run();
assert.equal(calls.length, 3);

const setupFailureCleanup = new FixtureCleanup();
let restored = false;
await assert.rejects(async () => {
  try {
    setupFailureCleanup.add('prepared device', async () => { restored = true; });
    throw new Error('fixture setup failed');
  } finally {
    await setupFailureCleanup.run();
  }
}, /fixture setup failed/);
assert.equal(restored, true);

const directory = mkdtempSync(join(tmpdir(), 'fsm-cleanup-worker-'));
try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const fixtureUrl = pathToFileURL(join(root, 'tests', 'fixtures.mjs')).href;
  const config = join(directory, 'playwright.config.mjs');
  writeFileSync(config, `export default ${JSON.stringify({
    testDir: directory,
    testMatch: '**/*.spec.mjs',
    workers: 1,
    timeout: 15_000,
    globalTimeout: 60_000,
    reporter: 'line',
    outputDir: join(directory, 'results'),
  })};`);
  writeFileSync(join(directory, 'cleanup.spec.mjs'), `
import assert from 'node:assert/strict';
import { test as base } from ${JSON.stringify(fixtureUrl)};
let prepared = false;
let cleaned = false;
let bodyReached = false;
const test = base.extend({
  device: [async ({}, use) => {
    await use({
      prepare: async () => { prepared = true; },
      cleanup: async () => { cleaned = true; },
    });
  }, { scope: 'worker' }],
});
test.fail('missing configuration stops before preparation and still tears down', async ({ fsm }) => {
  bodyReached = true;
});
test.afterEach(async ({}, testInfo) => {
  assert.match(testInfo.errors[0]?.message || '', /Fixture configuration not found/);
});
test.afterAll(() => {
  assert.equal(prepared, false);
  assert.equal(cleaned, true);
  assert.equal(bodyReached, false);
});
`);
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test', '--config', config,
    ], {
      cwd: root,
      env: { ...process.env, FSM_FIXTURE_CONFIG: join(directory, 'missing.json') },
      timeout: 120_000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
  assert.equal(result.signal, null, `${result.stdout}\n${result.stderr}`);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
} finally {
  rmSync(directory, { recursive: true, force: true });
}

console.log('fixture cleanup unit checks passed');
