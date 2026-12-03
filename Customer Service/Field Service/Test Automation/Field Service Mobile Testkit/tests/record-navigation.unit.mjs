import assert from 'node:assert/strict';
import {
  normalizeRecordNavigationResult,
  normalizeRecordNavigationTarget,
  firstLookup,
  runRecordNavigation,
} from '../src/lib/core/record-navigation.mjs';

const target = normalizeRecordNavigationTarget({
  table: ' Account ',
  id: '{11111111-2222-3333-4444-555555555555}',
  lookupFields: [' msdyn_workorder ', 'MSDYN_WORKORDER', '', null, 'ownerid'],
  timeoutMs: '1200',
});

assert.equal(target.entityName, 'account');
assert.equal(target.table, 'account');
assert.equal(target.entityId, '11111111-2222-3333-4444-555555555555');
assert.deepEqual(target.lookupFields, ['msdyn_workorder', 'ownerid']);
assert.equal(target.timeoutMs, 1200);

const normalizedResult = normalizeRecordNavigationResult({
  ok: true,
  table: ' Account ',
  id: '{11111111-2222-3333-4444-555555555555}',
  route: 'xrm-navigation-openform',
  attempts: [{ ok: true, route: 'xrm-navigation-openform' }],
}, target);

assert.equal(normalizedResult.ok, true);
assert.equal(normalizedResult.entityName, 'account');
assert.equal(normalizedResult.entityId, '11111111-2222-3333-4444-555555555555');
assert.equal(normalizedResult.table, 'account');
assert.equal(normalizedResult.id, '11111111-2222-3333-4444-555555555555');
assert.equal(normalizedResult.route, 'xrm-navigation-openform');
assert.equal(normalizedResult.attempts[0].route, 'xrm-navigation-openform');

const failureResult = normalizeRecordNavigationResult({
  ok: false,
  attempts: [{ ok: false, route: 'xrm-navigation-openform', error: 'boom' }],
}, target);

assert.equal(failureResult.ok, false);
assert.equal(failureResult.reason, 'record-navigation-failed');
assert.equal(failureResult.route, 'xrm-navigation-openform');

const calls = [];
const fallback = await runRecordNavigation({
  entityName: 'account',
  entityId: '11111111-2222-3333-4444-555555555555',
  openRecord: async ({ entityName, entityId }) => {
    calls.push(['openForm', entityName, entityId]);
    return { ok: false, route: 'xrm-navigation-openform', error: 'blocked' };
  },
  navigateRecord: async ({ entityName, entityId }) => {
    calls.push(['navigateTo', entityName, entityId]);
    return { ok: true, route: 'xrm-navigation-navigateto' };
  },
  waitForContext: async ({ entityName, entityId }) => ({
    ok: true,
    entity: entityName,
    id: entityId,
  }),
});

assert.equal(fallback.ok, true);
assert.equal(fallback.route, 'xrm-navigation-fallbacks');
assert.equal(fallback.navigation.route, 'xrm-navigation-navigateto');
assert.equal(fallback.attempts.length, 2);
assert.deepEqual(calls.map(([step]) => step), ['openForm', 'navigateTo']);

assert.deepEqual(firstLookup([{ id: 'abc' }, { id: 'def' }]), { id: 'abc' });
assert.equal(firstLookup([]), null);

console.log('record-navigation unit checks passed');
