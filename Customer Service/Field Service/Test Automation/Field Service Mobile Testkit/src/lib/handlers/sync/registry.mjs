import { HandlerRegistry } from '../handler-registry.mjs';
import { OfflineStatusHandler } from './offline-status-handler.mjs';
import { SyncStatusHandler } from './sync-status-handler.mjs';

export const BUILT_IN_SYNC_HANDLERS = [
  {
    id: 'sync.status',
    match: { route: 'sync-status' },
    createHandler: (context) => new SyncStatusHandler(context),
  },
  {
    id: 'sync.offline-status',
    match: { route: 'offline-status-drawer' },
    createHandler: (context) => new OfflineStatusHandler({
      ...context,
      statusHandler: new SyncStatusHandler(context),
    }),
  },
];

export function createSyncHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry([
    ...BUILT_IN_SYNC_HANDLERS,
    ...customerAdapters.map((adapter, index) => ({
      priority: 100,
      source: 'customer',
      id: adapter.id || `customer.sync.${index}`,
      ...adapter,
    })),
  ]);
}
