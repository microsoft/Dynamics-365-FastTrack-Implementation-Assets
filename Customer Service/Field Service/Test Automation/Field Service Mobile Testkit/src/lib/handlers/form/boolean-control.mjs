import { FieldControlHandler } from './field-control-handler.mjs';

export class BooleanControlHandler extends FieldControlHandler {
  async set(value) {
    const before = await this.read();
    if (!before.ok) return { ok: false, route: this.route, field: this.field, before };
    const wanted = Boolean(value);
    if (Boolean(before.value) === wanted) {
      return { ok: true, route: this.route, field: this.field, unchanged: true, value: before.value };
    }
    const target = await this.page.evaluate((fieldName) => {
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) ||
        document.querySelector(`[data-id="${fieldName}"]`);
      if (!root) return { ok: false, reason: 'field-root-not-found' };
      root.scrollIntoView({ block: 'center', inline: 'nearest' });
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 && rect.right > 0 && rect.bottom > 0;
      };
      const element = [...root.querySelectorAll('button,[role="switch"],[role="checkbox"],input[type="checkbox"]')]
        .find(visible) || root;
      const rect = element.getBoundingClientRect();
      return {
        ok: true,
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
        dataId: element.getAttribute('data-id'),
      };
    }, this.field);
    if (!target.ok) return { ok: false, route: this.route, field: this.field, before, target };
    await this.controls.tapCoordinates(target.x, target.y);
    await this.page.waitForTimeout(500);
    const after = await this.read();
    return { ok: Boolean(after.ok && Boolean(after.value) === wanted), route: this.route, field: this.field, before, target, after };
  }

  async toggle() {
    const before = await this.read();
    return before.ok ? this.set(!Boolean(before.value)) : before;
  }
}
