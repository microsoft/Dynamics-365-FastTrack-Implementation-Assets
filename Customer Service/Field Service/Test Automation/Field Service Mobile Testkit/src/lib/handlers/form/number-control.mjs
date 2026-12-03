import { FieldControlHandler } from './field-control-handler.mjs';

export class NumberControlHandler extends FieldControlHandler {
  async set(value, options = {}) {
    if (!Number.isFinite(Number(value))) {
      return { ok: false, route: this.route, field: this.field, reason: 'invalid-number', value };
    }
    const action = await this.controls.typeText(this.field, String(value), options);
    let after = await this.read();
    let nativeFallback = null;
    if (!sameNumber(after.value, value) && typeof this.native?.setNativeText === 'function') {
      nativeFallback = await this.native.setNativeText(this.field, value);
      after = await this.read();
    }
    return {
      ok: sameNumber(after.value, value),
      route: this.route,
      field: this.field,
      action,
      nativeFallback,
      value: after.value,
    };
  }
}

function sameNumber(actual, expected) {
  return Number.isFinite(Number(actual)) &&
    Math.abs(Number(actual) - Number(expected)) < 0.000001;
}
