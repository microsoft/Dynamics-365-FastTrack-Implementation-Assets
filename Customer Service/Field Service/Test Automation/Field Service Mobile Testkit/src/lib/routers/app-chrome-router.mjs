import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createChromeHandlerRegistry } from '../handlers/chrome/registry.mjs';
import { readAppChrome } from '../handlers/chrome/chrome-surface.mjs';

const ROUTES = {
  header: 'app-header',
  sitemap: 'app-sitemap',
  search: 'global-categorized-search',
  create: 'app-quick-create',
  navigation: 'app-navigation-drawer',
};

export class AppChromeRouter {
  constructor({
    page,
    controls,
    device,
    presentation,
    sitemap,
    reacquire,
    handlerRegistry,
    customerAdapters = [],
    chromeReader = readAppChrome,
  }) {
    this.page = page;
    this.controls = controls;
    this.device = device;
    this.presentation = presentation || {};
    this.sitemap = sitemap;
    this.reacquire = reacquire;
    this.handlerRegistry = handlerRegistry || createChromeHandlerRegistry(customerAdapters);
    this.chromeReader = chromeReader;
  }

  bindPage(page, { controls = this.controls, presentation = this.presentation } = {}) {
    this.page = page;
    this.controls = controls;
    this.presentation = presentation || {};
    this.sitemap?.bindPage?.(page);
    return this;
  }

  async route({ surface = 'header', source = 'runtime', timeoutMs = 10_000 } = {}) {
    const normalized = String(surface || '').trim().toLowerCase();
    const route = ROUTES[normalized];
    if (!route) {
      return routerFailure('unsupported-chrome-surface', {
        source,
        evidence: { surface, supported: Object.keys(ROUTES) },
      });
    }
    const started = Date.now();
    let chrome = null;
    do {
      chrome = await this.chromeReader(this.page).catch((error) => ({
        ok: false,
        reason: 'app-chrome-read-failed',
        error: String(error?.message || error),
      }));
      if (chrome.ok || !this.page?.waitForTimeout || Date.now() - started >= timeoutMs) break;
      await this.page.waitForTimeout(250);
    } while (true);
    if (!chrome.ok) {
      return routerFailure(chrome.reason, {
        route,
        source,
        evidence: { chrome, elapsedMs: Date.now() - started },
      });
    }
    const descriptor = {
      route,
      surface: normalized,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
      formFactor: this.presentation.formFactor ?? null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      page: this.page,
      controls: this.controls,
      router: this,
      device: this.device,
      presentation: this.presentation,
      sitemap: this.sitemap,
      reacquire: this.reacquire,
      chrome,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        route,
        source,
        evidence: { chrome, resolution: resolved },
      });
    }
    return routerSuccess({
      route,
      family: 'model-driven-app-chrome',
      source,
      surface: normalized,
      evidence: {
        chrome,
        presentation: this.presentation,
        registration: resolved.registration,
      },
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }
}
