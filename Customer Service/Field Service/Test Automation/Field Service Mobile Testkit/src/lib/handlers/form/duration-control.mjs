import { FieldControlHandler } from './field-control-handler.mjs';

export class DurationControlHandler extends FieldControlHandler {
  async set(value, options = {}) {
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes < 0) {
      return { ok: false, route: this.route, field: this.field, reason: 'invalid-duration', value };
    }

    const before = await this.read();
    let action = options.preferDropdown === false
      ? { ok: false, reason: 'dropdown-disabled' }
      : await this.selectMinutes(minutes, { currentMinutes: Number(before.value) });

    if (!action.ok) {
      const typedValue = formatDurationMinutes(minutes);
      const typed = await this.controls.typeText(this.field, typedValue, {
        commit: 'enter',
        ...options,
      });
      action = {
        ok: Boolean(typed.ok),
        route: 'duration-combobox-text-entry',
        typedValue,
        typed,
        dropdownProbe: action,
      };
    }

    const after = await this.read();
    return {
      ok: Boolean(action.ok && after.ok && Number(after.value) === Math.round(minutes)),
      route: this.route,
      field: this.field,
      action,
      value: after.value,
      before: before.value,
    };
  }

  async selectMinutes(minutes, { currentMinutes = null } = {}) {
    const focus = await this.controls.focusField(this.field);
    if (!focus.ok) return { ...focus, route: 'duration-dropdown-focus' };

    await this.page.keyboard.press('Alt+ArrowDown').catch(() => {});
    await this.page.waitForTimeout(700);
    let option = await this.readOptions(minutes, currentMinutes);
    if (!option.ok) {
      const affordance = await this.tapDropdownAffordance();
      await this.page.waitForTimeout(700);
      option = await this.readOptions(minutes, currentMinutes);
      option.affordance = affordance;
    }
    if (!option.ok) return option;

    await this.controls._touch(option.x, option.y);
    await this.page.waitForTimeout(700);
    return {
      ok: true,
      route: 'duration-dropdown-option',
      picked: option.label,
      minutes: option.minutes,
      options: option.options,
      affordance: option.affordance,
    };
  }

  readOptions(targetMinutes, currentMinutes = null) {
    return this.page.evaluate(({ field, target, current }) => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const normalize = (text) => String(text || '').replace(/\s+/g, ' ').trim();
      const parseMinutes = (label) => {
        const text = String(label || '').toLowerCase();
        const hour = text.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/);
        const minute = text.match(/(\d+)\s*(?:minutes?|mins?|m)\b/);
        if (hour || minute) {
          return Math.round(Number(hour?.[1] || 0) * 60 + Number(minute?.[1] || 0));
        }
        const plain = text.match(/^(\d+)$/);
        return plain ? Number(plain[1]) : null;
      };
      const root = document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
        document.querySelector(`[data-id="${field}"]`);
      const candidates = [...document.querySelectorAll(
        '[role="option"],[role="menuitem"],button,[role="button"],li,div,span'
      )]
        .filter(visible)
        .map((element) => {
          const label = normalize(element.getAttribute('aria-label') || element.innerText || element.textContent);
          const minutes = parseMinutes(label);
          if (!minutes || minutes <= 0 || minutes > 1440) return null;
          const rect = element.getBoundingClientRect();
          const belongsToDropdown =
            element.closest('[role="listbox"],[role="menu"],[data-id*="dropdown" i],[data-id*="flyout" i]') ||
            root?.contains(element);
          if (!belongsToDropdown) return null;
          return {
            label,
            minutes,
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
            score: minutes === Number(target) ? 100 : minutes === Number(current) ? 0 : 50,
          };
        })
        .filter(Boolean)
        .filter((item, index, items) =>
          items.findIndex((candidate) =>
            candidate.label === item.label && candidate.minutes === item.minutes
          ) === index
        )
        .sort((left, right) => right.score - left.score);
      const pick = candidates.find((candidate) => candidate.minutes === Number(target));
      if (!pick) {
        return {
          ok: false,
          reason: 'duration-option-not-found',
          targetMinutes: target,
          currentMinutes: current,
          options: candidates.slice(0, 20),
        };
      }
      return { ok: true, ...pick, options: candidates.slice(0, 20) };
    }, { field: this.field, target: targetMinutes, current: currentMinutes });
  }

  async tapDropdownAffordance() {
    const target = await this.page.evaluate((field) => {
      const root = document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
        document.querySelector(`[data-id="${field}"]`);
      if (!root) return { ok: false, reason: 'duration-field-root-not-found' };
      root.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const candidates = [...root.querySelectorAll('button,[role="button"],[aria-label],div,span')]
        .filter(visible)
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            label: String(element.getAttribute('aria-label') || element.innerText || element.textContent || '')
              .replace(/\s+/g, ' ')
              .trim(),
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
            right: rect.right,
          };
        })
        .sort((left, right) => right.right - left.right);
      return candidates.find((candidate) => /duration|open|dropdown|expand/i.test(candidate.label)) ||
        candidates[0] ||
        { ok: false, reason: 'duration-affordance-not-found' };
    }, this.field);
    if (target.ok === false) return target;
    await this.page.mouse.click(target.x, target.y);
    return { ok: true, ...target };
  }
}

export function formatDurationMinutes(value) {
  const minutes = Math.max(0, Math.round(Number(value)));
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const parts = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (remainder || !parts.length) parts.push(`${remainder} ${remainder === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}
