import { HandlerRegistry } from '../handler-registry.mjs';
import {
  DialogSurfaceHandler,
  NativeDialogHandler,
  ProgressDialogHandler,
  ScriptErrorDialogHandler,
} from './dialog-surface-handler.mjs';

export const BUILT_IN_DIALOG_HANDLERS = [
  registration('dialogs.script-error', 'dialog-script-error', ScriptErrorDialogHandler, 20),
  registration('dialogs.progress', 'dialog-progress', ProgressDialogHandler, 20),
  {
    id: 'dialogs.native',
    priority: 10,
    match: { platform: 'android' },
    createHandler: (context) => new NativeDialogHandler(context),
  },
  {
    id: 'dialogs.webview',
    match: { platform: 'webview' },
    createHandler: (context) => new DialogSurfaceHandler(context),
  },
];

export function createDialogHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry([
    ...BUILT_IN_DIALOG_HANDLERS,
    ...customerAdapters.map((adapter, index) => ({
      priority: 100,
      source: 'customer',
      id: adapter.id || `customer.dialogs.${index}`,
      ...adapter,
    })),
  ]);
}

function registration(id, route, Handler, priority = 0) {
  return {
    id,
    route,
    priority,
    match: { route },
    createHandler: (context) => new Handler(context),
  };
}
