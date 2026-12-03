import assert from 'node:assert/strict';
import {
  cleanupDirtyFormBeforeNavigation,
  dismissMobileNavigationOverlays,
  expectAndDiscardUnsavedChanges,
} from '../src/lib/index.mjs';

{
  const page = createPage([
    { kind: 'data-refresh', x: 10, y: 20 },
    { kind: null },
  ]);
  const result = await dismissMobileNavigationOverlays(page);
  assert.deepEqual(result.clicked, ['data-refresh']);
  assert.equal(result.dataRefreshTriggered, true);
  assert.equal(result.gone, true);
}

{
  const page = createPage([
    { kind: 'top-discard', x: 10, y: 20 },
    { kind: 'leave-ok', x: 30, y: 40 },
    { kind: 'leave-ok', x: 30, y: 40 },
    { kind: null },
  ]);
  const result = await dismissMobileNavigationOverlays(page);
  assert.deepEqual(result.clicked, ['top-discard', 'leave-ok']);
  assert.equal(result.leavePromptAccepted, true);
  assert.equal(result.gone, true);
}

{
  const page = createPage([
    {
      kind: 'blocking-error',
      text: 'Error saving changes',
      x: 20,
      y: 30,
    },
  ]);
  const result = await dismissMobileNavigationOverlays(page);
  assert.equal(result.gone, false);
  assert.equal(result.stopped, 'blocking-error');
  assert.equal(result.blockingError.text, 'Error saving changes');
  assert.deepEqual(result.clicked, []);
}

{
  const page = createPage([
    { ok: true, dirty: false },
    { kind: 'dialog-discard', x: 10, y: 20 },
  ]);
  const result = await cleanupDirtyFormBeforeNavigation(page);
  assert.equal(result.ok, true);
  assert.deepEqual(result.overlayCleanup.clicked, []);
}

{
  let stage = 'unsaved';
  const nativeDialogAdapter = {
    read: async () => stage === 'unsaved'
      ? { present: true, kind: 'unsaved-changes' }
      : {
          present: true,
          kind: 'native-dialog',
          message: 'Leave this page?',
        },
    act: async (_action, { match }) => {
      if (match.test('Discard changes')) {
        stage = 'leave';
        return { ok: true, pressed: 'Discard changes' };
      }
      if (match.test('OK')) {
        stage = 'done';
        return { ok: true, pressed: 'OK' };
      }
      return { ok: false };
    },
  };
  const page = {
    evaluate: async () => ({ ok: false, reason: 'leave-page-ok-unavailable' }),
    waitForTimeout: async () => {},
  };
  const result = await expectAndDiscardUnsavedChanges(page, nativeDialogAdapter);
  assert.equal(result.ok, true);
  assert.equal(result.nativeDialog.pressed, 'Discard changes');
  assert.equal(result.leavePrompt.action.pressed, 'OK');
}

console.log('playwright mobile overlay unit checks passed');

function createPage(evaluateResults, onTouch = () => {}) {
  const results = [...evaluateResults];
  const listeners = new Map();
  return {
    evaluate: async (_callback, argument) => {
      if (argument?.kind) return true;
      if (argument === 'leave-ok' || argument === 'data-refresh') return true;
      const next = results.shift() ?? { kind: null };
      if (
        argument?.includeDiscard === false &&
        (next.kind === 'top-discard' || next.kind === 'dialog-discard')
      ) {
        return { kind: null };
      }
      return next;
    },
    waitForTimeout: async () => {},
    once: (event, listener) => listeners.set(event, listener),
    off: (event, listener) => {
      if (listeners.get(event) === listener) listeners.delete(event);
    },
    context: () => ({
      newCDPSession: async () => ({
        send: async (method) => {
          if (method === 'Input.dispatchTouchEvent') onTouch();
        },
        detach: async () => {},
      }),
    }),
  };
}
