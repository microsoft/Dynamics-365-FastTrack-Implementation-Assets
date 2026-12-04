// src/demos/correlate-performance-markers.mjs
//
// Joins local harness performance markers to App Insights telemetry using the
// header-derived envelope captured by capture-telemetry-envelope.mjs.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  APP_INSIGHTS_CLASSIC_TABLES,
  buildMarkerTelemetryTableKql,
  correlateMarkersToTelemetry,
  extractPerformanceMarkers,
  firstTableRows,
  renderMarkerCorrelationMarkdown,
  runAppInsightsQuery,
} from '../lib/telemetry/app-insights.mjs';
import { readFixtureConfig } from '../lib/core/fixture-config.mjs';

function parseArgs(argv) {
  const out = {
    configPath: '',
    artifactPath: '',
    envelopePath: '',
    resourceGroup: process.env.APPINSIGHTS_RESOURCE_GROUP ?? '',
    app: process.env.APPINSIGHTS_APP ?? '',
    sessionId: process.env.APPINSIGHTS_SESSION_ID ?? '',
    externalCorrelationId: process.env.APPINSIGHTS_EXTERNAL_CORRELATION_ID ?? '',
    userId: process.env.APPINSIGHTS_USER_ID ?? '',
    outDir: process.env.MARKER_CORRELATION_OUT_DIR ?? '',
    padMs: Number(process.env.MARKER_CORRELATION_PAD_MS ?? 120000),
    skipQuery: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--config requires a file path.');
      out.configPath = argv[++i];
    }
    else if (a === '--artifact') out.artifactPath = argv[++i];
    else if (a === '--envelope') out.envelopePath = argv[++i];
    else if (a === '--resource-group') out.resourceGroup = argv[++i];
    else if (a === '--app') out.app = argv[++i];
    else if (a === '--session-id') out.sessionId = argv[++i];
    else if (a === '--external-correlation-id') out.externalCorrelationId = argv[++i];
    else if (a === '--user-id') out.userId = argv[++i];
    else if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--pad-ms') out.padMs = Number(argv[++i]);
    else if (a === '--skip-query') out.skipQuery = true;
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (out.configPath) {
    const { fixture } = readFixtureConfig(out.configPath);
    out.resourceGroup ||= fixture.applicationInsights?.resourceGroup ?? '';
    out.app ||= fixture.applicationInsights?.app ?? '';
  }
  if (!out.resourceGroup || /<[^>]+>/.test(out.resourceGroup)) throw new Error('--resource-group is required.');
  if (!out.app || /<[^>]+>/.test(out.app)) throw new Error('--app is required.');
  if (!out.artifactPath) throw new Error('--artifact is required.');
  if (!Number.isFinite(out.padMs) || out.padMs < 0) throw new Error('--pad-ms must be non-negative.');
  if (!out.outDir) out.outDir = join(dirname(out.artifactPath), `marker-correlation-${runId()}`);
  return out;
}

function printHelp() {
  console.log(`Usage:
  npm run demo:correlate-performance-markers -- --resource-group <group> --app <app> --artifact <traffic.json> --envelope <telemetry-envelope.json>

Options:
  --config PATH                   Local fixture JSON with applicationInsights.resourceGroup/app; flags and environment override these values.
  --artifact PATH                 Local harness artifact with result.log markers.
  --envelope PATH                 telemetry-envelope.json from capture-telemetry-envelope.
  --session-id ID                 Override envelope session ID.
  --external-correlation-id ID    Override envelope external correlation ID.
  --user-id ID                    Override envelope user ID.
  --resource-group RG             Required, or APPINSIGHTS_RESOURCE_GROUP.
  --app APP                       Required, or APPINSIGHTS_APP.
  --pad-ms N                      Expand each marker window. Default 120000.
  --out-dir DIR                   Output directory.
  --skip-query                    Write per-table KQL only.
`);
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const artifact = readJson(args.artifactPath);
  const envelope = args.envelopePath ? readJson(args.envelopePath) : {};
  const extracted = extractPerformanceMarkers(artifact);
  if (!extracted.markers.length) throw new Error('No timestamped markers found in artifact.');

  const sessionId = args.sessionId || envelope.preferredJoinKeys?.sessionId || '';
  const externalCorrelationId = args.externalCorrelationId || envelope.preferredJoinKeys?.externalCorrelationId || '';
  const userId = args.userId || envelope.preferredJoinKeys?.userId || '';
  if (!sessionId && !externalCorrelationId && !userId) {
    throw new Error('No join keys found. Provide --session-id, --external-correlation-id, --user-id, or --envelope.');
  }

  const startTime = new Date(new Date(extracted.startedAt).getTime() - args.padMs).toISOString();
  const endTime = new Date(new Date(extracted.endedAt).getTime() + args.padMs).toISOString();
  mkdirSync(args.outDir, { recursive: true });

  const context = {
    resourceGroup: args.resourceGroup,
    app: args.app,
    artifactPath: args.artifactPath,
    envelopePath: args.envelopePath,
    startTime,
    endTime,
    sessionId,
    externalCorrelationId,
    userId,
    padMs: args.padMs,
  };
  writeFileSync(join(args.outDir, 'context.json'), JSON.stringify(context, null, 2));

  const allRows = [];
  for (const table of APP_INSIGHTS_CLASSIC_TABLES) {
    const kql = buildMarkerTelemetryTableKql({
      table,
      startTime,
      endTime,
      sessionId,
      externalCorrelationId,
      userId,
    });
    writeFileSync(join(args.outDir, `${table}.kql`), kql);
    if (args.skipQuery) continue;
    console.log(`Querying ${table}...`);
    const result = runAppInsightsQuery({
      app: args.app,
      resourceGroup: args.resourceGroup,
      query: kql,
    });
    const rows = firstTableRows(result);
    writeFileSync(join(args.outDir, `${table}.json`), JSON.stringify(rows, null, 2));
    allRows.push(...rows);
  }

  if (args.skipQuery) {
    console.log(`Wrote per-table KQL to ${args.outDir}`);
    return;
  }

  const correlations = correlateMarkersToTelemetry(extracted.markers, allRows, { padMs: args.padMs });
  writeFileSync(join(args.outDir, 'telemetry-rows.json'), JSON.stringify(allRows, null, 2));
  writeFileSync(join(args.outDir, 'marker-correlation.json'), JSON.stringify(correlations, null, 2));
  writeFileSync(join(args.outDir, 'report.md'), renderMarkerCorrelationMarkdown({ context, correlations }));

  console.log(`Markers: ${correlations.length}`);
  console.log(`Telemetry rows: ${allRows.length}`);
  console.log(`Report: ${join(args.outDir, 'report.md')}`);
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
