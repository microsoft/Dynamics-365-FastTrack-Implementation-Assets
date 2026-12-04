import assert from 'node:assert/strict';
import {
  CommandBarRouter,
  commandMatches,
  FormCommandBarHandler,
  ListCommandBarHandler,
  SelectedCommandBarHandler,
} from '../src/lib/index.mjs';

assert.equal(commandMatches({
  aria: 'New',
  text: 'New',
  label: 'New',
}, /^New$/i), true);
assert.equal(commandMatches({
  aria: 'Create New Record',
  text: '',
  label: 'Create New Record',
}, /^New$/i), false);

for (const [route, Handler] of [
  ['list-command-bar', ListCommandBarHandler],
  ['form-command-bar', FormCommandBarHandler],
  ['selected-command-bar', SelectedCommandBarHandler],
]) {
  const router = new CommandBarRouter({
    page: {},
    presentation: { platform: 'android', formFactor: 'phone' },
    surfaceReader: async () => ({
      ok: true,
      route,
      family: route,
      commands: [{ label: 'More commands', enabled: true }],
    }),
  });
  const result = await router.route();
  assert.equal(result.ok, true, `${route} routes`);
  assert.equal(result.route, route);
  assert.equal(result.handler instanceof Handler, true);
}

const unavailable = new CommandBarRouter({
  page: {},
  surfaceReader: async () => ({ ok: false, reason: 'command-surface-empty' }),
});
const unavailableResult = await unavailable.route();
assert.equal(unavailableResult.ok, false);
assert.equal(unavailableResult.reason, 'command-surface-empty');

console.log('command-bar-router unit checks passed');
