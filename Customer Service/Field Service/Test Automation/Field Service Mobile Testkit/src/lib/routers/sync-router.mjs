import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createSyncHandlerRegistry } from '../handlers/sync/registry.mjs';
import { readSyncStatus } from '../handlers/sync/sync-status.mjs';

const ROUTES = {
  status: 'sync-status',
  offline: 'offline-status-drawer',
  'offline-status': 'offline-status-drawer',
};

export class SyncRouter {
  constructor({
    page,
    device,
    controls,
    presentation,
    handlerRegistry,
    customerAdapters = [],
    statusReader = readSyncStatus,
  }) {
    this.page = page;
    this.device = device;
    this.controls = controls;
    this.presentation = presentation || {};
    this.handlerRegistry = handlerRegistry || createSyncHandlerRegistry(customerAdapters);
    this.statusReader = statusReader;
  }

  bindPage(page, { controls = this.controls, presentation = this.presentation } = {}) {
    this.page = page;
    this.controls = controls;
    this.presentation = presentation || {};
    return this;
  }

  async route({ surface = 'status', source = 'runtime' } = {}) {
    const normalized = String(surface || '').trim().toLowerCase();
    const route = ROUTES[normalized];
    if (!route) {
      return routerFailure('unsupported-sync-surface', {
        source,
        evidence: { surface, supported: Object.keys(ROUTES) },
      });
    }

    const status = await this.statusReader({
      page: this.page,
      device: this.device,
    }).catch((error) => ({
      ready: false,
      error: true,
      readError: String(error?.message || error),
    }));
    const descriptor = {
      route,
      surface: normalized,
      connectivityStatus: status.connectivityStatus,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      page: this.page,
      device: this.device,
      controls: this.controls,
      router: this,
      presentation: this.presentation,
      status,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        route,
        source,
        evidence: { status, resolution: resolved },
      });
    }
    return routerSuccess({
      route,
      family: 'field-service-mobile-sync',
      source,
      surface: normalized,
      evidence: {
        status,
        registration: resolved.registration,
      },
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }

  async read() {
    const routed = await this.route({ surface: 'status' });
    if (!routed.ok) return routed;
    return routed.handler.read();
  }

  async waitForConnectivity(expected, {
    timeoutMs = 120_000,
    intervalMs = 500,
  } = {}) {
    const target = String(expected || '').trim().toLowerCase();
    const started = Date.now();
    let state = null;
    while (Date.now() - started < timeoutMs) {
      state = await this.read();
      if (!state?.error && String(state?.connectivityStatus || '').toLowerCase() === target) {
        return {
          ok: true,
          expected: target,
          state,
          elapsedMs: Date.now() - started,
        };
      }
      await this.page.waitForTimeout(intervalMs);
    }
    return {
      ok: false,
      reason: 'connectivity-wait-timeout',
      expected: target,
      state,
      elapsedMs: Date.now() - started,
    };
  }

  async waitForReady(options = {}) {
    const routed = await this.route({ surface: 'status' });
    if (!routed.ok) return routed;
    return routed.handler.waitForReady(options);
  }
}
