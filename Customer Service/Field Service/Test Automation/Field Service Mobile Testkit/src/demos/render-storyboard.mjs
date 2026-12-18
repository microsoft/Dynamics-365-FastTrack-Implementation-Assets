// src/demos/render-storyboard.mjs
//
// Render a storyboard run's manifest.json into a self-contained index.html.
// Usage:
//   node src/demos/render-storyboard.mjs                              # latest run
//   node src/demos/render-storyboard.mjs <run-folder-name>            # specific run
//   node src/demos/render-storyboard.mjs storyboard-output\2026-06-04T13-22-53
import { readdirSync, statSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { renderStoryboardHtml } from '../lib/index.mjs';

const ROOT = 'storyboard-output';

function resolveRunDir(arg) {
  if (!arg) {
    const runs = readdirSync(ROOT).filter(n => {
      try { return statSync(join(ROOT, n)).isDirectory(); } catch { return false; }
    }).sort();
    if (!runs.length) throw new Error(`No run directories found in ${ROOT}`);
    return join(ROOT, runs[runs.length - 1]);
  }
  if (isAbsolute(arg)) return arg;
  if (arg.includes('\\') || arg.includes('/')) return arg;
  return join(ROOT, arg);
}

const runDir = resolveRunDir(process.argv[2]);
console.log(`Rendering ${runDir} ...`);
const out = renderStoryboardHtml(runDir);
console.log(`✓ ${resolve(out)}`);
