import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createCommandHandlerRegistry } from '../handlers/commands/registry.mjs';
import { readCommandSurface } from '../handlers/commands/command-surface.mjs';

export class CommandBarRouter {
  constructor({
    page,
    controls,
    device,
    presentation,
    handlerRegistry,
    customerAdapters = [],
    surfaceReader = readCommandSurface,
  }) {
    this.page = page;
    this.controls = controls;
    this.device = device;
    this.presentation = presentation || {};
    this.handlerRegistry = handlerRegistry || createCommandHandlerRegistry(customerAdapters);
    this.surfaceReader = surfaceReader;
  }

  bindPage(page, { controls = this.controls, presentation = this.presentation } = {}) {
    this.page = page;
    this.controls = controls;
    this.presentation = presentation || {};
    return this;
  }

  async route({ context = null, source = 'runtime', timeoutMs = 30_000 } = {}) {
    const requestedContext = normalizeContext(context);
    const started = Date.now();
    let surface = null;
    do {
      surface = await this.surfaceReader(this.page, {
        requestedContext,
      }).catch((error) => ({
        ok: false,
        reason: 'command-surface-read-failed',
        error: String(error?.message || error),
      }));
      if (surface?.ok || Date.now() - started >= timeoutMs) break;
      await this.page?.waitForTimeout?.(400);
    } while (true);
    if (!surface?.ok) {
      return routerFailure(surface?.reason || 'command-surface-unavailable', {
        source,
        evidence: { surface, elapsedMs: Date.now() - started },
      });
    }

    const descriptor = {
      route: surface.route,
      family: surface.family,
      context: requestedContext,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
      formFactor: this.presentation.formFactor ?? null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      page: this.page,
      controls: this.controls,
      router: this,
      device: this.device,
      presentation: this.presentation,
      surface,
      elapsedMs: Date.now() - started,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        route: surface.route,
        family: surface.family,
        source,
        evidence: { surface, resolution: resolved },
      });
    }
    return routerSuccess({
      route: surface.route,
      family: surface.family,
      source,
      evidence: {
        surface,
        presentation: this.presentation,
        registration: resolved.registration,
      },
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }
}

function normalizeContext(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return ['list', 'form', 'selected'].includes(normalized) ? normalized : null;
}
