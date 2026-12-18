import assert from 'node:assert/strict';
import { classifyConnectivityStatus, isConnectivityConnected, isConnectivityError, isConnectivityRefreshing } from './lib/connectivity-status.mjs';

const cases = [
  ['Device Status: Connected', 'connected'],
  ['Device Status: Pending changes to upload', 'pending-changes'],
  ['Device Status: Refreshing', 'refreshing'],
  ['Device Status: Not connected', 'not-connected'],
  ['Device Status: Error', 'error'],
  [null, 'unknown'],
  ['', 'unknown'],
];

for (const [label, expected] of cases) {
  assert.equal(classifyConnectivityStatus(label), expected, String(label));
}

assert.equal(isConnectivityConnected('Device Status: Connected'), true);
assert.equal(isConnectivityConnected('Device Status: Not connected'), false);
assert.equal(isConnectivityRefreshing('Device Status: Refreshing'), true);
assert.equal(isConnectivityError('Device Status: Error'), true);

console.log('connectivity-status unit checks passed');
