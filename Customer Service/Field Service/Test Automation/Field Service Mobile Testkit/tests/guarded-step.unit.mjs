import assert from 'node:assert/strict';
import {
  createExpectedDialogScope,
  createGuardedStep,
  DeviceTransportError,
  UnexpectedFsmDialogError,
} from '../src/lib/index.mjs';

const clear = { present: false };
const scriptError = {
  present: true,
  platform: 'webview',
  route: 'dialog-script-error',
  kind: 'error',
  blocking: true,
  title: 'A script failed.',
  details: [{ dataId: 'errorDetail_0', text: 'Synthetic failure.' }],
};

{
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: {
      webview: { read: async () => clear },
      native: { read: async () => { throw new Error('adb command failed'); } },
    },
    device: {
      adbCmd() {
        throw new Error('no devices/emulators found');
      },
    },
    page: null,
  });
  await assert.rejects(
    step('device transport loss', async () => {}),
    DeviceTransportError,
  );
}

{
  let nativeReads = 0;
  let stateReads = 0;
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: {
      webview: { read: async () => clear },
      native: {
        read: async () => {
          nativeReads += 1;
          if (nativeReads === 1) throw new Error('transient adb timeout');
          return clear;
        },
      },
    },
    device: {
      adbCmd() {
        stateReads += 1;
        return stateReads === 1 ? 'offline' : 'device';
      },
    },
    page: null,
  });
  assert.equal(await step('transient transport stall', async () => 'ok'), 'ok');
  assert.equal(stateReads, 2);
}

{
  let bodyRan = false;
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({ webview: scriptError }),
    page: null,
  });
  await assert.rejects(
    step('blocked before action', async () => { bodyRan = true; }),
    UnexpectedFsmDialogError,
  );
  assert.equal(bodyRan, false);
}

{
  let reads = 0;
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({
      webview: () => (++reads >= 3 ? scriptError : clear),
    }),
    page: null,
    webviewPollMs: 1,
    nativePollMs: 50,
  });
  await assert.rejects(
    step('blocked during action', async () => new Promise((resolve) => setTimeout(resolve, 50))),
    UnexpectedFsmDialogError,
  );
}

{
  const persisted = [];
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({}),
    page: null,
    persistError: async (record) => {
      persisted.push(record);
      return { id: 'persisted-error' };
    },
  });
  await assert.rejects(
    step('failed action', async () => {
      throw new Error('action failed');
    }),
    /action failed/,
  );
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].stepTitle, 'failed action');
  assert.equal(persisted[0].category, 'step-failure');
  assert.equal(persisted[0].reproduction.test.title, null);
}

{
  let reads = 0;
  const expected = { ...scriptError, route: 'dialog-native-date-picker' };
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({
      webview: () => (++reads === 1 ? expected : clear),
    }),
    page: null,
  });
  const result = await step('expected picker', async () => 'ok', {
    allowDialogs: ['native-date-picker'],
  });
  assert.equal(result, 'ok');
}

{
  let reads = 0;
  const expected = {
    ...scriptError,
    route: 'dialog-alert',
    title: 'Record Is Unavailable',
    message: 'The requested record was not found.',
  };
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({
      webview: () => (++reads === 1 ? expected : clear),
    }),
    page: null,
  });
  const result = await step('expected stale notification alert', async () => 'recovered', {
    allowDialogs: [{
      route: 'alert',
      title: /record is unavailable/i,
      message: /requested record was not found/i,
    }],
  });
  assert.equal(result, 'recovered');
}

{
  let reads = 0;
  const expected = {
    ...scriptError,
    route: 'dialog-alert',
    title: 'Error',
    message: 'Record Is Unavailable. The requested record was not found.',
  };
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({
      native: () => (++reads === 1 ? expected : clear),
    }),
    page: null,
  });
  const result = await step('expected stale native alert', async () => 'recovered', {
    allowDialogs: [{
      route: 'alert',
      title: /record is unavailable/i,
      message: /requested record was not found/i,
    }],
  });
  assert.equal(result, 'recovered');
}

{
  const progress = {
    present: true,
    platform: 'android',
    route: 'dialog-progress',
    kind: 'progress',
    blocking: true,
    message: 'Syncing',
  };
  let bodyRan = false;
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({ native: progress }),
    page: null,
  });
  const result = await step('wait through progress', async () => {
    bodyRan = true;
    return 'ok';
  });
  assert.equal(bodyRan, true);
  assert.equal(result, 'ok');
}

{
  let modalOpen = false;
  const nestedSteps = [];
  const modal = testExpectedDialogScope({
    runStep: async (title, body) => {
      nestedSteps.push(title);
      return body();
    },
    dialogs: fakeDialogs({
      webview: () => (modalOpen
        ? { ...scriptError, route: 'dialog-custom' }
        : clear),
    }),
    page: null,
    webviewPollMs: 1,
    nativePollMs: 50,
  });
  const result = await modal('complete dialog', {
    route: 'dialog-custom',
  }, async ({ step }) => {
    modalOpen = true;
    await step('set first field', async () => {});
    await step('set second field', async () => {});
    modalOpen = false;
    await step('save dialog', async () => {});
    return 'saved';
  });
  assert.equal(result, 'saved');
  assert.deepEqual(nestedSteps, [
    'complete dialog',
    'set first field',
    'set second field',
    'save dialog',
  ]);
}

{
  let modalOpen = false;
  const modal = testExpectedDialogScope({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({
      webview: () => (modalOpen
        ? { ...scriptError, route: 'dialog-custom' }
        : clear),
    }),
    page: null,
  });
  await assert.rejects(
    modal('dialog left open', { route: 'dialog-custom' }, async () => {
      modalOpen = true;
    }),
    UnexpectedFsmDialogError,
  );
}

{
  let scopeDepth = 0;
  let depthInBody = null;
  const step = testGuardedStep({
    runStep: async (_title, body) => body(),
    dialogs: fakeDialogs({}),
    page: null,
    allowScriptErrors: async (fn) => {
      scopeDepth += 1;
      try { return await fn(); } finally { scopeDepth -= 1; }
    },
  });
  await step('expects script error', async () => { depthInBody = scopeDepth; }, {
    allowDialogs: [{ route: 'script-error' }],
  });
  assert.equal(depthInBody, 1);
  await step('no script error expected', async () => { depthInBody = scopeDepth; });
  assert.equal(depthInBody, 0);
}

console.log('guarded-step unit checks passed');

function fakeDialogs({ webview = clear, native = clear }) {
  return {
    webview: { read: () => Promise.resolve(readValue(webview)) },
    native: { read: () => Promise.resolve(readValue(native)) },
  };
}

function testGuardedStep(options) {
  return createGuardedStep({
    persistError: async () => ({ id: 'unit-test-error' }),
    ...options,
  });
}

function testExpectedDialogScope(options) {
  return createExpectedDialogScope({
    persistError: async () => ({ id: 'unit-test-error' }),
    ...options,
  });
}

function readValue(value) {
  return typeof value === 'function' ? value() : value;
}
