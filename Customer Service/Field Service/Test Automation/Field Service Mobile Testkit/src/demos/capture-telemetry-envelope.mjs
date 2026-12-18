// src/demos/capture-telemetry-envelope.mjs
//
// Captures App Insights / Dataverse correlation IDs from the live FSM WebView.
// The important keys come from CDP Network request/response headers, before
// App Insights ingestion delay.

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AndroidDeviceAdapter,
  attachFsmCdp,
  captureFsmTelemetryEnvelope,
  captureNetworkTelemetryHeaders,
  evalInFsm,
} from '../lib/index.mjs';

const DEFAULT_OUT_ROOT = 'benchmark-output\\telemetry-traffic';

function parseArgs(argv) {
  const out = {
    seconds: Number(process.env.ENVELOPE_SECONDS ?? 20),
    outDir: process.env.ENVELOPE_OUT_DIR ?? '',
    testRunId: process.env.TEST_RUN_ID ?? runId(),
    interactive: true,
    probe: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seconds') out.seconds = Number(argv[++i]);
    else if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--test-run-id') out.testRunId = argv[++i];
    else if (a === '--no-interactive') out.interactive = false;
    else if (a === '--probe') out.probe = true;
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!Number.isFinite(out.seconds) || out.seconds < 1) throw new Error('--seconds must be at least 1.');
  if (!out.outDir) out.outDir = join(DEFAULT_OUT_ROOT, `envelope-${out.testRunId}`);
  return out;
}

function printHelp() {
  console.log(`Usage:
  npm run demo:capture-telemetry-envelope
  npm run demo:capture-telemetry-envelope -- --seconds 30 --probe

Options:
  --seconds N        Network-header capture window. Default 20.
  --out-dir DIR      Output directory. Default ${DEFAULT_OUT_ROOT}\\envelope-<testRunId>
  --test-run-id ID   Stable ID copied into the envelope.
  --probe            Trigger one Xrm.WebApi.online systemuser request during capture.
  --no-interactive   Do not wait for Enter before capture.

During the capture window, perform the local test action. The output includes
header-derived session/external-correlation IDs for later App Insights joins.
`);
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function optionalProbe(cdp) {
  const nonce = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return evalInFsm(cdp, `
    (async () => {
      const startedAt = new Date().toISOString();
      try {
        const r = await Xrm.WebApi.online.retrieveMultipleRecords('systemuser', "?$select=fullname&$top=1&$filter=fullname ne '${nonce}'");
        return { ok: true, startedAt, endedAt: new Date().toISOString(), count: (r.entities || []).length };
      } catch (e) {
        return { ok: false, startedAt, endedAt: new Date().toISOString(), error: String(e && (e.message || e)).slice(0, 300) };
      }
    })()
  `, 30000);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.outDir, { recursive: true });

  const device = new AndroidDeviceAdapter();
  const { cdp, page, port } = await attachFsmCdp(device);
  console.log(`Attached to ${page.title || page.url} via CDP :${port}`);

  try {
    const webEnvelope = await captureFsmTelemetryEnvelope(cdp, { testRunId: args.testRunId });
    console.log(`Current page: ${webEnvelope.page.title}`);
    console.log(`Xrm user: ${webEnvelope.xrm.userId || '(unknown)'}`);
    console.log(`AI cookie session: ${webEnvelope.appInsights.sessionId || '(not present)'}`);

    if (args.interactive) {
      const rl = readline.createInterface({ input, output });
      await rl.question(`Press Enter to start ${args.seconds}s network-header capture...`);
      rl.close();
    }

    const headerPromise = captureNetworkTelemetryHeaders(cdp, {
      durationMs: args.seconds * 1000,
      clearEvents: true,
    });
    let probe = null;
    if (args.probe) {
      probe = await optionalProbe(cdp);
      console.log(`Probe: ${probe.ok ? 'ok' : 'failed'} ${probe.error ?? ''}`);
    }
    const networkHeaders = await headerPromise;

    const envelope = {
      testRunId: args.testRunId,
      capturedAt: new Date().toISOString(),
      pageTarget: page,
      device: {
        serial: device.serial,
        fingerprint: device.fingerprint(),
      },
      webEnvelope,
      probe,
      networkHeaders,
      preferredJoinKeys: {
        sessionId: networkHeaders.sessionIds[0] ?? webEnvelope.appInsights.sessionId ?? '',
        externalCorrelationId: networkHeaders.externalCorrelationIds[0] ?? '',
        userId: webEnvelope.xrm.userId ?? '',
      },
    };

    const outPath = join(args.outDir, 'telemetry-envelope.json');
    writeFileSync(outPath, JSON.stringify(envelope, null, 2));
    if (probe) {
      const probeDurationMs = Math.max(0, new Date(probe.endedAt).getTime() - new Date(probe.startedAt).getTime());
      const markerArtifact = {
        startedAt: probe.startedAt,
        endedAt: probe.endedAt,
        page: {
          title: webEnvelope.page.title,
          url: webEnvelope.page.href,
        },
        result: {
          log: [{
            at: probe.endedAt,
            step: 'probe-xrm-webapi-systemuser',
            ms: probeDurationMs,
            ok: probe.ok,
            count: probe.count,
            error: probe.error,
            offline: webEnvelope.mobile.offlineAriaLabel,
          }],
        },
        telemetryEnvelope: 'telemetry-envelope.json',
      };
      writeFileSync(join(args.outDir, 'performance-markers.json'), JSON.stringify(markerArtifact, null, 2));
    }
    console.log(`Header requests: ${networkHeaders.requestCount}`);
    console.log(`Session IDs: ${networkHeaders.sessionIds.join(', ') || '(none captured)'}`);
    console.log(`External/correlation IDs: ${networkHeaders.externalCorrelationIds.join(', ') || '(none captured)'}`);
    console.log(`Wrote ${outPath}`);
    if (probe) console.log(`Wrote ${join(args.outDir, 'performance-markers.json')}`);
  } finally {
    cdp.close();
  }
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
