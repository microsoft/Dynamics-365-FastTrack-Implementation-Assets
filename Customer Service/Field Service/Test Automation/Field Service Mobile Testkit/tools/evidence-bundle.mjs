// evidence-bundle.mjs — package local run artifacts into a support-ready folder.
//
// Copies available report/results and explicitly included paths, and attempts
// an Android fingerprint. It does not redact or upload the copied evidence.

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { AndroidDeviceAdapter } from '../src/lib/index.mjs';

function parseArgs(argv) {
  const out = {
    outDir: '',
    include: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out-dir') out.outDir = argv[++i];
    else if (a === '--include') out.include.push(argv[++i]);
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!out.outDir) out.outDir = join('evidence-bundles', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
  return out;
}

function printHelp() {
  console.log(`Usage:
  npm run evidence:bundle
  npm run evidence:bundle -- --out-dir evidence-bundles\\case-123
  npm run evidence:bundle -- --include local-artifacts\\runs\\<reviewed-run-id>

Copies existing local artifacts into a timestamped folder:
  - playwright-report/
  - test-results/
  - optional reviewed path(s) passed with --include
  - lightweight manifest.json

Attempts an Android fingerprint. Does not redact, zip, or upload evidence.
`);
}

function copyIfExists(src, destRoot, entries) {
  if (!existsSync(src)) return;
  const target = join(destRoot, basename(src));
  cpSync(src, target, { recursive: true });
  entries.push(describePath(src, target));
}

function describePath(src, target) {
  const stats = summarize(src);
  return {
    source: resolve(src),
    bundledAs: target,
    ...stats,
  };
}

function summarize(path) {
  const s = statSync(path);
  if (s.isFile()) return { type: 'file', bytes: s.size, files: 1 };
  let files = 0;
  let bytes = 0;
  const stack = [path];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(p);
      else if (entry.isFile()) {
        files++;
        bytes += statSync(p).size;
      }
    }
  }
  return { type: 'directory', files, bytes };
}

function safeDeviceFingerprint() {
  try {
    const device = new AndroidDeviceAdapter();
    return {
      ok: true,
      serial: device.serial,
      package: device.pkg,
      fingerprint: device.fingerprint(),
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

function catalogArtifacts(root) {
  const artifacts = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(path);
        continue;
      }
      if (!entry.isFile() || entry.name === 'manifest.json') continue;
      const category = classifyArtifact(entry.name);
      if (!category) continue;
      artifacts.push({
        category,
        path: relative(root, path),
        bytes: statSync(path).size,
      });
    }
  }
  return artifacts.sort((a, b) => a.category.localeCompare(b.category) || a.path.localeCompare(b.path));
}

function classifyArtifact(name) {
  if (/fsm-test-facts\.json$/i.test(name)) return 'normalized-facts';
  if (/fsm-test-summary\.json$/i.test(name)) return 'support-summary';
  if (/fsm-test-insights\.html$/i.test(name)) return 'insights-storyboard';
  if (/fsm-telemetry.*\.json$/i.test(name)) return 'raw-telemetry';
  if (/app.?insights|correlation.*(?:csv|json)/i.test(name)) return 'app-insights';
  if (/logcat|dumpsys|device-resource|battery|meminfo|cpuinfo/i.test(name)) return 'device-log';
  if (/trace.*\.zip$/i.test(name)) return 'playwright-trace';
  return null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.outDir, { recursive: true });

  const entries = [];
  copyIfExists('playwright-report', args.outDir, entries);
  copyIfExists('test-results', args.outDir, entries);
  for (const extra of args.include) {
    copyIfExists(extra, args.outDir, entries);
  }
  const artifacts = catalogArtifacts(args.outDir);

  const manifest = {
    schemaVersion: 2,
    createdAt: new Date().toISOString(),
    tool: 'Dynamics 365 Field Service Mobile Playwright Testkit',
    device: safeDeviceFingerprint(),
    entries,
    artifacts,
    notes: [
      'This folder contains local artifacts only. Review before sharing.',
      'No upload is performed by the testkit.',
      'Zip this folder manually if a support case requires attachment.',
    ],
  };
  writeFileSync(join(args.outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Evidence bundle: ${args.outDir}`);
  console.log(`Entries: ${entries.length}`);
  for (const e of entries) console.log(`  - ${e.bundledAs} (${e.files} files, ${e.bytes} bytes)`);
}

main();
