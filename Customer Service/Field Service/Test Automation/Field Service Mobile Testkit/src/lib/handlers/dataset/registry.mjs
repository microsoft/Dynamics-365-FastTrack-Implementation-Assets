import { HandlerRegistry } from '../handler-registry.mjs';

export function createDatasetHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry(
    customerAdapters
      .filter((adapter) => adapter.surface === 'dataset')
      .map((adapter, index) => ({
        priority: 100,
        source: 'customer',
        id: adapter.id || `customer.dataset.${index}`,
        ...adapter,
      }))
  );
}
