import assert from 'node:assert/strict';
import {
  OfflineStatusHandler,
  SyncRouter,
  SyncStatusHandler,
} from '../src/lib/index.mjs';

for (const [surface, route, Handler] of [
  ['status', 'sync-status', SyncStatusHandler],
  ['offline-status', 'offline-status-drawer', OfflineStatusHandler],
]) {
  const router = new SyncRouter({
    page: {},
    device: {},
    statusReader: async () => ({
      connectivityStatus: 'connected',
      ready: true,
    }),
  });
  const result = await router.route({ surface });
  assert.equal(result.ok, true);
  assert.equal(result.route, route);
  assert.equal(result.handler instanceof Handler, true);
}

const unsupported = await new SyncRouter({
  page: {},
  device: {},
  statusReader: async () => ({ ready: true }),
}).route({ surface: 'unknown' });
assert.equal(unsupported.ok, false);
assert.equal(unsupported.reason, 'unsupported-sync-surface');

const connectivityRouter = new SyncRouter({
  page: { waitForTimeout: async () => {} },
  device: {},
});
connectivityRouter.read = async () => ({
  connectivityStatus: 'not-connected',
  error: false,
});
const connectivity = await connectivityRouter.waitForConnectivity('not-connected', {
  timeoutMs: 10,
  intervalMs: 0,
});
assert.equal(connectivity.ok, true);

{
  let inventoryReads = 0;
  const clicks = [];
  const handler = new OfflineStatusHandler({
    page: {
      async evaluate(_fn, command) {
        if (command === 'offline-status-button') return null;
        if (command === 'overflow-button') return { aria: 'More Commands', x: 10, y: 20 };
        if (command === 'offline-status-command') {
          return clicks.length ? { aria: 'Device Status', x: 30, y: 40 } : null;
        }
        inventoryReads++;
        return inventoryReads === 1
          ? { ok: false, reason: 'offline-status-drawer-not-open' }
          : {
              ok: true,
              syncStatus: 'Connected',
              commands: [{ label: 'Check for updates', enabled: true }],
            };
      },
      mouse: {
        async click(x, y) {
          clicks.push([x, y]);
        },
      },
      async waitForTimeout() {},
    },
  });
  const opened = await handler.open({ timeoutMs: 100 });
  assert.equal(opened.ok, true);
  assert.equal(opened.openedBy.route, 'overflow-menu');
  assert.deepEqual(clicks, [[10, 20], [30, 40]]);
}

{
  let inventoryReads = 0;
  const clicks = [];
  const handler = new OfflineStatusHandler({
    page: {
      async evaluate(_fn, command) {
        if (command === 'offline-status-button') return null;
        if (command === 'offline-status-command') {
          return { aria: 'Device Status', x: 30, y: 40 };
        }
        inventoryReads++;
        return inventoryReads === 1
          ? { ok: false, reason: 'offline-status-drawer-not-open' }
          : {
              ok: true,
              syncStatus: 'Connected',
              commands: [{ label: 'Check for updates', enabled: true }],
            };
      },
      mouse: {
        async click(x, y) {
          clicks.push([x, y]);
        },
      },
      async waitForTimeout() {},
    },
  });
  const opened = await handler.open({ timeoutMs: 100 });
  assert.equal(opened.ok, true);
  assert.equal(opened.openedBy.route, 'overflow-menu-already-open');
  assert.deepEqual(clicks, [[30, 40]]);
}

console.log('sync-router unit checks passed');
