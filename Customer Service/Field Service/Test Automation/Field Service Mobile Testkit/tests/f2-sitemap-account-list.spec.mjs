// f2-sitemap-account-list.spec.mjs — sitemap/entity-list grid routing exemplars.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import {
  applyGridSort,
  clickOpenMenuItem,
  clearGridQuickFind,
  deriveGridSearchQuery,
  enterGridQuickFindSearch,
  openFirstGridRow,
  openGridMoreMenu,
  readGridInventory,
  readOpenMenuItems,
  renderGridInventoryMarkdown,
  routeForControlType,
  waitForGridQuickFind,
} from '../src/lib/index.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

const ACCOUNT_ENTITY = 'account';
const CONTACT_ENTITY = 'contact';
const ACCOUNT_LIST_KEY = 'accounts-sitemap-list';
const CONTACT_LIST_KEY = 'contacts-sitemap-list';
const SUPPORTED_ENTITY_LIST_ROUTES = new Set(['powerapps-grid-helper', 'readonly-grid-helper']);
const SUPPORTED_ACCOUNT_FORM_SUBGRID_ROUTES = new Set(['powerapps-grid-helper', 'standard-subgrid-helper']);

test('routes the Contact sitemap list through the Power Apps Grid helper', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;
  const outcome = {};
  let contactGridDef;

  await test.step('open Contact entity list', async () => {
    await booking.ensureHome().catch(() => {});
    const opened = await openEntityList(fsm, CONTACT_ENTITY);
    outcome.opened = opened;
    await attachJson(testInfo, 'contact-list-open-result', opened);
    expect(opened.ok, `Contact entity list opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening Contact list');
  });

  await test.step('discover Contact list OneGrid route', async () => {
    const discovered = await waitForEntityListGrid(page, CONTACT_ENTITY);
    outcome.discovered = discovered;
    await attachJson(testInfo, 'contact-list-discovered-grid', discovered);
    expect(discovered.ok, `Contact list grid is discovered: ${JSON.stringify(discovered)}`).toBeTruthy();
    contactGridDef = gridDefFromDiscovery(discovered.grid, {
      key: CONTACT_LIST_KEY,
      label: 'Contacts',
      entityName: CONTACT_ENTITY,
    });

    const inventory = await readGridInventory(page, [contactGridDef]);
    outcome.inventory = inventory;
    await attachGridInventory(testInfo, 'contact-list-grid-capability', inventory);
    const grid = inventory.grids.find((g) => g.key === CONTACT_LIST_KEY);
    expect(SUPPORTED_ENTITY_LIST_ROUTES.has(grid?.helperRoute), `Contact list routes to a supported model-driven grid helper: ${JSON.stringify(grid)}`).toBeTruthy();
    expect(entityListStateMatches({ title: inventory.title, bodyText: grid?.text }, CONTACT_ENTITY), `Contact list page state references contact: ${JSON.stringify({ title: inventory.title, domIdentity: grid?.domIdentity })}`).toBeTruthy();
    expect(grid?.capabilities?.hasRows, `Contact list has rows for route/open/sort validation: ${JSON.stringify(grid?.capabilities)}`).toBeTruthy();
    await shot(device, testInfo, 'f2-contact-list-grid');
  });

  await test.step('sort Contact list and open first row', async () => {
    const sort = await applyGridSort(page, contactGridDef);
    outcome.sort = sort;
    await attachJson(testInfo, 'contact-list-sort-result', sort);
    if (sort.supported) {
      expect(sort.ok, `Contact list Sort provides order evidence: ${JSON.stringify(sort)}`).toBeTruthy();
    }

    const currentCtx = await waitForFormContext(form, CONTACT_ENTITY, 1000);
    const opened = currentCtx.ok
      ? { ok: true, reason: 'already-on-contact-form-after-grid-interaction', after: currentCtx }
      : await openFirstGridRow(page, contactGridDef);
    outcome.rowOpen = opened;
    await attachJson(testInfo, 'contact-list-row-open-result', opened);
    expect(opened.ok, `open first Contact list row: ${JSON.stringify(opened)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening Contact record from list');
    const ctx = await waitForFormContext(form, CONTACT_ENTITY);
    outcome.recordContext = ctx;
    expect(ctx.ok, `opened Contact record has form context: ${JSON.stringify(ctx)}`).toBeTruthy();
    expect(ctx.entity, `opened record is a Contact: ${JSON.stringify(ctx)}`).toBe('contact');
    await shot(device, testInfo, 'f2-contact-list-open-row');
  });

  await test.step('attach Contact list summary', async () => {
    await attachJson(testInfo, 'contact-list-powerapps-grid-outcome', outcome);
  });
});

test('routes the Account sitemap list through the ReadOnlyGrid helper and checks Account form subgrids', async ({ fsm }, testInfo) => {
  const { device, page, booking, form } = fsm;
  const outcome = {};

  await test.step('open Account entity list', async () => {
    await booking.ensureHome().catch(() => {});
    const opened = await openEntityList(fsm, ACCOUNT_ENTITY);
    outcome.opened = opened;
    await attachJson(testInfo, 'account-list-open-result', opened);
    expect(opened.ok, `Account entity list opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening Account list');
  });

  let accountGridDef;
  await test.step('discover Account list rendered grid route', async () => {
    const discovered = await waitForEntityListGrid(page, ACCOUNT_ENTITY);
    outcome.discovered = discovered;
    await attachJson(testInfo, 'account-list-discovered-grid', discovered);
    expect(discovered.ok, `Account list grid is discovered: ${JSON.stringify(discovered)}`).toBeTruthy();
    accountGridDef = gridDefFromDiscovery(discovered.grid, {
      key: ACCOUNT_LIST_KEY,
      label: 'Accounts',
      entityName: ACCOUNT_ENTITY,
    });

    const inventory = await readGridInventory(page, [accountGridDef]);
    outcome.inventory = inventory;
    await attachGridInventory(testInfo, 'account-list-grid-capability', inventory);

    const grid = inventory.grids.find((g) => g.key === ACCOUNT_LIST_KEY);
    expect(SUPPORTED_ENTITY_LIST_ROUTES.has(grid?.helperRoute), `Account list routes to a supported model-driven grid helper: ${JSON.stringify(grid)}`).toBeTruthy();
    expect(entityListStateMatches({ title: inventory.title, bodyText: grid?.text }, ACCOUNT_ENTITY), `Account list page state references account: ${JSON.stringify({ title: inventory.title, domIdentity: grid?.domIdentity })}`).toBeTruthy();
    expect(grid?.capabilities?.hasRows, `Account list has rows for route/open/search validation: ${JSON.stringify(grid?.capabilities)}`).toBeTruthy();
    await shot(device, testInfo, 'f2-account-list-grid');
  });

  await test.step('execute safe Account list grid commands', async () => {
    const beforeInventory = await readGridInventory(page, [accountGridDef]);
    const grid = beforeInventory.grids.find((g) => g.key === ACCOUNT_LIST_KEY);
    if (grid?.helperRoute === 'readonly-grid-helper') {
      outcome.menu = { skipped: true, reason: 'readonly-grid-uses-row-more-options-not-onegrid-command-menu', helperRoute: grid.helperRoute };
      await attachJson(testInfo, 'account-list-command-menu', outcome.menu);
      return;
    }
    const query = deriveGridSearchQuery(beforeInventory, accountGridDef);
    outcome.commandQuery = query;
    const open = await openGridMoreMenu(page, accountGridDef, 0);
    const items = await readOpenMenuItems(page);
    outcome.menu = { open, items };
    await attachJson(testInfo, 'account-list-command-menu', outcome.menu);
    if (open.reason === 'more-command-not-found') {
      outcome.menu.skipped = true;
      outcome.menu.reason = 'powerapps-grid-more-command-not-exposed-in-this-mobile-configuration';
      return;
    }
    expect(open.ok, `Account list More Commands opens: ${JSON.stringify(open)}`).toBeTruthy();
    expect(items.length, `Account list command menu has items: ${JSON.stringify(items)}`).toBeGreaterThan(0);

    if (items.some((i) => labelMatches(i, 'Refresh'))) {
      const clicked = await clickOpenMenuItem(page, 'Refresh');
      outcome.refresh = clicked;
      expect(clicked.ok, `Account list Refresh executes: ${JSON.stringify(clicked)}`).toBeTruthy();
      await fsm.expectNoBlockingDialog('after Account list Refresh');
    }

    const searchAvailable = items.some((i) => labelMatches(i, 'Search'));
    await page.keyboard.press('Escape').catch(() => {});
    if (searchAvailable) {
      expect(query, 'Account list search validation has a query from an existing account row').toBeTruthy();
      const reopen = await openGridMoreMenu(page, accountGridDef, 0);
      expect(reopen.ok, `reopen Account list menu for Search: ${JSON.stringify(reopen)}`).toBeTruthy();
      const clicked = await clickOpenMenuItem(page, 'Search');
      expect(clicked.ok, `Account list Search executes: ${JSON.stringify(clicked)}`).toBeTruthy();
      const quickFind = await waitForGridQuickFind(page, accountGridDef);
      outcome.quickFind = quickFind;
      expect(quickFind.ok, `Account list Search shows grid Quick Find: ${JSON.stringify(quickFind.state)}`).toBeTruthy();
      const result = await enterGridQuickFindSearch(page, accountGridDef, query);
      outcome.searchResult = result;
      await attachJson(testInfo, 'account-list-search-result', result);
      expect(result.acceptedInput, `Account list Quick Find accepts ${query}: ${JSON.stringify(result)}`).toBeTruthy();
      await clearGridQuickFind(page, accountGridDef).catch(() => {});
    }
  });

  await test.step('sort Account list and open first row', async () => {
    const sort = await applyGridSort(page, accountGridDef);
    outcome.sort = sort;
    await attachJson(testInfo, 'account-list-sort-result', sort);
    if (sort.supported) {
      expect(sort.ok, `Account list Sort provides order evidence: ${JSON.stringify(sort)}`).toBeTruthy();
    }

    const opened = await openFirstGridRow(page, accountGridDef);
    outcome.rowOpen = opened;
    await attachJson(testInfo, 'account-list-row-open-result', opened);
    expect(opened.ok, `open first Account list row: ${JSON.stringify(opened)}`).toBeTruthy();
    await fsm.expectNoBlockingDialog('after opening Account record from list');
    const ctx = await waitForFormContext(form, ACCOUNT_ENTITY);
    outcome.recordContext = ctx;
    expect(ctx.ok, `opened Account record has form context: ${JSON.stringify(ctx)}`).toBeTruthy();
    expect(ctx.entity, `opened record is an Account: ${JSON.stringify(ctx)}`).toBe('account');
    await shot(device, testInfo, 'f2-account-list-open-row');
  });

  await test.step('discover Account form Contacts and Customer Assets subgrids', async () => {
    const accountSubgrids = await discoverAccountFormSubgrids({ page, form });
    outcome.accountSubgrids = accountSubgrids;
    await attachJson(testInfo, 'account-form-subgrid-discovery', accountSubgrids);
    expect(accountSubgrids.contacts, `Account form exposes Contacts subgrid: ${JSON.stringify(accountSubgrids)}`).toBeTruthy();
    expect(accountSubgrids.customerAssets, `Account form exposes Customer Assets subgrid: ${JSON.stringify(accountSubgrids)}`).toBeTruthy();

    for (const [key, grid] of Object.entries({ contacts: accountSubgrids.contacts, customerAssets: accountSubgrids.customerAssets })) {
      expect(SUPPORTED_ACCOUNT_FORM_SUBGRID_ROUTES.has(grid.helperRoute), `${key} subgrid routes to a supported subgrid helper: ${JSON.stringify(grid)}`).toBeTruthy();
    }
    await shot(device, testInfo, 'f2-account-form-subgrids');
  });

  await test.step('attach Account list summary', async () => {
    await attachJson(testInfo, 'account-list-grid-outcome', outcome);
  });
});

async function openEntityList(fsm, entityName) {
  return fsm.list.openSitemapTable(entityName);
}

async function waitForEntityListGrid(page, entityName, timeoutMs = 30_000) {
  const started = Date.now();
  let inventory = null;
  while (Date.now() - started < timeoutMs) {
    inventory = await readGridInventory(page, []).catch(() => null);
    const grids = inventory?.grids || [];
    const grid =
      grids.find((g) => gridMatchesEntity(g, entityName)) ||
      grids.find((g) => entityListContentMatches(g.text, entityName)) ||
      (grids.length === 1 &&
        entityListStateMatches({ title: inventory?.title, bodyText: grids[0]?.text }, entityName) &&
        entityListContentMatches(grids[0]?.text, entityName)
        ? grids[0]
        : null);
    if (grid) return { ok: true, grid, inventory };
    await page.waitForTimeout(750);
  }
  return { ok: false, reason: 'entity-grid-not-found', entityName, inventory };
}

function gridMatchesEntity(grid, entityName) {
  const hay = [
    grid?.key,
    grid?.controlName,
    grid?.dataId,
    grid?.lp,
    grid?.domIdentity?.controlName,
    grid?.domIdentity?.childEntity,
    grid?.domIdentity?.parentEntity,
    grid?.text,
  ].filter(Boolean).join(' ');
  return new RegExp(`\\b${entityName}s?\\b`, 'i').test(hay);
}

function gridDefFromDiscovery(grid, { key, label, entityName }) {
  return {
    key,
    label,
    controlName: grid.controlName || grid.domIdentity?.controlName || entityName,
    dataSetRoot: grid.dataId,
    kind: 'sitemap-list',
  };
}

function entityListStateMatches(state, entityName) {
  const hay = `${state.title || ''} ${state.bodyText || ''}`;
  if (entityName === 'account') return /\baccounts?\b/i.test(hay);
  if (entityName === 'contact') return /\bcontacts?\b/i.test(hay);
  return new RegExp(`\\b${entityName}s?\\b`, 'i').test(hay);
}

function entityListContentMatches(bodyText, entityName) {
  const text = String(bodyText || '');
  if (entityName === 'account') {
    return /\bActive Accounts\b/i.test(text) || (/\bAccount Name\b/i.test(text) && /\bMain Phone\b/i.test(text));
  }
  if (entityName === 'contact') {
    return /\bActive Contacts\b/i.test(text) || (/\bFull Name\b/i.test(text) && /\bEmail\b/i.test(text));
  }
  return new RegExp(`\\b${entityName}s?\\b`, 'i').test(text);
}

function labelMatches(item, expected) {
  return [item.aria, item.text, item.dataId]
    .filter(Boolean)
    .some((value) => value.replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase() === expected.toLowerCase());
}

async function discoverAccountFormSubgrids({ page, form }) {
  const snapshots = [];
  let best = await readAccountSubgridSnapshot(page, 'initial');
  snapshots.push(best);
  if (best.contacts && best.customerAssets) return { ...best, snapshots };

  const structure = await form.structure().catch(() => ({ ok: false, tabs: [] }));
  for (const tab of (structure.tabs || []).filter((t) => t.visible !== false)) {
    const opened = await form.openTab(tab.name).catch((e) => ({ ok: false, error: String(e?.message || e), tab }));
    await page.waitForTimeout(1200);
    const snapshot = await readAccountSubgridSnapshot(page, tab.name, opened);
    snapshots.push(snapshot);
    best = mergeAccountSubgridSnapshots(best, snapshot);
    if (best.contacts && best.customerAssets) return { ...best, snapshots, structure };
  }
  best = mergeAccountSubgridSnapshots(best, fallbackAccountSubgridsFromStructure(structure));
  return { ...best, snapshots, structure };
}

async function readAccountSubgridSnapshot(page, location, opened = null) {
  const inventory = await readGridInventory(page, []);
  const contacts = (inventory.grids || []).find((g) => gridMatchesAny(g, [/contacts?\b/i, /\bcontact\b/i]));
  const customerAssets = (inventory.grids || []).find((g) => gridMatchesAny(g, [/customer assets?/i, /msdyn_customerasset/i, /\bcustomerasset\b/i]));
  return {
    location,
    opened,
    title: inventory.title,
    contacts,
    customerAssets,
    gridSummaries: (inventory.grids || []).map((g) => ({
      controlName: g.controlName,
      dataId: g.dataId,
      helperRoute: g.helperRoute,
      childEntity: g.domIdentity?.childEntity,
      text: g.text,
      rowCount: g.capabilities?.rowCount,
    })),
  };
}

function mergeAccountSubgridSnapshots(left, right) {
  return {
    ...right,
    contacts: left.contacts || right.contacts,
    customerAssets: left.customerAssets || right.customerAssets,
  };
}

function gridMatchesAny(grid, patterns) {
  const hay = [
    grid?.expectedLabel,
    grid?.controlName,
    grid?.dataId,
    grid?.lp,
    grid?.domIdentity?.controlName,
    grid?.domIdentity?.childEntity,
    grid?.domIdentity?.parentEntity,
    grid?.text,
  ].filter(Boolean).join(' ');
  return patterns.some((pattern) => pattern.test(hay));
}

function fallbackAccountSubgridsFromStructure(structure) {
  const controls = structure?.controls || [];
  const toGrid = (control) => control ? {
    source: 'client-api-control',
    controlName: control.name,
    expectedLabel: control.label,
    clientApiControlType: control.type,
    helperRoute: routeForControlType(control.type),
    rendered: false,
    reason: 'subgrid-exposed-by-client-api-but-not-rendered-in-current-mobile-viewport',
  } : null;
  return {
    location: 'client-api-structure-fallback',
    contacts: toGrid(controls.find((c) => /^contacts$/i.test(c.name || '') || /^contacts$/i.test(c.label || ''))),
    customerAssets: toGrid(controls.find((c) => /customerassets/i.test(c.name || '') || /customer assets/i.test(c.label || ''))),
  };
}

async function waitForFormContext(form, entityName, timeoutMs = 30_000) {
  const started = Date.now();
  let ctx = null;
  while (Date.now() - started < timeoutMs) {
    ctx = await form.context().catch(() => ({ ok: false }));
    if (ctx.ok && (!entityName || ctx.entity === entityName)) return ctx;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return ctx || { ok: false, reason: 'form-context-timeout', entityName };
}

async function attachJson(testInfo, name, obj) {
  await testInfo.attach(name, { body: JSON.stringify(obj, null, 2), contentType: 'application/json' });
}

async function attachGridInventory(testInfo, name, inventory) {
  const markdown = renderGridInventoryMarkdown(inventory);
  const outDir = testInfo.outputPath(name);
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, `${name}.json`);
  const mdPath = join(outDir, `${name}.md`);
  writeFileSync(jsonPath, JSON.stringify(inventory, null, 2));
  writeFileSync(mdPath, markdown);
  await testInfo.attach(name, { body: markdown, contentType: 'text/markdown' });
  await testInfo.attach(`${name}-json`, { body: JSON.stringify(inventory, null, 2), contentType: 'application/json' });
  await testInfo.attach(`${name}-file`, { path: mdPath, contentType: 'text/markdown' });
  await testInfo.attach(`${name}-json-file`, { path: jsonPath, contentType: 'application/json' });
}
