import { readFile, readdir } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';

const root = process.cwd();
const testsRoot = join(root, 'tests');

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  }));
  return nested.flat();
}

const testFiles = (await filesUnder(testsRoot))
  .filter((path) => ['.mjs', '.js', '.py'].includes(extname(path)));

const prohibited = [
  {
    pattern: /(?:from|import\()\s*['"][^'"]*(?:tests[\\/])?lib[\\/](?:dataverse-oracle|net-conditions|net-playwright|m4-inspection-helpers|command-surface|oob-field-control-pack|report|lookup-test-support|fsm-specialist-control-test-runner)/i,
    reason: 'tests must consume the public src/lib API, not legacy test helper modules',
  },
  {
    pathPattern: /tests[\\/]f2-oob-(?:field-controls|control-coverage)\.spec\.mjs$/i,
    pattern: /(?:async\s+)?function\s+(?:openBookingForm|openEntityList|findOpenableBookingIds|waitForFormContext|waitForEntityForm|summarizeTargets|renderOobControlCoverageMarkdown|safeName)\b/i,
    reason: 'OOB control navigation, polling, and reporting belong in the public framework',
  },
  {
    pattern: /Xrm\.Navigation\.openForm/,
    reason: 'record navigation belongs in the public RecordNavigator',
    ignoreUnit: true,
  },
  {
    pattern: /Network\.emulateNetworkConditions/,
    reason: 'network conditioning belongs in the public network controller',
    ignoreUnit: true,
  },
  {
    pattern: /Input\.dispatchTouchEvent/,
    reason: 'touch dispatch belongs in framework controls/adapters',
    ignoreUnit: true,
  },
  {
    pattern: /exec-out[^\n]*screencap/i,
    reason: 'device screenshot capture belongs in framework evidence APIs',
    ignoreUnit: true,
  },
];

const violations = [];
for (const path of testFiles) {
  const content = await readFile(path, 'utf8');
  const relativePath = relative(root, path);
  for (const rule of prohibited) {
    if (rule.pathPattern && !rule.pathPattern.test(relativePath)) continue;
    if (rule.ignoreUnit && /\.unit\.(?:mjs|js|py)$/i.test(path)) continue;
    if (rule.pattern.test(content)) {
      violations.push({
        path: relativePath,
        reason: rule.reason,
      });
    }
  }
}

if (violations.length) {
  const detail = violations
    .map(({ path, reason }) => `${path}: ${reason}`)
    .join('\n');
  throw new Error(`Reusable framework logic must not live under tests/:\n${detail}`);
}

console.log(`test framework boundaries ok (${testFiles.length} test source files scanned)`);
