import { FieldControlHandler } from './field-control-handler.mjs';

export class DateTimeControlHandler extends FieldControlHandler {
  async set(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return { ok: false, route: this.route, field: this.field, reason: 'invalid-date', value };
    }
    const mode = await this.native.detectMode(this.field);
    if (!mode.present) return { ok: false, route: this.route, field: this.field, reason: 'field-not-rendered', mode };
    if (mode.hasDate || mode.hasTime) {
      const dateResult = mode.hasDate
        ? await this.native.setDate(this.field, date)
        : { ok: true, skipped: 'no-date-part' };
      const afterDateMode = mode.hasDate && !mode.hasTime
        ? await this.native.detectMode(this.field)
        : mode;
      const timeResult = afterDateMode.hasTime
        ? await this.native.setTime(this.field, date.getHours(), date.getMinutes())
        : { ok: true, skipped: 'no-time-part' };
      const after = await this.read();
      return {
        ok: Boolean(dateResult.ok && timeResult.ok),
        route: 'native-datetime-control',
        field: this.field,
        mode,
        afterDateMode,
        dateResult,
        timeResult,
        value: after.value,
      };
    }
    const action = await this.controls.typeText(this.field, String(value));
    const after = await this.read();
    return { ok: Boolean(action.ok), route: 'standard-datetime-control', field: this.field, mode, action, value: after.value };
  }
}
