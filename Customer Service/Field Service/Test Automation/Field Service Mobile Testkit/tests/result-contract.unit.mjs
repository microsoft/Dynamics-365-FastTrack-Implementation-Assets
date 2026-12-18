import assert from 'node:assert/strict';
import {
  actionFailure,
  actionSuccess,
  assertResultOk,
  routerFailure,
  routerSuccess,
} from '../src/lib/index.mjs';

const handler = { id: 'handler' };
const routed = routerSuccess({
  route: 'text-control',
  family: 'standard',
  source: 'client-api',
  evidence: { field: 'description' },
  handler,
  field: 'description',
});

assert.equal(routed.ok, true);
assert.equal(routed.handler, handler);
assert.equal(routed.field, 'description');
assert.equal(routed.source, 'client-api');

const unsupported = routerFailure('unsupported-control', {
  source: 'form-metadata',
  evidence: { implementation: 'Contoso.Unknown' },
});
assert.equal(unsupported.ok, false);
assert.equal(unsupported.reason, 'unsupported-control');
assert.throws(() => assertResultOk(unsupported), /unsupported-control/);
assert.equal(assertResultOk(routed), routed);

assert.deepEqual(actionSuccess({ value: 'ABC' }), { value: 'ABC', ok: true });
assert.deepEqual(actionFailure('invalid-value', { value: null }), {
  value: null,
  ok: false,
  reason: 'invalid-value',
});

console.log('result-contract unit checks passed');
