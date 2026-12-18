import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  OFFLINE_PROFILE_EXECUTION_MODES,
  AndroidDeviceAdapter,
  AppLifecycleController,
  buildOfflineProfileExecutionPlan,
  createDryRunBenchmarkFixtures,
  createOfflineProfileDeviceHooks,
  createOfflineProfileSyncBenchmarkDriver,
  createUserAssignmentProfileSwitcher,
  normalizeOfflineProfileExecutionMode,
  runFetchXmlBenchmarkWorkflow,
} from '../src/lib/index.mjs';
import {
  dataverseRequest,
  getDataverseAccessToken,
  getUserOfflineProfile,
  setUserOfflineProfile,
} from '../src/lib/discovery/offline-profile.mjs';
import { runOfflineProfileAdvisor } from './offline-profile-advisor.mjs';
import { createImportedCopyStrategy } from '../src/lib/discovery/offline-profile-solution-copy.mjs';
import { createSpecJourney } from '../src/lib/benchmarking/offline-profile-spec-journey.mjs';
import { waitForSyncIdle } from '../src/lib/handlers/sync/sync-trigger.mjs';

const DEFAULT_SOURCE_PROFILE = 'Field Service Mobile - Offline Profile';
const VALUE_FLAGS = new Set([
  '--org-url', '--tenant-id', '--auth', '--app-id',
  '--source-profile-name', '--approval-evidence', '--sync-types', '--data-state',
  '--trim-entity', '--trim-attributes', '--sync-start-timeout-ms', '--sync-timeout-ms',
    '--journey-spec', '--close-mode',
  ]);

function buildMutation(s) {
  if (!s['trim-entity']) return undefined;
  const attributes = String(s['trim-attributes'] ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  if (!attributes.length) throw new Error('--trim-entity requires --trim-attributes <a,b,c>.');
  const list = attributes.map((name) => `<attribute name="${name}"/>`).join('');
  return {
    id: `trim-columns-${s['trim-entity']}`,
    entity: s['trim-entity'],
    description: `Replace all-attributes with ${attributes.length} explicit columns on ${s['trim-entity']}`,
    apply: (fetchXml) => fetchXml.replace('<all-attributes/>', list),
  };
}

function parseArgs(argv) {
  const args = {
    mode: 'analyze',
    planOut: '',
    includeIdentifiers: false,
    dryRun: false,
    sync: {},
    advisorArgs: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--mode') args.mode = argv[++index];
    else if (value === '--plan-out') args.planOut = argv[++index];
    else if (value === '--dry-run') args.dryRun = true;
    else if (value === '--keep-copy') args.sync['keep-copy'] = true;
    else if (value === '--include-identifiers') {
      args.includeIdentifiers = true;
      args.advisorArgs.push(value);
    } else if (value === '--help' || value === '-h') {
      printHelp();
      process.exit(0);
    } else if (VALUE_FLAGS.has(value)) {
      const next = argv[++index];
      args.sync[value.slice(2)] = next;
      args.advisorArgs.push(value, next);
    } else {
      args.advisorArgs.push(value);
    }
  }

  args.mode = normalizeOfflineProfileExecutionMode(args.mode);
  return args;
}

function printHelp() {
  console.log(`Usage:
  npm run profile:optimize -- --mode analyze --org-url https://org.crm.dynamics.com --profile-name "Profile"
  npm run profile:optimize -- --mode benchmark-fetchxml --dry-run --plan-out artifacts/offline-profile/benchmark-dry-run.json
  npm run profile:optimize -- --mode benchmark-fetchxml --org-url https://org.crm.dynamics.com \\
    --approval-evidence "Approved by <ref>" --data-state <label> \\
    [--sync-types initial,single-record] [--source-profile-name "..."] [--tenant-id <guid>] [--app-id <guid>] \\
    [--sync-start-timeout-ms 90000] [--sync-timeout-ms <ms>] \\
    --plan-out artifacts/offline-profile/benchmark.json
  (user = WhoAmI; tenant from az/env; app = 'Field Service Mobile'; source = '${DEFAULT_SOURCE_PROFILE}')
  npm run profile:optimize -- --mode validate-candidate --plan-out artifacts/offline-profile/validation-plan.json

Modes:
  analyze             Run the existing read-only advisor.
  benchmark-fetchxml  Create ONE testkit working copy of the source profile, measure it as the
                      control, apply the candidate change in place, measure again, restore the
                      user's original profile, then delete the copy (pass --keep-copy to
                      retain it). --dry-run simulates everything (no device/org).
                      grid and delta sync types need caller-supplied hooks (library use).
  validate-candidate  Benchmark (as above) then run the primary offline journey (offline save,
                      reconnect, upsync, server confirmation) on each profile and emit a
                      promote/revise/reject recommendation. Never promotes automatically.
                      Supports --dry-run and the same options as benchmark-fetchxml.

Benchmark results never promote a candidate. Production-profile writes are never allowed;
only testkit-created clones are assigned. The harness does not verify the org is non-production.
`);
}

async function writeJson(value, planOut, label) {
  const json = `${JSON.stringify(value, null, 2)}\n`;
  if (!planOut) {
    process.stdout.write(json);
    return;
  }
  const outputPath = resolve(planOut);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, json, 'utf8');
  console.log(`${label}: ${outputPath}`);
}

async function resolveContext(s, org) {
  const whoAmI = await dataverseRequest(org, '/WhoAmI');
  const tenantId = org.tenantId;
  let appId = s['app-id'] ?? process.env.APP_ID ?? process.env.MODEL_DRIVEN_APP_ID ?? readLocalFixtureOrg().appId;
  if (!appId) {
    const apps = await dataverseRequest(
      org,
      `/appmodules?$select=appmoduleid,name&$filter=${encodeURIComponent("name eq 'Field Service Mobile'")}`,
    );
    appId = apps?.value?.[0]?.appmoduleid;
  }
  if (!appId) throw new Error('Could not resolve the Field Service Mobile app ID; pass --app-id.');
  return { userId: whoAmI.UserId, appId, tenantId };
}

function readLocalFixtureOrg() {
  try {
    return JSON.parse(readFileSync(resolve('config', 'fixture.local.json'), 'utf8')).org ?? {};
  } catch {
    return {};
  }
}

function resolveTenantId(explicit) {
  const found = explicit ?? process.env.DATAVERSE_TENANT_ID ?? process.env.TENANT_ID ?? readLocalFixtureOrg().tenantId;
  if (found) return found;
  const r = spawnSync('az', ['account', 'show', '--query', 'tenantId', '-o', 'tsv'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const tenant = (r.stdout || '').trim();
  if (!tenant) throw new Error('Tenant ID not found; pass --tenant-id or run az login.');
  return tenant;
}

async function runBenchmark(args, { validate = false } = {}) {
  if (args.dryRun) {
    const fx = createDryRunBenchmarkFixtures();
    return runFetchXmlBenchmarkWorkflow({
      org: {},
      sourceProfileName: 'Dry-run source profile',
      approvalEvidence: 'dry-run',
      switcher: fx.switcher,
      driver: fx.driver,
      prepare: fx.prepare,
      applyMutation: fx.applyMutation,
      deleteCopy: fx.deleteCopy,
      deleteStale: fx.deleteStale,
      journey: validate ? async () => ({ ok: true, dryRun: true }) : null,
    });
  }

  const s = args.sync;
  const orgUrl = s['org-url'] ?? (readLocalFixtureOrg().url && `https://${readLocalFixtureOrg().url}`);
  const missing = ['approval-evidence', 'data-state'].filter((key) => !s[key]);
  if (!orgUrl) missing.unshift('org-url');
  if (missing.length) throw new Error(`${args.mode} requires: ${missing.map((k) => `--${k}`).join(', ')}`);

  const org = { orgUrl, tenantId: resolveTenantId(s['tenant-id']), auth: s.auth ?? 'msal' };
  org.token = getDataverseAccessToken(org);
  const { userId, appId, tenantId } = await resolveContext(s, org);
  const device = new AndroidDeviceAdapter();
  const app = new AppLifecycleController({ device });
  const switcher = createUserAssignmentProfileSwitcher({
    dataverse: org,
    userId,
    getUserOfflineProfile,
    setUserOfflineProfile,
  });
  const hooks = createOfflineProfileDeviceHooks({
    device,
    app,
    switcher,
    deepLink: { orgUrl: org.orgUrl.replace(/^https?:\/\//, ''), appId, tenantId },
    dataFixture: { fingerprint: async () => s['data-state'] },
    ...(s['sync-start-timeout-ms'] ? { syncStartTimeoutMs: Number(s['sync-start-timeout-ms']) } : {}),
    ...(s['sync-timeout-ms'] ? { waitTimeoutMs: Number(s['sync-timeout-ms']) } : {}),
  });
  const driver = createOfflineProfileSyncBenchmarkDriver({ ...hooks, device });
  const copyStrategy = createImportedCopyStrategy({ appId });
  return runFetchXmlBenchmarkWorkflow({
    org,
    prepare: copyStrategy.prepare,
    mutation: buildMutation(s),
    applyMutation: copyStrategy.applyMutation,
    deleteCopy: copyStrategy.deleteCopy,
    deleteStale: copyStrategy.deleteStale,
    restoreApp: copyStrategy.restoreApp,
    sourceProfileName: s['source-profile-name'] ?? DEFAULT_SOURCE_PROFILE,
    approvalEvidence: s['approval-evidence'],
    syncTypes: (s['sync-types'] ?? 'initial').split(',').map((v) => v.trim()),
    switcher,
    driver,
    cleanup: !s['keep-copy'],
    // Experimental: 'background' keeps FSM's process alive (HOME key) instead of force-stopping it.
    closeApp: async () => {
      if (s['close-mode'] !== 'background') return app.terminate();
      const result = await app.background();
      if (result?.ok === false) throw new Error(`Could not background FSM: ${result.reason ?? 'unknown'}`);
      return result;
    },
    settleApp: async () => {
      const launched = await app.launch();
      if (launched?.ok === false) return { ok: false, reason: launched.reason ?? 'launch-failed' };
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      await waitForSyncIdle(device, { timeoutMs: Number(s['sync-timeout-ms'] ?? 600_000) });
      return { ok: true };
    },
    journey: validate
      ? (s['journey-spec']
        ? createSpecJourney({ specs: String(s['journey-spec']).split(',').map((v) => v.trim()) })
        : runPrimaryOfflineJourney)
      : null,
  });
}

// Primary journey: offline booking save -> reconnect -> Check for updates -> server confirmation.
async function runPrimaryOfflineJourney() {
  const { runExperiment } = await import('../tests/upsync-experiment.mjs');
  const result = await runExperiment({
    preset: 'smoke', modes: ['plain'], conditions: ['offline'], reps: 1,
    outDir: resolve('artifacts', 'offline-profile', `journey-${Date.now()}`),
  });
  const rep = result.results?.[0];
  return { ok: Boolean(rep?.ok), error: rep?.error ?? null, upsyncAfterReconnectMs: rep?.upsyncAfterReconnectMs ?? null };
}


async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === OFFLINE_PROFILE_EXECUTION_MODES.ANALYZE) {
    await runOfflineProfileAdvisor(args.advisorArgs);
    return;
  }
  if (args.mode === OFFLINE_PROFILE_EXECUTION_MODES.BENCHMARK_FETCHXML) {
    await writeJson(await runBenchmark(args), args.planOut, 'Offline profile benchmark report');
    return;
  }

  if (args.mode === OFFLINE_PROFILE_EXECUTION_MODES.VALIDATE_CANDIDATE) {
    await writeJson(await runBenchmark(args, { validate: true }), args.planOut, 'Offline profile validation report');
    return;
  }

  const plan = buildOfflineProfileExecutionPlan(args.mode, {
    includeIdentifiers: args.includeIdentifiers,
  });
  await writeJson(plan, args.planOut, 'Offline profile workflow plan');
}

main().catch((error) => {
  console.error(`offline-profile-workflow failed: ${error.stack || error.message}`);
  process.exitCode = 1;
});
