import { HandlerRegistry } from '../handler-registry.mjs';
import { BooleanControlHandler } from './boolean-control.mjs';
import { ChoiceControlHandler } from './choice-control.mjs';
import { DateTimeControlHandler } from './datetime-control.mjs';
import { DurationControlHandler } from './duration-control.mjs';
import { DrawerLookupControlHandler } from './drawer-lookup-control.mjs';
import { LookupControlHandler } from './lookup-control.mjs';
import { MemoControlHandler } from './memo-control.mjs';
import { MoneyControlHandler } from './money-control.mjs';
import { MultiSelectControlHandler } from './multiselect-control.mjs';
import { NumberControlHandler } from './number-control.mjs';
import { StandardLookupControlHandler } from './standard-lookup-control.mjs';
import { TextControlHandler } from './text-control.mjs';

const BUILT_IN_FORM_HANDLERS = [
  ['builtin.form.text', 'text-control', TextControlHandler],
  ['builtin.form.memo', 'memo-control', MemoControlHandler],
  ['builtin.form.number', 'number-control', NumberControlHandler],
  ['builtin.form.money', 'money-control', MoneyControlHandler],
  ['builtin.form.boolean', 'boolean-control', BooleanControlHandler],
  ['builtin.form.datetime', 'datetime-control', DateTimeControlHandler],
  ['builtin.form.duration', 'duration-control', DurationControlHandler],
  ['builtin.form.choice', 'choice-control', ChoiceControlHandler],
  ['builtin.form.multiselect', 'multiselect-control', MultiSelectControlHandler],
  ['builtin.form.standard-lookup', 'standard-lookup-control', StandardLookupControlHandler],
  ['builtin.form.lookup', 'lookup-control', LookupControlHandler],
  ['builtin.form.drawer-lookup', 'drawer-lookup-control', DrawerLookupControlHandler],
].map(([id, route, Handler]) => ({
  id,
  match: { route },
  createHandler: (context) => new Handler(context),
}));

export function createFormHandlerRegistry(customerAdapters = []) {
  const registry = new HandlerRegistry(BUILT_IN_FORM_HANDLERS);
  for (const adapter of customerAdapters) {
    if (typeof adapter?.createHandler !== 'function') continue;
    registry.register({
      ...adapter,
      source: adapter.source || 'customer',
      priority: adapter.priority ?? 100,
    });
  }
  return registry;
}

export { BUILT_IN_FORM_HANDLERS };
