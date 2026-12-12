// f2-mobile-control-catalog.spec.mjs — metadata-first configured control tracker.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { readMobileControlCatalog, renderMobileControlCatalogMarkdown } from '../src/lib/index.mjs';

test('catalogs configured Field Service Mobile control implementations and support status', async ({ fsm }, testInfo) => {
  const { page } = fsm;

  await test.step('wait for app metadata context', async () => {
    await page.waitForFunction(() =>
      typeof window.Xrm?.Utility?.getGlobalContext === 'function' &&
      typeof window.Xrm?.Utility?.getGlobalContext?.()?.getCurrentAppProperties === 'function',
    null, { timeout: 45_000 });
  });

  await test.step('build configured-control catalog', async () => {
    const catalog = await readMobileControlCatalog(page, { maxFormsPerEntity: 12 });
    const markdown = renderMobileControlCatalogMarkdown(catalog);
    const outDir = testInfo.outputPath('f2-mobile-control-catalog');
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, 'mobile-control-catalog.json');
    const mdPath = join(outDir, 'mobile-control-catalog.md');
    writeFileSync(jsonPath, JSON.stringify(catalog, null, 2));
    writeFileSync(mdPath, markdown);
    await testInfo.attach('mobile-control-catalog', { body: markdown, contentType: 'text/markdown' });
    await testInfo.attach('mobile-control-catalog-json', { body: JSON.stringify(catalog, null, 2), contentType: 'application/json' });
    await testInfo.attach('mobile-control-catalog-file', { path: mdPath, contentType: 'text/markdown' });
    await testInfo.attach('mobile-control-catalog-json-file', { path: jsonPath, contentType: 'application/json' });

    expect(catalog.ok, `catalog read successfully: ${JSON.stringify({ app: catalog.app, tracker: catalog.tracker, adapterLoad: catalog.adapterLoad })}`).toBeTruthy();
    expect(catalog.tracker.controls, `controls cataloged: ${JSON.stringify(catalog.tracker)}`).toBeGreaterThan(0);
    testInfo.annotations.push({ type: 'controlCatalogRoutes', description: Object.keys(catalog.tracker.byRoute || {}).join(',') });
  });
});
