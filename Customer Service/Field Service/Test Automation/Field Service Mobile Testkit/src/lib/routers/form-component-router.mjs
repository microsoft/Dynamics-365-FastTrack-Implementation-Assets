import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createFormComponentHandlerRegistry } from '../handlers/form-components/registry.mjs';
import {
  readFormComponentSurfaces,
  selectFormComponentSurface,
  surfaceSummary,
} from '../handlers/form-components/form-component-surface.mjs';

export class FormComponentRouter {
  constructor({
    page,
    device,
    presentation,
    formRouter,
    listRouter,
    chromeRouter,
    handlerRegistry,
    customerAdapters = [],
    surfaceReader = readFormComponentSurfaces,
    inventoryTimeoutMs = 15_000,
  }) {
    if (!page) throw new Error('FormComponentRouter requires page.');
    this.page = page;
    this.device = device;
    this.presentation = presentation || {};
    this.formRouter = formRouter;
    this.listRouter = listRouter;
    this.chromeRouter = chromeRouter;
    this.handlerRegistry = handlerRegistry || createFormComponentHandlerRegistry(customerAdapters);
    this.surfaceReader = surfaceReader;
    this.inventoryTimeoutMs = inventoryTimeoutMs;
  }

  bindPage(page, {
    presentation = this.presentation,
    formRouter = this.formRouter,
    listRouter = this.listRouter,
    chromeRouter = this.chromeRouter,
  } = {}) {
    this.page = page;
    this.presentation = presentation || {};
    this.formRouter = formRouter;
    this.listRouter = listRouter;
    this.chromeRouter = chromeRouter;
    return this;
  }

  async inventory({ timeoutMs = this.inventoryTimeoutMs, stableProbes = 2 } = {}) {
    const started = Date.now();
    let previousSignature = null;
    let consecutive = 0;
    let inventory = null;
    do {
      inventory = await this.surfaceReader(this.page);
      const routable = (inventory.surfaces || []).filter((surface) => surface.routable !== false);
      const signature = routable.map((surface) => `${surface.route}:${surface.name || surface.id}`).sort().join('|');
      if (inventory.hydrationPending) consecutive = 0;
      else if (signature && signature === previousSignature) consecutive++;
      else consecutive = signature ? 1 : 0;
      previousSignature = signature;
      if (consecutive >= stableProbes) {
        return {
          ...inventory,
          elapsedMs: Date.now() - started,
          stableProbes: consecutive,
        };
      }
      if (Date.now() - started >= timeoutMs) break;
      await wait(this.page, 500);
    } while (true);
    return {
      ...inventory,
      ok: false,
      reason: inventory?.surfaces?.length
        ? 'form-component-hydration-unstable'
        : 'form-component-unavailable',
      elapsedMs: Date.now() - started,
      stableProbes: consecutive,
    };
  }

  async route({ target = null, source = 'runtime' } = {}) {
    const inventory = await this.inventory().catch((error) => ({
      ok: false,
      reason: 'form-component-read-failed',
      error: String(error?.message || error),
      surfaces: [],
    }));
    if (!inventory.ok) {
      return routerFailure(inventory.reason || 'form-component-read-failed', {
        source,
        evidence: { inventory },
      });
    }
    const selected = selectFormComponentSurface(inventory, target || {});
    if (!selected.ok) {
      return routerFailure(selected.reason, {
        source,
        evidence: {
          target,
          form: inventory.form,
          available: selected.available,
          matches: selected.matches,
        },
      });
    }

    const surface = selected.surface;
    const descriptor = {
      route: surface.route,
      family: surface.family,
      name: surface.name,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
      formFactor: this.presentation.formFactor ?? null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      page: this.page,
      device: this.device,
      presentation: this.presentation,
      router: this,
      surface,
      inventory,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        route: surface.route,
        family: surface.family,
        source,
        evidence: {
          surface: surfaceSummary(surface),
          resolution: resolved,
        },
      });
    }
    return routerSuccess({
      route: surface.route,
      family: surface.family,
      source,
      name: surface.name,
      label: surface.label,
      evidence: {
        form: inventory.form,
        surface: surfaceSummary(surface),
        registration: resolved.registration,
      },
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }

  byId(id) {
    return createLazyComponent(this, id);
  }

  async returnToParent({ parent = null, maxBacks = 3 } = {}) {
    const expected = normalizeParent(parent);
    if (!expected.entity || !expected.id) {
      return {
        ok: false,
        reason: 'form-component-parent-identity-required',
        parent,
      };
    }
    for (let backs = 0; backs <= maxBacks; backs++) {
      const inventory = await this.surfaceReader(this.page).catch(() => null);
      if (
        inventory?.ok &&
        normalize(inventory.form?.entity) === expected.entity &&
        normalizeId(inventory.form?.id) === expected.id
      ) {
        return {
          ok: true,
          backs,
          form: inventory.form,
          surfaces: inventory.surfaces.map(surfaceSummary),
        };
      }
      if (backs === maxBacks) break;
      const back = this.chromeRouter?.back
        ? await this.chromeRouter.back()
        : await clickVisibleBack(this.page);
      if (!back?.ok) {
        return {
          ok: false,
          reason: back?.reason || 'form-component-parent-back-unavailable',
          backs,
        };
      }
      await this.page.waitForTimeout?.(750);
    }
    return { ok: false, reason: 'form-component-parent-return-timeout', maxBacks };
  }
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

function wait(page, timeoutMs) {
  return page?.waitForTimeout
    ? page.waitForTimeout(timeoutMs)
    : new Promise((resolve) => setTimeout(resolve, timeoutMs));
}

function createLazyComponent(router, id) {
  const componentId = String(id || '').trim();
  if (!componentId) throw new Error('Form component byId requires an ID.');
  return {
    id: componentId,
    fields: new Proxy(Object.create(null), {
      get(_target, property) {
        if (typeof property === 'symbol' || property === 'then') return undefined;
        return createLazyField(router, componentId, property);
      },
    }),
    field(logicalName) {
      return resolveField(router, componentId, logicalName);
    },
  };
}

function createLazyField(router, componentId, logicalName) {
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (typeof property === 'symbol') return undefined;
      if (property === 'then') {
        return (resolve, reject) => resolveField(router, componentId, logicalName).then(resolve, reject);
      }
      return async (...args) => {
        const handler = await resolveField(router, componentId, logicalName);
        const member = handler[property];
        if (typeof member !== 'function') {
          throw new Error(`Form-component field "${String(logicalName)}" does not support ${String(property)}().`);
        }
        return member.apply(handler, args);
      };
    },
  });
}

async function resolveField(router, componentId, logicalName) {
  const routed = await router.route({
    target: {
      route: 'form-component-control',
      name: componentId,
    },
  });
  if (!routed.ok) {
    throw new Error(`Form component "${componentId}" could not be routed: ${routed.reason}`);
  }
  const field = await routed.handler.field(String(logicalName));
  if (!field.ok) {
    throw new Error(`Field "${String(logicalName)}" could not be routed in form component "${componentId}": ${field.reason}`);
  }
  field.handler.routing = field;
  field.handler.formComponent = routed;
  return field.handler;
}
