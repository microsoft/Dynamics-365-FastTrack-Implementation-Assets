import { actionFailure, actionSuccess } from '../../core/result.mjs';

export class OfflineStatusHandler {
  constructor({ page, controls, statusHandler }) {
    this.page = page;
    this.controls = controls;
    this.statusHandler = statusHandler;
    this.route = 'offline-status-drawer';
  }

  async open({ timeoutMs = 60_000 } = {}) {
    const current = await this.inventory();
    if (current.ok) return actionSuccess({ alreadyOpen: true, inventory: current });
    const target = await chromeCommandCentre(this.page, 'offline-status-button');
    let openedBy;
    if (target) {
      await tap(this, target);
      openedBy = { route: 'offline-status-button', target };
    } else {
      openedBy = await openOfflineStatusViaOverflow(this);
      if (!openedBy.ok) {
        return actionFailure('offline-status-button-unavailable', {
          fallback: openedBy,
          headerButtons: await describeHeaderButtons(this.page).catch(() => null),
        });
      }
    }

    const started = Date.now();
    let inventory = null;
    while (Date.now() - started < timeoutMs) {
      inventory = await this.inventory();
      if (inventory.ok) return actionSuccess({ openedBy, inventory });
      await this.page.waitForTimeout(250);
    }
    return actionFailure('offline-status-drawer-not-open', { openedBy, inventory });
  }

  async inventory() {
    return this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const candidates = [...document.querySelectorAll('[role="button"],button,[aria-label]')]
        .filter(visible)
        .map((element) => ({
          element,
          label: norm(element.getAttribute('aria-label') || element.textContent),
        }));
      const check = candidates.find(({ label }) =>
        /check for updates|rechercher.*mises?.*jour|vérifier.*mises?.*jour/i.test(label)
      );
      const close = candidates.find(({ label }) => /^(close|fermer)$/i.test(label));
      if (!check || !close) return { ok: false, reason: 'offline-status-drawer-not-open' };
      const body = String(document.body.innerText || '').replace(/\s+/g, ' ').trim();
      const syncStatus = body.match(/Sync status\s+(.+?)\s+Last sync:/i)?.[1]?.trim() || null;
      const lastSync = body.match(/Last sync:\s*(.+?)\s+Downloaded data/i)?.[1]?.trim() || null;
      const tables = body.match(/(\d+)\s+tables available/i)?.[1] || null;
      const files = body.match(/(\d+)\s+files available/i)?.[1] || null;
      return {
        ok: true,
        syncStatus,
        lastSync,
        downloaded: {
          tables: tables == null ? null : Number(tables),
          files: files == null ? null : Number(files),
        },
        commands: [
          {
            label: 'Check for updates',
            renderedLabel: check.label,
            enabled: check.element.getAttribute('aria-disabled') !== 'true',
          },
          {
            label: 'Close',
            renderedLabel: close.label,
            enabled: close.element.getAttribute('aria-disabled') !== 'true',
          },
        ],
      };
    });
  }

  async checkForUpdates({ waitForReady = true, timeoutMs = 10 * 60 * 1_000 } = {}) {
    const opened = await this.open();
    if (!opened.ok) return opened;
    const target = await buttonCentre(this.page, 'check-for-updates');
    const clicked = target
      ? await tap(this, target).then(() => ({ ok: true, route: 'touch', target }))
      : await clickVisibleButton(this.page, 'check-for-updates');
    if (!clicked.ok) return actionFailure('check-for-updates-unavailable', { opened, clicked });
    await this.page.waitForTimeout(500);
    const triggered = actionSuccess({
      command: 'Check for updates',
      clicked,
      before: opened.inventory,
      status: await this.statusHandler?.read?.().catch(() => null),
    });
    if (!waitForReady || !this.statusHandler) return triggered;
    const ready = await this.statusHandler.waitForReady({ timeoutMs });
    return ready.ok
      ? actionSuccess({ ...triggered, ready })
      : actionFailure(ready.reason, { ...triggered, ready });
  }

  async close({ timeoutMs = 5_000 } = {}) {
    const target = await buttonCentre(this.page, 'close');
    if (!target) {
      const inventory = await this.inventory();
      if (!inventory.ok) return actionSuccess({ alreadyClosed: true });
    }
    let clicked = target
      ? await tap(this, target).then(() => ({ ok: true, route: 'touch', target }))
      : await clickVisibleButton(this.page, 'close');
    if (!clicked.ok) return actionFailure('offline-status-close-unavailable', { clicked });
    const started = Date.now();
    let inventory = null;
    while (Date.now() - started < timeoutMs) {
      inventory = await this.inventory();
      if (!inventory.ok) return actionSuccess({ target, clicked });
      await this.page.waitForTimeout(250);
    }
    if (clicked.route === 'touch') {
      clicked = await clickVisibleButton(this.page, 'close');
      if (clicked.ok) {
        await this.page.waitForTimeout(500);
        inventory = await this.inventory();
        if (!inventory.ok) return actionSuccess({ target, clicked });
      }
    }
    return actionFailure('offline-status-drawer-still-open', { target, clicked, inventory });
  }
}

async function openOfflineStatusViaOverflow(handler, timeoutMs = 5_000) {
  const alreadyOpen = await chromeCommandCentre(handler.page, 'offline-status-command');
  if (alreadyOpen) {
    await tap(handler, alreadyOpen);
    return actionSuccess({
      route: 'overflow-menu-already-open',
      target: alreadyOpen,
    });
  }

  const overflow = await chromeCommandCentre(handler.page, 'overflow-button');
  if (!overflow) return actionFailure('overflow-button-unavailable');
  await tap(handler, overflow);

  const started = Date.now();
  let status = null;
  while (Date.now() - started < timeoutMs) {
    status = await chromeCommandCentre(handler.page, 'offline-status-command');
    if (status) {
      await tap(handler, status);
      return actionSuccess({
        route: 'overflow-menu',
        overflow,
        target: status,
      });
    }
    await handler.page.waitForTimeout(250);
  }
  return actionFailure('offline-status-command-unavailable', { overflow });
}

async function describeHeaderButtons(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-id="offlineButton"],[data-id="OverflowButton"]')]
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        dataId: element.getAttribute('data-id'),
        aria: element.getAttribute('aria-label'),
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        hitSelf: Boolean(hit && (hit === element || element.contains(hit))),
        hit: hit ? `${hit.tagName}.${String(hit.className).slice(0, 60)}` : null,
        hitText: hit ? String(hit.textContent || '').slice(0, 80) : null,
      };
    }));
}

async function chromeCommandCentre(page, command) {
  return page.evaluate((kind) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      if (!(rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) {
        return false;
      }
      const hit = document.elementFromPoint(x, y);
      return hit === element || element.contains(hit);
    };
    const label = (element) => String(
      element.getAttribute('aria-label') || element.textContent || '',
    ).replace(/\s+/g, ' ').trim();
    const candidates = [...document.querySelectorAll(
      '[role="menuitem"],[role="button"],button,[aria-label]',
    )].filter(visible);
    const button = kind === 'offline-status-button'
      ? candidates.find((element) => element.getAttribute('data-id') === 'offlineButton')
      : kind === 'overflow-button'
        ? candidates.find((element) =>
          element.getAttribute('data-id') === 'OverflowButton'
          || /^(more commands|more options)$/i.test(label(element))
        )
        : candidates.find((element) =>
          /^(device status|offline status|sync status)$/i.test(label(element))
        );
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return {
      aria: button.getAttribute('aria-label') || label(button),
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
    };
  }, command);
}

async function buttonCentre(page, command) {
  return page.evaluate((kind) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      if (!(rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) {
        return false;
      }
      const hit = document.elementFromPoint(x, y);
      return hit === element || element.contains(hit);
    };
    const matches = (element) => {
      const label = String(
        element.getAttribute('aria-label') || element.textContent || '',
      ).replace(/\s+/g, ' ').trim();
      return kind === 'check-for-updates'
        ? /check for updates|rechercher.*mises?.*jour|vérifier.*mises?.*jour/i.test(label)
        : /^(close|fermer)$/i.test(label);
    };
    const button = [...document.querySelectorAll('[role="button"],button,[aria-label]')]
      .find((element) => visible(element) && matches(element));
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return {
      aria: button.getAttribute('aria-label'),
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
    };
  }, command);
}

async function tap(handler, target) {
  if (handler.controls?.tapCoordinates) {
    await handler.controls.tapCoordinates(target.x, target.y);
  } else {
    await handler.page.mouse.click(target.x, target.y);
  }
  await handler.page.waitForTimeout(500);
}

async function clickVisibleButton(page, command) {
  const clicked = await page.evaluate((kind) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const matches = (element) => {
      const label = String(
        element.getAttribute('aria-label') || element.textContent || '',
      ).replace(/\s+/g, ' ').trim();
      return kind === 'check-for-updates'
        ? /check for updates|rechercher.*mises?.*jour|vérifier.*mises?.*jour/i.test(label)
        : /^(close|fermer)$/i.test(label);
    };
    const button = [...document.querySelectorAll('[role="button"],button,[aria-label]')]
      .find((element) => visible(element) && matches(element));
    if (!button) return false;
    button.click();
    return true;
  }, command).catch(() => false);
  return clicked
    ? { ok: true, route: 'dom-click', command }
    : { ok: false, reason: 'visible-button-unavailable', command };
}
