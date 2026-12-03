import { FieldControlHandler } from './field-control-handler.mjs';

export class ChoiceControlHandler extends FieldControlHandler {
  setValue(value) {
    return this.select(value);
  }

  async select(optionMatch) {
    const action = await this.controls.pickOption(this.field, optionMatch);
    const after = await this.read();
    return { ok: Boolean(action.ok), route: this.route, field: this.field, action, value: after.value };
  }
}
