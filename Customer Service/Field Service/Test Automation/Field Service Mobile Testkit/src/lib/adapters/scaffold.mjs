import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function parsePcfIdentity(value) {
  const text = String(value || '').trim().replace(/^custom(?:subgrid|control):/i, '');
  const separator = text.lastIndexOf('.');
  if (separator <= 0 || separator === text.length - 1) {
    throw new Error('PCF identity must use Namespace.Constructor');
  }
  return {
    implementation: text,
    namespace: text.slice(0, separator),
    constructor: text.slice(separator + 1),
  };
}

export function discoverPcfFromCatalog(catalog, options = {}) {
  const controls = catalogControls(catalog);
  const custom = controls.filter((control) => {
    const identity = controlIdentity(control);
    if (!identity) return false;
    if (options.implementation) {
      return identity.implementation.toLowerCase() ===
        parsePcfIdentity(options.implementation).implementation.toLowerCase();
    }
    if (options.table && String(control.entity || '').toLowerCase() !== options.table.toLowerCase()) {
      return false;
    }
    if (options.field && String(control.field || '').toLowerCase() !== options.field.toLowerCase()) {
      return false;
    }
    if (
      options.control &&
      String(control.controlName || control.name || '').toLowerCase() !== options.control.toLowerCase()
    ) {
      return false;
    }
    return true;
  });

  if (!custom.length) {
    throw new Error('No matching custom PCF was found in the catalog');
  }
  if (custom.length > 1) {
    const choices = custom.map((control) => {
      const identity = controlIdentity(control);
      return `${identity.implementation} (${control.entity || '?'}.${control.field || control.controlName || '?'})`;
    });
    throw new Error(
      `Multiple custom PCFs matched. Add --implementation, --table, --field, or --control:\n  ${choices.join('\n  ')}`
    );
  }

  const control = custom[0];
  const kind = controlKind(control);
  return {
    ...controlIdentity(control),
    kind,
    table: control.entity || options.table || null,
    field: control.field || options.field || null,
    controlName: control.controlName || control.name || options.control || null,
    attributeType: control.attributeType || null,
  };
}

export function scaffoldFieldPcf(options) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const discovered = options.catalog
    ? discoverPcfFromCatalog(options.catalog, options)
    : parsePcfIdentity(options.implementation);
  const identity = {
    ...discovered,
    kind: discovered.kind || (String(options.template || '').toLowerCase() === 'dataset' ? 'dataset' : 'field'),
    table: options.table || discovered.table || 'replace_table_logical_name',
    field: options.field || discovered.field || 'replace_field_logical_name',
    controlName: options.control || discovered.controlName || 'replace_dataset_control_name',
  };
  const template = resolveTemplate(options.template, identity);
  const slug = options.slug || kebabCase(identity.constructor);
  const className = `${pascalCase(identity.constructor)}Handler`;
  const adapterRelative = path.join('tests', 'adapters', `${slug}.adapter.mjs`);
  const specRelative = path.join('tests', 'custom-controls', `${slug}.spec.mjs`);
  const registrationRelative = path.join('config', 'control-adapters.local.mjs');
  const adapterPath = path.join(cwd, adapterRelative);
  const specPath = path.join(cwd, specRelative);
  const registrationPath = path.join(cwd, registrationRelative);

  assertWritable(adapterPath, options.force);
  assertWritable(specPath, options.force);
  const registrationPlan = planRegistration({
    registrationPath,
    adapterRelative,
    slug,
  });
  const writes = [
    {
      filePath: adapterPath,
      source: renderAdapter({ ...identity, className, template }),
    },
    {
      filePath: specPath,
      source: renderSpec({ ...identity, slug, template }),
    },
    {
      filePath: registrationPath,
      source: registrationPlan.source,
    },
  ].filter((write) => write.source != null);
  applyWrites(writes);
  const registration = registrationPlan;

  return {
    identity: { ...identity, template },
    files: [adapterRelative, specRelative, registrationRelative],
    registration: registration.status,
    registrationInstruction: registration.instruction || null,
  };
}

function controlIdentity(control) {
  const custom = control?.routeDetails?.custom;
  const implementation =
    control?.configuredImplementation ||
    (custom?.namespace && custom?.constructor
      ? `${custom.namespace}.${custom.constructor}`
      : null);
  if (!implementation || !custom?.namespace || !custom?.constructor) return null;
  return {
    implementation,
    namespace: custom.namespace,
    constructor: custom.constructor,
  };
}

function catalogControls(catalog) {
  if (Array.isArray(catalog?.controls)) return catalog.controls;
  if (Array.isArray(catalog?.source?.controls)) return catalog.source.controls;
  if (Array.isArray(catalog?.manifest?.controls)) return catalog.manifest.controls;
  return Object.values(catalog?.tables || {}).flatMap((table) => table?.controls || []);
}

function controlKind(control) {
  const route = String(control?.route || control?.routeDetails?.route || '');
  if (route.includes('customsubgrid') || !control?.field) {
    return 'dataset';
  }
  return 'field';
}

function resolveTemplate(requested, identity) {
  const template = String(requested || '').trim().toLowerCase();
  const type = String(identity.attributeType || '').trim().toLowerCase();
  if (template) {
    if (!['text', 'rating', 'dataset'].includes(template)) {
      throw new Error(`Unsupported PCF scaffold template "${requested}". Supported: text, rating, dataset`);
    }
    if (identity.kind === 'dataset' && template !== 'dataset') {
      throw new Error('Dataset PCFs require the dataset scaffold template');
    }
    if (identity.kind !== 'dataset' && template === 'dataset') {
      throw new Error('The dataset scaffold template requires a dataset PCF or --control name');
    }
    assertTemplateType(template, type, identity.attributeType);
    return template;
  }
  if (identity.kind === 'dataset') return 'dataset';
  if (!type || ['string', 'memo'].includes(type)) return 'text';
  if (
    type === 'integer' &&
    /(?:star)?rating/i.test(`${identity.namespace}.${identity.constructor}`)
  ) {
    return 'rating';
  }
  throw new Error(
    `No deterministic scaffold template matches attribute type ${identity.attributeType}. ` +
    'Use --template text, --template rating, or --template dataset only when the rendered control follows that contract.'
  );
}

function assertTemplateType(template, type, originalType) {
  if (!type || template === 'dataset') return;
  const supported = template === 'rating'
    ? ['integer']
    : ['string', 'memo'];
  if (!supported.includes(type)) {
    throw new Error(
      `The ${template} scaffold template does not support attribute type ${originalType}`
    );
  }
}

function planRegistration({ registrationPath, adapterRelative, slug }) {
  const importPath = `../${adapterRelative.replaceAll('\\', '/')}`;
  const importName = `${camelCase(slug)}Adapter`;
  if (!existsSync(registrationPath)) {
    return {
      registrationPath,
      status: 'created',
      source:
        `import ${importName} from '${importPath}';\n\n` +
        `export const controlAdapters = [${importName}];\n` +
        'export default controlAdapters;\n',
    };
  }

  const source = readFileSync(registrationPath, 'utf8');
  if (source.includes(importPath)) {
    return { registrationPath, status: 'already-registered', source: null };
  }
  const arrayPattern = /export const controlAdapters = \[([\s\S]*?)\];/;
  const match = source.match(arrayPattern);
  if (match) {
    const existing = match[1].trim();
    const separator = existing ? `${existing.replace(/,\s*$/, '')},\n  ` : '';
    return {
      registrationPath,
      status: 'updated',
      source:
        `import ${importName} from '${importPath}';\n` +
        source.replace(
          arrayPattern,
          `export const controlAdapters = [\n  ${separator}${importName},\n];`
        ),
    };
  }
  return {
    registrationPath,
    status: 'manual-registration-required',
    source: null,
    instruction: `import ${importName} from '${importPath}';`,
  };
}

function applyWrites(writes) {
  const snapshots = writes.map(({ filePath }) => ({
    filePath,
    existed: existsSync(filePath),
    source: existsSync(filePath) ? readFileSync(filePath, 'utf8') : null,
  }));
  try {
    for (const write of writes) {
      mkdirSync(path.dirname(write.filePath), { recursive: true });
      writeFileSync(write.filePath, write.source, 'utf8');
    }
  } catch (error) {
    for (const snapshot of snapshots.reverse()) {
      if (snapshot.existed) {
        writeFileSync(snapshot.filePath, snapshot.source, 'utf8');
      } else {
        rmSync(snapshot.filePath, { force: true });
      }
    }
    throw error;
  }
}

function renderAdapter(options) {
  if (options.template === 'dataset') return renderDatasetAdapter(options);
  return options.template === 'rating'
    ? renderRatingAdapter(options)
    : renderTextAdapter(options);
}

function renderDatasetAdapter({ namespace, constructor, className }) {
  return `import {\n` +
    `  DatasetControlHandler,\n` +
    `  defineDatasetControlAdapter,\n` +
    `} from '@field-service-mobile/playwright-testkit/adapter-sdk';\n\n` +
    `class ${className} extends DatasetControlHandler {\n` +
    `  row(recordId) {\n` +
    `    return this.root.locator(\`.pcf-data-row[data-record-id="\${String(recordId)}"]\`);\n` +
    `  }\n\n` +
    `  async readRows() {\n` +
    `    return this.root.locator('.pcf-data-row').evaluateAll((rows) => rows.map((row) => ({\n` +
    `      id: row.getAttribute('data-record-id'),\n` +
    `      selected: Boolean(row.querySelector('input[type="checkbox"]:checked,input[type="radio"]:checked')),\n` +
    `      cells: [...row.querySelectorAll('.pcf-data-cell')].map((cell) => cell.textContent?.trim() || ''),\n` +
    `    })));\n` +
    `  }\n\n` +
    `  async selectRow(recordId) {\n` +
    `    const input = this.row(recordId).locator('input[type="checkbox"],input[type="radio"]');\n` +
    `    await input.check();\n` +
    `    return { ok: await input.isChecked(), recordId };\n` +
    `  }\n\n` +
    `  async clearSelection() {\n` +
    `    const selected = this.root.locator('.pcf-data-row input[type="checkbox"]:checked');\n` +
    `    while (await selected.count()) await selected.first().uncheck();\n` +
    `    return { ok: true };\n` +
    `  }\n\n` +
    `  async filter(columnIndex, value) {\n` +
    `    const input = this.root.locator('.pcf-filter-input').nth(Number(columnIndex));\n` +
    `    await input.fill(String(value ?? ''));\n` +
    `    await this.page.waitForTimeout(350);\n` +
    `    return this.readRows();\n` +
    `  }\n\n` +
    `  async sort(columnLabel) {\n` +
    `    await this.root.locator('.pcf-column-header').filter({ hasText: String(columnLabel) }).click();\n` +
    `    return this.readRows();\n` +
    `  }\n\n` +
    `  async nextPage() {\n` +
    `    await this.root.locator('.pcf-pagination-btn[title="Next page"]').click();\n` +
    `    return this.readRows();\n` +
    `  }\n\n` +
    `  async openRow(recordId) {\n` +
    `    await this.row(recordId).click();\n` +
    `    return { ok: true, recordId };\n` +
    `  }\n` +
    `}\n\n` +
    `export default defineDatasetControlAdapter({\n` +
    `  id: '${kebabCase(namespace)}.${kebabCase(constructor)}',\n` +
    `  match: {\n` +
    `    namespace: '${namespace}',\n` +
    `    constructor: '${constructor}',\n` +
    `  },\n` +
    `  createHandler(context) {\n` +
    `    return new ${className}(context);\n` +
    `  },\n` +
    `});\n`;
}

function renderTextAdapter({ namespace, constructor, className }) {
  return `import {\n` +
    `  TextFieldHandler,\n` +
    `  defineFieldControlAdapter,\n` +
    `} from '@field-service-mobile/playwright-testkit/adapter-sdk';\n\n` +
    `class ${className} extends TextFieldHandler {\n` +
    `  async read() {\n` +
    `    const value = await this.root.getByRole('textbox').inputValue();\n` +
    `    return { ok: true, field: this.field, route: this.route, value };\n` +
    `  }\n\n` +
    `  async setValue(value) {\n` +
    `    const input = this.root.getByRole('textbox');\n` +
    `    await input.fill(String(value));\n` +
    `    await input.blur();\n` +
    `    const after = await this.read();\n` +
    `    return { ...after, ok: after.value === String(value) };\n` +
    `  }\n\n` +
    `  async clear() {\n` +
    `    return this.setValue('');\n` +
    `  }\n` +
    `}\n\n` +
    `export default defineFieldControlAdapter({\n` +
    `  id: '${kebabCase(namespace)}.${kebabCase(constructor)}',\n` +
    `  match: {\n` +
    `    namespace: '${namespace}',\n` +
    `    constructor: '${constructor}',\n` +
    `  },\n` +
    `  createHandler(context) {\n` +
    `    return new ${className}(context);\n` +
    `  },\n` +
    `});\n`;
}

function renderRatingAdapter({ namespace, constructor, className }) {
  return `import {\n` +
    `  FieldControlHandler,\n` +
    `  defineFieldControlAdapter,\n` +
    `} from '@field-service-mobile/playwright-testkit/adapter-sdk';\n\n` +
    `class ${className} extends FieldControlHandler {\n` +
    `  async read() {\n` +
    `    const slider = this.root.getByRole('slider');\n` +
    `    await slider.waitFor({ state: 'visible' });\n` +
    `    const rawValue = await slider.getAttribute('data-value');\n` +
    `    const rawMax = await slider.getAttribute('aria-valuemax');\n` +
    `    return {\n` +
    `      ok: true,\n` +
    `      field: this.field,\n` +
    `      route: this.route,\n` +
    `      value: rawValue === '' || rawValue == null ? null : Number(rawValue),\n` +
    `      maxRating: Number(rawMax),\n` +
    `    };\n` +
    `  }\n\n` +
    `  async selectRating(value) {\n` +
    `    const rating = Number(value);\n` +
    `    const before = await this.read();\n` +
    `    if (!Number.isInteger(rating) || rating < 1 || rating > before.maxRating) {\n` +
    `      throw new Error(\`Rating must be an integer from 1 to \${before.maxRating}\`);\n` +
    `    }\n` +
    `    await this.root.getByTestId(\`star-\${rating}\`).click();\n` +
    `    const after = await this.read();\n` +
    `    return { ...after, ok: after.value === rating };\n` +
    `  }\n\n` +
    `  async setValue(value) {\n` +
    `    return value == null ? this.clear() : this.selectRating(value);\n` +
    `  }\n\n` +
    `  async clear() {\n` +
    `    const before = await this.read();\n` +
    `    if (before.value == null) return before;\n` +
    `    await this.root.getByTestId(\`star-\${before.value}\`).click();\n` +
    `    const after = await this.read();\n` +
    `    return { ...after, ok: after.value == null };\n` +
    `  }\n` +
    `}\n\n` +
    `export default defineFieldControlAdapter({\n` +
    `  id: '${kebabCase(namespace)}.${kebabCase(constructor)}',\n` +
    `  match: {\n` +
    `    namespace: '${namespace}',\n` +
    `    constructor: '${constructor}',\n` +
    `  },\n` +
    `  createHandler(context) {\n` +
    `    return new ${className}(context);\n` +
    `  },\n` +
    `});\n`;
}

function renderSpec(options) {
  if (options.template === 'dataset') return renderDatasetSpec(options);
  return options.template === 'rating'
    ? renderRatingSpec(options)
    : renderTextSpec(options);
}

function renderDatasetSpec({ table, controlName, constructor }) {
  return `import { test, expect } from '../fixtures.mjs';\n\n` +
    `test.describe('${constructor} dataset PCF', () => {\n` +
    `  test('reads, selects, filters, and restores the rendered dataset', async ({ fsm }) => {\n` +
    `    const record = await fsm.tables.${table}.current();\n` +
    `    const control = await record.datasets.byId('${controlName}');\n` +
    `    const original = await control.readRows();\n` +
    `    expect(original.length).toBeGreaterThan(0);\n\n` +
    `    try {\n` +
    `      await control.selectRow(original[0].id);\n` +
    `      expect((await control.readRows()).some((row) => row.id === original[0].id && row.selected)).toBe(true);\n\n` +
    `      const filtered = await control.filter(0, original[0].cells[0]);\n` +
    `      expect(filtered.length).toBeGreaterThan(0);\n` +
    `    } finally {\n` +
    `      await control.filter(0, '');\n` +
    `      await control.clearSelection();\n` +
    `    }\n` +
    `  });\n` +
    `});\n`;
}

function renderTextSpec({ table, field, constructor }) {
  return `import { test, expect } from '../fixtures.mjs';\n\n` +
    `test.describe('${constructor} custom PCF', () => {\n` +
    `  test('reads, sets, clears, and saves through the rendered control', async ({ fsm }) => {\n` +
    `    const record = await fsm.tables.${table}.current();\n` +
    `    const control = await record.fields.${field};\n` +
    `    const original = await control.read();\n` +
    `    const sample = 'PCF mobile test';\n\n` +
    `    try {\n` +
    `      await control.setValue(sample);\n` +
    `      expect((await control.read()).value).toBe(sample);\n` +
    `      await record.save();\n\n` +
    `      await control.clear();\n` +
    `      expect((await control.read()).value).toBe('');\n` +
    `    } finally {\n` +
    `      await control.setValue(original.value ?? '');\n` +
    `      await record.save();\n` +
    `    }\n` +
    `  });\n` +
    `});\n`;
}

function renderRatingSpec({ table, field, constructor }) {
  return `import { test, expect } from '../fixtures.mjs';\n\n` +
    `test.describe('${constructor} custom PCF', () => {\n` +
    `  test('reads, selects, clears, and saves through the rendered rating control', async ({ fsm }) => {\n` +
    `    const record = await fsm.tables.${table}.current();\n` +
    `    const control = await record.fields.${field};\n` +
    `    const original = await control.read();\n` +
    `    const sample = original.value === original.maxRating ? original.maxRating - 1 : original.maxRating;\n\n` +
    `    try {\n` +
    `      await control.selectRating(sample);\n` +
    `      expect((await control.read()).value).toBe(sample);\n` +
    `      await record.save();\n\n` +
    `      await control.clear();\n` +
    `      expect((await control.read()).value).toBeNull();\n` +
    `    } finally {\n` +
    `      if (original.value == null) await control.clear();\n` +
    `      else await control.setValue(original.value);\n` +
    `      await record.save();\n` +
    `    }\n` +
    `  });\n` +
    `});\n`;
}

function assertWritable(filePath, force) {
  if (existsSync(filePath) && !force) {
    throw new Error(`Refusing to overwrite existing file: ${filePath}. Use --force to replace it.`);
  }
}

function kebabCase(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function pascalCase(value) {
  return String(value)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function camelCase(value) {
  const pascal = pascalCase(value);
  return pascal ? pascal[0].toLowerCase() + pascal.slice(1) : 'customPcf';
}
