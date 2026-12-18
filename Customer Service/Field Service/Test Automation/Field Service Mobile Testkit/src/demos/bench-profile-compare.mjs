// src/demos/bench-profile-compare.mjs
//
// M2 mobile offline profile benchmark harness.
//
// Default path is CA-safe manual mode:
//   - user switches the mobile offline profile assignment in the UI
//   - script brackets the device network counters
//   - script triggers forceOfflineDataSync deep link
//   - script waits for sync idle using native notification + optional CDP overlay
//   - script writes benchmark-output/<run-id>/manifest.json
//
// Optional API switch mode uses offline-profile.mjs if DATAVERSE_TOKEN is set
// or Azure CLI can mint a Dataverse token. Depending on tenant policy,
// Azure CLI may be blocked by CA 53003; manual mode remains the default.

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AndroidDeviceAdapter } from '../lib/device/android-device-adapter.mjs';
import { attachFsmCdp } from '../lib/device/cdp.mjs';
import { formatBytes, formatDuration } from '../lib/core/util.mjs';
import { formatNetstatsDiff, startBracket } from '../lib/device/data-transfer.mjs';
import { setUserOfflineProfileByName } from '../lib/discovery/offline-profile.mjs';
import { triggerSyncViaDeepLink, waitForSyncIdle } from '../lib/handlers/sync/sync-trigger.mjs';
import { readFixtureConfig } from '../lib/core/fixture-config.mjs';

function parseArgs(argv) {
  const out = {
    configPath: '',
    orgHost: process.env.ORG_URL ?? '',
    appId: process.env.APP_ID ?? '',
    tenantId: process.env.TENANT_ID ?? '',
    switchMode: process.env.PROFILE_SWITCH_MODE ?? 'manual',
    domainName: process.env.USER_DOMAIN ?? '',
    timeoutMs: Number(process.env.SYNC_TIMEOUT_MS ?? 30 * 60 * 1000),
    pollMs: Number(process.env.SYNC_POLL_MS ?? 2000),
    outDir: process.env.BENCHMARK_OUT_DIR ?? null,
    skipDeepLink: false,
    profiles: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--config requires a file path.');
      out.configPath = argv[++i];
    }
    else if (a === '--org-url') out.orgHost = argv[++i];
    else if (a === '--app-id') out.appId = argv[++i];
    else if (a === '--tenant-id') out.tenantId = argv[++i];
    else if (a === '--switch') out.switchMode = argv[++i];
    else if (a === '--domain') out.domainName = argv[++i];
    else if (a === '--timeout-ms') out.timeoutMs = Number(argv[++i]);
    else if (a === '--poll-ms') out.pollMs = Number(argv[++i]);
    else if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--skip-deeplink') out.skipDeepLink = true;
    else if (a === '--profile') out.profiles.push(parseProfileArg(argv[++i]));
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }

  if (!out.profiles.length) throw new Error('Provide --profile LABEL:ExactName for each approved profile to compare.');
  if (out.configPath || !out.orgHost || !out.appId || !out.tenantId) {
    const { fixture } = readFixtureConfig(out.configPath);
    out.orgHost ||= fixture.org.url;
    out.appId ||= fixture.org.appId;
    out.tenantId ||= fixture.org.tenantId;
  }
  out.orgHost = out.orgHost.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(out.orgHost)
    || /(?:^|\.)(?:contoso|example|your-org|yourorg)(?:\.|$)/i.test(out.orgHost)) {
    throw new Error('Set --org-url or local org.url to your environment hostname.');
  }
  for (const [field, value] of [['appId', out.appId], ['tenantId', out.tenantId]]) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
      || value === '00000000-0000-0000-0000-000000000000') {
      throw new Error(`Set org.${field} to the actual GUID in your local configuration or CLI flags.`);
    }
  }
  if (!['manual', 'api', 'none'].includes(out.switchMode)) {
    throw new Error('--switch must be manual, api, or none.');
  }
  if (!Number.isFinite(out.timeoutMs) || out.timeoutMs < 60_000) {
    throw new Error('--timeout-ms must be at least 60000.');
  }
  if (!Number.isFinite(out.pollMs) || out.pollMs < 500) {
    throw new Error('--poll-ms must be at least 500.');
  }
  return out;
}

function parseProfileArg(raw) {
  const i = raw.indexOf(':');
  if (i <= 0 || i === raw.length - 1) {
    throw new Error('--profile must be LABEL:Exact mobile offline profile name');
  }
  return { label: raw.slice(0, i), name: raw.slice(i + 1) };
}

function printHelp() {
  console.log(`Usage:
  node src/demos/bench-profile-compare.mjs
  node src/demos/bench-profile-compare.mjs --switch manual
  node src/demos/bench-profile-compare.mjs --switch api --domain user@tenant
  node src/demos/bench-profile-compare.mjs --profile "LEAN:Profile A" --profile "WIDE:Profile B"

Environment:
  --config PATH        Local fixture JSON (otherwise FSM_FIXTURE_CONFIG or config/fixture.local.json)
  ORG_URL              Overrides local org.url; --org-url overrides environment
  APP_ID               Overrides local org.appId; --app-id overrides environment
  TENANT_ID            Overrides local org.tenantId; --tenant-id overrides environment
  PROFILE_SWITCH_MODE  manual | api | none
  USER_DOMAIN          Used only by --switch api
  DATAVERSE_TOKEN      Optional bearer token for --switch api

Manual mode:
  Explicit --profile LABEL:ExactName arguments are required; there are no lab profile defaults.
  The script pauses before each profile. Switch the user assignment and reset
  mobile offline data yourself, then press Enter to open the bracket and measure.
`);
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sumRxTx(result) {
  const b = result.diff.buckets;
  const rx = b.wifi.rx + b.mobile.rx + b.other.rx;
  const tx = b.wifi.tx + b.mobile.tx + b.other.tx;
  return { rx, tx, total: rx + tx };
}

function serializableSegment(label, profile, result) {
  const bytes = sumRxTx(result);
  return {
    label,
    profileName: profile.name,
    uid: result.uid,
    startedAt: new Date(result.pre.ts).toISOString(),
    endedAt: new Date(result.post.ts).toISOString(),
    durationMs: result.durationMs,
    bytes,
    buckets: result.diff.buckets,
  };
}

function printComparison(segments) {
  console.log('\n=== Comparison ===');
  for (const s of segments) {
    console.log(`${s.label.padEnd(8)} ${formatDuration(s.durationMs).padStart(8)}  rx=${formatBytes(s.bytes.rx).padStart(10)}  tx=${formatBytes(s.bytes.tx).padStart(10)}  total=${formatBytes(s.bytes.total).padStart(10)}`);
  }
  if (segments.length >= 2) {
    const [a, b] = segments;
    const ratio = a.bytes.total > 0 ? b.bytes.total / a.bytes.total : null;
    if (ratio != null) {
      console.log(`\n${b.label}/${a.label} total-byte ratio: ${ratio.toFixed(2)}x`);
    }
  }
}

async function maybeAttachCdp(device) {
  try {
    const attached = await attachFsmCdp(device);
    console.log('CDP attached for WebView sync-overlay signal.');
    return attached.cdp;
  } catch (e) {
    console.log(`CDP not available (${e.message.slice(0, 100)}). Using native sync notification only.`);
    return null;
  }
}

async function runProfile(args, profile, rl, device, cdp) {
  console.log(`\n=== ${profile.label}: ${profile.name} ===`);

  if (args.switchMode === 'api') {
    console.log('Switching profile via Dataverse Web API...');
    const orgUrl = `https://${args.orgHost}`;
    const result = await setUserOfflineProfileByName({
      orgUrl,
      domainName: args.domainName,
      profileName: profile.name,
      tenantId: args.tenantId,
    });
    console.log(`Assigned ${result.user.domainName} -> ${result.profile.name}`);
    console.log('Reset mobile offline data in FSM before continuing so initial sync uses the new profile.');
  } else if (args.switchMode === 'manual') {
    console.log('Manual mode: switch this user to the profile above, then reset mobile offline data in FSM.');
  } else {
    console.log('Profile switch skipped (--switch none).');
  }

  await rl.question('Press Enter when the device is ready and you want to start measuring this sync...');

  console.log('Opening netstats bracket...');
  const bracket = startBracket(device);
  console.log(`Pre-snapshot total: ${formatBytes(bracket.pre.parsed.total)} cumulative`);

  let deepLink = null;
  if (!args.skipDeepLink) {
    console.log('Triggering forceOfflineDataSync deep link...');
    const launched = triggerSyncViaDeepLink(device, {
      orgUrl: args.orgHost,
      appId: args.appId,
      tenantId: args.tenantId,
    });
    deepLink = launched.url;
    console.log(`Launched: ${deepLink}`);
  } else {
    console.log('Deep link skipped. Start sync manually now.');
  }

  const sync = await waitForSyncIdle(device, {
    cdp,
    timeoutMs: args.timeoutMs,
    pollMs: args.pollMs,
    stableProbes: 2,
    progressMs: 5000,
    onProgress: ({ percent, text, native }) => {
      const where = native ? 'native' : (text ? 'overlay' : 'idle');
      const pct = percent != null ? `${percent}%` : '';
      console.log(`  syncing (${where}) ${pct} ${text ? '- ' + text.slice(0, 70) : ''}`);
    },
  });
  console.log(`Sync idle after ${formatDuration(sync.elapsedMs)}.`);

  const closed = bracket.close();
  console.log(formatNetstatsDiff(closed));

  return {
    ...serializableSegment(profile.label, profile, closed),
    deepLink,
    syncElapsedMs: sync.elapsedMs,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = args.outDir ?? join('benchmark-output', runId());
  mkdirSync(outDir, { recursive: true });

  console.log('Mobile offline profile benchmark');
  console.log(`Org:       ${args.orgHost}`);
  console.log(`App ID:    ${args.appId}`);
  console.log(`Switch:    ${args.switchMode}`);
  console.log(`Output:    ${outDir}`);
  console.log(`Profiles:  ${args.profiles.map(p => `${p.label}="${p.name}"`).join(', ')}`);

  const device = new AndroidDeviceAdapter();
  console.log(`Device:    ${device.fingerprint()}`);
  console.log(`App UID:   ${device.getAppUid()}`);

  const cdp = await maybeAttachCdp(device);
  const rl = readline.createInterface({ input, output });
  const segments = [];

  try {
    for (const profile of args.profiles) {
      segments.push(await runProfile(args, profile, rl, device, cdp));
    }
  } finally {
    rl.close();
    if (cdp) cdp.close();
  }

  printComparison(segments);
  const manifest = {
    runId: outDir.split(/[\\/]/).pop(),
    createdAt: new Date().toISOString(),
    orgHost: args.orgHost,
    appId: args.appId,
    tenantId: args.tenantId,
    switchMode: args.switchMode,
    device: { serial: device.serial, package: device.pkg, uid: device.getAppUid() },
    segments,
  };
  const manifestPath = join(outDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\nWrote ${manifestPath}`);
}

main().catch(e => {
  console.error(`bench-profile-compare failed: ${e.stack || e.message}`);
  process.exit(1);
});
