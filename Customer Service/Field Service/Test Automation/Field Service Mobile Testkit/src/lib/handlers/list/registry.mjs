import { HandlerRegistry } from '../handler-registry.mjs';
import { AgendaControlHandler } from './agenda-control.mjs';
import { BookingCalendarControlHandler } from './booking-calendar-control.mjs';
import { PowerAppsGridHandler } from './powerapps-grid-handler.mjs';
import { ReadOnlyGridHandler } from './readonly-grid-control.mjs';

export const BUILT_IN_LIST_HANDLERS = [
  registration('list.agenda', 'agenda-control', AgendaControlHandler),
  registration('list.booking-calendar', 'booking-calendar-control', BookingCalendarControlHandler),
  registration('list.readonly-grid', 'readonly-grid-control', ReadOnlyGridHandler),
  registration('list.powerapps-grid', 'powerapps-grid-control', PowerAppsGridHandler),
];

export function createListHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry([
    ...BUILT_IN_LIST_HANDLERS,
    ...customerAdapters.map((adapter, index) => ({
      priority: 100,
      source: 'customer',
      id: adapter.id || `customer.list.${index}`,
      ...adapter,
    })),
  ]);
}

function registration(id, route, Handler) {
  return {
    id,
    match: { route },
    createHandler: (context) => new Handler(context),
  };
}
