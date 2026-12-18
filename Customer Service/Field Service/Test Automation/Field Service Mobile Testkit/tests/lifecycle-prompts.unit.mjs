import assert from 'node:assert/strict';
import {
  classifyLifecyclePrompt,
  settleFsmLifecyclePrompts,
} from '../src/lib/index.mjs';

assert.deepEqual(
  classifyLifecyclePrompt({
    text: 'Your data is up to date. Please refresh to see updates.',
    buttons: [{ label: 'Refresh' }, { label: 'Close' }],
  }),
  { type: 'data-refresh', action: 'Refresh' }
);

assert.deepEqual(
  classifyLifecyclePrompt({
    text: 'There are configuration changes, please reload.',
    buttons: [{ label: 'Reload' }],
  }),
  { type: 'configuration-reload', action: 'Reload' }
);

assert.deepEqual(
  classifyLifecyclePrompt({
    text: 'This app can now be used without an internet connection.',
    buttons: [{ label: 'Got it' }],
  }),
  { type: 'offline-ready', action: 'Got it' }
);

assert.deepEqual(
  classifyLifecyclePrompt({
    text: 'Less than 15% Dataverse capacity remaining. Your organization has used over 85% of its Dataverse storage capacity.',
    buttons: [
      { label: 'Manage Environments' },
      { label: 'Close', dataId: 'global-notification-close-button' },
    ],
  }),
  { type: 'dataverse-capacity-warning', action: 'Close' }
);

assert.equal(
  classifyLifecyclePrompt({
    text: 'Less than 15% Dataverse capacity remaining.',
    buttons: [{ label: 'Manage Environments' }],
  }),
  null
);

assert.equal(
  classifyLifecyclePrompt({
    text: 'An unexpected destructive prompt',
    buttons: [{ label: 'Delete' }],
  }),
  null
);

{
  let active = true;
  const clicked = [];
  const page = {
    isClosed: () => false,
    evaluate: async (_callback, label) => {
      if (label) {
        clicked.push(label);
        active = false;
        return true;
      }
      return active
        ? {
            text: 'Your data is up to date. Please refresh to see updates.',
            buttons: [{ label: 'Refresh' }, { label: 'Close' }],
          }
        : { text: '', buttons: [] };
    },
    waitForTimeout: async () => {},
  };
  const settled = await settleFsmLifecyclePrompts({
    context: { pages: () => [page] },
    page,
    quietMs: 0,
  });
  assert.deepEqual(clicked, ['Refresh']);
  assert.equal(settled.events[0].type, 'data-refresh');
  assert.equal(settled.events[0].disposition, 'dismissed');
}

console.log('lifecycle prompt unit checks passed');
