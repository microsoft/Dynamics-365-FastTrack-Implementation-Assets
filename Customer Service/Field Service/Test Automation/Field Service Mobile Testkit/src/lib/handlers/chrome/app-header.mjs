import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { readAppChrome, tapVisibleChrome } from './chrome-surface.mjs';

export class AppHeaderHandler {
  constructor({ page, controls, router }) {
    this.page = page;
    this.controls = controls;
    this.router = router;
    this.route = 'app-header';
  }

  inventory() {
    return readAppChrome(this.page);
  }

  async back({ timeoutMs = 10_000, waitAfterMs = 750 } = {}) {
    const ready = await waitForBackTarget(this, timeoutMs);
    if (!ready.ok) return ready;
    const before = await this.inventory();
    const result = await tapVisibleChrome(this.page, this.controls, /^Back$/i);
    if (!result.ok) return result;
    let after = await waitForChromeChange(this, before, Math.min(timeoutMs, 2_000));
    let retried = false;
    if (!after.changed) {
      retried = await clickVisibleBack(this.page);
      if (!retried) {
        return actionFailure('back-retry-unavailable', {
          before,
          clicked: result,
          after: after.inventory,
        });
      }
      after = await waitForChromeChange(this, before, timeoutMs);
    }
    if (!after.changed) {
      return actionFailure('back-navigation-timeout', {
        before,
        clicked: result,
        retried,
        after: after.inventory,
      });
    }
    await this.page.waitForTimeout(waitAfterMs);
    return actionSuccess({
      before,
      clicked: result,
      retried,
      after: after.inventory,
      elapsedMs: after.elapsedMs,
    });
  }

  async connectivity() {
    const inventory = await this.inventory();
    const status = inventory.elements.find((element) => element.dataId === 'offlineButton');
    return status
      ? actionSuccess({ status })
      : actionFailure('connectivity-chrome-unavailable', { inventory });
  }

  async backHome({ durationMs = 1_000, timeoutMs = 30_000, maxAttempts = 3 } = {}) {
    const before = await this.inventory();
    if (isRootInventory(before)) {
      return actionSuccess({ alreadyHome: true, before, after: before });
    }
    if (!this.controls?.longPressBackButton) {
      return actionFailure('long-press-back-unavailable', { before });
    }

    const started = Date.now();
    let after = null;
    const attempts = [];
    for (let attempt = 1; attempt <= maxAttempts && Date.now() - started < timeoutMs; attempt++) {
      const ready = await waitForBackTarget(this, Math.min(5_000, timeoutMs - (Date.now() - started)));
      if (!ready.ok) break;
      const pressed = await this.controls.longPressBackButton(durationMs);
      attempts.push(pressed);
      if (!pressed.ok) {
        return actionFailure(pressed.reason, { before, attempts, after });
      }
      let stableSamples = 0;
      const attemptDeadline = Math.min(started + timeoutMs, Date.now() + 8_000);
      while (Date.now() < attemptDeadline) {
        after = await this.inventory().catch(() => null);
        stableSamples = isRootInventory(after) ? stableSamples + 1 : 0;
        if (stableSamples >= 2) {
          return actionSuccess({
            before,
            attempts,
            after,
            elapsedMs: Date.now() - started,
          });
        }
        await this.page.waitForTimeout(300);
      }
    }
    return actionFailure('back-home-timeout', {
      before,
      attempts,
      after,
      elapsedMs: Date.now() - started,
    });
  }

  async returnToRoot({ maxBacks = 4 } = {}) {
    for (let backs = 0; backs <= maxBacks; backs++) {
      const inventory = await this.inventory();
      if (inventory.elements.some((element) => element.dataId === 'navbutton')) {
        return actionSuccess({ backs, inventory });
      }
      if (backs === maxBacks) break;
      const backed = await this.back();
      if (!backed.ok) {
        return actionFailure(backed.reason, { backs, inventory, backed });
      }
    }

    return actionFailure('root-app-chrome-unavailable', {
      maxBacks,
      inventory: await this.inventory().catch(() => null),
    });
  }
}

function isRootInventory(inventory) {
  return Boolean(
    inventory &&
    !inventory.formRoot &&
    !inventory.elements.some((element) => element.aria === 'Back') &&
    inventory.elements.some((element) => element.dataId === 'navbutton')
  );
}

async function waitForBackTarget(handler, timeoutMs) {
  const started = Date.now();
  let inventory = null;
  while (Date.now() - started < timeoutMs) {
    inventory = await handler.inventory().catch(() => null);
    if (inventory?.elements?.some((element) => element.aria === 'Back')) {
      return actionSuccess({ inventory, elapsedMs: Date.now() - started });
    }
    await handler.page.waitForTimeout(250);
  }
  return actionFailure('back-target-not-ready', {
    inventory,
    elapsedMs: Date.now() - started,
  });
}

async function waitForChromeChange(handler, before, timeoutMs) {
  const started = Date.now();
  let inventory = before;
  while (Date.now() - started < timeoutMs) {
    inventory = await handler.inventory().catch(() => null);
    if (chromeChanged(before, inventory)) {
      return {
        changed: true,
        inventory,
        elapsedMs: Date.now() - started,
      };
    }
    await handler.page.waitForTimeout(250);
  }
  return {
    changed: false,
    inventory,
    elapsedMs: Date.now() - started,
  };
}

function chromeChanged(before, after) {
  if (!after) return false;
  if (before.title !== after.title) return true;
  if (before.formRoot !== after.formRoot) return true;
  if (before.searchRoot !== after.searchRoot) return true;
  const beforeBack = before.elements.some((element) => element.aria === 'Back');
  const afterBack = after.elements.some((element) => element.aria === 'Back');
  const beforeSitemap = before.elements.some((element) => element.dataId === 'navbutton');
  const afterSitemap = after.elements.some((element) => element.dataId === 'navbutton');
  return beforeBack !== afterBack || beforeSitemap !== afterSitemap;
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
