import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  analyzeOfflineProfileInventory,
  analyzeOfflineFetchXml,
  applyVolumeMeasurements,
  buildAppDependencyGraph,
  buildDependencyGraphSummary,
  buildOfflineProfileAdvisorReport,
  buildOfflineUsageRecommendations,
  buildModelDrivenAppInventorySummary,
  getModelDrivenAppInventory,
  getDataverseAccessToken,
  getOfflineProfileInventory,
  measureOfflineFilterVolumes,
} from '../src/lib/index.mjs';

export function parseOfflineProfileAdvisorArgs(argv) {
  const args = {
    orgUrl: process.env.ORG_URL ?? '',
    profileName: process.env.OFFLINE_PROFILE_NAME ?? '',
    profileId: process.env.OFFLINE_PROFILE_ID ?? '',
    profileAlias: process.env.OFFLINE_PROFILE_ALIAS ?? 'Selected offline profile',
    appUniqueName: process.env.MODEL_DRIVEN_APP_UNIQUE_NAME ?? '',
    appId: process.env.MODEL_DRIVEN_APP_ID ?? '',
    appAlias: process.env.MODEL_DRIVEN_APP_ALIAS ?? 'Selected model-driven app',
    tenantId: process.env.DATAVERSE_TENANT_ID ?? process.env.TENANT_ID ?? '',
    auth: process.env.DATAVERSE_AUTH ?? 'auto',
    includeIdentifiers: false,
    measureVolume: false,
    maxVolumeTables: Number(process.env.OFFLINE_PROFILE_MAX_VOLUME_TABLES ?? 25),
    out: process.env.OFFLINE_PROFILE_ADVISOR_OUT
      ?? 'artifacts/offline-profile-advisor/offline-profile-advisor.json',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--org-url') args.orgUrl = argv[++index];
    else if (value === '--profile-name') args.profileName = argv[++index];
    else if (value === '--profile-id') args.profileId = argv[++index];
    else if (value === '--profile-alias') args.profileAlias = argv[++index];
    else if (value === '--app-unique-name') args.appUniqueName = argv[++index];
    else if (value === '--app-id') args.appId = argv[++index];
    else if (value === '--app-alias') args.appAlias = argv[++index];
    else if (value === '--tenant-id') args.tenantId = argv[++index];
    else if (value === '--auth') args.auth = argv[++index];
    else if (value === '--out') args.out = argv[++index];
    else if (value === '--include-identifiers') args.includeIdentifiers = true;
    else if (value === '--measure-volume') args.measureVolume = true;
    else if (value === '--max-volume-tables') args.maxVolumeTables = Number(argv[++index]);
    else if (value === '--help' || value === '-h') {
      console.log(`Usage:
  npm run profile:advise -- --org-url https://org.crm.dynamics.com --profile-name "Profile name"

Options:
  --profile-id GUID          Select the profile by ID instead of name
  --profile-alias TEXT       Safe name written to the report
  --app-unique-name TEXT     Inventory one model-driven app by unique name
  --app-id GUID              Inventory one model-driven app by ID
  --app-alias TEXT           Safe app name written to the report
  --tenant-id GUID           Tenant used by MSAL authentication
  --auth auto|msal|az|none   Authentication mode
  --out PATH                 JSON output path
  --include-identifiers      Include the source profile name and ID
  --measure-volume           Run bounded connected row-count measurements
  --max-volume-tables N      Maximum tables measured in one run (default: 25)

The command is read-only and redacts profile identifiers by default.
`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${value}`);
    }
  }
  if (!args.orgUrl) throw new Error('--org-url or ORG_URL is required.');
  if (!args.profileId && !args.profileName) {
    throw new Error('--profile-name, --profile-id, OFFLINE_PROFILE_NAME, or OFFLINE_PROFILE_ID is required.');
  }
  return args;
}

async function main(argv = process.argv.slice(2)) {
  const args = parseOfflineProfileAdvisorArgs(argv);
  const connection = {
    orgUrl: args.orgUrl,
    tenantId: args.tenantId || undefined,
    auth: args.auth,
  };
  connection.token = getDataverseAccessToken(connection);
  const inventory = await getOfflineProfileInventory({
    ...connection,
    profileName: args.profileName || undefined,
    profileId: args.profileId || undefined,
  });
  const analysis = analyzeOfflineProfileInventory(inventory);
  const appInventory = args.appUniqueName || args.appId
    ? await getModelDrivenAppInventory({
      ...connection,
      appUniqueName: args.appUniqueName || undefined,
      appId: args.appId || undefined,
    })
    : null;
  const appInventorySummary = appInventory
    ? buildModelDrivenAppInventorySummary(appInventory, {
      appAlias: args.appAlias,
      includeIdentifiers: args.includeIdentifiers,
    })
    : null;
  const dependencyGraph = appInventory
    ? buildAppDependencyGraph(appInventory, inventory)
    : null;
  const dependencyGraphSummary = dependencyGraph
    ? buildDependencyGraphSummary(dependencyGraph)
    : null;
  let fetchXmlAnalysis = analyzeOfflineFetchXml(inventory);
  if (args.measureVolume) {
    const priorityTables = dependencyGraph
      ? dependencyGraph.tables
        .filter((table) => table.classification === 'outside-app-scope')
        .map((table) => table.table)
      : [];
    const volumeAnalysis = await measureOfflineFilterVolumes(connection, inventory, fetchXmlAnalysis, {
      maxTables: args.maxVolumeTables,
      priorityTables,
    });
    fetchXmlAnalysis = applyVolumeMeasurements(fetchXmlAnalysis, volumeAnalysis);
  }
  const usageRecommendations = dependencyGraph
    ? buildOfflineUsageRecommendations(dependencyGraph, fetchXmlAnalysis)
    : null;
  const report = buildOfflineProfileAdvisorReport(inventory, analysis, {
    profileAlias: args.profileAlias,
    includeIdentifiers: args.includeIdentifiers,
    appInventorySummary,
    dependencyGraphSummary,
    fetchXmlAnalysis,
    usageRecommendations,
  });
  const outputPath = resolve(args.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`Offline profile advisor: ${analysis.decision}`);
  console.log(`Tables: ${analysis.summary.tableCount}`);
  console.log(`Findings: ${analysis.summary.findingCount} (${analysis.summary.findingsBySeverity.high} high, ${analysis.summary.findingsBySeverity.medium} medium)`);
  if (appInventorySummary) {
    console.log(`App inventory: ${appInventorySummary.counts.tables} tables, ${appInventorySummary.counts.forms} forms, ${appInventorySummary.counts.views} views`);
    console.log(`Dependency evidence: ${dependencyGraph.summary.evidenceCount} references, ${dependencyGraph.summary.unresolvedCount} unresolved`);
    console.log(`Usage candidates: ${usageRecommendations.summary.tableRecommendations} tables, ${usageRecommendations.summary.columnRecommendations} columns`);
  }
  console.log(`FetchXML review: ${fetchXmlAnalysis.summary.filtersReviewed} filters, ${fetchXmlAnalysis.summary.recommendations} recommendations`);
  console.log(`Report: ${outputPath}`);
}

export { main as runOfflineProfileAdvisor };

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`offline-profile-advisor failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
