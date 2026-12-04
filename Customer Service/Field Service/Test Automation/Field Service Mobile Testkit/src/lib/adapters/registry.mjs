// Customer-provided PCF/control adapter loading.

import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * @typedef {import('@playwright/test').Page} Page
 * @typedef {{ page: Page, control: object, catalog?: object, testInfo?: object }} ControlAdapterContext
 * @typedef {{
 *   id: string,
 *   name?: string,
 *   match: string | RegExp | ((control: object) => boolean) | {
 *     implementation?: string | RegExp,
 *     namespace?: string | RegExp,
 *     constructor?: string | RegExp,
 *     route?: string | RegExp
 *   },
 *   supportStatus?: 'supported' | 'adapter-required' | 'planned' | 'unknown',
 *   helper?: string,
 *   createHandler?: (ctx: object, descriptor?: object) => object,
 *   exercise?: (ctx: ControlAdapterContext) => Promise<object>,
 *   assert?: (ctx: ControlAdapterContext) => Promise<object>
 * }} CustomControlAdapter
 */

const DEFAULT_ADAPTER_PATH = 'config/control-adapters.local.mjs';

/**
 * Load customer adapters from `FSM_CONTROL_ADAPTERS` or
 * `config/control-adapters.local.mjs`.
 *
 * The module can export either:
 * - `controlAdapters`
 * - `default`
 *
 * @param {{ adapterPath?: string }} [options]
 * @returns {Promise<{ok:boolean, path?:string, adapters:CustomControlAdapter[], error?:string}>}
 */
export async function loadCustomerControlAdapters(options = {}) {
  const path = options.adapterPath || process.env.FSM_CONTROL_ADAPTERS || DEFAULT_ADAPTER_PATH;
  const moduleUrl = adapterModuleUrl(path);
  if (!existsSync(fileURLToPath(moduleUrl))) {
    return { ok: true, path, adapters: [] };
  }
  try {
    const mod = await import(moduleUrl);
    const adapters = mod.controlAdapters || mod.default || [];
    return { ok: true, path, adapters: normalizeAdapters(adapters) };
  } catch (e) {
    return { ok: false, path, adapters: [], error: String(e?.message || e) };
  }
}

function adapterModuleUrl(adapterPath) {
  if (/^file:/i.test(adapterPath)) return adapterPath;
  return pathToFileURL(path.resolve(process.cwd(), adapterPath)).href;
}

export function normalizeAdapters(adapters) {
  return (Array.isArray(adapters) ? adapters : [adapters])
    .filter(Boolean)
    .map((adapter, index) => ({
      ...adapter,
      id: adapter.id || adapter.name || `custom-control-adapter-${index + 1}`,
      supportStatus: adapter.supportStatus || 'supported',
    }));
}

export function findControlAdapter(control, adapters = []) {
  return adapters.find((adapter) => adapterMatches(control, adapter)) || null;
}

export function adapterMatches(control, adapter) {
  const match = adapter?.match;
  if (!match) return false;
  if (typeof match === 'function') return Boolean(match(control));
  if (typeof match === 'string' || match instanceof RegExp) {
    return testMatch(match, control.configuredImplementation) ||
      testMatch(match, control.inferredClientApiType) ||
      testMatch(match, control.route);
  }
  return Object.entries(match).every(([key, expected]) => {
    if (key === 'namespace') return testMatch(expected, control.routeDetails?.custom?.namespace);
    if (key === 'constructor') return testMatch(expected, control.routeDetails?.custom?.constructor);
    if (key === 'implementation') return testMatch(expected, control.configuredImplementation);
    if (key === 'route') return testMatch(expected, control.route);
    return testMatch(expected, control[key]);
  });
}

function testMatch(expected, actual) {
  if (expected == null) return true;
  const text = String(actual || '');
  if (expected instanceof RegExp) return expected.test(text);
  return text.toLowerCase() === String(expected).toLowerCase();
}
