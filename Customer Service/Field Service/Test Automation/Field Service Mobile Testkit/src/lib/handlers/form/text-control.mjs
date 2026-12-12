import { FieldControlHandler } from './field-control-handler.mjs';

export class TextControlHandler extends FieldControlHandler {
  async set(value, options = {}) {
    const action = await this.controls.typeText(this.field, String(value), {
      commit: 'tab',
      ...options,
    });
    const after = await this.read();
    return { ok: Boolean(action.ok), route: this.route, field: this.field, action, value: after.value };
  }

  async clear(options = {}) {
    return this.setValue('', options);
  }
}
