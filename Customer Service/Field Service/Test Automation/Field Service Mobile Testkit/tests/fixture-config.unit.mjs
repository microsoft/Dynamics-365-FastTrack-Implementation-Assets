import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFixtureConfig, resolveFixturePath } from '../src/lib/index.mjs';
import { collectReadiness } from './lib/readiness.mjs';

const directory = mkdtempSync(join(tmpdir(), 'fsm-fixture-config-'));
const previous = process.env.FSM_FIXTURE_CONFIG;
const cliDirectory = mkdtempSync(join(tmpdir(), 'fsm-telemetry-config-'));
try {
  const explicit = join(directory, 'explicit.json');
  const environment = join(directory, 'environment.json');
  writeFileSync(explicit, JSON.stringify({ org: { url: 'explicit.crm.dynamics.com' } }));
  writeFileSync(environment, JSON.stringify({ org: { url: 'environment.crm.dynamics.com' } }));
  process.env.FSM_FIXTURE_CONFIG = environment;
  assert.equal(readFixtureConfig().fixture.org.url, 'environment.crm.dynamics.com');
  assert.equal(readFixtureConfig(explicit).fixture.org.url, 'explicit.crm.dynamics.com');
  for (const url of ['<YOUR_ENVIRONMENT_HOST>', 'contoso.crm.dynamics.com', 'https://test.crm.dynamics.com', '']) {
    const placeholder = join(directory, 'placeholder.json');
    writeFileSync(placeholder, JSON.stringify({ org: { url } }));
    assert.throws(() => readFixtureConfig(placeholder), /Set org.url/);
  }
  const originalCwd = process.cwd();
  try {
    delete process.env.FSM_FIXTURE_CONFIG;
    process.chdir(directory);
    assert.throws(() => resolveFixturePath(), /Fixture configuration not found/);
  } finally {
    process.chdir(originalCwd);
  }

  const missing = join(directory, 'missing.json');
  assert.throws(() => resolveFixturePath(missing), /Fixture configuration not found:/);
  process.env.FSM_FIXTURE_CONFIG = missing;
  assert.throws(() => readFixtureConfig(), /set FSM_FIXTURE_CONFIG to an existing file/);

  const originalExec = childProcess.execFileSync;
  const originalSpawn = childProcess.spawnSync;
  const commands = [];
  const blockedCommand = (...args) => {
    commands.push(args);
    throw new Error('Unexpected subprocess while configuration is invalid');
  };
  try {
    childProcess.execFileSync = blockedCommand;
    childProcess.spawnSync = blockedCommand;
    syncBuiltinESMExports();
    const malformed = join(directory, 'malformed.json');
    writeFileSync(malformed, '{');
    const placeholder = join(directory, 'placeholder-guard.json');
    writeFileSync(placeholder, JSON.stringify({ org: { url: '<YOUR_ENVIRONMENT_HOST>' } }));
    for (const [path, diagnostic] of [
      [missing, /Fixture configuration not found/],
      [malformed, /JSON|property name/i],
      [placeholder, /Set org.url/],
    ]) {
      process.env.FSM_FIXTURE_CONFIG = path;
      const readiness = await collectReadiness();
      assert.equal(readiness.ok, false);
      assert.equal(readiness.total, 1, 'Invalid configuration must stop before device construction');
      assert.equal(readiness.failures[0].name, 'fixture config loaded');
      assert.match(readiness.failures[0].detail, diagnostic);
      assert.deepEqual(commands, [], 'Invalid configuration must not run ADB or any subprocess');
    }
  } finally {
    childProcess.execFileSync = originalExec;
    childProcess.spawnSync = originalSpawn;
    syncBuiltinESMExports();
  }
} finally {
  if (previous == null) delete process.env.FSM_FIXTURE_CONFIG;
  else process.env.FSM_FIXTURE_CONFIG = previous;
  rmSync(directory, { recursive: true, force: true });
}

try {
const config = join(cliDirectory, 'configured.json');
const placeholders = join(cliDirectory, 'placeholders.json');
for (const [path, resourceGroup, app] of [
  [config, 'review-config-group', 'review-config-app'],
  [placeholders, '<YOUR_RESOURCE_GROUP>', '<YOUR_APP>'],
]) {
  writeFileSync(path, JSON.stringify({
    org: { url: 'testing.crm.dynamics.com' },
    applicationInsights: { resourceGroup, app },
  }));
}
for (const [file, nextRequired] of [
  ['appinsights-telemetry-slice.mjs', '--start'],
  ['correlate-performance-markers.mjs', '--artifact'],
]) {
  const script = join(import.meta.dirname, '..', 'src', 'demos', file);
  for (const [args, env, diagnostic] of [
    [[], {}, /--resource-group is required/],
    [['--resource-group', 'review-resource-group'], {}, /--app is required/],
    [[], { APPINSIGHTS_RESOURCE_GROUP: 'review-resource-group', APPINSIGHTS_APP: 'review-app' }, new RegExp(nextRequired + ' is required')],
    [['--config', config], {}, new RegExp(nextRequired + ' is required')],
    [['--config', placeholders], {}, /--resource-group is required/],
    [['--config', placeholders], { APPINSIGHTS_RESOURCE_GROUP: 'env-group', APPINSIGHTS_APP: 'env-app' }, new RegExp(nextRequired + ' is required')],
    [['--config', placeholders, '--resource-group', 'cli-group', '--app', 'cli-app'], { APPINSIGHTS_RESOURCE_GROUP: '<BAD_ENV>', APPINSIGHTS_APP: '<BAD_ENV>' }, new RegExp(nextRequired + ' is required')],
    [['--config'], {}, /--config requires a file path/],
    [['--config', '--app', 'unexpected'], {}, /--config requires a file path/],
  ]) {
    const result = await new Promise((resolve, reject) => {
      const child = childProcess.spawn(process.execPath, [script, ...args], {
        timeout: 60000,
        env: { ...process.env, APPINSIGHTS_RESOURCE_GROUP: '', APPINSIGHTS_APP: '', ...env },
      });
      let stderr = '';
      child.stdout.resume();
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (data) => { stderr += data; });
      child.once('error', reject);
      child.once('close', (status, signal) => resolve({ status, signal, stderr }));
    });
    assert.equal(result.signal, null, file + ': configuration check must exit normally\n' + result.stderr);
    assert.equal(result.status, 1, file + ': incomplete configuration must fail before reading artifacts or querying');
    assert.match(result.stderr, diagnostic);
  }
}
for (const [args, diagnostic] of [
  [[], /Provide --profile/],
  [['--config'], /--config requires a file path/],
  [['--config', config, '--profile', 'CONTROL:Approved Profile'], /Set org.appId/],
]) {
  const result = childProcess.spawnSync(process.execPath, [
    join(import.meta.dirname, '..', 'src', 'demos', 'bench-profile-compare.mjs'), ...args,
  ], {
    timeout: 60000,
    encoding: 'utf8',
    env: { ...process.env, ORG_URL: '', APP_ID: '', TENANT_ID: '' },
  });
  assert.equal(result.status, 1, 'Benchmark placeholders must fail before device preparation');
  assert.match(result.stderr, diagnostic);
}
} finally {
  rmSync(cliDirectory, { recursive: true, force: true });
}

const discovery = childProcess.spawnSync(process.execPath, [
  join(import.meta.dirname, '..', 'node_modules', '@playwright', 'test', 'cli.js'),
  'test', '--list',
], {
  cwd: join(import.meta.dirname, '..'),
  timeout: 60000,
  encoding: 'utf8',
  env: { ...process.env, FSM_FIXTURE_CONFIG: join(tmpdir(), 'fsm-discovery-config-must-not-exist.json') },
});
assert.equal(discovery.status, 0, 'Test discovery must not read live configuration:\n' + discovery.stdout + discovery.stderr);

console.log('fixture and telemetry CLI configuration unit checks passed');
