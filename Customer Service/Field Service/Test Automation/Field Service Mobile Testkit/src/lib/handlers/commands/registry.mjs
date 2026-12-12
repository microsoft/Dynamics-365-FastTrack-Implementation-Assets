import { HandlerRegistry } from '../handler-registry.mjs';
import { FormCommandBarHandler } from './form-command-bar.mjs';
import { ListCommandBarHandler } from './list-command-bar.mjs';
import { SelectedCommandBarHandler } from './selected-command-bar.mjs';

export const BUILT_IN_COMMAND_HANDLERS = [
  registration('commands.form', 'form-command-bar', FormCommandBarHandler),
  registration('commands.list', 'list-command-bar', ListCommandBarHandler),
  registration('commands.selected', 'selected-command-bar', SelectedCommandBarHandler),
];

export function createCommandHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry([
    ...BUILT_IN_COMMAND_HANDLERS,
    ...customerAdapters.map((adapter, index) => ({
      priority: 100,
      source: 'customer',
      id: adapter.id || `customer.commands.${index}`,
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
