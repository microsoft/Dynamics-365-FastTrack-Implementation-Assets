import { readMobileControlCatalog } from './mobile-control-catalog.mjs';

export class AppMetadataCatalog {
  constructor({ page, loader = readMobileControlCatalog, options = {}, onLoaded } = {}) {
    this.page = page;
    this.loader = loader;
    this.options = { entities: [], ...options };
    this.onLoaded = onLoaded;
    this.manifest = null;
    this.loading = null;
  }

  bindPage(page) {
    this.page = page;
    return this;
  }

  async load(options = {}) {
    if (this.manifest && !options.refresh) return this.manifest;
    if (this.loading && !options.refresh) return this.loading;
    if (!this.page) throw new Error('AppMetadataCatalog requires a connected Playwright page');
    this.loading = this.loader(this.page, { ...this.options, ...options })
      .then(async (raw) => {
        this.manifest = normalizeManifest(raw);
        if (this.onLoaded) await this.onLoaded(this.manifest);
        return this.manifest;
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  async table(logicalName) {
    await this.load();
    const table = this.getTable(logicalName);
    if (!table) throw new Error(`Table "${logicalName}" is not present in the connected app metadata catalog`);
    return table;
  }

  getTable(logicalName) {
    return this.manifest?.tables?.[normalizeLogicalName(logicalName)] || null;
  }

  getField(tableLogicalName, fieldLogicalName, options = {}) {
    const table = this.getTable(tableLogicalName);
    if (!table) return null;
    const logicalName = normalizeLogicalName(fieldLogicalName);
    const attribute = table.attributes[logicalName] || null;
    const controls = table.controls.filter((control) =>
      control.field === logicalName &&
      (!options.formId || control.formId === normalizeId(options.formId)));
    if (!attribute && !controls.length) return null;
    return { logicalName, attribute, controls };
  }

  getDatasetControls(tableLogicalName, options = {}) {
    const table = this.getTable(tableLogicalName);
    if (!table) return [];
    const formId = options.formId ? normalizeId(options.formId) : null;
    return table.controls.filter((control) =>
      (!formId || control.formId === formId) &&
      (
        control.route === 'customsubgrid-helper' ||
        control.routeDetails?.category === 'customsubgrid'
      )
    );
  }

  getDatasetControl(tableLogicalName, controlName, options = {}) {
    const expected = normalizeControlName(controlName);
    return this.getDatasetControls(tableLogicalName, options).find((control) =>
      normalizeControlName(control.controlName) === expected
    ) || null;
  }

  findDatasetControls(controlName, options = {}) {
    const expected = normalizeControlName(controlName);
    const expectedTable = options.table ? normalizeLogicalName(options.table) : null;
    return Object.values(this.manifest?.tables || {}).flatMap((table) => {
      if (expectedTable && table.logicalName !== expectedTable) return [];
      return table.controls.filter((control) =>
        normalizeControlName(control.controlName) === expected &&
        (
          control.route === 'customsubgrid-helper' ||
          control.routeDetails?.category === 'customsubgrid'
        )
      );
    });
  }
}

export function normalizeManifest(raw) {
  const tables = {};
  for (const entityResult of raw?.entityResults || []) {
    const logicalName = normalizeLogicalName(entityResult.entity);
    if (!logicalName) continue;
    tables[logicalName] = {
      logicalName,
      metadata: entityResult.metadata || null,
      attributes: normalizeAttributes(entityResult.metadata?.attributes),
      forms: (entityResult.forms || []).map((form) => ({
        ...form,
        id: normalizeId(form.id),
      })),
      views: (entityResult.views || []).map((view) => ({
        ...view,
        id: normalizeId(view.id),
      })),
      controls: (raw.controls || [])
        .filter((control) => normalizeLogicalName(control.entity) === logicalName)
        .map((control) => ({
          ...control,
          entity: logicalName,
          field: normalizeLogicalName(control.field),
          formId: normalizeId(control.formId),
        })),
    };
  }
  return {
    ok: Boolean(raw?.ok),
    generatedAt: new Date().toISOString(),
    app: raw?.app || null,
    runtime: raw?.runtime || null,
    sitemap: raw?.sitemap || null,
    components: raw?.components || null,
    componentIds: raw?.componentIds || null,
    forms: raw?.forms || [],
    views: raw?.views || [],
    charts: raw?.charts || [],
    workflows: raw?.workflows || [],
    tracker: raw?.tracker || null,
    tables,
    tableNames: Object.keys(tables).sort(),
    source: raw,
  };
}

function normalizeAttributes(attributes = {}) {
  return Object.fromEntries(Object.entries(attributes).map(([name, value]) => [
    normalizeLogicalName(name),
    { ...value, logicalName: normalizeLogicalName(value?.logicalName || name) },
  ]));
}

export function normalizeLogicalName(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeId(value) {
  return value == null ? null : String(value).replace(/[{}]/g, '').toLowerCase();
}

function normalizeControlName(value) {
  return String(value || '').trim().toLowerCase();
}
