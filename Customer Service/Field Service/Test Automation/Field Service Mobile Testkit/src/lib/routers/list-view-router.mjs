import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createListHandlerRegistry } from '../handlers/list/registry.mjs';
import {
  normalizeRenderer,
  readListSurface,
  switchListRenderer,
} from '../handlers/list/list-surface.mjs';

export class ListViewRouter {
  constructor({
    page,
    device,
    presentation,
    sitemap,
    handlerRegistry,
    customerAdapters = [],
    surfaceReader = readListSurface,
    rendererSwitcher = switchListRenderer,
  }) {
    this.page = page;
    this.device = device;
    this.presentation = presentation || {};
    this.sitemap = sitemap;
    this.handlerRegistry = handlerRegistry || createListHandlerRegistry(customerAdapters);
    this.surfaceReader = surfaceReader;
    this.rendererSwitcher = rendererSwitcher;
  }

  bindPage(page) {
    this.page = page;
    this.sitemap?.bindPage?.(page);
    return this;
  }

  async route({
    table = null,
    requestedRenderer = null,
    scope = null,
    source = 'runtime',
    timeoutMs = 30_000,
  } = {}) {
    const logicalName = normalizeTable(table);
    const started = Date.now();
    let surface = null;
    let previousValidRoute = null;
    do {
      surface = await this.surfaceReader(this.page, {
        table: logicalName,
        requestedRenderer,
        scope,
      }).catch((error) => ({
        ok: false,
        reason: 'list-surface-read-failed',
        error: String(error?.message || error),
      }));
      if (surface?.ok && (!this.page?.waitForTimeout || previousValidRoute === surface.route)) break;
      previousValidRoute = surface?.ok ? surface.route : null;
      if (Date.now() - started >= timeoutMs) break;
      await this.page?.waitForTimeout?.(surface?.ok ? 300 : 500);
    } while (true);
    if (!surface?.ok) {
      return routerFailure(surface?.reason || 'list-surface-unavailable', {
        table: logicalName,
        route: surface?.route || null,
        family: surface?.family || null,
        source,
        evidence: {
          surface,
          elapsedMs: Date.now() - started,
        },
      });
    }

    const descriptor = {
      route: surface.route,
      family: surface.family,
      mode: surface.mode,
      table: logicalName,
      requestedRenderer: normalizeRenderer(requestedRenderer),
      scope,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
      formFactor: this.presentation.formFactor ?? null,
      orientation: this.presentation.orientation ?? null,
      inputMode: this.presentation.inputMode ?? null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      page: this.page,
      table: logicalName,
      router: this,
      device: this.device,
      presentation: this.presentation,
      surface,
      scope,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        table: logicalName,
        route: surface.route,
        family: surface.family,
        source,
        evidence: { surface, resolution: resolved },
      });
    }
    return routerSuccess({
      table: logicalName,
      route: surface.route,
      family: surface.family,
      mode: surface.mode,
      source,
      evidence: {
        surface,
        scope,
        elapsedMs: Date.now() - started,
        presentation: this.presentation,
        registration: resolved.registration,
      },
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }

  async openSitemapTable(table, options = {}) {
    if (!this.sitemap?.openTable) {
      return routerFailure('sitemap-dispatcher-unavailable', {
        table: normalizeTable(table),
        source: 'sitemap',
      });
    }
    const opened = await this.sitemap.openTable(table, options);
    if (!opened.ok) {
      return routerFailure(opened.reason, {
        table: normalizeTable(table),
        source: 'sitemap',
        evidence: { opened },
      });
    }
    const routed = await this.route({ table, source: 'sitemap' });
    return routed.ok
      ? {
        ...routed,
        evidence: { ...routed.evidence, sitemap: opened },
      }
      : routed;
  }

  async switchRenderer(renderer, {
    table = null,
    timeoutMs = 30_000,
  } = {}) {
    const logicalName = normalizeTable(table);
    const switched = await this.rendererSwitcher(this.page, renderer, {
      table: logicalName,
      timeoutMs,
    });
    if (!switched.ok) {
      return routerFailure(switched.reason, {
        table: logicalName,
        requestedRenderer: normalizeRenderer(renderer),
        source: 'show-as',
        evidence: { switched },
      });
    }
    const routed = await this.route({
      table: logicalName,
      requestedRenderer: renderer,
      source: 'show-as',
    });
    return routed.ok
      ? {
        ...routed,
        evidence: { ...routed.evidence, switch: switched },
      }
      : routed;
  }

  async returnToList({
    table = null,
    requestedRenderer = null,
    maxBacks = 3,
  } = {}) {
    const logicalName = normalizeTable(table);
    for (let backs = 0; backs <= maxBacks; backs++) {
      const routed = await this.route({
        table: logicalName,
        requestedRenderer,
        source: 'return',
        timeoutMs: backs === 0 ? 1_000 : 10_000,
      });
      if (routed.ok) {
        await this.page.waitForTimeout(750);
        const stable = await this.route({
          table: logicalName,
          requestedRenderer,
          source: 'return-stability',
          timeoutMs: 5_000,
        });
        if (stable.ok && stable.route === routed.route) {
          return { ...stable, backs, firstRoute: routed.route };
        }
      }
      if (backs === maxBacks) break;
      const clicked = await clickVisibleBack(this.page);
      if (!clicked.ok) {
        return routerFailure(clicked.reason, {
          table: logicalName,
          requestedRenderer: normalizeRenderer(requestedRenderer),
          source: 'return',
          evidence: { clicked, lastRoute: routed },
        });
      }
      await this.page.waitForTimeout(750);
    }
    return routerFailure('list-return-timeout', {
      table: logicalName,
      requestedRenderer: normalizeRenderer(requestedRenderer),
      source: 'return',
    });
  }
}

function normalizeTable(value) {
  return value == null ? null : String(value).trim().toLowerCase();
}

async function clickVisibleBack(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const buttons = [...document.querySelectorAll('[role="button"][aria-label="Back"],[aria-label="Back"]')]
      .filter(visible);
    const button = buttons[0];
    if (!button) return { ok: false, reason: 'back-button-unavailable' };
    const rect = button.getBoundingClientRect();
    button.click();
    return {
      ok: true,
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  });
}
