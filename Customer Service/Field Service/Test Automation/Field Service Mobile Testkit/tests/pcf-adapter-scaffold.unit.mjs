import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  discoverPcfFromCatalog,
  parsePcfIdentity,
  scaffoldFieldPcf,
} from '../src/lib/adapters/scaffold.mjs';

assert.deepEqual(parsePcfIdentity('customcontrol:Contoso.Controls.FancyTextInput'), {
  implementation: 'Contoso.Controls.FancyTextInput',
  namespace: 'Contoso.Controls',
  constructor: 'FancyTextInput',
});
assert.throws(() => parsePcfIdentity('FancyTextInput'), /Namespace.Constructor/);

const catalog = {
  controls: [{
    entity: 'bookableresourcebooking',
    field: 'description',
    attributeType: 'String',
    configuredImplementation: 'Contoso.Controls.FancyTextInput',
    routeDetails: {
      custom: {
        namespace: 'Contoso.Controls',
        constructor: 'FancyTextInput',
      },
    },
  }],
};
assert.equal(
  discoverPcfFromCatalog(catalog, { field: 'description' }).implementation,
  'Contoso.Controls.FancyTextInput'
);
assert.equal(
  discoverPcfFromCatalog({ source: catalog }, { field: 'description' }).implementation,
  'Contoso.Controls.FancyTextInput'
);
assert.equal(
  discoverPcfFromCatalog({
    tables: {
      bookableresourcebooking: {
        controls: catalog.controls,
      },
    },
  }, { field: 'description' }).implementation,
  'Contoso.Controls.FancyTextInput'
);
const unsupportedCwd = mkdtempSync(path.join(os.tmpdir(), 'fsm-pcf-unsupported-scaffold-'));
try {
  assert.throws(
    () => scaffoldFieldPcf({
      cwd: unsupportedCwd,
      catalog: {
        controls: [{
          ...catalog.controls[0],
          attributeType: 'Integer',
        }],
      },
    }),
    /No deterministic scaffold template matches/
  );
} finally {
  rmSync(unsupportedCwd, { recursive: true, force: true });
}

const ratingCatalog = {
  controls: [{
    entity: 'bookableresourcebooking',
    field: 'jdp_m5starrating',
    attributeType: 'Integer',
    configuredImplementation: 'jdp_Sample.StarRating',
    routeDetails: {
      custom: {
        namespace: 'jdp_Sample',
        constructor: 'StarRating',
      },
    },
  }],
};
const datasetCatalog = {
  controls: [{
    entity: 'msdyn_workorder',
    controlName: 'IncidentGrid',
    field: null,
    configuredImplementation: 'jdp_lsp.DataTable',
    route: 'customsubgrid-helper',
    routeDetails: {
      route: 'customsubgrid-helper',
      custom: {
        namespace: 'jdp_lsp',
        constructor: 'DataTable',
      },
    },
  }],
};

const cwd = mkdtempSync(path.join(os.tmpdir(), 'fsm-pcf-scaffold-'));
try {
  const result = scaffoldFieldPcf({ cwd, catalog });
  assert.equal(result.registration, 'created');
  const adapter = readFileSync(
    path.join(cwd, 'tests', 'adapters', 'fancy-text-input.adapter.mjs'),
    'utf8'
  );
  const spec = readFileSync(
    path.join(cwd, 'tests', 'custom-controls', 'fancy-text-input.spec.mjs'),
    'utf8'
  );
  const registration = readFileSync(
    path.join(cwd, 'config', 'control-adapters.local.mjs'),
    'utf8'
  );
  assert.match(adapter, /namespace: 'Contoso.Controls'/);
  assert.match(adapter, /constructor: 'FancyTextInput'/);
  assert.match(spec, /fsm\.tables\.bookableresourcebooking\.current/);
  assert.match(spec, /record\.fields\.description/);
  assert.match(spec, /finally/);
  assert.match(registration, /fancyTextInputAdapter/);
  assert.throws(
    () => scaffoldFieldPcf({ cwd, catalog }),
    /Refusing to overwrite existing file/
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

const existingCwd = mkdtempSync(path.join(os.tmpdir(), 'fsm-pcf-existing-registration-'));
try {
  const configDir = path.join(existingCwd, 'config');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    path.join(configDir, 'control-adapters.local.mjs'),
    "import existingAdapter from '../tests/adapters/existing.adapter.mjs';\n\n" +
      'export const controlAdapters = [existingAdapter];\n' +
      'export default controlAdapters;\n',
    'utf8'
  );
  const result = scaffoldFieldPcf({
    cwd: existingCwd,
    implementation: 'Contoso.Controls.FancyTextInput',
    table: 'account',
    field: 'description',
  });
  assert.equal(result.registration, 'updated');
  const registration = readFileSync(
    path.join(configDir, 'control-adapters.local.mjs'),
    'utf8'
  );
  assert.match(registration, /existingAdapter,/);
  assert.match(registration, /fancyTextInputAdapter,/);
} finally {
  rmSync(existingCwd, { recursive: true, force: true });
}

const ratingCwd = mkdtempSync(path.join(os.tmpdir(), 'fsm-pcf-rating-scaffold-'));
try {
  const result = scaffoldFieldPcf({ cwd: ratingCwd, catalog: ratingCatalog });
  assert.equal(result.identity.template, 'rating');
  const adapter = readFileSync(
    path.join(ratingCwd, 'tests', 'adapters', 'star-rating.adapter.mjs'),
    'utf8'
  );
  const spec = readFileSync(
    path.join(ratingCwd, 'tests', 'custom-controls', 'star-rating.spec.mjs'),
    'utf8'
  );
  assert.match(adapter, /namespace: 'jdp_Sample'/);
  assert.match(adapter, /getByRole\('slider'\)/);
  assert.match(adapter, /selectRating/);
  assert.match(adapter, /getByTestId\(`star-\$\{rating\}`\)/);
  assert.match(spec, /control\.selectRating\(sample\)/);
  assert.match(spec, /toBeNull\(\)/);
} finally {
  rmSync(ratingCwd, { recursive: true, force: true });
}

const datasetCwd = mkdtempSync(path.join(os.tmpdir(), 'fsm-pcf-dataset-scaffold-'));
try {
  const result = scaffoldFieldPcf({ cwd: datasetCwd, catalog: datasetCatalog });
  assert.equal(result.identity.template, 'dataset');
  assert.equal(result.identity.controlName, 'IncidentGrid');
  const adapter = readFileSync(
    path.join(datasetCwd, 'tests', 'adapters', 'data-table.adapter.mjs'),
    'utf8'
  );
  const spec = readFileSync(
    path.join(datasetCwd, 'tests', 'custom-controls', 'data-table.spec.mjs'),
    'utf8'
  );
  assert.match(adapter, /defineDatasetControlAdapter/);
  assert.match(adapter, /\.pcf-data-row/);
  assert.match(adapter, /async selectRow/);
  assert.match(adapter, /async nextPage/);
  assert.match(spec, /record\.datasets\.byId\('IncidentGrid'\)/);
  assert.match(spec, /control\.clearSelection/);
} finally {
  rmSync(datasetCwd, { recursive: true, force: true });
}

console.log('PCF adapter scaffold unit checks passed');
