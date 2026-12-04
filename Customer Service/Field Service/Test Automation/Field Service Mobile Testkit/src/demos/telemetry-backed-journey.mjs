// src/demos/telemetry-backed-journey.mjs
//
// End-to-end telemetry-backed mobile journey:
//   1. Attach CDP to the live FSM WebView
//   2. Capture WebView/App Insights envelope + CDP Network correlation headers
//   3. Drive seeded booking/work-order navigation with timestamped local markers
//   4. Write telemetry-envelope.json + performance-markers.json for later correlation

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AndroidDeviceAdapter,
  attachFsmCdp,
  captureFsmTelemetryEnvelope,
  evalInFsm,
  extractTelemetryHeadersFromNetworkEvents,
  sleep,
} from '../lib/index.mjs';

const DEFAULT_OUT_ROOT = 'benchmark-output\\telemetry-traffic';
const DEFAULT_PREFIX = 'M3TEL Booking';

function parseArgs(argv) {
  const out = {
    prefix: process.env.JOURNEY_PREFIX ?? DEFAULT_PREFIX,
    count: Number(process.env.JOURNEY_COUNT ?? 4),
    outDir: process.env.JOURNEY_OUT_DIR ?? '',
    testRunId: process.env.TEST_RUN_ID ?? runId(),
    settleMs: Number(process.env.JOURNEY_SETTLE_MS ?? 1200),
    captureTailSeconds: Number(process.env.JOURNEY_CAPTURE_TAIL_SECONDS ?? 8),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--prefix') out.prefix = argv[++i];
    else if (a === '--count') out.count = Number(argv[++i]);
    else if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--test-run-id') out.testRunId = argv[++i];
    else if (a === '--settle-ms') out.settleMs = Number(argv[++i]);
    else if (a === '--tail-seconds') out.captureTailSeconds = Number(argv[++i]);
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!Number.isFinite(out.count) || out.count < 1) throw new Error('--count must be at least 1.');
  if (!Number.isFinite(out.settleMs) || out.settleMs < 0) throw new Error('--settle-ms must be non-negative.');
  if (!Number.isFinite(out.captureTailSeconds) || out.captureTailSeconds < 1) throw new Error('--tail-seconds must be at least 1.');
  if (!out.outDir) out.outDir = join(DEFAULT_OUT_ROOT, `journey-${out.testRunId}`);
  return out;
}

function printHelp() {
  console.log(`Usage:
  npm run demo:telemetry-backed-journey
  npm run demo:telemetry-backed-journey -- --prefix "M3TEL Booking" --count 4

Options:
  --prefix TEXT       Booking name prefix. Default "${DEFAULT_PREFIX}"
  --count N           Bookings to open. Default 4.
  --out-dir DIR       Output directory. Default ${DEFAULT_OUT_ROOT}\\journey-<testRunId>
  --test-run-id ID    Stable ID copied into artifacts.
  --settle-ms N       Wait after each navigation. Default 1200.
  --tail-seconds N    Header-capture tail after journey. Default 8.
`);
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function jsString(value) {
  return JSON.stringify(String(value));
}

async function pageState(cdp) {
  return evalInFsm(cdp, `
    (() => {
      const offlineButton = document.querySelector('[data-id="offlineButton"]');
      return {
        at: new Date().toISOString(),
        title: document.title,
        href: location.href,
        offline: offlineButton && offlineButton.getAttribute('aria-label'),
      };
    })()
  `);
}

async function getBookings(cdp, prefix, count) {
  return evalInFsm(cdp, `
    (async () => {
      const prefix = ${jsString(prefix)};
      const filter = "startswith(name,'" + prefix.replace(/'/g, "''") + "')";
      const query = "?$select=bookableresourcebookingid,name,_msdyn_workorder_value&$filter=" + encodeURIComponent(filter) + "&$orderby=name asc&$top=${count}";
      const r = await Xrm.WebApi.online.retrieveMultipleRecords('bookableresourcebooking', query);
      return (r.entities || []).map(e => ({
        id: e.bookableresourcebookingid,
        name: e.name,
        workOrderId: e._msdyn_workorder_value || null,
      }));
    })()
  `, 30000);
}

async function openRecord(cdp, entityName, entityId) {
  return evalInFsm(cdp, `
    (async () => {
      const startedAt = new Date().toISOString();
      const t0 = performance.now();
      try {
        await Xrm.Navigation.openForm({ entityName: ${jsString(entityName)}, entityId: ${jsString(entityId)} });
        return {
          ok: true,
          startedAt,
          endedAt: new Date().toISOString(),
          ms: Math.round(performance.now() - t0),
          state: {
            title: document.title,
            href: location.href,
            offline: document.querySelector('[data-id="offlineButton"]')?.getAttribute('aria-label') || null,
          },
        };
      } catch (e) {
        return {
          ok: false,
          startedAt,
          endedAt: new Date().toISOString(),
          ms: Math.round(performance.now() - t0),
          error: String(e && (e.message || e)).slice(0, 500),
        };
      }
    })()
  `, 60000);
}

function markerFromResult(step, result, extra = {}) {
  return {
    at: result.endedAt,
    step,
    ms: result.ms,
    ok: result.ok,
    title: result.state?.title,
    href: result.state?.href,
    offline: result.state?.offline,
    error: result.error,
    ...extra,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.outDir, { recursive: true });

  const device = new AndroidDeviceAdapter();
  const { cdp, page, port } = await attachFsmCdp(device);
  console.log(`Attached to ${page.title || page.url} via CDP :${port}`);

  try {
    const startedAt = new Date().toISOString();
    const webEnvelope = await captureFsmTelemetryEnvelope(cdp, { testRunId: args.testRunId });
    console.log(`User: ${webEnvelope.xrm.userId || '(unknown)'}`);
    console.log(`Page: ${webEnvelope.page.title}`);
    console.log(`State: ${webEnvelope.mobile.offlineAriaLabel}`);

    cdp.events.length = 0;

    const markers = [];
    const initialState = await pageState(cdp);
    markers.push({ at: initialState.at, step: 'start', title: initialState.title, href: initialState.href, offline: initialState.offline });

    console.log(`Retrieving bookings with prefix "${args.prefix}"...`);
    const t0 = Date.now();
    const bookings = await getBookings(cdp, args.prefix, args.count);
    markers.push({
      at: new Date().toISOString(),
      step: 'retrieved-bookings',
      ms: Date.now() - t0,
      count: bookings.length,
      names: bookings.map((b) => b.name),
      offline: (await pageState(cdp)).offline,
    });
    console.log(`Found ${bookings.length} booking(s).`);
    if (!bookings.length) throw new Error(`No bookings found for prefix "${args.prefix}".`);

    for (const booking of bookings) {
      console.log(`Opening booking: ${booking.name}`);
      const bookingResult = await openRecord(cdp, 'bookableresourcebooking', booking.id);
      markers.push(markerFromResult('open-booking', bookingResult, {
        name: booking.name,
        id: booking.id,
      }));
      await sleep(args.settleMs);

      if (booking.workOrderId) {
        console.log(`Opening work order for: ${booking.name}`);
        const woResult = await openRecord(cdp, 'msdyn_workorder', booking.workOrderId);
        markers.push(markerFromResult('open-workorder', woResult, {
          booking: booking.name,
          workOrderId: booking.workOrderId,
        }));
        await sleep(args.settleMs);
      }
    }

    console.log(`Waiting ${args.captureTailSeconds}s for final network headers...`);
    await sleep(args.captureTailSeconds * 1000);
    const networkHeaders = extractTelemetryHeadersFromNetworkEvents(cdp.events);
    const endedAt = new Date().toISOString();

    const envelope = {
      testRunId: args.testRunId,
      capturedAt: endedAt,
      pageTarget: page,
      device: {
        serial: device.serial,
        fingerprint: device.fingerprint(),
      },
      webEnvelope,
      networkHeaders,
      preferredJoinKeys: {
        sessionId: networkHeaders.sessionIds[0] ?? webEnvelope.appInsights.sessionId ?? '',
        externalCorrelationId: networkHeaders.externalCorrelationIds[0] ?? '',
        userId: webEnvelope.xrm.userId ?? '',
      },
    };
    const artifact = {
      startedAt,
      endedAt,
      page: {
        title: page.title,
        url: page.url,
      },
      result: {
        log: markers,
      },
      bookings,
      telemetryEnvelope: 'telemetry-envelope.json',
      networkHeaderRequestCount: networkHeaders.requestCount,
    };

    writeFileSync(join(args.outDir, 'telemetry-envelope.json'), JSON.stringify(envelope, null, 2));
    writeFileSync(join(args.outDir, 'performance-markers.json'), JSON.stringify(artifact, null, 2));
    console.log(`Header requests: ${networkHeaders.requestCount}`);
    console.log(`Session IDs: ${networkHeaders.sessionIds.join(', ') || '(none captured)'}`);
    console.log(`External/correlation IDs: ${networkHeaders.externalCorrelationIds.slice(0, 8).join(', ') || '(none captured)'}`);
    console.log(`Wrote ${join(args.outDir, 'telemetry-envelope.json')}`);
    console.log(`Wrote ${join(args.outDir, 'performance-markers.json')}`);
  } finally {
    cdp.close();
  }
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
