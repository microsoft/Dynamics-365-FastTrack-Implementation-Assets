export class DatasetControlHandler {
  constructor({
    page,
    root,
    control,
    route = 'customsubgrid-helper',
    device = null,
    presentation = {},
  }) {
    this.page = page;
    this.root = root;
    this.control = control;
    this.route = route;
    this.device = device;
    this.presentation = presentation;
    this.controlName = control?.controlName || control?.name || null;
  }
}

export function defineDatasetControlAdapter(definition) {
  if (!definition || typeof definition !== 'object') {
    throw new Error('Dataset control adapter must be an object');
  }
  if (!String(definition.id || '').trim()) {
    throw new Error('Dataset control adapter requires id');
  }
  if (!definition.match || typeof definition.match !== 'object') {
    throw new Error(`Dataset control adapter "${definition.id}" requires match`);
  }
  if (typeof definition.createHandler !== 'function') {
    throw new Error(`Dataset control adapter "${definition.id}" requires createHandler`);
  }

  const match = { ...definition.match };
  if (!match.implementation && !(match.namespace && match.constructor)) {
    throw new Error(
      `Dataset control adapter "${definition.id}" must match implementation or namespace and constructor`
    );
  }

  return Object.freeze({
    priority: 100,
    source: 'customer',
    ...definition,
    surface: 'dataset',
    id: String(definition.id).trim(),
    match: Object.freeze(match),
  });
}

export function createDatasetControlRoot(page, controlName) {
  if (typeof page?.locator !== 'function') {
    throw new Error('Dataset control adapter requires a Playwright page');
  }
  const escaped = escapeAttributeValue(controlName);
  return page.locator([
    `[data-id="dataSetRoot_${escaped}"]`,
    `[data-id="${escaped}-powerapps_onegrid_control_container"]`,
    `[data-lp-id*="|${escaped}|"]`,
    `[data-id="${escaped}"]`,
  ].join(', ')).first();
}

function escapeAttributeValue(value) {
  return String(value || '')
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"');
}
