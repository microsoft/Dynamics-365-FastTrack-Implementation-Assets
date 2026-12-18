export class FieldControlHandler {
  constructor({ page, form, controls, native, field, attributeType, route, root, control }) {
    this.page = page;
    this.form = form;
    this.controls = controls;
    this.native = native;
    this.field = field;
    this.attributeType = attributeType;
    this.route = route;
    this.root = root;
    this.control = control;
  }

  async read() {
    return this.form.getAttribute(this.field);
  }

  async focus() {
    return this.controls.focusField(this.field);
  }

  async setValue(value, options = {}) {
    if (typeof this.set !== 'function') {
      throw new Error(`${this.constructor.name} does not implement setValue()`);
    }
    return this.set(value, options);
  }

  async setModelForPrecondition(value) {
    return this.form.setAttribute(this.field, value);
  }
}

export function controlValueChanged(before, after, kind) {
  if (kind === 'datetime') {
    const beforeTime = before ? new Date(before).getTime() : null;
    const afterTime = after ? new Date(after).getTime() : null;
    return Number.isFinite(afterTime) && afterTime !== beforeTime;
  }
  if (kind === 'boolean') return Boolean(before) !== Boolean(after);
  if (kind === 'number' || kind === 'money') {
    return Number.isFinite(Number(after)) && Number(before) !== Number(after);
  }
  if (kind === 'multiselect' || kind === 'lookup') {
    return JSON.stringify(before ?? null) !== JSON.stringify(after ?? null);
  }
  if (kind === 'choice') return Number(before) !== Number(after);
  return String(before ?? '') !== String(after ?? '');
}
