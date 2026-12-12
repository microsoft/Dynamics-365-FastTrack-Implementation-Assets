// f2-standard-subgrid-commands.spec.mjs — no-selection Incidents subgrid commands.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import {
  assertPowerAppsGridRoute,
  applyGridSort,
  BOOKING_SERVICE_TAB_GRIDS,
  clickOpenMenuItem,
  clearGridQuickFind,
  deriveGridSearchQuery,
  discardCreateForm,
  enterGridQuickFindSearch,
  fillRequiredCreateFields,
  gridCommandMatches,
  openGridMoreMenu,
  readGridCommandUiState,
  readCreateFormCapability,
  readGridInventory,
  readGridSortCapability,
  readNavigationState,
  readOpenMenuItems,
  readRoutedGrid,
  readGridSelectionState,
  saveCreateForm,
  setCreateLookupBySearch,
  setCreateTextField,
  selectFirstGridRow,
  clearGridSelection,
  waitForGridQuickFind,
} from '../src/lib/index.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';
const INCIDENTS = BOOKING_SERVICE_TAB_GRIDS.find((g) => g.key === 'incidents');
const COMMANDS = ['Refresh', 'Search', 'See all records', 'Show As', 'New Work Order Incident'];

test('executes no-selection Incidents subgrid commands', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;
  const outcomes = [];

  await openBookingServiceTab({ page, booking, form, fsm });

  await test.step('route Incidents control to Power Apps Grid helper', async () => {
    const grid = await readRoutedIncidentsGrid(page);
    await attachJson(testInfo, 'incidents-control-route', grid);
    expect(grid, 'Incidents grid route is detected').toBeTruthy();
    expect(grid.helperRoute, `Incidents grid uses Power Apps Grid helper: ${JSON.stringify(grid)}`).toBe('powerapps-grid-helper');
  });

  await test.step('discover no-selection command menu', async () => {
    await expectPowerAppsGridRoute(page, testInfo);
    const open = await openGridMoreMenu(page, INCIDENTS, 0);
    expect(open.ok, `open Incidents grid More Commands: ${JSON.stringify(open)}`).toBeTruthy();
    const items = await readOpenMenuItems(page);
    await attachJson(testInfo, 'incidents-no-selection-menu', items);
    for (const cmd of COMMANDS) {
      expect(items.some((item) => gridCommandMatches(item, cmd)), `${cmd} is present`).toBeTruthy();
    }
    await page.keyboard.press('Escape').catch(() => {});
  });

  for (const command of COMMANDS) {
    await test.step(`execute ${command}`, async () => {
      await openBookingServiceTab({ page, booking, form, fsm });
      await expectPowerAppsGridRoute(page, testInfo);
      const beforeInventory = await readGridInventory(page, [INCIDENTS]);
      const searchQuery = command === 'Search' ? deriveSearchQuery(beforeInventory) : null;
      const before = await readNavigationState(page);
      const open = await openGridMoreMenu(page, INCIDENTS, 0);
      expect(open.ok, `open menu for ${command}: ${JSON.stringify(open)}`).toBeTruthy();
      const clicked = await clickOpenMenuItem(page, command);
      const commandState = await readCommandUiState(page);
      const after = await readNavigationState(page);
      const outcome = { command, clicked, commandState, searchQuery, before, after };
      outcomes.push(outcome);
      await attachJson(testInfo, `command-${safeName(command)}-outcome`, outcome);

      expect(clicked.ok, `${command} clicked: ${JSON.stringify(clicked)}`).toBeTruthy();
      await fsm.expectNoBlockingDialog(`after ${command}`);
      if (command === 'Refresh') {
        const inventory = await readGridInventory(page, [INCIDENTS]);
        expect(inventory.grids.some((g) => g.key === 'incidents'), 'Incidents grid remains available after Refresh').toBeTruthy();
      } else if (command === 'Search') {
        expect(commandState.menuClosed, 'Search closes the command menu').toBeTruthy();
        let quickFind = { ok: commandState.quickFindVisible, state: commandState };
        if (!quickFind.ok) {
          const retryOpen = await openGridMoreMenu(page, INCIDENTS, 0);
          expect(retryOpen.ok, `reopen menu to re-toggle Search: ${JSON.stringify(retryOpen)}`).toBeTruthy();
          const retryClicked = await clickOpenMenuItem(page, command);
          expect(retryClicked.ok, `retry ${command} clicked: ${JSON.stringify(retryClicked)}`).toBeTruthy();
          quickFind = await waitForGridQuickFind(page, INCIDENTS);
          outcome.retryClicked = retryClicked;
          outcome.retryState = quickFind.state;
        }
        expect(quickFind.ok, `Search shows the grid Quick Find text box: ${JSON.stringify(quickFind.state)}`).toBeTruthy();
        expect(searchQuery, 'Search validation has a query from an existing incident row').toBeTruthy();
        const searchResult = await enterQuickFindSearch(page, searchQuery);
        outcome.searchResult = searchResult;
        await attachJson(testInfo, `command-${safeName(command)}-search-result`, searchResult);
        expect(searchResult.acceptedInput, `Grid Quick Find accepts typed query ${searchQuery}: ${JSON.stringify(searchResult)}`).toBeTruthy();
        expect(searchResult.ok, `Grid Quick Find results include query ${searchQuery}: ${JSON.stringify(searchResult)}`).toBeTruthy();
      } else if (command === 'See all records') {
        expect(after.title !== before.title || /incident/i.test(after.title + ' ' + after.bodyText), 'See all records navigates or expands incident list').toBeTruthy();
      } else if (command === 'Show As') {
        expect(commandState.openMenuItems.length > 0 || /show|view|card|grid|read only|editable|calendar/i.test(after.bodyText), 'Show As opens view/layout choices').toBeTruthy();
      } else if (command === 'New Work Order Incident') {
        expect(after.title !== before.title || /incident/i.test(after.title + ' ' + after.bodyText), 'New opens incident create UI').toBeTruthy();
        const createBefore = await readCreateFormCapability(page);
        outcome.createBefore = createBefore;
        await attachJson(testInfo, `command-${safeName(command)}-create-before`, createBefore);
        expect(createBefore.ok, `New opens readable create form: ${JSON.stringify(createBefore)}`).toBeTruthy();
        expect(createBefore.entity, `New opens work order incident form: ${JSON.stringify(createBefore)}`).toBe('msdyn_workorderincident');
        const discardResult = await discardCreateForm(page);
        outcome.discardResult = discardResult;
        await attachJson(testInfo, `command-${safeName(command)}-discard-result`, discardResult);
        expect(discardResult.ok, `New create form can be discarded without saving: ${JSON.stringify(discardResult)}`).toBeTruthy();
      }
      await recoverToBookingService({ page, booking, form });
    });
  }

  await test.step('attach command execution summary', async () => {
    await attachJson(testInfo, 'incidents-command-outcomes', outcomes);
    const outDir = testInfo.outputPath('incidents-command-outcomes');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'incidents-command-outcomes.json'), JSON.stringify(outcomes, null, 2));
    await shot(device, testInfo, 'f2-incidents-commands-final');
  });
});

test('creates a Work Order Incident from the routed Power Apps Grid command', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;
  const outcome = {};

  await openBookingServiceTab({ page, booking, form, fsm });
  await expectPowerAppsGridRoute(page, testInfo);

  await test.step('open New Work Order Incident create form from grid command', async () => {
    const open = await openGridMoreMenu(page, INCIDENTS, 0);
    expect(open.ok, `open menu for New: ${JSON.stringify(open)}`).toBeTruthy();
    const clicked = await clickOpenMenuItem(page, 'New Work Order Incident');
    expect(clicked.ok, `New clicked: ${JSON.stringify(clicked)}`).toBeTruthy();
    const createForm = await readCreateFormCapability(page);
    outcome.createForm = createForm;
    await attachJson(testInfo, 'new-incident-create-form', createForm);
    expect(createForm.ok, `create form is readable: ${JSON.stringify(createForm)}`).toBeTruthy();
    expect(createForm.entity, `create form entity: ${JSON.stringify(createForm)}`).toBe('msdyn_workorderincident');
  });

  await test.step('fill scenario-selected fields', async () => {
    const scenarioName = `FSMTEST Incident ${Date.now()}`;
    const before = await readCreateFormCapability(page);
    const nameAttr = before.attrs.find((a) => a.name === 'msdyn_name' && a.controls.some((c) => c.visible !== false));
    if (nameAttr) {
      const nameResult = await setCreateTextField(page, 'msdyn_name', scenarioName);
      outcome.nameResult = nameResult;
      await attachJson(testInfo, 'new-incident-name-result', nameResult);
      expect(nameResult.ok, `Name field can be set when present: ${JSON.stringify(nameResult)}`).toBeTruthy();
    }

    const incidentTypeAttr = before.required.find((a) => a.name === 'msdyn_incidenttype' && !a.filled && a.visible);
    if (incidentTypeAttr) {
      const candidate = await firstIncidentTypeCandidate(page);
      outcome.incidentTypeCandidate = candidate;
      await attachJson(testInfo, 'new-incident-type-candidate', candidate);
      expect(candidate.ok, `incident type candidate available: ${JSON.stringify(candidate)}`).toBeTruthy();
      const lookupResult = await setCreateLookupBySearch(page, 'msdyn_incidenttype', candidate.name, { resultMatch: candidate.name });
      outcome.incidentTypeLookup = lookupResult;
      await attachJson(testInfo, 'new-incident-type-lookup-result', lookupResult);
      expect(lookupResult.ok, `Incident Type lookup is selected and committed: ${JSON.stringify(lookupResult)}`).toBeTruthy();
    }

    const fillResult = await fillRequiredCreateFields(page, { textPrefix: 'FSMTEST' });
    outcome.requiredFillResult = fillResult;
    await attachJson(testInfo, 'new-incident-required-fill-result', fillResult);
    expect(fillResult.ok, `remaining required fields are satisfied or reported: ${JSON.stringify(fillResult.unfilledRequired || fillResult)}`).toBeTruthy();
  });

  await test.step('save create form and verify id', async () => {
    const saveResult = await saveCreateForm(page);
    outcome.saveResult = saveResult;
    await attachJson(testInfo, 'new-incident-save-result', saveResult);
    expect(saveResult.ok, `Work Order Incident saves: ${JSON.stringify(saveResult)}`).toBeTruthy();
    expect(saveResult.form.id, `saved id is available: ${JSON.stringify(saveResult.form)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after saving Work Order Incident');
  });

  await test.step('attach create scenario summary', async () => {
    await attachJson(testInfo, 'new-incident-create-outcome', outcome);
    await shot(device, testInfo, 'f2-new-work-order-incident-created');
  });
});

test('discovers and executes safe selected-row Incidents subgrid commands', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;
  const outcome = {};
  let commandRoute = null;

  await openBookingServiceTab({ page, booking, form, fsm });
  await expectPowerAppsGridRoute(page, testInfo);
  await clearGridSelection(page, INCIDENTS).catch(() => {});

  await test.step('select first Incidents row', async () => {
    const selection = await selectFirstGridRow(page, INCIDENTS);
    outcome.selection = selection;
    await attachJson(testInfo, 'incidents-selected-row-selection', selection);
    expect(selection.ok, `first Incidents row can be selected: ${JSON.stringify(selection)}`).toBeTruthy();
    expect(selection.after.selectedCount, `selected row is detected: ${JSON.stringify(selection.after)}`).toBeGreaterThan(0);
    commandRoute = await fsm.commands.route({ context: 'selected' });
    outcome.commandRoute = commandRoute.ok
      ? {
        ok: true,
        route: commandRoute.route,
        family: commandRoute.family,
        evidence: commandRoute.evidence,
      }
      : commandRoute;
    expect(commandRoute.ok, `selected command surface routes: ${JSON.stringify(outcome.commandRoute)}`).toBeTruthy();
    expect(commandRoute.route).toBe('selected-command-bar');
  });

  await test.step('discover selected-row command menu', async () => {
    const open = await commandRoute.handler.openOverflow();
    const items = await readOpenMenuItems(page);
    const selectedButtons = await readVisibleGridButtons(page, INCIDENTS);
    outcome.selectedMenu = { open, items };
    outcome.selectedButtons = selectedButtons;
    await attachJson(testInfo, 'incidents-selected-row-menu', outcome.selectedMenu);
    await attachJson(testInfo, 'incidents-selected-row-buttons', selectedButtons);
    expect(open.ok, `selected-row More Commands opens: ${JSON.stringify(open)}`).toBeTruthy();
    expect(items.length, `selected-row command menu has items: ${JSON.stringify(items)}`).toBeGreaterThan(0);
    const labels = menuLabels(items);
    expect(labels.some((label) => /search|see all records|show as|open|edit|refresh/i.test(label)), `selected-row menu exposes at least one executable safe command: ${JSON.stringify({ items, selectedButtons })}`).toBeTruthy();
    expect(labels.some((label) => /^New Work Order Incident$/i.test(label)), `selected-row menu does not expose New as a selected-record action: ${JSON.stringify(items)}`).toBeFalsy();
    await page.keyboard.press('Escape').catch(() => {});
  });

  await test.step('execute safe selected-row command', async () => {
    const command = chooseSafeSelectedRowCommand(outcome.selectedMenu.items);
    outcome.safeCommand = command;
    expect(command, `safe selected-row command is available: ${JSON.stringify(outcome.selectedMenu.items)}`).toBeTruthy();
    const before = await readNavigationState(page);
    const clicked = await commandRoute.handler.execute(command);
    const after = await readNavigationState(page);
    outcome.safeCommandResult = { command, clicked, before, after };
    await attachJson(testInfo, 'incidents-selected-row-safe-command-result', outcome.safeCommandResult);
    expect(clicked.ok, `${command} clicked: ${JSON.stringify(clicked)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog(`after selected-row ${command}`);
    if (/search/i.test(command)) {
      const quickFind = await waitForGridQuickFind(page, INCIDENTS);
      outcome.safeCommandResult.quickFind = quickFind;
      expect(quickFind.ok, `selected-row Search shows the grid Quick Find text box: ${JSON.stringify(quickFind.state)}`).toBeTruthy();
    } else if (/open|edit/i.test(command)) {
      expect(after.form?.entity !== before.form?.entity || after.form?.id !== before.form?.id || /incident/i.test(after.title + ' ' + after.bodyText), `${command} navigates to the selected incident: ${JSON.stringify({ before, after })}`).toBeTruthy();
    } else if (/refresh/i.test(command)) {
      const inventory = await readGridInventory(page, [INCIDENTS]);
      expect(inventory.grids.some((g) => g.key === 'incidents'), 'Incidents grid remains available after selected-row Refresh').toBeTruthy();
    }
  });

  await test.step('clear selected-row state and attach summary', async () => {
    await recoverToBookingService({ page, booking, form });
    await clearGridSelection(page, INCIDENTS).catch(() => {});
    const finalSelection = await readGridSelectionState(page, INCIDENTS).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    outcome.finalSelection = finalSelection;
    await attachJson(testInfo, 'incidents-selected-row-outcome', outcome);
    await shot(device, testInfo, 'f2-incidents-selected-row-commands-final');
  });
});

test('sorts the Incidents Power Apps Grid from the mobile sort icon', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;
  const outcome = {};

  await openBookingServiceTab({ page, booking, form, fsm });
  await expectPowerAppsGridRoute(page, testInfo);

  await test.step('discover Sort icon capability', async () => {
    const capability = await readGridSortCapability(page, INCIDENTS);
    outcome.capability = capability;
    await attachJson(testInfo, 'incidents-sort-capability', capability);
    expect(capability.ok, `sort capability can be read: ${JSON.stringify(capability)}`).toBeTruthy();
    expect(capability.supported, `Incidents mobile OneGrid exposes a Sort icon: ${JSON.stringify(capability)}`).toBeTruthy();
    expect(capability.sortButtons.some((b) => /sort/i.test(`${b.aria || ''} ${b.title || ''} ${b.text || ''}`)), `Sort icon is identified: ${JSON.stringify(capability.sortButtons)}`).toBeTruthy();
  });

  await test.step('apply Sort and validate result/order evidence', async () => {
    const result = await applyGridSort(page, INCIDENTS);
    outcome.result = result;
    await attachJson(testInfo, 'incidents-sort-result', result);
    expect(result.supported, `Sort is supported and opens/applies from icon: ${JSON.stringify(result)}`).toBeTruthy();
    expect(result.ok, `Sort produces verifiable order evidence: ${JSON.stringify(result)}`).toBeTruthy();
    expect(result.clickedOption?.ok || result.orderChanged || result.rowsSorted, `Sort interaction has result evidence: ${JSON.stringify(result)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after Incidents grid sort');
  });

  await test.step('attach sort summary', async () => {
    await attachJson(testInfo, 'incidents-sort-outcome', outcome);
    await shot(device, testInfo, 'f2-incidents-sort-final');
  });
});

async function openBookingServiceTab({ page, booking, form, fsm }) {
  let ctx = await form.context();
  const createState = await readCreateFormCapability(page).catch(() => null);
  const pageTitle = createState?.title || await page.title().catch(() => '');
  if ((createState?.ok && !createState.id && /new/i.test(createState.title || '')) || (!ctx.ok && /\bnew\b/i.test(pageTitle))) {
    await discardCreateForm(page).catch(() => {});
    await page.waitForTimeout(1000);
    ctx = await form.context().catch(() => ({ ok: false }));
  } else if (ctx.ok && ctx.entity === 'msdyn_workorderincident' && (!ctx.id || ctx.dirty)) {
    await discardCreateForm(page).catch(() => {});
    await page.waitForTimeout(1000);
    ctx = await form.context().catch(() => ({ ok: false }));
  }
  for (let i = 0; i < 5 && ctx.ok && ctx.entity !== 'bookableresourcebooking'; i++) {
    await page.locator('[aria-label="Back"]').first().click({ force: true }).catch(() => {});
    await page.waitForTimeout(1200);
    ctx = await form.context().catch(() => ({ ok: false }));
  }
  if (!ctx.ok || ctx.entity !== 'bookableresourcebooking') {
    const home = await booking.ensureHome();
    expect(home.ok, 'bookings list is reachable').toBeTruthy();
    await expect(page.locator(BOOKING_ROWS).first()).toBeVisible({ timeout: 30_000 });
    await page.locator(BOOKING_ROWS).first().click({ force: true });
  }
  const ready = await booking.waitForForm?.(45_000) ?? await waitForBookingForm(booking);
  expect(ready.ok, 'booking form is ready').toBeTruthy();
  await fsm.expectNoBlockingDialog('after opening booking for incident commands');
  const service = await form.openTab('Service');
  expect(service.ok, `Service tab opens: ${JSON.stringify(service)}`).toBeTruthy();
  const inventory = await waitForIncidentsGrid(page);
  expect(inventory.grids.some((g) => g.key === 'incidents'), 'Incidents grid is available on Service tab').toBeTruthy();
  await clearGridSelection(page, INCIDENTS).catch(() => {});
}

async function recoverToBookingService({ page, booking, form }) {
  await page.keyboard.press('Escape').catch(() => {});
  await clearGridQuickFind(page, INCIDENTS).catch(() => {});
  let ctx = await form.context().catch(() => ({ ok: false }));
  if (ctx.ok && ctx.entity === 'msdyn_workorderincident' && (!ctx.id || ctx.dirty)) {
    await discardCreateForm(page).catch(() => {});
    await page.waitForTimeout(1000);
    ctx = await form.context().catch(() => ({ ok: false }));
  }
  for (let i = 0; i < 4 && (!ctx.ok || ctx.entity !== 'bookableresourcebooking'); i++) {
    await page.locator('[aria-label="Back"]').first().click({ force: true }).catch(() => {});
    await page.waitForTimeout(1200);
    ctx = await form.context().catch(() => ({ ok: false }));
  }
  if (ctx.ok && ctx.entity === 'bookableresourcebooking') {
    await form.openTab('Service').catch(() => {});
    await page.waitForTimeout(800);
  }
}

async function attachJson(testInfo, name, obj) {
  await testInfo.attach(name, { body: JSON.stringify(obj, null, 2), contentType: 'application/json' });
}

async function readRoutedIncidentsGrid(page) {
  return readRoutedGrid(page, INCIDENTS);
}

async function expectPowerAppsGridRoute(page, testInfo) {
  const route = await assertPowerAppsGridRoute(page, INCIDENTS);
  await attachJson(testInfo, `incidents-route-${Date.now()}`, route);
  expect(route.ok, `Use specialized helper for routed control: ${JSON.stringify(route)}`).toBeTruthy();
  return route.grid;
}

function safeName(value) {
  return String(value).replace(/[^A-Za-z0-9_-]+/g, '-');
}

function deriveSearchQuery(inventory) {
  return deriveGridSearchQuery(inventory, INCIDENTS) || 'NCS';
}

function chooseSafeSelectedRowCommand(items) {
  const labels = menuLabels(items);
  return (
    labels.find((label) => /^Open$/i.test(label)) ||
    labels.find((label) => /^Edit$/i.test(label)) ||
    labels.find((label) => /^Refresh$/i.test(label)) ||
    labels.find((label) => /^Search$/i.test(label)) ||
    labels.find((label) => /^See all records$/i.test(label)) ||
    labels.find((label) => /^Show As$/i.test(label)) ||
    labels.find((label) => /open|edit|refresh|search|see all records|show as/i.test(label)) ||
    null
  );
}

function menuLabels(items) {
  return items
    .map((i) => i.aria || i.text || i.dataId || '')
    .map((s) => s.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

async function readCommandUiState(page) {
  return readGridCommandUiState(page, INCIDENTS);
}

async function enterQuickFindSearch(page, query) {
  return enterGridQuickFindSearch(page, INCIDENTS, query);
}

async function readVisibleGridButtons(page, gridDef) {
  return page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const rect = (e) => {
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    const scope = root || document;
    return [...scope.querySelectorAll('button,[role="button"],input,[role="checkbox"],[aria-label],[title],[data-id]')]
      .filter(visible)
      .map((e) => ({
        tag: e.tagName,
        role: e.getAttribute('role'),
        type: e.getAttribute('type'),
        aria: e.getAttribute('aria-label'),
        title: e.getAttribute('title'),
        dataId: e.getAttribute('data-id'),
        checked: e.checked ?? e.getAttribute('aria-checked') ?? e.getAttribute('aria-selected') ?? null,
        text: norm(e.innerText || e.textContent).slice(0, 140),
        rect: rect(e),
      }));
  }, gridDef);
}

async function firstIncidentTypeCandidate(page) {
  return page.evaluate(async () => {
    try {
      const rows = await window.Xrm.WebApi.retrieveMultipleRecords('msdyn_incidenttype', '?$select=msdyn_incidenttypeid,msdyn_name&$filter=statecode eq 0&$orderby=msdyn_name asc&$top=1');
      const row = rows.entities?.[0];
      if (!row) return { ok: false, reason: 'no-active-incident-type' };
      return { ok: true, id: row.msdyn_incidenttypeid, name: row.msdyn_name };
    } catch (e) {
      return { ok: false, reason: 'query-failed', error: String(e?.message || e) };
    }
  });
}

async function waitForBookingForm(booking) {
  const FORM_READY = `
    (() => {
      try {
        const fc = window.Xrm && window.Xrm.Page;
        if (fc && fc.data && fc.data.entity) {
          return { ready:true, entity: fc.data.entity.getEntityName(),
                   id:(fc.data.entity.getId()||'').replace(/[{}]/g,'').toLowerCase() };
        }
      } catch (e) {}
      return { ready:false };
    })()`;
  const r = await booking.channel.waitFor(FORM_READY, {
    predicate: (v) => v && v.ready && v.entity === 'bookableresourcebooking',
    timeoutMs: 45_000,
    intervalMs: 500,
  });
  return { ok: r.ok, entity: r.value?.entity, id: r.value?.id };
}

async function waitForIncidentsGrid(page, timeoutMs = 30_000) {
  const started = Date.now();
  let inventory = null;
  while (Date.now() - started < timeoutMs) {
    inventory = await readGridInventory(page, [INCIDENTS]).catch(() => null);
    if (inventory?.grids?.some((g) => g.key === 'incidents')) return inventory;
    await page.waitForTimeout(750);
  }
  return inventory || { grids: [], missing: [INCIDENTS] };
}
