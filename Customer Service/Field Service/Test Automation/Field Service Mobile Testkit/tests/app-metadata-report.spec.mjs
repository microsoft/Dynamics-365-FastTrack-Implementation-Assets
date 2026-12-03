import { writeFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('produces the app-complete metadata report', async ({ fsm }, testInfo) => {
  const manifest = await fsm.discovery.load();
  const summary = {
    generatedAt: manifest.generatedAt,
    app: manifest.app,
    componentCount: manifest.components.count,
    tables: manifest.tableNames.length,
    forms: manifest.forms.length,
    views: manifest.views.length,
    charts: manifest.charts.length,
    workflows: manifest.workflows.length,
    sitemaps: manifest.componentIds.sitemaps.length,
    controls: manifest.tracker?.controls ?? null,
  };

  expect(manifest.tableNames.length).toBe(manifest.componentIds.entities.length);
  expect(manifest.forms.length).toBe(manifest.componentIds.forms.length);
  expect(manifest.views.length).toBe(manifest.componentIds.views.length);
  expect(manifest.charts.length).toBe(manifest.componentIds.charts.length);
  expect(manifest.workflows.length).toBe(manifest.componentIds.workflows.length);
  expect(manifest.componentIds.sitemaps).toHaveLength(1);

  const manifestPath = testInfo.outputPath('app-metadata-manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  await testInfo.attach('app-metadata-summary', {
    body: JSON.stringify(summary, null, 2),
    contentType: 'application/json',
  });
  await testInfo.attach('app-metadata-manifest', {
    path: manifestPath,
    contentType: 'application/json',
  });
});
