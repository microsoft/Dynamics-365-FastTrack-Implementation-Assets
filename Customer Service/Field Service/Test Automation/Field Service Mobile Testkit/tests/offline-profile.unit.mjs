import assert from 'node:assert/strict';
import {
  deleteDataverseRecordWithRetry,
  normalizeOrgUrl,
} from '../src/lib/index.mjs';

assert.equal(
  normalizeOrgUrl('org.crm.dynamics.com/'),
  'https://org.crm.dynamics.com',
);
assert.equal(
  normalizeOrgUrl('https://org.crm.dynamics.com///'),
  'https://org.crm.dynamics.com',
);

{
  const calls = [];
  const result = await deleteDataverseRecordWithRetry(
    { orgUrl: 'https://org.crm.dynamics.com' },
    '/widgets(abc)',
    {
      delayMs: 1,
      request: async (_opts, path, request) => {
        calls.push({ path, request });
        if (calls.length === 1) throw new Error('fetch failed');
        return null;
      },
      sleep: async () => {},
    },
  );
  assert.deepEqual(result, {
    ok: true,
    path: '/widgets(abc)',
    attempt: 2,
    alreadyDeleted: false,
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    path: '/widgets(abc)',
    request: { method: 'DELETE' },
  });
}

{
  const result = await deleteDataverseRecordWithRetry(
    {},
    '/widgets(missing)',
    {
      request: async () => {
        throw new Error('Dataverse DELETE failed (404 Not Found)');
      },
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.alreadyDeleted, true);
  assert.equal(result.attempt, 1);
}

{
  let calls = 0;
  const result = await deleteDataverseRecordWithRetry(
    {},
    '/widgets(forbidden)',
    {
      request: async () => {
        calls += 1;
        throw new Error('Dataverse DELETE failed (403 Forbidden)');
      },
    },
  );
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
}

console.log('offline profile unit checks passed');
