import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  persistSystemError,
} from '../src/lib/evidence/system-error-store.mjs';

const rootDir = mkdtempSync(path.join(os.tmpdir(), 'fsm-system-errors-'));
const sessionId = '11111111-2222-4333-8444-000000000005';
const device = {
  shell(command) {
    if (command.startsWith('screencap ')) return '';
    if (command === 'dumpsys window windows') return 'mCurrentFocus=FSM';
    if (command.startsWith('logcat ')) return '08-14 failure signal';
    return '';
  },
  adbCmd(args) {
    if (args[0] === 'pull') writeFileSync(args[2], 'png');
    return '';
  },
  readInteractiveState() {
    return { wakefulness: 'Awake', locked: false, focus: 'FSM' };
  },
};
const page = {
  isClosed: () => false,
  screenshot: async ({ path: file }) => writeFileSync(file, 'png'),
  evaluate: async () => ({
    title: 'Field Service Mobile',
    href: 'https://example.test/',
    form: { entity: 'bookableresourcebooking', id: 'booking-id' },
    errorDetails: [`Session ID: ${sessionId}`],
  }),
};

try {
  const record = await persistSystemError({
    stepTitle: 'relaunch offline',
    error: new Error('FSM WebView was not reacquired.'),
    reproduction: {
      test: { title: 'offline lifecycle', status: 'failed' },
      activeStep: { sequence: 2, title: 'relaunch offline', status: 'failed' },
      steps: [
        { sequence: 1, title: 'go offline', status: 'completed' },
        { sequence: 2, title: 'relaunch offline', status: 'failed' },
      ],
    },
    page,
    device,
    rootDir,
    now: new Date('2026-08-14T10:49:16.000Z'),
  });

  assert.equal(record.timestamp, '2026-08-14T10:49:16.000Z');
  assert.equal(record.recordType, 'system-error');
  assert.equal(record.sessionId, sessionId);
  assert.equal(record.step, 'relaunch offline');
  assert.equal(record.reproduction.steps.length, 2);
  assert.ok(record.artifacts.deviceScreenshot);
  assert.ok(record.artifacts.webviewScreenshot);
  assert.equal(existsSync(path.join(rootDir, 'system-errors.jsonl')), false);
  assert.match(readFileSync(record.recordPath, 'utf8'), /relaunch offline/);
  assert.match(readFileSync(record.recordPath, 'utf8'), /go offline/);
} finally {
  rmSync(rootDir, { recursive: true, force: true });
}

console.log('system error store unit checks passed');
