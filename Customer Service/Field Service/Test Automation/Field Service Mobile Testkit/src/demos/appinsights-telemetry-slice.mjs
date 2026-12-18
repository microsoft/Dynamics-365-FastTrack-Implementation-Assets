// src/demos/appinsights-telemetry-slice.mjs
//
// Pulls a correlated classic Application Insights slice for a Field Service
// Mobile/model-driven app session and writes KQL, JSON, and Markdown evidence.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildCorrelationKql,
  buildCustomDimensionInventoryKql,
  firstTableRows,
  renderTelemetryMarkdown,
  runAppInsightsQuery,
  summarizeCorrelationRows,
} from '../lib/telemetry/app-insights.mjs';
import { readFixtureConfig } from '../lib/core/fixture-config.mjs';
import { sleep } from '../lib/core/util.mjs';

const DEFAULT_OUT_ROOT = 'benchmark-output\\telemetry-traffic';

function parseArgs(argv) {
  const out = {
    configPath: '',
    resourceGroup: process.env.APPINSIGHTS_RESOURCE_GROUP ?? '',
    app: process.env.APPINSIGHTS_APP ?? '',
    startTime: process.env.APPINSIGHTS_START ?? '',
    endTime: process.env.APPINSIGHTS_END ?? '',
    externalCorrelationId: process.env.APPINSIGHTS_EXTERNAL_CORRELATION_ID ?? '',
    userId: process.env.APPINSIGHTS_USER_ID ?? '',
    outDir: process.env.APPINSIGHTS_OUT_DIR ?? '',
    waitMinutes: Number(process.env.APPINSIGHTS_WAIT_MINUTES ?? 0),
    azPath: process.env.AZ_PATH ?? '',
    skipQuery: false,
    printKql: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--config requires a file path.');
      out.configPath = argv[++i];
    }
    else if (a === '--resource-group') out.resourceGroup = argv[++i];
    else if (a === '--app') out.app = argv[++i];
    else if (a === '--start') out.startTime = argv[++i];
    else if (a === '--end') out.endTime = argv[++i];
    else if (a === '--external-correlation-id') out.externalCorrelationId = argv[++i];
    else if (a === '--user-id') out.userId = argv[++i];
    else if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--wait-minutes') out.waitMinutes = Number(argv[++i]);
    else if (a === '--az-path') out.azPath = argv[++i];
    else if (a === '--skip-query') out.skipQuery = true;
    else if (a === '--print-kql') out.printKql = true;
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
  if (!out.startTime) throw new Error('--start is required.');
  if (!out.endTime) throw new Error('--end is required.');
  if (!out.externalCorrelationId) throw new Error('--external-correlation-id is required.');
  if (!Number.isFinite(out.waitMinutes) || out.waitMinutes < 0) {
    throw new Error('--wait-minutes must be a non-negative number.');
  }
  if (!out.outDir) out.outDir = join(DEFAULT_OUT_ROOT, runId());
  return out;
}

function printHelp() {
  console.log(`Usage:
  npm run demo:appinsights-telemetry -- --resource-group <group> --app <app> --start <start-utc> --end <end-utc> --external-correlation-id <id>

Required:
  --resource-group                Azure resource group (or APPINSIGHTS_RESOURCE_GROUP)
  --app                           Application Insights resource (or APPINSIGHTS_APP)
  --start                         UTC start timestamp
  --end                           UTC end timestamp
  --external-correlation-id       External correlation ID / operation prefix

Optional:
  --config                        Local fixture JSON with applicationInsights.resourceGroup/app; flags and environment override these values
  --user-id                       Dataverse systemuserid for extra seed filtering
  --out-dir                       Default ${DEFAULT_OUT_ROOT}\\<timestamp>
  --wait-minutes                  Wait for App Insights ingestion before querying
  --az-path                       Azure CLI executable override (or AZ_PATH)
  --skip-query                    Write KQL files only; do not call Azure CLI
  --print-kql                     Print the summary KQL to stdout

Environment equivalents:
  APPINSIGHTS_RESOURCE_GROUP, APPINSIGHTS_APP, APPINSIGHTS_START,
  APPINSIGHTS_END, APPINSIGHTS_EXTERNAL_CORRELATION_ID, APPINSIGHTS_USER_ID,
  APPINSIGHTS_OUT_DIR, APPINSIGHTS_WAIT_MINUTES
`);
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.outDir, { recursive: true });

  const context = {
    resourceGroup: args.resourceGroup,
    app: args.app,
    startTime: args.startTime,
    endTime: args.endTime,
    externalCorrelationId: args.externalCorrelationId,
    userId: args.userId,
  };
  const summaryKql = buildCorrelationKql({ ...context, mode: 'summary' });
  const detailKql = buildCorrelationKql({ ...context, mode: 'detail' });
  const inventoryKql = buildCustomDimensionInventoryKql(context);

  writeFileSync(join(args.outDir, 'correlation-summary.kql'), summaryKql);
  writeFileSync(join(args.outDir, 'correlation-detail.kql'), detailKql);
  writeFileSync(join(args.outDir, 'custom-dimension-inventory.kql'), inventoryKql);
  writeFileSync(join(args.outDir, 'context.json'), JSON.stringify(context, null, 2));

  if (args.printKql) {
    console.log(summaryKql);
  }
  if (args.skipQuery) {
    console.log(`Wrote KQL files to ${args.outDir}`);
    return;
  }
  if (args.waitMinutes > 0) {
    console.log(`Waiting ${args.waitMinutes} minute(s) for App Insights ingestion...`);
    await sleep(args.waitMinutes * 60 * 1000);
  }

  console.log('Querying App Insights correlation summary...');
  const summaryResult = runAppInsightsQuery({
    app: args.app,
    resourceGroup: args.resourceGroup,
    query: summaryKql,
    azPath: args.azPath || undefined,
  });
  const summaryRows = firstTableRows(summaryResult);
  const summary = summarizeCorrelationRows(summaryRows);

  console.log('Querying custom dimension inventory...');
  const inventoryResult = runAppInsightsQuery({
    app: args.app,
    resourceGroup: args.resourceGroup,
    query: inventoryKql,
    azPath: args.azPath || undefined,
  });
  const inventoryRows = firstTableRows(inventoryResult);

  writeFileSync(join(args.outDir, 'correlation-summary.json'), JSON.stringify(summaryRows, null, 2));
  writeFileSync(join(args.outDir, 'custom-dimension-inventory.json'), JSON.stringify(inventoryRows, null, 2));
  writeFileSync(join(args.outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(args.outDir, 'report.md'), renderTelemetryMarkdown({
    context,
    summary,
    keyInventory: inventoryRows,
  }));

  console.log(`Rows: ${summary.rowCount}`);
  console.log(`Total attributed duration: ${summary.totalMs.toFixed(0)} ms`);
  console.log(`Report: ${join(args.outDir, 'report.md')}`);
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
