import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWebViewConsoleRecorder } from '../src/lib/evidence/webview-console-capture.mjs';

class FakePage extends EventEmitter {
  url() {
    return 'https://example.test/app?token=secret-value';
  }
}

const page = new FakePage();
const recorder = createWebViewConsoleRecorder({ maxEntries: 10 });
assert.equal(recorder.attachPage(page), true);
assert.equal(recorder.attachPage(page), false);

page.emit('console', {
  type: () => 'warning',
  text: () => 'Authorization: Bearer secret-value',
  location: () => ({ url: 'https://example.test/script.js', lineNumber: 5, columnNumber: 9 }),
  args: () => [{
    jsonValue: async () => ({ message: 'diagnostic', accessToken: 'secret-value' }),
  }],
});
page.emit('pageerror', Object.assign(new Error('control failed'), { name: 'ControlError' }));

page.emit('dialog', { type: () => 'alert', message: () => 'Script error Bearer abc123' });

const snapshot = await recorder.snapshot();
assert.equal(snapshot.entryCount, 3);
assert.equal(snapshot.entries[2].kind, 'dialog');
assert.equal(snapshot.entries[2].dialogType, 'alert');
assert.match(snapshot.entries[2].text, /\[REDACTED\]/);
assert.equal(snapshot.entries[0].kind, 'console');
assert.match(snapshot.entries[0].text, /\[REDACTED\]/);
assert.equal(snapshot.entries[0].args[0].accessToken, '[REDACTED]');
assert.equal(snapshot.entries[1].kind, 'pageerror');
assert.equal(snapshot.entries[1].name, 'ControlError');

const outDir = mkdtempSync(path.join(os.tmpdir(), 'fsm-console-capture-'));
try {
  const file = path.join(outDir, 'webview-console.jsonl');
  const result = await recorder.writeJsonl(file);
  assert.equal(result.entryCount, 3);
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines[0].kind, 'capture-metadata');
  assert.equal(lines[1].kind, 'console');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret-value/);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

console.log('webview console capture unit checks passed');
