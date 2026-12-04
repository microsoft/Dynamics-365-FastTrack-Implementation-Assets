// run-upsync-report.mjs — cross-platform launcher for the Playwright upsync spec.
//
// Usage:
//   npm run test:upsync
//   npm run test:upsync:full
//   npm run test:upsync -- --modes plain,inject --conditions good,slow --reps 2
//   npm run test:upsync -- --timeout-min 180

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

function parseArgs(argv) {
  const env = {};
  const passThrough = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preset') env.FSM_UPSYNC_PRESET = argv[++i];
    else if (a === '--modes') env.FSM_UPSYNC_MODES = argv[++i];
    else if (a === '--conditions') env.FSM_UPSYNC_CONDITIONS = argv[++i];
    else if (a === '--reps') env.FSM_UPSYNC_REPS = argv[++i];
    else if (a === '--out') env.FSM_UPSYNC_OUT = argv[++i];
    else if (a === '--timeout-min') env.FSM_UPSYNC_TIMEOUT_MIN = argv[++i];
    else if (a === '--enforce-thresholds') env.FSM_UPSYNC_ENFORCE_THRESHOLDS = '1';
    else passThrough.push(a);
  }
  return { env, passThrough };
}

const { env, passThrough } = parseArgs(process.argv.slice(2));
const isWin = process.platform === 'win32';
const playwrightCmd = join('node_modules', '.bin', isWin ? 'playwright.cmd' : 'playwright');
const playwrightArgs = ['test', ...passThrough, 'upsync-onsave.spec.mjs'];

const command = isWin ? (process.env.ComSpec || 'cmd.exe') : playwrightCmd;
const commandArgs = isWin
  ? ['/d', '/c', playwrightCmd, ...playwrightArgs]
  : playwrightArgs;

const result = spawnSync(
  command,
  commandArgs,
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      FSM_UPSYNC: '1',
      ...env,
    },
  }
);

if (result.error) {
  console.error(result.error.message);
}
process.exitCode = result.status ?? 1;
