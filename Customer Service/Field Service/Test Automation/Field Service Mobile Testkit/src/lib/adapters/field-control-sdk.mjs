import { FieldControlHandler } from '../handlers/form/field-control-handler.mjs';
import { TextControlHandler } from '../handlers/form/text-control.mjs';

export {
  FieldControlHandler,
  TextControlHandler,
  TextControlHandler as TextFieldHandler,
};

export function defineFieldControlAdapter(definition) {
  if (!definition || typeof definition !== 'object') {
    throw new Error('Field control adapter must be an object');
  }
  if (!String(definition.id || '').trim()) {
    throw new Error('Field control adapter requires id');
  }
  if (!definition.match || typeof definition.match !== 'object') {
    throw new Error(`Field control adapter "${definition.id}" requires match`);
  }
  if (typeof definition.createHandler !== 'function') {
    throw new Error(`Field control adapter "${definition.id}" requires createHandler`);
  }

  const match = { ...definition.match };
  if (!match.implementation && !(match.namespace && match.constructor)) {
    throw new Error(
      `Field control adapter "${definition.id}" must match implementation or namespace and constructor`
    );
  }

  return Object.freeze({
    priority: 100,
    source: 'customer',
    ...definition,
    surface: 'field',
    id: String(definition.id).trim(),
    match: Object.freeze(match),
  });
}

export function createFieldControlRoot(page, field) {
  if (typeof page?.locator !== 'function') {
    throw new Error('Field control adapter requires a Playwright page');
  }
  const escapedField = String(field || '')
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"');
  return page.locator(
    `[data-id="${escapedField}-FieldSectionItemContainer"], [data-id="${escapedField}"]`
  ).first();
}
