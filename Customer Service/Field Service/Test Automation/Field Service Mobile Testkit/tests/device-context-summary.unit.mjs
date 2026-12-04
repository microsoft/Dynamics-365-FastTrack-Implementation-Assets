import assert from 'node:assert/strict';
import { summarizeDeviceContextSnapshot } from '../src/lib/evidence/reporting.mjs';

const summary = summarizeDeviceContextSnapshot({
  ts: 123,
  mem: {
    availableKb: 2048 * 1024,
    swapFreeKb: 512 * 1024,
  },
  topCpu: [
    { cmd: 'com.example.one', cpuSec: 12.4, rssKb: 2048 * 100 },
    { cmd: 'com.example.two', cpuSec: 3.2, rssKb: 2048 * 100 },
  ],
});

assert.equal(summary.ts, 123);
assert.equal(summary.memAvailableMb, 2048);
assert.equal(summary.swapFreeMb, 512);
assert.equal(summary.topCpu.length, 2);
assert.equal(summary.topCpu[0].rssMb, 200);
assert.equal(summary.topCpu[0].cmd, 'com.example.one');

console.log('device-context summary unit checks passed');
