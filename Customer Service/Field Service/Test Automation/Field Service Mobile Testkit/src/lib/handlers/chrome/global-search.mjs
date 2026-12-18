import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { tapVisibleChrome } from './chrome-surface.mjs';

export class GlobalSearchHandler {
  constructor({ page, controls }) {
    this.page = page;
    this.controls = controls;
    this.route = 'global-categorized-search';
  }

  async open({ timeoutMs = 15_000 } = {}) {
    if (await this.page.locator('[data-id="SearchRoot"]').isVisible().catch(() => false)) {
      return actionSuccess({ alreadyOpen: true, inventory: await this.inventory() });
    }
    const clicked = await tapVisibleChrome(this.page, this.controls, /searchLauncher|^Search$/i);
    if (!clicked.ok) return clicked;
    try {
      await this.page.locator('[data-id="SearchRoot"]').waitFor({ state: 'visible', timeout: timeoutMs });
    } catch {
      return actionFailure('global-search-not-open', { clicked });
    }
    return actionSuccess({ clicked, inventory: await this.inventory() });
  }

  async inventory() {
    return this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const root = [...document.querySelectorAll('[data-id="SearchRoot"]')].find(visible);
      if (!root) return { ok: false, reason: 'global-search-not-open' };
      const input = root.querySelector('[data-id="categorized-search-text-input"]');
      const submit = root.querySelector('[data-id="categorized-search-submit-button"]');
      const filters = [...root.querySelectorAll('[role="button"],[role="option"],[role="menuitem"],[aria-label]')]
        .filter(visible)
        .map((element) => ({
          dataId: element.getAttribute('data-id'),
          aria: element.getAttribute('aria-label'),
          role: element.getAttribute('role'),
          text: String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        }));
      return {
        ok: Boolean(input && submit),
        reason: input && submit ? null : 'global-search-controls-unavailable',
        input: input ? {
          dataId: input.getAttribute('data-id'),
          aria: input.getAttribute('aria-label'),
          value: input.value,
        } : null,
        submit: submit ? {
          dataId: submit.getAttribute('data-id'),
          aria: submit.getAttribute('aria-label'),
        } : null,
        filters,
      };
    });
  }

  async search(query, { submit = true } = {}) {
    const opened = await this.open();
    if (!opened.ok) return opened;
    const input = this.page.locator('[data-id="categorized-search-text-input"]');
    await input.fill(String(query || ''));
    if (submit) {
      await this.page.locator('[data-id="categorized-search-submit-button"]').click({ force: true });
      await this.page.waitForTimeout(750);
    }
    return actionSuccess({ query: String(query || ''), submitted: submit, inventory: await this.inventory() });
  }

  async close({ timeoutMs = 10_000 } = {}) {
    const clicked = await tapVisibleChrome(this.page, this.controls, /^Back$/i);
    if (!clicked.ok) return clicked;
    try {
      await this.page.locator('[data-id="SearchRoot"]').waitFor({
        state: 'hidden',
        timeout: Math.min(timeoutMs, 2_000),
      });
    } catch {
      const retried = await clickVisibleBack(this.page);
      if (!retried) {
        return actionFailure('global-search-back-retry-unavailable', {
          clicked,
          inventory: await this.inventory().catch(() => null),
        });
      }
      try {
        await this.page.locator('[data-id="SearchRoot"]').waitFor({ state: 'hidden', timeout: timeoutMs });
      } catch {
        return actionFailure('global-search-still-open', {
          clicked,
          retried,
          inventory: await this.inventory().catch(() => null),
        });
      }
    }
    return actionSuccess({ clicked });
  }
}

async function clickVisibleBack(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      return rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
    };
    const button = [...document.querySelectorAll('[role="button"][aria-label="Back"],[aria-label="Back"]')]
      .find(visible);
    if (!button) return false;
    button.click();
    return true;
  });
}
