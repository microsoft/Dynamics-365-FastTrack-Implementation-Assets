import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { tapVisibleChrome } from './chrome-surface.mjs';

export class NavigationDrawerHandler {
  constructor({ page, controls, sitemap, reacquire }) {
    this.page = page;
    this.controls = controls;
    this.sitemap = sitemap;
    this.reacquire = reacquire;
    this.route = 'app-navigation-drawer';
  }

  async open({ timeoutMs = 15_000 } = {}) {
    const inventory = await this.inventory();
    if (inventory.ok) return actionSuccess({ alreadyOpen: true, inventory });
    const clicked = await tapVisibleChrome(this.page, this.controls, /navbutton|Site Map/i);
    if (!clicked.ok) return clicked;
    const started = Date.now();
    let opened = null;
    while (Date.now() - started < timeoutMs) {
      opened = await this.inventory();
      if (opened.ok) return actionSuccess({ clicked, inventory: opened });
      await this.page.waitForTimeout(300);
    }
    return actionFailure('navigation-drawer-not-open', { clicked, inventory: opened });
  }

  async inventory() {
    return this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const drawer = [...document.querySelectorAll('[aria-label="Navigate Dynamics 365"]')].find(visible);
      if (!drawer) return { ok: false, reason: 'navigation-drawer-not-open' };
      const destinations = [...drawer.querySelectorAll('[role="button"],[role="menuitem"],[aria-label],[data-id]')]
        .filter(visible)
        .map((element) => ({
          dataId: element.getAttribute('data-id'),
          aria: element.getAttribute('aria-label'),
          role: element.getAttribute('role'),
          text: String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
        }));
      const area = drawer.querySelector('[data-id="sitemap-areaSwitcher-expand-btn"]');
      return {
        ok: true,
        destinations,
        area: area ? String(area.innerText || area.textContent || '').replace(/\s+/g, ' ').trim() : null,
      };
    });
  }

  async openDestination(name) {
    const opened = await this.open();
    if (!opened.ok) return opened;
    const clicked = await tapVisibleChrome(this.page, this.controls, new RegExp(`^${escapeRegex(name)}$`, 'i'));
    if (!clicked.ok) return clicked;
    if (/^apps$/i.test(String(name)) && this.reacquire) {
      const page = await this.reacquire().catch(() => null);
      if (page) this.bindPage(page);
    }
    return actionSuccess({ destination: name, clicked });
  }

  async close({ timeoutMs = 10_000 } = {}) {
    await this.page.keyboard.press('Escape').catch(() => {});
    const started = Date.now();
    let inventory = null;
    while (Date.now() - started < timeoutMs) {
      inventory = await this.inventory();
      if (!inventory.ok) return actionSuccess({ elapsedMs: Date.now() - started });
      await this.page.waitForTimeout(250);
    }
    return actionFailure('navigation-drawer-still-open', { inventory });
  }

  bindPage(page) {
    this.page = page;
    this.sitemap?.bindPage?.(page);
    return this;
  }
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
