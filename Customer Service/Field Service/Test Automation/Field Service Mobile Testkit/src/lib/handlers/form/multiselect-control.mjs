import { ChoiceControlHandler } from './choice-control.mjs';

export class MultiSelectControlHandler extends ChoiceControlHandler {
  setValue(values) {
    return Array.isArray(values) ? this.selectMany(values) : this.select(values);
  }

  async selectMany(optionMatches) {
    const actions = [];
    for (const optionMatch of optionMatches) actions.push(await this.select(optionMatch));
    const after = await this.read();
    return { ok: actions.every((action) => action.ok), route: this.route, field: this.field, actions, value: after.value };
  }
}
