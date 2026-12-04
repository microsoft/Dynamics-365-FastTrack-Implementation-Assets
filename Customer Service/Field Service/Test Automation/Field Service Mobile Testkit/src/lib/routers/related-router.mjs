import { routerFailure, routerSuccess } from '../core/result.mjs';
import {
  openRelatedChoice,
  openRelatedMenu,
  readRelatedSurface,
  selectRelatedChoice,
} from '../handlers/related/related-surface.mjs';

export class RelatedRouter {
  constructor({
    page,
    listRouter,
    chromeRouter,
    surfaceReader = readRelatedSurface,
    menuOpener = openRelatedMenu,
    choiceOpener = openRelatedChoice,
  }) {
    if (!page) throw new Error('RelatedRouter requires page.');
    this.page = page;
    this.listRouter = listRouter;
    this.chromeRouter = chromeRouter;
    this.surfaceReader = surfaceReader;
    this.menuOpener = menuOpener;
    this.choiceOpener = choiceOpener;
  }

  bindPage(page, {
    listRouter = this.listRouter,
    chromeRouter = this.chromeRouter,
  } = {}) {
    this.page = page;
    this.listRouter = listRouter;
    this.chromeRouter = chromeRouter;
    return this;
  }

  async inventory() {
    const before = await this.surfaceReader(this.page);
    if (!before.ok) {
      return { ...before, ok: false, reason: 'related-form-unavailable' };
    }
    if (!before.relatedTab) {
      return { ...before, ok: false, reason: 'related-tab-unavailable' };
    }
    const opened = await this.menuOpener(this.page);
    if (!opened.ok) return { ...before, ok: false, reason: opened.reason, opened };
    const after = await this.surfaceReader(this.page);
    return {
      ...after,
      ok: true,
      parentTab: before.selectedTab,
      opened,
    };
  }

  async open(target, { table = null, source = 'related' } = {}) {
    if (!this.listRouter) {
      return routerFailure('list-view-router-unavailable', { source });
    }
    const inventory = await this.inventory();
    if (!inventory.ok) {
      return routerFailure(inventory.reason, {
        source,
        evidence: { inventory },
      });
    }
    const selected = selectRelatedChoice(inventory, target);
    if (!selected.ok) {
      return routerFailure(selected.reason, {
        source,
        evidence: {
          target,
          parent: inventory.form,
          available: selected.available,
          matches: selected.matches,
        },
      });
    }
    const opened = await this.choiceOpener(this.page, selected.choice);
    if (!opened.ok) {
      return routerFailure(opened.reason, {
        source,
        evidence: {
          parent: inventory.form,
          choice: selected.choice,
          opened,
        },
      });
    }
    const list = await this.listRouter.route({
      table,
      source,
      scope: opened.scope,
    });
    if (!list.ok) {
      return {
        ...list,
        evidence: {
          ...list.evidence,
          related: {
            parent: inventory.form,
            parentTab: inventory.parentTab,
            choice: selected.choice,
            opened,
          },
        },
      };
    }
    const handler = createRelatedListHandler(list.handler, {
      router: this,
      parent: inventory.form,
      parentTab: inventory.parentTab,
      choice: selected.choice,
    });
    return routerSuccess({
      route: list.route,
      family: list.family,
      source,
      table: list.table,
      choice: selected.choice,
      evidence: {
        ...list.evidence,
        related: {
          parent: inventory.form,
          parentTab: inventory.parentTab,
          choice: selected.choice,
          opened,
        },
      },
      registration: list.registration,
      handler,
    });
  }

  route(options = {}) {
    const { target, ...rest } = options;
    return this.open(target, rest);
  }

  async returnToParent({ parent, parentTab, maxBacks = 3 } = {}) {
    const expected = normalizeParent(parent);
    if (!expected.entity || !expected.id) {
      return { ok: false, reason: 'related-parent-identity-required', parent };
    }
    for (let backs = 0; backs <= maxBacks; backs++) {
      const surface = await this.surfaceReader(this.page).catch(() => null);
      if (
        surface?.ok &&
        normalize(surface.form?.entity) === expected.entity &&
        normalizeId(surface.form?.id) === expected.id
      ) {
        const restored = await restoreTab(this.page, parentTab);
        if (!restored.ok) return restored;
        return {
          ok: true,
          backs,
          form: surface.form,
          tab: restored.tab,
        };
      }
      if (backs === maxBacks) break;
      const back = this.chromeRouter?.back
        ? await this.chromeRouter.back()
        : await clickVisibleBack(this.page);
      if (!back?.ok) {
        return { ok: false, reason: back?.reason || 'related-parent-back-unavailable', backs };
      }
      await this.page.waitForTimeout?.(500);
    }
    return { ok: false, reason: 'related-parent-return-timeout', maxBacks };
  }
}

function createRelatedListHandler(handler, context) {
  return new Proxy(handler, {
    get(target, property, receiver) {
      if (property === 'close') {
        return (options = {}) => context.router.returnToParent({
          parent: context.parent,
          parentTab: context.parentTab,
          ...options,
        });
      }
      if (property === 'related') {
        return {
          parent: context.parent,
          parentTab: context.parentTab,
          choice: context.choice,
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

async function restoreTab(page, tab) {
  if (!tab?.dataId) return { ok: true, tab: null };
  return page.evaluate(async (dataId) => {
    const element = document.querySelector(`[data-id="${CSS.escape(dataId)}"]`);
    if (!element) return { ok: false, reason: 'related-parent-tab-unavailable', dataId };
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    element.click();
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      if (element.getAttribute('aria-selected') === 'true') {
        return {
          ok: true,
          tab: {
            dataId,
            aria: element.getAttribute('aria-label') || null,
          },
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return {
      ok: false,
      reason: 'related-parent-tab-selection-timeout',
      dataId,
    };
  }, tab.dataId);
}

async function clickVisibleBack(page) {
  return page.evaluate(() => {
    const button = [...document.querySelectorAll('[aria-label="Back"]')].find((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    });
    if (!button) return { ok: false, reason: 'back-button-unavailable' };
    button.click();
    return { ok: true };
  });
}

function normalizeParent(parent) {
  return {
    entity: normalize(parent?.entity),
    id: normalizeId(parent?.id),
  };
}

function normalize(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeId(value) {
  return normalize(value).replace(/[{}]/g, '');
}
