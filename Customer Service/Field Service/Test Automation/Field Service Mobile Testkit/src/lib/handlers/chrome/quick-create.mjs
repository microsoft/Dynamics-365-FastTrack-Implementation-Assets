import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { tapVisibleChrome } from './chrome-surface.mjs';

export class QuickCreateHandler {
  constructor({ page, controls }) {
    this.page = page;
    this.controls = controls;
    this.route = 'app-quick-create';
  }

  async open({ timeoutMs = 10_000 } = {}) {
    const clicked = await tapVisibleChrome(this.page, this.controls, /quickCreateLauncher|Create New Record/i);
    if (!clicked.ok) return clicked;
    const started = Date.now();
    let inventory = null;
    while (Date.now() - started < timeoutMs) {
      inventory = await this.inventory();
      if (inventory.ok) return actionSuccess({ clicked, inventory });
      await this.page.waitForTimeout(300);
    }
    return actionFailure('quick-create-not-open', { clicked, inventory });
  }

  async inventory() {
    return this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const options = [...document.querySelectorAll('[role="menuitem"],[role="option"],[role="dialog"] [role="button"]')]
        .filter(visible)
        .map((element) => ({
          dataId: element.getAttribute('data-id'),
          aria: element.getAttribute('aria-label'),
          role: element.getAttribute('role'),
          text: String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
        }))
        .filter((option) => /create|new/i.test(`${option.dataId || ''} ${option.aria || ''} ${option.text || ''}`));
      return {
        ok: options.length > 0,
        reason: options.length ? null : 'quick-create-options-unavailable',
        options,
      };
    });
  }

  async close() {
    await this.page.keyboard.press('Escape').catch(() => {});
    await this.page.waitForTimeout(400);
    const inventory = await this.inventory();
    return inventory.ok
      ? actionFailure('quick-create-still-open', { inventory })
      : actionSuccess({});
  }
}
