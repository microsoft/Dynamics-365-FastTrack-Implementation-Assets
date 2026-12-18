// f2-address-input-control.spec.mjs — Microsoft.AddressInputUCI coverage.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import {
  exerciseAddressInputPencilDialog,
  probeAddressInputControl,
  selectAddressInputSuggestion,
} from '../src/lib/index.mjs';

test('AddressInputUCI supports suggestion selection and full edit dialog coverage', async ({ fsm }, testInfo) => {
  const { page, form, controls } = fsm;
  const addressQuery = process.env.FSM_ADDRESS_INPUT_QUERY || '1 Microsoft Way, Redmond, WA';

  await test.step('open work order form', async () => {
    await fsm.cleanupDirtyFormBeforeNavigation();
    const opened = await fsm.recordNavigator.openByQuery(
      'msdyn_workorder',
      '?$select=msdyn_workorderid,msdyn_name&$orderby=modifiedon desc&$top=10',
    );
    await testInfo.attach('address-work-order-open-result', { body: JSON.stringify(opened, null, 2), contentType: 'application/json' });
    expect(opened.ok, `work order opened: ${JSON.stringify(opened)}`).toBeTruthy();
    await page.waitForTimeout(1500);
    const unavailable = await form.unavailableRecord();
    await testInfo.attach('address-work-order-unavailable-check', { body: JSON.stringify({ opened, unavailable }, null, 2), contentType: 'application/json' });
    expect(unavailable.present, `opened Work Order is available: ${JSON.stringify({ opened, unavailable })}`).toBeFalsy();
    const ctx = await waitForFormContext(form, 'msdyn_workorder');
    expect(ctx.ok, `work order form context available: ${JSON.stringify(ctx)}`).toBeTruthy();
  });

  await test.step('find and probe AddressInputUCI field', async () => {
    const rendered = await openTabContainingAddress(form, page, 'msdyn_address1');
    await testInfo.attach('address-tab-result', { body: JSON.stringify(rendered, null, 2), contentType: 'application/json' });
    expect(rendered.ok, `address field rendered on an opened tab: ${JSON.stringify(rendered)}`).toBeTruthy();

    const probe = await probeAddressInputControl({ page, controls }, 'msdyn_address1');
    const outDir = testInfo.outputPath('f2-address-input-control');
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, 'address-input-control.json');
    writeFileSync(jsonPath, JSON.stringify(probe, null, 2));
    await testInfo.attach('address-input-control-json', { body: JSON.stringify(probe, null, 2), contentType: 'application/json' });
    await testInfo.attach('address-input-control-json-file', { path: jsonPath, contentType: 'application/json' });

    expect(probe.ok, `AddressInputUCI probe succeeded: ${JSON.stringify(probe)}`).toBeTruthy();
    expect(probe.capabilities.hasAttribute, 'address control is bound to a form attribute').toBeTruthy();
    expect(probe.capabilities.hasRenderedText || probe.capabilities.hasInputs || probe.capabilities.hasButtons, 'address control rendered visible evidence').toBeTruthy();
  });

  await test.step('enter real address and select suggestion', async () => {
    const selection = await selectAddressInputSuggestion({ page, controls }, 'msdyn_address1', addressQuery, { restoreAfterSelection: false });
    await testInfo.attach('address-input-suggestion-selection', { body: JSON.stringify(selection, null, 2), contentType: 'application/json' });
    expect(selection.ok, `AddressInputUCI can type ${addressQuery} and select an address suggestion: ${JSON.stringify(selection)}`).toBeTruthy();
    expect(selection.suggestions.items.length, 'address suggestion list contains selectable suggestions').toBeGreaterThan(0);
    expect(selection.selected.selectedText, 'selected suggestion text is captured').toBeTruthy();
  });

  await test.step('open pencil dialog, type all fields, and verify commands', async () => {
    const afterFillScreenshotPath = testInfo.outputPath('address-input-pencil-after-fill.png');
    const pencil = await exerciseAddressInputPencilDialog({ page, controls }, 'msdyn_address1', {
      afterFillScreenshotPath,
      values: {
        street1: '500 Validation Road',
        street2: 'Suite 900',
        street3: 'Commit Tower',
        city: 'Toronto',
        state: 'ON',
        postalCode: 'M5H 2N2',
        country: 'Canada',
      },
    });
    await testInfo.attach('address-input-pencil-dialog', { body: JSON.stringify(pencil, null, 2), contentType: 'application/json' });
    if (pencil.afterFillScreenshot?.ok || pencil.openFailureScreenshot?.ok) {
      await testInfo.attach('address-input-pencil-after-fill', { path: afterFillScreenshotPath, contentType: 'image/png' });
    }
    expect(pencil.ok, `AddressInputUCI pencil dialog exposes all fields and Done/Discard/Close commands: ${JSON.stringify(pencil)}`).toBeTruthy();
    expect(pencil.fields.inputs.length, 'pencil dialog exposes multiple address inputs').toBeGreaterThan(1);
    expect(pencil.filled.count, 'all detected pencil dialog fields are filled by the harness').toBe(pencil.fields.inputs.length);
    expect(pencil.commandCoverage.done, 'Done command appears after text entry').toBeTruthy();
    expect(pencil.commandCoverage.discard, 'Discard command is available').toBeTruthy();
    expect(pencil.commandCoverage.close, 'top-right Close/X command is available').toBeTruthy();
    expect(pencil.writeValidation.ok, `Done writes the edited address back to the main textbox: ${JSON.stringify(pencil.writeValidation)}`).toBeTruthy();
  });
});



async function openTabContainingAddress(form, page, fieldName) {
  const structure = await form.structure();
  if (!structure.ok) return structure;
  const tabs = (structure.tabs || []).filter((t) => t.visible !== false);
  const hasAttribute = (structure.attrs || []).some((a) => a.name === fieldName);
  const tried = [];
  const candidates = ['Location', 'General', ...tabs.flatMap((t) => [t.label, t.name]).filter(Boolean)];
  for (const preferred of candidates) {
    if (!preferred || tried.some((t) => t.tab === preferred)) continue;
    const opened = await form.openTab(preferred).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    await page.waitForTimeout(900);
    let rendered = { ok: false };
    const sweeps = [];
    await resetFormScroll(page);
    for (let sweep = 0; sweep < 10; sweep++) {
      rendered = await readRenderedField(page, fieldName);
      if (opened.ok && rendered.ok) return { ok: true, tab: preferred, opened, rendered, hasAttribute, sweeps };
      const scrolled = await scrollFormViewport(page);
      sweeps.push(scrolled);
      if (!scrolled.ok || scrolled.atEnd) break;
      await page.waitForTimeout(500);
    }
    tried.push({ tab: preferred, opened, rendered, sweeps });
    if (opened.ok && rendered.ok) return { ok: true, tab: preferred, opened, rendered };
  }
  return { ok: false, reason: 'address-field-not-rendered', hasAttribute, tabCount: tabs.length, tabs, tried };
}

async function readRenderedField(page, fieldName) {
  return page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    root?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    const r = root?.getBoundingClientRect?.();
    return {
      ok: !!root && !!r && r.width > 2 && r.height > 2,
      present: !!root,
      rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
      text: (root?.innerText || root?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400),
      dataId: root?.getAttribute?.('data-id') || null,
    };
  }, fieldName);
}

async function resetFormScroll(page) {
  return page.evaluate(() => {
    for (const e of findScrollHosts()) e.scrollTop = 0;
    return { ok: true };
    function findScrollHosts() {
      const roots = [document.querySelector('[data-id="editFormRoot"]'), document.querySelector('[role="main"]'), document.scrollingElement, document.documentElement].filter(Boolean);
      const hosts = new Set(roots);
      for (const root of roots) {
        for (const e of root.querySelectorAll('div,section,main')) {
          const style = getComputedStyle(e);
          if (/(auto|scroll)/i.test(`${style.overflowY} ${style.overflow}`) && e.scrollHeight > e.clientHeight + 20) hosts.add(e);
        }
      }
      return [...hosts];
    }
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

async function scrollFormViewport(page) {
  return page.evaluate(() => {
    const hosts = findScrollHosts();
    const host = hosts.find((e) => e.scrollHeight > e.clientHeight + 20) || document.scrollingElement || document.documentElement;
    const before = host.scrollTop;
    const max = Math.max(0, host.scrollHeight - host.clientHeight);
    host.scrollTop = Math.min(max, before + Math.max(250, Math.floor(host.clientHeight * 0.75)));
    host.dispatchEvent(new Event('scroll', { bubbles: true }));
    return { ok: true, before, after: host.scrollTop, max, atEnd: host.scrollTop >= max - 4 };
    function findScrollHosts() {
      const roots = [document.querySelector('[data-id="editFormRoot"]'), document.querySelector('[role="main"]'), document.scrollingElement, document.documentElement].filter(Boolean);
      const hosts = [];
      for (const root of roots) {
        hosts.push(root);
        for (const e of root.querySelectorAll('div,section,main')) {
          const style = getComputedStyle(e);
          if (/(auto|scroll)/i.test(`${style.overflowY} ${style.overflow}`) && e.scrollHeight > e.clientHeight + 20) hosts.push(e);
        }
      }
      return hosts;
    }
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

async function waitForFormContext(form, entityName, timeoutMs = 30_000) {
  const started = Date.now();
  let ctx = null;
  while (Date.now() - started < timeoutMs) {
    ctx = await form.context().catch(() => null);
    if (ctx?.ok && (!entityName || ctx.entity === entityName)) return ctx;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { ok: false, reason: 'form-context-timeout', expected: entityName, ctx };
}
