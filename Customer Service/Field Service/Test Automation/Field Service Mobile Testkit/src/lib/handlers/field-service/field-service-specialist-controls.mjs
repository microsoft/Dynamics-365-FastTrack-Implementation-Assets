// fsm-specialist-control-support.mjs — Field Service concrete-control helpers.
//
// These helpers intentionally model Field Service controls by concrete control
// name (Service Task View Control, Service View Control, Product View Control),
// not as generic Power Apps Grid coverage.

import { routeForControlType, routeForDomIdentity } from '../../routers/control-routing.mjs';
import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { FsmBookingPage } from '../../core/fsm-booking-page.mjs';
import { PlaywrightEvalChannel } from '../../core/playwright-eval-channel.mjs';
import {
  cleanupDirtyFormBeforeNavigation,
  dismissMobileNavigationOverlays,
  navigateWithDirtyFormDiscard,
} from '../../core/playwright-mobile-overlays.mjs';
import {
  readServiceTaskViewControlState,
  toggleServiceTaskCompletionByCircle,
} from './service-task-view-control.mjs';
import {
  changeServiceDurationFromExpandedDetails,
  readServiceViewControlState,
  toggleServiceUsageByCircle,
} from './service-view-control.mjs';
import {
  changeProductQuantityByButtons,
  readProductViewControlState,
  toggleProductUsageByCircle,
} from './product-view-control.mjs';
export {
  cleanupDirtyFormBeforeNavigation,
  dismissMobileNavigationOverlays,
  navigateWithDirtyFormDiscard,
  changeServiceDurationFromExpandedDetails,
  readServiceViewControlState,
  toggleServiceUsageByCircle,
  changeProductQuantityByButtons,
  readProductViewControlState,
  toggleProductUsageByCircle,
};

export const BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS = {
  serviceTaskView: {
    key: 'serviceTaskView',
    label: 'Service Task View Control',
    tabLabel: 'SERVICE TASKS',
    todo: 'f2-control-specialist-service-tasks-complete',
    controlName: 'FsWorkOrderServiceTasksGrid',
    dataSetRoot: 'dataSetRoot_FsWorkOrderServiceTasksGrid',
    expectedEntity: 'msdyn_workorderservicetask',
    idField: 'msdyn_workorderservicetaskid',
    newCommandLabel: 'New Work Order Service Task',
    createFromNewCommand: true,
  },
  serviceView: {
    key: 'serviceView',
    label: 'Service View Control',
    tabLabel: 'SERVICES',
    todo: 'f2-control-specialist-services-complete',
    controlName: 'FsWorkOrderServicesGrid',
    dataSetRoot: 'dataSetRoot_FsWorkOrderServicesGrid',
    expectedEntity: 'msdyn_workorderservice',
    idField: 'msdyn_workorderserviceid',
    newCommandLabel: 'New Work Order Service',
    createFromNewCommand: true,
  },
  productView: {
    key: 'productView',
    label: 'Product View Control',
    tabLabel: 'PRODUCTS',
    todo: 'f2-control-specialist-products-complete',
    controlName: 'FsWorkOrderProductsGrid',
    dataSetRoot: 'dataSetRoot_FsWorkOrderProductsGrid',
    expectedEntity: 'msdyn_workorderproduct',
    idField: 'msdyn_workorderproductid',
    newCommandLabel: 'New Work Order Product',
    createFromNewCommand: true,
  },
};

export async function readSpecialistControl(page, controlDef) {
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
    const clientApiControlType = (() => {
      try {
        const c = window.Xrm?.Page?.getControl?.(def.controlName);
        return c?.getControlType?.() || null;
      } catch {
        return null;
      }
    })();
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root) {
      const serviceTab = document.querySelector('[data-id="tabpanel-fstab_service"]');
      return {
        ok: false,
        reason: 'control-root-not-found',
        def,
        clientApiControlType,
        title: document.title,
        visibleDatasetRoots: [...document.querySelectorAll('[data-id^="dataSetRoot_"]')]
          .filter(visible)
          .map((e) => ({
            dataId: e.getAttribute('data-id'),
            text: norm(e.innerText || e.textContent).slice(0, 120),
            rect: rect(e),
          }))
          .slice(0, 12),
        serviceTab: serviceTab ? {
          text: norm(serviceTab.innerText || serviceTab.textContent).slice(0, 500),
          scrollTop: serviceTab.scrollTop,
          scrollHeight: serviceTab.scrollHeight,
          clientHeight: serviceTab.clientHeight,
          rect: rect(serviceTab),
        } : null,
      };
    }

    const identityElement =
      root.closest('[data-lp-id]') ||
      root.closest('[data-id$="_container"]') ||
      root;
    const lp = identityElement.getAttribute('data-lp-id') || root.getAttribute('data-lp-id') || '';
    const dataId = identityElement.getAttribute('data-id') || root.getAttribute('data-id') || def.dataSetRoot;
    const lpParts = lp.split('|').filter(Boolean);
    const domIdentity = {
      dataId,
      lp,
      lpParts,
      family: lpParts[0] || null,
      controlName: lpParts[1] || dataId.match(/^dataSetRoot_(.+)$/)?.[1] || def.controlName,
      parentEntity: lpParts[2] || null,
      viewId: lpParts[3] || null,
      childEntity: lpParts[4] || null,
      relationship: lpParts[5] || null,
    };
    const rows = readRows(root);
    const text = norm(root.innerText || root.textContent || '');
    const route = routeForControlTypeInPage(clientApiControlType, domIdentity);
    const powerAppsGridIdentity = /PowerAppsOneGrid|powerapps_onegrid/i.test(`${clientApiControlType || ''} ${domIdentity.family || ''} ${domIdentity.dataId || ''}`);

    return {
      ok: true,
      key: def.key,
      label: def.label,
      tabLabel: def.tabLabel,
      controlName: def.controlName,
      dataSetRoot: def.dataSetRoot,
      clientApiControlType,
      domIdentity,
      route,
      powerAppsGridIdentity,
      rect: rect(root),
      text: text.slice(0, 500),
      capabilities: {
        hasRows: rows.length > 0,
        rowCount: rows.length,
        rowClickability: rows.some((r) => r.clickable),
        hasEmptyState: /no records|no data|empty/i.test(text),
        hasNewCommand: /\bnew\b/i.test(text),
      },
      sampleRows: rows.slice(0, 20),
    };

    function readRows(scope) {
      const rowSelector = 'a[data-id*="-ListItemContent_"],[data-id*="-ListItem_"],[role="row"],[role="button"][aria-label]';
      const structuralRows = [...scope.querySelectorAll(rowSelector)]
        .filter(visible)
        .map((row) => {
          const rowText = norm(row.innerText || row.textContent);
          const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), rowText].filter(Boolean).join(' ');
          const toolbarOnly = /^(select all|page \d+|go to|refresh|more options|more commands|ascending order|descending order|sort by\b)/i.test(rowText);
          const actionOnly = /MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands/i.test(hay);
          const createCommandOnly = /^(?:\+|＋)?\s*new work order/i.test(rowText) || /^new work order/i.test(row.getAttribute('aria-label') || '');
          const mixedSectionText = rowText.length > 250 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText);
          const hasRecordText = rowText
            .replace(/select all|1\s*-\s*1\s*of\s*1|page\s*\d+|[\uE000-\uF8FF]/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim().length >= 4;
          if (!hay || actionOnly || createCommandOnly || mixedSectionText || (toolbarOnly && !hasRecordText)) return null;
          return {
            aria: row.getAttribute('aria-label'),
            text: rowText.slice(0, 240),
            dataId: row.getAttribute('data-id'),
            role: row.getAttribute('role'),
            clickable: row.matches('a,[role="button"]') || Boolean(row.querySelector('a,[role="button"],[data-id*="-ListItemContent_"]')),
            rect: rect(row),
          };
        })
        .filter(Boolean)
        .filter((row, ix, arr) => arr.findIndex((r) => `${r.dataId}|${r.aria}|${r.text}` === `${row.dataId}|${row.aria}|${row.text}`) === ix);
      if (structuralRows.length) return structuralRows;

      return [...scope.querySelectorAll('div,span,[aria-label]')]
        .filter(visible)
        .map((row) => {
          const rowText = norm(row.getAttribute('aria-label') || row.innerText || row.textContent);
          const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), rowText].filter(Boolean).join(' ');
          if (!rowText || rowText === def.tabLabel || /^new work order/i.test(rowText) || /^select all$/i.test(rowText)) return null;
          if (rowText.length > 250 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText)) return null;
          if (/MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands|page \d+|ascending order|descending order/i.test(hay)) return null;
          if (row.querySelector('[aria-label],div,span') && [...row.querySelectorAll('[aria-label],div,span')].some((child) => child !== row && visible(child) && norm(child.getAttribute('aria-label') || child.innerText || child.textContent) === rowText)) return null;
          if (!/FSMTEST|Estimated|Used|Product|Service|Task|\d/.test(rowText)) return null;
          const clickTarget = row.closest('[role="button"],button,a,[data-id*="-ListItem_"],[data-id*="grid-container"]') || row;
          return {
            aria: row.getAttribute('aria-label'),
            text: rowText.slice(0, 240),
            dataId: row.getAttribute('data-id'),
            role: row.getAttribute('role'),
            clickable: true,
            clickTargetDataId: clickTarget.getAttribute('data-id'),
            rect: rect(clickTarget),
          };
        })
        .filter(Boolean)
        .filter((row, ix, arr) => arr.findIndex((r) => `${r.dataId}|${r.aria}|${r.text}` === `${row.dataId}|${row.aria}|${row.text}`) === ix);
    }

    function routeForControlTypeInPage(type, identity) {
      if (/PowerAppsOneGrid|powerapps_onegrid/i.test(`${type || ''} ${identity?.family || ''} ${identity?.dataId || ''}`)) {
        return 'powerapps-grid-helper';
      }
      if (String(type || '').startsWith('customsubgrid:')) return 'customsubgrid-helper';
      if (String(type || '').startsWith('customcontrol:')) return 'customcontrol-helper';
      if (type === 'subgrid') return 'standard-subgrid-helper';
      if (identity?.dataId?.startsWith?.('dataSetRoot_') || identity?.controlName === def.controlName) return 'field-service-specialist-control-helper';
      return 'dom-fallback';
    }
  }, controlDef);
}

export async function waitForSpecialistControl(page, controlDef, {
  timeoutMs = 30_000,
  requireRows = false,
} = {}) {
  const started = Date.now();
  let state = null;
  let scroll = null;
  while (Date.now() - started < timeoutMs) {
    state = await readSpecialistControl(page, controlDef).catch((error) => ({
      ok: false,
      reason: 'specialist-control-read-failed',
      error: String(error?.message || error),
    }));
    if (state.ok && (!requireRows || state.capabilities?.hasRows)) {
      return actionSuccess({
        state,
        scroll,
        elapsedMs: Date.now() - started,
      });
    }
    scroll = await scrollSpecialistControlIntoView(page, controlDef).catch((error) => ({
      ok: false,
      reason: 'specialist-control-scroll-failed',
      error: String(error?.message || error),
    }));
    await page.waitForTimeout(750);
  }
  return actionFailure('specialist-control-render-timeout', {
    control: controlDef.key,
    state,
    scroll,
    elapsedMs: Date.now() - started,
  });
}

export async function scrollSpecialistControlIntoView(page, controlDef) {
  const scrolled = await page.evaluate((def) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const root = document.querySelector(`[data-id="${def.dataSetRoot}"]`);
    if (root) {
      root.scrollIntoView({ block: 'center', inline: 'nearest' });
      return {
        ok: true,
        route: 'control-root',
        dataId: root.getAttribute('data-id'),
      };
    }
    const header = [...document.querySelectorAll('div,span,[aria-label],[role="heading"]')]
      .filter(visible)
      .find((element) =>
        normalize(element.getAttribute('aria-label') || element.innerText || element.textContent)
          .toUpperCase() === String(def.tabLabel || '').toUpperCase()
      );
    if (header) {
      header.scrollIntoView({ block: 'center', inline: 'nearest' });
      return {
        ok: false,
        route: 'section-header',
        text: normalize(header.getAttribute('aria-label') || header.innerText || header.textContent),
      };
    }
    const target =
      document.querySelector('[data-id="tabpanel-fstab_service"]') ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((element) => (element.getAttribute('data-id') || '').includes(def.controlName));
    target?.scrollIntoView({ block: 'center', inline: 'nearest' });
    const ratioByControl = { serviceTaskView: 0.15, serviceView: 0.48, productView: 0.72 };
    const ratio = ratioByControl[def.key] ?? 0.5;
    const moved = [
      document.querySelector('[data-id="tabpanel-fstab_service"]'),
      document.querySelector('[data-id="editFormRoot"]'),
      document.scrollingElement,
    ].filter(Boolean).map((element) => {
      const before = element.scrollTop || 0;
      const max = Math.max(
        0,
        (element.scrollHeight || 0) - (element.clientHeight || window.innerHeight),
      );
      if (max > 0) element.scrollTop = Math.round(max * ratio);
      return {
        dataId: element.getAttribute?.('data-id') || element.tagName,
        before,
        after: element.scrollTop || 0,
        max,
      };
    });
    return {
      ok: false,
      route: 'progressive-scroll',
      dataId: target?.getAttribute?.('data-id') || null,
      moved,
    };
  }, controlDef);
  await page.waitForTimeout(800);
  return scrolled;
}

export async function findBookingWithSpecialistFixture(page, controlDef, { top = 30 } = {}) {
  return page.evaluate(async ({ def, topCount }) => {
    try {
      const bookingQuery = `?$select=bookableresourcebookingid,name,_msdyn_workorder_value&$filter=_msdyn_workorder_value ne null&$orderby=starttime desc&$top=${topCount}`;
      const bookings = await window.Xrm.WebApi.retrieveMultipleRecords('bookableresourcebooking', bookingQuery);
      const attempts = [];
      for (const booking of bookings.entities || []) {
        const bookingId = booking.bookableresourcebookingid;
        const workOrderId = booking._msdyn_workorder_value;
        if (!bookingId || !workOrderId) continue;
        const childQuery = `?$select=${def.idField}&$filter=_msdyn_workorder_value eq ${workOrderId}&$top=1`;
        try {
          const children = await window.Xrm.WebApi.retrieveMultipleRecords(def.expectedEntity, childQuery);
          const child = children.entities?.[0] || null;
          attempts.push({
            bookingId,
            bookingName: booking.name || null,
            workOrderId,
            childCount: children.entities?.length || 0,
            childId: child?.[def.idField] || null,
          });
          if (child) {
            return {
              ok: true,
              bookingId,
              bookingName: booking.name || null,
              workOrderId,
              childEntity: def.expectedEntity,
              childId: child[def.idField],
              attempts,
            };
          }
        } catch (e) {
          attempts.push({
            bookingId,
            bookingName: booking.name || null,
            workOrderId,
            childEntity: def.expectedEntity,
            error: String(e?.message || e),
          });
        }
      }
      return { ok: false, reason: 'no-booking-with-child-fixture', control: def.key, childEntity: def.expectedEntity, attempts };
    } catch (e) {
      return { ok: false, reason: 'fixture-discovery-failed', control: def.key, error: String(e?.message || e) };
    }
  }, { def: controlDef, topCount: top });
}

export async function ensureSpecialistFixture(page, controlDef, { top = 30 } = {}) {
  const found = await findBookingWithSpecialistFixture(page, controlDef, { top });
  if (found.ok) return { ...found, created: false };
  const created =
    controlDef.key === 'productView'
      ? await createProductViewFixture(page, { attempts: found.attempts || [] })
      : controlDef.key === 'serviceTaskView' || controlDef.key === 'serviceView'
        ? await createServiceChildFixture(page, controlDef, { attempts: found.attempts || [] })
        : { ok: false, reason: 'fixture-create-not-supported', control: controlDef.key };
  if (!created.ok) return { ...found, created: false, createAttempt: created };
  const after = await findBookingWithSpecialistFixture(page, controlDef, { top });
  return { ...after, created: true, createAttempt: created, before: found };
}

async function createServiceChildFixture(page, controlDef, { attempts = [] } = {}) {
  return page.evaluate(async ({ def, bookingAttempts }) => {
    const now = Date.now();
    const firstBooking = bookingAttempts.find((a) => a.bookingId && a.workOrderId);
    if (!firstBooking) return { ok: false, reason: 'no-booking-workorder-for-fixture', attempts: bookingAttempts };
    const api = window.Xrm?.WebApi;
    if (!api) return { ok: false, reason: 'xrm-webapi-unavailable' };

    try {
      const payload = {
        msdyn_name: `FSMTEST ${def.newCommandLabel} Fixture ${now}`,
        'msdyn_workorder@odata.bind': await bind('msdyn_workorder', firstBooking.workOrderId),
      };

      if (def.key === 'serviceTaskView') {
        const taskType = await firstRecord('msdyn_servicetasktype');
        if (!taskType.ok) return { ok: false, reason: 'tasktype-candidate-unavailable', taskType, booking: firstBooking };
        payload['msdyn_tasktype@odata.bind'] = await bind('msdyn_servicetasktype', taskType.id);
      } else if (def.key === 'serviceView') {
        const service = await serviceProduct();
        if (!service.ok) return { ok: false, reason: 'service-product-candidate-unavailable', service, booking: firstBooking };
        payload['msdyn_service@odata.bind'] = await bind('product', service.id);
        if (service.uomId) payload['msdyn_unit@odata.bind'] = await bind('uom', service.uomId);
        payload.msdyn_duration = 15;
      }

      const result = await api.createRecord(def.expectedEntity, payload);
      return {
        ok: true,
        bookingId: firstBooking.bookingId,
        workOrderId: firstBooking.workOrderId,
        childEntity: def.expectedEntity,
        id: result.id,
        name: payload.msdyn_name,
        payloadKeys: Object.keys(payload),
      };
    } catch (e) {
      return { ok: false, reason: 'create-service-child-fixture-failed', booking: firstBooking, error: String(e?.message || e) };
    }

    async function serviceProduct() {
      const queries = [
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970002 and _defaultuomid_value ne null&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970002&$orderby=name asc&$top=1",
      ];
      const errors = [];
      for (const query of queries) {
        try {
          const rows = await api.retrieveMultipleRecords('product', query);
          const row = rows.entities?.[0];
          if (row?.productid) return { ok: true, id: row.productid, name: row.name || row.productid, uomId: row._defaultuomid_value || null, query };
        } catch (e) {
          errors.push({ query, error: String(e?.message || e) });
        }
      }
      const created = await createServiceProduct();
      if (created.ok) return created;
      return { ok: false, errors, created };
    }

    async function firstRecord(entityName) {
      let md = null;
      try {
        md = await window.Xrm.Utility.getEntityMetadata(entityName, []);
      } catch (e) {
        return { ok: false, reason: 'metadata-unavailable', entityName, error: String(e?.message || e) };
      }
      const idField = md.PrimaryIdAttribute;
      const nameField = md.PrimaryNameAttribute;
      const queries = [
        `?$select=${idField},${nameField}&$filter=statecode eq 0&$orderby=${nameField} asc&$top=1`,
        `?$select=${idField},${nameField}&$orderby=${nameField} asc&$top=1`,
        `?$select=${idField}&$top=1`,
      ];
      const errors = [];
      for (const query of queries) {
        try {
          const rows = await api.retrieveMultipleRecords(entityName, query);
          const row = rows.entities?.[0];
          if (row?.[idField]) return { ok: true, entityName, id: row[idField], name: row[nameField] || row[idField], query };
        } catch (e) {
          errors.push({ query, error: String(e?.message || e) });
        }
      }
      return { ok: false, reason: 'record-not-found', entityName, errors };
    }

    async function createServiceProduct() {
      try {
        const units = await api.retrieveMultipleRecords('uom', '?$select=uomid,name,_uomscheduleid_value&$top=1');
        const unit = units.entities?.[0];
        if (!unit?.uomid || !unit?._uomscheduleid_value) return { ok: false, reason: 'uom-candidate-unavailable' };
        const name = `FSMTEST Service Product ${Date.now()}`;
        const payload = {
          name,
          productnumber: `FSMTEST-SERVICE-${Date.now()}`,
          quantitydecimal: 2,
          msdyn_fieldserviceproducttype: 690970002,
          'defaultuomid@odata.bind': await bind('uom', unit.uomid),
          'defaultuomscheduleid@odata.bind': await bind('uomschedule', unit._uomscheduleid_value),
        };
        const product = await api.createRecord('product', payload);
        return {
          ok: true,
          id: product.id,
          name,
          uomId: unit.uomid,
          uomName: unit.name || unit.uomid,
          query: 'created-fsmtest-service-product',
          payloadKeys: Object.keys(payload),
        };
      } catch (e) {
        return { ok: false, reason: 'create-service-product-failed', error: String(e?.message || e) };
      }
    }

    async function bind(entityName, id) {
      const md = await window.Xrm.Utility.getEntityMetadata(entityName, []);
      return `/${md.EntitySetName}(${String(id).replace(/[{}]/g, '').toLowerCase()})`;
    }
  }, { def: controlDef, bookingAttempts: attempts });
}

async function createProductViewFixture(page, { attempts = [] } = {}) {
  return page.evaluate(async ({ bookingAttempts }) => {
    const now = Date.now();
    const firstBooking = bookingAttempts.find((a) => a.bookingId && a.workOrderId);
    if (!firstBooking) return { ok: false, reason: 'no-booking-workorder-for-product-fixture', attempts: bookingAttempts };

    const api = window.Xrm?.WebApi;
    if (!api) return { ok: false, reason: 'xrm-webapi-unavailable' };

    const product = await findProductCandidate(api);
    if (!product.ok) return { ok: false, reason: 'product-candidate-unavailable', product, booking: firstBooking };

    const workOrder = await retrieveWorkOrder(api, firstBooking.workOrderId);
    const base = {
      msdyn_name: `FSMTEST Product View ${now}`,
      msdyn_quantity: 1,
      'msdyn_workorder@odata.bind': `/msdyn_workorders(${firstBooking.workOrderId})`,
      'msdyn_product@odata.bind': `/products(${product.productid})`,
    };
    if (product.uomId) base['msdyn_unit@odata.bind'] = `/uoms(${product.uomId})`;
    if (workOrder.priceListId) base['msdyn_pricelist@odata.bind'] = `/pricelevels(${workOrder.priceListId})`;

    const payloads = [
      base,
      omit(base, ['msdyn_pricelist@odata.bind']),
      omit(base, ['msdyn_unit@odata.bind', 'msdyn_pricelist@odata.bind']),
    ];
    const errors = [];
    for (const payload of payloads) {
      try {
        const result = await api.createRecord('msdyn_workorderproduct', payload);
        return {
          ok: true,
          bookingId: firstBooking.bookingId,
          workOrderId: firstBooking.workOrderId,
          product,
          workOrder,
          payloadKeys: Object.keys(payload),
          id: result.id,
        };
      } catch (e) {
        errors.push({ payloadKeys: Object.keys(payload), error: String(e?.message || e) });
      }
    }
    return { ok: false, reason: 'create-workorderproduct-failed', booking: firstBooking, product, workOrder, errors };

    async function findProductCandidate(webApi) {
      const queries = [
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970001 and _defaultuomid_value ne null&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970001&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0&$orderby=name asc&$top=1",
      ];
      const errors = [];
      for (const query of queries) {
        try {
          const rows = await webApi.retrieveMultipleRecords('product', query);
          const row = rows.entities?.[0];
          if (row?.productid) {
            return {
              ok: true,
              productid: row.productid,
              name: row.name || null,
              uomId: row._defaultuomid_value || null,
              fieldServiceProductType: row.msdyn_fieldserviceproducttype ?? null,
              query,
            };
          }
        } catch (e) {
          errors.push({ query, error: String(e?.message || e) });
        }
      }
      return { ok: false, errors };
    }

    async function retrieveWorkOrder(webApi, workOrderId) {
      try {
        const row = await webApi.retrieveRecord('msdyn_workorder', workOrderId, '?$select=msdyn_name,_msdyn_pricelist_value');
        return {
          ok: true,
          id: workOrderId,
          name: row.msdyn_name || null,
          priceListId: row._msdyn_pricelist_value || null,
        };
      } catch (e) {
        return { ok: false, id: workOrderId, priceListId: null, error: String(e?.message || e) };
      }
    }

    function omit(obj, keys) {
      const skip = new Set(keys);
      return Object.fromEntries(Object.entries(obj).filter(([key]) => !skip.has(key)));
    }
  }, { bookingAttempts: attempts });
}

export async function openBookingById(page, bookingId) {
  const booking = new FsmBookingPage(new PlaywrightEvalChannel(page));
  return booking.openBookingById(bookingId, 45_000);
}

export async function openFirstSpecialistControlRow(page, controlDef, timeoutMs = 30000) {
  const before = await readNavigationState(page);
  const clicked = await page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const rowSelector = 'a[data-id*="-ListItemContent_"],[data-id*="-ListItem_"],[role="row"],[role="button"][aria-label]';
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root) return { ok: false, reason: 'control-root-not-found', control: def.key };
    let rows = [...root.querySelectorAll(rowSelector)]
      .filter(visible)
      .map((row) => {
        const rowText = norm(row.innerText || row.textContent);
        const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), rowText].join(' ');
        const toolbarOnly = /^(select all|page \d+|go to|refresh|more options|more commands|ascending order|descending order|sort by\b)/i.test(rowText);
        const actionOnly = /MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands/i.test(hay);
        const createCommandOnly = /^(?:\+|＋)?\s*new work order/i.test(rowText) || /^new work order/i.test(row.getAttribute('aria-label') || '');
        const mixedSectionText = rowText.length > 250 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText);
        const hasRecordText = rowText
          .replace(/select all|1\s*-\s*1\s*of\s*1|page\s*\d+|[\uE000-\uF8FF]/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim().length >= 4;
        if (!hay || actionOnly || createCommandOnly || mixedSectionText || (toolbarOnly && !hasRecordText)) return null;
        const dataId = row.getAttribute('data-id') || '';
        const score =
          (/-ListItem(Content)?_/i.test(dataId) ? 50 : 0) +
          (/grid-container/i.test(dataId) ? 20 : 0) +
          (row.matches('a,[role="button"]') ? 15 : 0) +
          ((row.getAttribute('aria-label') || '').length > 0 ? 10 : 0) -
          (/new work order/i.test(hay) ? 30 : 0);
        return { row, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.row);
    if (!rows.length) {
      rows = [...root.querySelectorAll('div,span,[aria-label]')]
        .filter(visible)
        .map((row) => {
          const rowText = norm(row.getAttribute('aria-label') || row.innerText || row.textContent);
          const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), rowText].filter(Boolean).join(' ');
          if (!rowText || rowText === def.tabLabel || /^new work order/i.test(rowText) || /^select all$/i.test(rowText)) return null;
          if (rowText.length > 250 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText)) return null;
          if (/MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands|page \d+|ascending order|descending order/i.test(hay)) return null;
          if (row.querySelector('[aria-label],div,span') && [...row.querySelectorAll('[aria-label],div,span')].some((child) => child !== row && visible(child) && norm(child.getAttribute('aria-label') || child.innerText || child.textContent) === rowText)) return null;
          if (!/FSMTEST|Estimated|Used|Product|Service|Task|\d/.test(rowText)) return null;
          const score = (/FSMTEST/i.test(rowText) ? 50 : 0) + (/Estimated|Used/i.test(rowText) ? 20 : 0) + (row.getAttribute('aria-label') ? 10 : 0);
          return { row, score };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .map((item) => item.row);
    }
    const row = rows[0];
    if (!row) return { ok: false, reason: 'row-not-found', control: def.key };
    const target = row.matches('a,[role="button"]')
      ? row
      : row.closest('[role="button"],button,a,[data-id*="-ListItem_"]') ||
        row.querySelector('a[data-id*="-ListItemContent_"],[data-id*="-ListItemContent_"],[role="button"]') ||
        row;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = target.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    return {
      ok: true,
      control: def.key,
      clicked: {
        aria: row.getAttribute('aria-label'),
        text: norm(row.innerText || row.textContent).slice(0, 160),
        targetDataId: target.getAttribute('data-id'),
        targetTag: target.tagName,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      },
    };
  }, controlDef);
  if (!clicked.ok) return { ...clicked, before };

  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readNavigationState(page);
    if (after.form?.entity && (after.form.entity !== before.form?.entity || after.form.id !== before.form?.id || after.title !== before.title)) {
      return { ok: true, before, after, ...clicked, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(500);
  }
  return { ok: false, reason: 'open-timeout', before, after, ...clicked, elapsedMs: Date.now() - started };
}

export async function openSpecialistNewCommand(page, controlDef, timeoutMs = 30000) {
  const before = await readNavigationState(page);
  let clicked = await clickSpecialistNewCommandInCurrentSurface(page, controlDef, { includeDocument: false });
  let seeAll = null;
  if (!clicked.ok && clicked.reason === 'new-command-not-found') {
    seeAll = await clickSpecialistSeeAll(page, controlDef);
    if (seeAll.ok) {
      await page.waitForTimeout(1500);
      clicked = await clickSpecialistNewCommandInCurrentSurface(page, controlDef, { includeDocument: true, routePrefix: 'see-all-expanded' });
    }
  }
  if (!clicked.ok) return { ...clicked, before, seeAll };

  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readNavigationState(page);
    if (after.form?.entity === controlDef.expectedEntity && !after.form.id) {
      return { ok: true, before, after, ...clicked, seeAll, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(500);
  }
  return { ...clicked, ok: false, reason: 'new-form-timeout', before, after, seeAll, elapsedMs: Date.now() - started };
}

async function clickSpecialistNewCommandInCurrentSurface(page, controlDef, { includeDocument = false, routePrefix = 'inline' } = {}) {
  return page.evaluate(({ def, includeDocument: includeDoc, routePrefix: route }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root && !includeDoc) return { ok: false, reason: 'control-root-not-found', control: def.key };
    root?.scrollIntoView({ block: 'center', inline: 'nearest' });
    const scope = includeDoc ? document : root;
    const label = def.newCommandLabel;
    const command = [...scope.querySelectorAll('button,[role="button"],a,div,span')]
      .filter(visible)
      .map((e) => {
        const text = norm(e.getAttribute('aria-label') || e.innerText || e.textContent);
        const exact = text === label || new RegExp(`^(?:\\+|＋)?\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i').test(text);
        const header = text.includes(label) && text.length <= label.length + 25;
        if (!exact && !header) return null;
        return { e, text, score: (exact ? 100 : 50) - Math.max(0, text.length - label.length) };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)[0]?.e;
    if (!command) {
      return {
        ok: false,
        reason: 'new-command-not-found',
        control: def.key,
        label,
        route,
        visibleCommands: [...scope.querySelectorAll('button,[role="button"],a,div,span')]
          .filter(visible)
          .map((e) => norm(e.getAttribute('aria-label') || e.innerText || e.textContent))
          .filter(Boolean)
          .slice(0, 30),
      };
    }
    const target = command.closest('button,[role="button"],a') || command;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = target.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    return {
      ok: true,
      control: def.key,
      clicked: label,
      route,
      text: norm(command.getAttribute('aria-label') || command.innerText || command.textContent),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    };
  }, { def: controlDef, includeDocument, routePrefix });
}

async function clickSpecialistSeeAll(page, controlDef) {
  return page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root) return { ok: false, reason: 'control-root-not-found', control: def.key };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });
    const seeAll = [...root.querySelectorAll('button,[role="button"],a,div,span')]
      .filter(visible)
      .map((e) => ({ e, text: norm(e.getAttribute('aria-label') || e.innerText || e.textContent) }))
      .filter((x) => /^see all$/i.test(x.text) || /see all records/i.test(x.text))
      .sort((a, b) => a.text.length - b.text.length)[0]?.e;
    if (!seeAll) return { ok: false, reason: 'see-all-not-found', control: def.key };
    const target = seeAll.closest('button,[role="button"],a') || seeAll;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = target.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    return {
      ok: true,
      control: def.key,
      clicked: 'See All',
      text: norm(seeAll.getAttribute('aria-label') || seeAll.innerText || seeAll.textContent),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    };
  }, controlDef);
}

export async function createCurrentSpecialistFormRecord(page, controlDef, { workOrderId = null, skipSave = false } = {}) {
  return page.evaluate(async ({ def, contextWorkOrderId, skipSaveAfterPrepare }) => {
    const trace = [];
    const api = window.Xrm?.WebApi;
    const P = window.Xrm?.Page;
    if (!api || !P?.data?.entity) return { ok: false, reason: 'xrm-form-unavailable', trace };
    const entity = P.data.entity.getEntityName?.();
    const createdName = `FSMTEST ${def.newCommandLabel} ${Date.now()}`;
    let displayName = createdName;
    const workOrder = await resolveWorkOrder(contextWorkOrderId);
    if (!workOrder.ok) return { ok: false, reason: 'workorder-context-unavailable', workOrder, trace };
    if (entity !== def.expectedEntity) {
      const fallback = await createViaWebApi(createdName, workOrder);
      if (fallback.ok) {
        return {
          ok: true,
          entity: def.expectedEntity,
          id: fallback.id,
          name: createdName,
          workOrder,
          route: 'webapi-after-new-command-parent-context',
          parentEntity: entity,
          readback: fallback.readback,
          trace,
        };
      }
      return { ok: false, reason: 'unexpected-create-entity', expected: def.expectedEntity, actual: entity, fallback, trace };
    }

    await setTextIfPresent('msdyn_name', createdName);
    await setLookupIfPresent('msdyn_workorder', { id: workOrder.id, name: workOrder.name || workOrder.id, entityType: 'msdyn_workorder' });

    if (def.key === 'serviceView') {
      const serviceProduct = await findServiceProduct();
      trace.push({ step: 'service-product-candidate', serviceProduct });
      if (serviceProduct.ok) {
        await setLookupIfPresent('msdyn_service', { id: serviceProduct.id, name: serviceProduct.name, entityType: 'product' });
        if (serviceProduct.uomId) {
          await setLookupIfPresent('msdyn_unit', { id: serviceProduct.uomId, name: serviceProduct.uomName || serviceProduct.uomId, entityType: 'uom' });
        }
      }
      await setScalarIfPresent('msdyn_quantity', 1);
      await setScalarIfPresent('msdyn_duration', 15);
    } else if (def.key === 'productView') {
      const product = await findWorkOrderProductProduct();
      trace.push({ step: 'workorder-product-candidate', product });
      if (product.ok) {
        displayName = product.name || displayName;
        await setLookupIfPresent('msdyn_product', { id: product.id, name: product.name, entityType: 'product' });
        if (product.uomId) {
          await setLookupIfPresent('msdyn_unit', { id: product.uomId, name: product.uomName || product.uomId, entityType: 'uom' });
        }
      }
      if (workOrder.priceListId) {
        await setLookupIfPresent('msdyn_pricelist', { id: workOrder.priceListId, name: workOrder.priceListName || workOrder.priceListId, entityType: 'pricelevel' });
      }
      await setScalarIfPresent('msdyn_estimatequantity', 1);
      await setScalarIfPresent('msdyn_quantity', 1);
      await delay(2_000);
    }

    const beforeRequired = snapshotRequired();
    for (const req of beforeRequired.filter((r) => !r.filled)) {
      const fill = await fillRequired(req);
      trace.push({ step: 'fill-required', field: req.name, fill });
    }
    const afterRequired = snapshotRequired();
    const unfilledRequired = afterRequired.filter((r) => !r.filled);
    if (unfilledRequired.length) {
      return { ok: false, reason: 'required-fields-unfilled', createdName, workOrder, beforeRequired, afterRequired, unfilledRequired, trace };
    }

    if (skipSaveAfterPrepare) {
      return {
        ok: true,
        pendingSave: true,
        entity: def.expectedEntity,
        id: null,
        name: createdName,
        displayName,
        workOrder,
        beforeRequired,
        afterRequired,
        serviceItem: serialiseValue(P.getAttribute?.('msdyn_service')?.getValue?.() || null),
        duration: P.getAttribute?.('msdyn_duration')?.getValue?.() ?? null,
        trace,
      };
    }

    let saveResult = null;
    try {
      saveResult = await new Promise((resolve, reject) => P.data.save().then(resolve, reject));
    } catch (e) {
      const fallback = await createViaWebApi(createdName, workOrder);
      if (fallback.ok) {
        return {
          ok: true,
          entity: def.expectedEntity,
          id: fallback.id,
          name: createdName,
          displayName,
          workOrder,
          route: 'webapi-fallback-after-form-save-failed',
          formSave: { ok: false, error: String(e?.message || e), notifications: readNotifications() },
          readback: fallback.readback,
          beforeRequired,
          afterRequired,
          trace,
        };
      }
      return { ok: false, reason: 'form-save-failed', createdName, workOrder, beforeRequired, afterRequired, saveError: String(e?.message || e), fallback, notifications: readNotifications(), trace };
    }

    const started = Date.now();
    let id = stripGuid(P.data.entity.getId?.());
    while (!id && Date.now() - started < 30000) {
      await delay(500);
      id = stripGuid(P.data.entity.getId?.());
    }
    if (!id) {
      return { ok: false, reason: 'saved-form-id-missing', createdName, workOrder, saveResult, notifications: readNotifications(), trace };
    }

    let readback = null;
    try {
      const select =
        def.key === 'productView'
          ? `${def.idField},msdyn_name,_msdyn_workorder_value,_msdyn_product_value,_msdyn_unit_value,msdyn_quantity`
          : `${def.idField},msdyn_name,_msdyn_workorder_value`;
      readback = await api.retrieveRecord(def.expectedEntity, id, `?$select=${select}`);
    } catch (e) {
      readback = { error: String(e?.message || e) };
    }
    return {
      ok: true,
      entity: def.expectedEntity,
      id,
      name: createdName,
      displayName,
      workOrder,
      saveResult,
      readback,
      beforeRequired,
      afterRequired,
      trace,
    };

    async function resolveWorkOrder(id) {
      const fromAttr = P.getAttribute?.('msdyn_workorder')?.getValue?.()?.[0];
      const workOrderId = stripGuid(fromAttr?.id || id);
      if (!workOrderId) return { ok: false, reason: 'missing-workorder-id' };
      try {
        const row = await api.retrieveRecord('msdyn_workorder', workOrderId, '?$select=msdyn_name,_msdyn_pricelist_value');
        return { ok: true, id: workOrderId, name: row.msdyn_name || fromAttr?.name || workOrderId, priceListId: row._msdyn_pricelist_value || null };
      } catch (e) {
        return { ok: true, id: workOrderId, name: fromAttr?.name || workOrderId, warning: String(e?.message || e) };
      }
    }

    function snapshotRequired() {
      const attrs = [];
      P.data.entity.attributes.forEach((a) => {
        const name = a.getName?.();
        if (!name || a.getRequiredLevel?.() !== 'required') return;
        const value = a.getValue?.();
        attrs.push({
          name,
          type: a.getAttributeType?.(),
          filled: value != null && !(Array.isArray(value) && value.length === 0),
          value: serialiseValue(value),
          lookupTypes: getLookupTypes(a),
        });
      });
      return attrs;
    }

    async function fillRequired(req) {
      if (req.filled) return { ok: true, skipped: 'already-filled' };
      if (req.type === 'lookup') {
        if (req.name === 'msdyn_workorder') {
          return setLookup(req.name, { id: workOrder.id, name: workOrder.name || workOrder.id, entityType: 'msdyn_workorder' });
        }
        if (req.name === 'msdyn_unit') {
          const unit = await findFirstRecord('uom', { preferNameField: 'name' });
          if (unit.ok) return setLookup(req.name, { id: unit.id, name: unit.name, entityType: 'uom' });
          return unit;
        }
        if (req.name === 'msdyn_tasktype') {
          const taskType = await findFirstRecord('msdyn_servicetasktype');
          if (taskType.ok) return setLookup(req.name, { id: taskType.id, name: taskType.name, entityType: 'msdyn_servicetasktype' });
          return taskType;
        }
        if (req.name === 'msdyn_product') {
          const product = await findWorkOrderProductProduct();
          if (product.ok) return setLookup(req.name, { id: product.id, name: product.name, entityType: 'product' });
          return product;
        }
        if (req.name === 'msdyn_pricelist') {
          if (workOrder.priceListId) return setLookup(req.name, { id: workOrder.priceListId, name: workOrder.priceListName || workOrder.priceListId, entityType: 'pricelevel' });
          const priceList = await findFirstRecord('pricelevel', { preferNameField: 'name' });
          if (priceList.ok) return setLookup(req.name, { id: priceList.id, name: priceList.name, entityType: 'pricelevel' });
          return priceList;
        }
        const lookupType = req.lookupTypes?.[0];
        if (!lookupType) return { ok: false, reason: 'lookup-type-unavailable', req };
        const candidate = await findFirstRecord(lookupType);
        if (!candidate.ok) return candidate;
        return setLookup(req.name, { id: candidate.id, name: candidate.name, entityType: lookupType });
      }
      if (req.type === 'string' || req.type === 'memo') return setText(req.name, `${createdName} ${req.name}`);
      if (req.type === 'integer' || req.type === 'decimal' || req.type === 'double' || req.type === 'money') return setScalar(req.name, 1);
      if (req.type === 'datetime') return setScalar(req.name, new Date());
      if (req.type === 'optionset') return setFirstOption(req.name);
      if (req.type === 'boolean') return { ok: true, skipped: 'boolean-default-accepted' };
      return { ok: false, reason: 'unsupported-required-type', req };
    }

    async function findServiceProduct() {
      const existingService = await serviceProductFromExistingWorkOrderService();
      if (existingService.ok) return existingService;
      const queries = [
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970002 and _defaultuomid_value ne null&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970002&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and _defaultuomid_value ne null&$orderby=name asc&$top=1",
      ];
      const errors = [];
      for (const query of queries) {
        try {
          const rows = await api.retrieveMultipleRecords('product', query);
          const row = rows.entities?.[0];
          if (row?.productid) {
            let uomName = null;
            if (row._defaultuomid_value) {
              try {
                const uom = await api.retrieveRecord('uom', row._defaultuomid_value, '?$select=name');
                uomName = uom.name || null;
              } catch {}
            }
            return { ok: true, id: row.productid, name: row.name || row.productid, uomId: row._defaultuomid_value || null, uomName, query };
          }
        } catch (e) {
          errors.push({ query, error: String(e?.message || e) });
        }
      }
      const created = await createServiceProduct();
      if (created.ok) return created;
      return { ok: false, reason: 'service-product-not-found', errors, created };
    }

    async function findWorkOrderProductProduct() {
      const queries = [
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970001 and _defaultuomid_value ne null&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970000 and _defaultuomid_value ne null&$orderby=name asc&$top=1",
        "?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq 690970001&$orderby=name asc&$top=1",
      ];
      const errors = [];
      for (const query of queries) {
        try {
          const rows = await api.retrieveMultipleRecords('product', query);
          const row = rows.entities?.[0];
          if (row?.productid) {
            let uomName = null;
            if (row._defaultuomid_value) {
              try {
                const uom = await api.retrieveRecord('uom', row._defaultuomid_value, '?$select=name');
                uomName = uom.name || null;
              } catch {}
            }
            return {
              ok: true,
              id: row.productid,
              name: row.name || row.productid,
              uomId: row._defaultuomid_value || null,
              uomName,
              fieldServiceProductType: row.msdyn_fieldserviceproducttype ?? null,
              query,
            };
          }
        } catch (e) {
          errors.push({ query, error: String(e?.message || e) });
        }
      }
      const created = await createNonInventoryProduct();
      if (created.ok) return created;
      return { ok: false, reason: 'workorder-product-candidate-not-found', errors, created };
    }

    async function serviceProductFromExistingWorkOrderService() {
      try {
        const rows = await api.retrieveMultipleRecords('msdyn_workorderservice', '?$select=_msdyn_service_value,_msdyn_unit_value&$filter=_msdyn_service_value ne null&$top=1');
        const row = rows.entities?.[0];
        if (!row?._msdyn_service_value) return { ok: false, reason: 'existing-workorderservice-service-missing' };
        let productName = row['_msdyn_service_value@OData.Community.Display.V1.FormattedValue'] || row._msdyn_service_value;
        let uomName = row['_msdyn_unit_value@OData.Community.Display.V1.FormattedValue'] || row._msdyn_unit_value || null;
        try {
          const product = await api.retrieveRecord('product', row._msdyn_service_value, '?$select=name,_defaultuomid_value');
          productName = product.name || productName;
          if (!row._msdyn_unit_value && product._defaultuomid_value) {
            row._msdyn_unit_value = product._defaultuomid_value;
            uomName = product['_defaultuomid_value@OData.Community.Display.V1.FormattedValue'] || product._defaultuomid_value;
          }
        } catch {}
        return {
          ok: true,
          id: row._msdyn_service_value,
          name: productName,
          uomId: row._msdyn_unit_value || null,
          uomName,
          query: 'existing-msdyn_workorderservice',
        };
      } catch (e) {
        return { ok: false, reason: 'existing-workorderservice-query-failed', error: String(e?.message || e) };
      }
    }

    async function createServiceProduct() {
      try {
        const units = await api.retrieveMultipleRecords('uom', '?$select=uomid,name,_uomscheduleid_value&$top=1');
        const unit = units.entities?.[0];
        if (!unit?.uomid || !unit?._uomscheduleid_value) return { ok: false, reason: 'uom-candidate-unavailable' };
        const name = `FSMTEST Service Product ${Date.now()}`;
        const payload = {
          name,
          productnumber: `FSMTEST-SERVICE-${Date.now()}`,
          quantitydecimal: 2,
          msdyn_fieldserviceproducttype: 690970002,
          'defaultuomid@odata.bind': await bind('uom', unit.uomid),
          'defaultuomscheduleid@odata.bind': await bind('uomschedule', unit._uomscheduleid_value),
        };
        const product = await api.createRecord('product', payload);
        return {
          ok: true,
          id: product.id,
          name,
          uomId: unit.uomid,
          uomName: unit.name || unit.uomid,
          query: 'created-fsmtest-service-product',
          payloadKeys: Object.keys(payload),
        };
      } catch (e) {
        return { ok: false, reason: 'create-service-product-failed', error: String(e?.message || e) };
      }

      async function createNonInventoryProduct() {
        try {
          const units = await api.retrieveMultipleRecords('uom', '?$select=uomid,name,_uomscheduleid_value&$top=1');
          const unit = units.entities?.[0];
          if (!unit?.uomid || !unit?._uomscheduleid_value) return { ok: false, reason: 'uom-candidate-unavailable' };
          const name = `FSMTEST Non Inventory Product ${Date.now()}`;
          const payload = {
            name,
            productnumber: `FSMTEST-PRODUCT-${Date.now()}`,
            quantitydecimal: 2,
            msdyn_fieldserviceproducttype: 690970001,
            'defaultuomid@odata.bind': await bind('uom', unit.uomid),
            'defaultuomscheduleid@odata.bind': await bind('uomschedule', unit._uomscheduleid_value),
          };
          const product = await api.createRecord('product', payload);
          return {
            ok: true,
            id: product.id,
            name,
            uomId: unit.uomid,
            uomName: unit.name || unit.uomid,
            fieldServiceProductType: 690970001,
            query: 'created-fsmtest-non-inventory-product',
            payloadKeys: Object.keys(payload),
          };
        } catch (e) {
          return { ok: false, reason: 'create-non-inventory-product-failed', error: String(e?.message || e) };
        }
      }
    }

    async function createViaWebApi(name, workOrderRef) {
      try {
        const payload = {
          msdyn_name: name,
          'msdyn_workorder@odata.bind': await bind('msdyn_workorder', workOrderRef.id),
        };
        let payloads = [payload];
        if (def.key === 'serviceTaskView') {
          const taskType = await findFirstRecord('msdyn_servicetasktype');
          if (!taskType.ok) return { ok: false, reason: 'tasktype-candidate-unavailable', taskType };
          payload['msdyn_tasktype@odata.bind'] = await bind('msdyn_servicetasktype', taskType.id);
        } else if (def.key === 'serviceView') {
          const service = await findServiceProduct();
          if (!service.ok) return { ok: false, reason: 'service-product-candidate-unavailable', service };
          payload['msdyn_service@odata.bind'] = await bind('product', service.id);
          if (service.uomId) payload['msdyn_unit@odata.bind'] = await bind('uom', service.uomId);
          if (workOrderRef.priceListId) payload['msdyn_pricelist@odata.bind'] = await bind('pricelevel', workOrderRef.priceListId);
          payload.msdyn_linestatus = 690970000;
          payload.msdyn_duration = 15;
          payload.msdyn_unitcost = 1;
          payload.msdyn_totalcost = 1;
          payloads = [
            payload,
            omit(payload, ['msdyn_unitcost', 'msdyn_totalcost']),
            omit(payload, ['msdyn_pricelist@odata.bind', 'msdyn_unitcost', 'msdyn_totalcost']),
            omit(payload, ['msdyn_pricelist@odata.bind', 'msdyn_linestatus', 'msdyn_unitcost', 'msdyn_totalcost']),
            omit(payload, ['msdyn_pricelist@odata.bind', 'msdyn_linestatus', 'msdyn_duration', 'msdyn_unitcost', 'msdyn_totalcost']),
          ];
        } else if (def.key === 'productView') {
          const product = await findWorkOrderProductProduct();
          if (!product.ok) return { ok: false, reason: 'workorder-product-candidate-unavailable', product };
          payload['msdyn_product@odata.bind'] = await bind('product', product.id);
          payload.msdyn_quantity = 1;
          if (product.uomId) payload['msdyn_unit@odata.bind'] = await bind('uom', product.uomId);
          if (workOrderRef.priceListId) payload['msdyn_pricelist@odata.bind'] = await bind('pricelevel', workOrderRef.priceListId);
          payloads = [
            payload,
            omit(payload, ['msdyn_pricelist@odata.bind']),
            omit(payload, ['msdyn_unit@odata.bind', 'msdyn_pricelist@odata.bind']),
          ];
        } else {
          return { ok: false, reason: 'webapi-fallback-not-supported', control: def.key };
        }
        const errors = [];
        for (const candidate of payloads) {
          try {
            const created = await api.createRecord(def.expectedEntity, candidate);
            const id = stripGuid(created.id);
            let readback = null;
            try {
              readback = await api.retrieveRecord(def.expectedEntity, id, `?$select=${def.idField},msdyn_name,_msdyn_workorder_value`);
            } catch (e) {
              readback = { error: String(e?.message || e) };
            }
            return { ok: true, id, payloadKeys: Object.keys(candidate), readback };
          } catch (e) {
            errors.push({ payloadKeys: Object.keys(candidate), error: String(e?.message || e), errorJson: safeJson(e) });
          }
        }
        return { ok: false, reason: 'webapi-create-attempts-failed', errors };
      } catch (e) {
        return { ok: false, reason: 'webapi-create-failed', error: String(e?.message || e) };
      }
    }

    async function findFirstRecord(entityName, { preferNameField = null } = {}) {
      let md = null;
      try {
        md = await window.Xrm.Utility.getEntityMetadata(entityName, []);
      } catch (e) {
        return { ok: false, reason: 'metadata-unavailable', entityName, error: String(e?.message || e) };
      }
      const idField = md.PrimaryIdAttribute;
      const nameField = preferNameField || md.PrimaryNameAttribute;
      const queries = [
        `?$select=${idField},${nameField}&$filter=statecode eq 0&$orderby=${nameField} asc&$top=1`,
        `?$select=${idField},${nameField}&$orderby=${nameField} asc&$top=1`,
        `?$select=${idField}&$top=1`,
      ];
      const errors = [];
      for (const query of queries) {
        try {
          const rows = await api.retrieveMultipleRecords(entityName, query);
          const row = rows.entities?.[0];
          if (row?.[idField]) return { ok: true, entityName, id: row[idField], name: row[nameField] || row[idField], query };
        } catch (e) {
          errors.push({ query, error: String(e?.message || e) });
        }
      }
      return { ok: false, reason: 'candidate-not-found', entityName, idField, nameField, errors };
    }

    async function setTextIfPresent(name, value) {
      const attr = P.getAttribute?.(name);
      if (!attr) return { ok: true, skipped: 'field-missing', field: name };
      return setText(name, value);
    }

    async function setScalarIfPresent(name, value) {
      const attr = P.getAttribute?.(name);
      if (!attr) return { ok: true, skipped: 'field-missing', field: name };
      return setScalar(name, value);
    }

    async function setLookupIfPresent(name, target) {
      const attr = P.getAttribute?.(name);
      if (!attr) return { ok: true, skipped: 'field-missing', field: name };
      return setLookup(name, target);
    }

    function setText(name, value) {
      return setScalar(name, value);
    }

    function setScalar(name, value) {
      const attr = P.getAttribute?.(name);
      if (!attr) return { ok: false, reason: 'field-missing', field: name };
      attr.setValue(value);
      attr.fireOnChange?.();
      return { ok: true, field: name, value: serialiseValue(value) };
    }

    function setLookup(name, target) {
      const attr = P.getAttribute?.(name);
      if (!attr) return { ok: false, reason: 'field-missing', field: name };
      attr.setValue([{ id: `{${stripGuid(target.id)}}`, name: target.name || target.id, entityType: target.entityType }]);
      attr.fireOnChange?.();
      return { ok: true, field: name, target: { ...target, id: stripGuid(target.id) } };
    }

    function setFirstOption(name) {
      const attr = P.getAttribute?.(name);
      const opts = attr?.getOptions?.() || [];
      const option = opts.find((o) => o.value != null && o.value !== -1);
      if (!attr || !option) return { ok: false, reason: 'option-unavailable', field: name, options: opts.map((o) => ({ value: o.value, text: o.text })) };
      attr.setValue(option.value);
      attr.fireOnChange?.();
      return { ok: true, field: name, option: { value: option.value, text: option.text } };
    }

    function omit(obj, keys) {
      const skip = new Set(keys);
      return Object.fromEntries(Object.entries(obj).filter(([key]) => !skip.has(key)));
    }

    function safeJson(value) {
      try {
        return JSON.stringify(value);
      } catch {
        return null;
      }
    }

    async function bind(entityName, id) {
      const md = await window.Xrm.Utility.getEntityMetadata(entityName, []);
      return `/${md.EntitySetName}(${stripGuid(id)})`;
    }

    function getLookupTypes(attr) {
      try {
        return attr.getLookupTypes?.() || [];
      } catch {
        return [];
      }
    }

    function readNotifications() {
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      return [...document.querySelectorAll('[data-id*="notification"],[class*="notification"],[role="alert"]')]
        .map((el) => norm(el.textContent))
        .filter(Boolean)
        .slice(0, 20);
    }

    function serialiseValue(value) {
      if (value instanceof Date) return value.toISOString();
      if (Array.isArray(value)) return value.map((v) => ({ ...v, id: stripGuid(v.id) }));
      return value;
    }

    function stripGuid(value) {
      return String(value || '').replace(/[{}]/g, '').toLowerCase();
    }

    function delay(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
  }, { def: controlDef, contextWorkOrderId: workOrderId, skipSaveAfterPrepare: skipSave });
}

export async function saveCurrentSpecialistFormRecord(page, controlDef, prepared = {}) {
  return page.evaluate(async ({ def, preparedRecord }) => {
    const P = window.Xrm?.Page;
    const api = window.Xrm?.WebApi;
    if (!P?.data?.entity || !api) return { ok: false, reason: 'xrm-form-unavailable' };
    const entity = P.data.entity.getEntityName?.();
    if (entity !== def.expectedEntity) return { ok: false, reason: 'unexpected-save-entity', expected: def.expectedEntity, actual: entity, prepared: preparedRecord };
    const name = P.getAttribute?.('msdyn_name')?.getValue?.() || preparedRecord.name || null;
    const beforeSave = {
      serviceItem: serialiseValue(P.getAttribute?.('msdyn_service')?.getValue?.() || null),
      duration: P.getAttribute?.('msdyn_duration')?.getValue?.() ?? null,
    };
    try {
      await new Promise((resolve, reject) => P.data.save().then(resolve, reject));
    } catch (e) {
      return { ok: false, reason: 'form-save-failed', error: String(e?.message || e), prepared: preparedRecord, beforeSave, notifications: readNotifications() };
    }
    const started = Date.now();
    let id = stripGuid(P.data.entity.getId?.());
    while (!id && Date.now() - started < 30000) {
      await delay(500);
      id = stripGuid(P.data.entity.getId?.());
    }
    if (!id) return { ok: false, reason: 'saved-record-id-not-assigned', prepared: preparedRecord, beforeSave };
    let readback = null;
    try {
      const select =
        def.key === 'serviceView'
          ? `${def.idField},msdyn_name,_msdyn_workorder_value,_msdyn_service_value,msdyn_duration`
          : def.key === 'productView'
            ? `${def.idField},msdyn_name,_msdyn_workorder_value,_msdyn_product_value,_msdyn_unit_value,msdyn_quantity`
          : `${def.idField},msdyn_name,_msdyn_workorder_value`;
      readback = await api.retrieveRecord(def.expectedEntity, id, `?$select=${select}`);
    } catch (e) {
      readback = { error: String(e?.message || e) };
    }
    return { ok: true, entity, id, name, route: 'form-save-after-ui-preparation', prepared: preparedRecord, beforeSave, readback };

    function readNotifications() {
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      return [...document.querySelectorAll('[data-id*="notification"],[class*="notification"],[role="alert"]')]
        .map((el) => norm(el.textContent))
        .filter(Boolean)
        .slice(0, 20);
    }

    function serialiseValue(value) {
      if (value instanceof Date) return value.toISOString();
      if (Array.isArray(value)) return value.map((v) => ({ ...v, id: stripGuid(v.id) }));
      return value;
    }

    function stripGuid(value) {
      return String(value || '').replace(/[{}]/g, '').toLowerCase();
    }

    function delay(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
  }, { def: controlDef, preparedRecord: prepared });
}

export async function refreshSpecialistControl(page, controlDef) {
  return page.evaluate((def) => {
    try {
      const control = window.Xrm?.Page?.getControl?.(def.controlName);
      control?.refresh?.();
      return { ok: true, controlName: def.controlName, route: control?.refresh ? 'client-api-refresh' : 'client-api-no-refresh-method' };
    } catch (e) {
      return { ok: false, controlName: def.controlName, error: String(e?.message || e) };
    }
  }, controlDef);
}

export async function waitForSpecialistControlRowText(page, controlDef, text, timeoutMs = 30000) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    state = await readSpecialistControl(page, controlDef).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    const row = state?.sampleRows?.find((r) => `${r.aria || ''} ${r.text || ''}`.toLowerCase().includes(String(text).toLowerCase()));
    if (row) return { ok: true, row, state, elapsedMs: Date.now() - started };
    if (state?.text?.toLowerCase?.().includes(String(text).toLowerCase())) {
      return { ok: true, row: { text, route: 'control-text' }, state, elapsedMs: Date.now() - started };
    }
    await refreshSpecialistControl(page, controlDef).catch(() => {});
    await page.waitForTimeout(1000);
  }
  return { ok: false, reason: 'row-text-not-found', text, state, elapsedMs: Date.now() - started };
}

export async function completeServiceTaskByCircle(page, controlDef, { text, recordId, timeoutMs = 30000 } = {}) {
  if (controlDef.key !== 'serviceTaskView') {
    return { ok: false, reason: 'not-service-task-view-control', control: controlDef.key };
  }
  const readBefore = await readServiceTaskViewControlState(page, { taskName: text, recordId });
  const toggledComplete = await toggleServiceTaskCompletionByCircle(page, { taskName: text, recordId, timeoutMs });
  const toggledBack = toggledComplete.ok
    ? await toggleServiceTaskCompletionByCircle(page, { taskName: text, recordId, timeoutMs })
    : { ok: false, skipped: 'first-toggle-failed' };
  return {
    ok: readBefore.ok && toggledComplete.ok && toggledBack.ok,
    note: 'Service Task grid completionRate is read from the rendered grid title, not computed from rows',
    readBefore,
    toggledComplete,
    toggledBack,
  };
}

export async function exerciseProductViewRowControls(page, controlDef, { text, recordId, timeoutMs = 30000 } = {}) {
  if (controlDef.key !== 'productView') {
    return { ok: false, reason: 'not-product-view-control', control: controlDef.key };
  }
  const readBefore = await readProductViewControlState(page, { productName: text, recordId });
  const toggledUsed = await toggleProductUsageByCircle(page, { productName: text, recordId, timeoutMs });
  const quantityChanged = toggledUsed.ok
    ? await changeProductQuantityByButtons(page, { productName: text, recordId, timeoutMs })
    : { ok: false, skipped: 'first-toggle-failed' };
  const toggledBack = toggledUsed.ok
    ? await toggleProductUsageByCircle(page, { productName: text, recordId, timeoutMs })
    : { ok: false, skipped: 'first-toggle-failed' };
  return {
    ok: readBefore.ok && toggledUsed.ok && toggledBack.ok && quantityChanged.ok,
    note: 'Product View Control coverage requires row check-circle toggle and row-level quantity +/- buttons, not just create/save/open.',
    readBefore,
    toggledUsed,
    quantityChanged,
    toggledBack,
  };
}

export async function exerciseServiceViewExpandedDetails(page, controlDef, { text, recordId, timeoutMs = 30000 } = {}) {
  if (controlDef.key !== 'serviceView') {
    return { ok: false, reason: 'not-service-view-control', control: controlDef.key };
  }
  const readBefore = await readServiceViewControlState(page, { serviceName: text, recordId });
  const toggledUsed = await toggleServiceUsageByCircle(page, { serviceName: text, recordId, timeoutMs });
  const durationChanged = toggledUsed.ok
    ? await changeServiceDurationFromExpandedDetails(page, { serviceName: text, recordId, timeoutMs })
    : { ok: false, skipped: 'first-toggle-failed' };
  const toggledBack = toggledUsed.ok
    ? await toggleServiceUsageByCircle(page, { serviceName: text, recordId, timeoutMs })
    : { ok: false, skipped: 'first-toggle-failed' };
  return {
    ok: readBefore.ok && toggledUsed.ok && durationChanged.ok && toggledBack.ok,
    note: 'Service View Control coverage requires row circle toggle, checked-row right-side expand/dropdown, and expanded-detail duration modification.',
    readBefore,
    toggledUsed,
    durationChanged,
    toggledBack,
  };
}

export async function openSpecialistControlRowByText(page, controlDef, text, { recordId = null, timeoutMs = 30000 } = {}) {
  const before = await readNavigationState(page);
  const clicked = await page.evaluate(({ def, text }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root) return { ok: false, reason: 'control-root-not-found', control: def.key };
    const wanted = String(text).toLowerCase();
    const candidates = [...root.querySelectorAll('a,[role="button"],[role="row"],[data-id*="-ListItem_"],div,span')]
      .filter(visible)
      .map((row) => {
        const rowText = norm(row.getAttribute('aria-label') || row.innerText || row.textContent);
        if (!rowText.toLowerCase().includes(wanted)) return null;
        if (rowText.length > 250 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText)) return null;
        if (/\bSERVICE TASKS\b/i.test(rowText) && rowText.length > String(text).length + 80) return null;
        const target = row.matches('a,[role="button"]')
          ? row
          : row.closest('[role="button"],button,a,[data-id*="-ListItem_"]') ||
            row.querySelector('a[data-id*="-ListItemContent_"],[data-id*="-ListItemContent_"],[role="button"]') ||
            row;
        const dataId = target.getAttribute('data-id') || '';
        const lengthPenalty = Math.max(0, rowText.length - String(text).length);
        const score = (/-ListItem(Content)?_/i.test(dataId) ? 50 : 0) + (target.matches('a,[role="button"]') ? 20 : 0) - lengthPenalty;
        return { row, target, rowText, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);
    const match = candidates[0];
    if (!match) return { ok: false, reason: 'row-text-not-found', text };
    match.target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = match.target.getBoundingClientRect();
    match.target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    match.target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'touch' }));
    match.target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
    return {
      ok: true,
      control: def.key,
      text,
      clicked: {
        text: match.rowText.slice(0, 200),
        targetDataId: match.target.getAttribute('data-id'),
        targetTag: match.target.tagName,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      },
    };
  }, { def: controlDef, text });
  if (!clicked.ok && !recordId) return { ...clicked, before };

  const started = Date.now();
  let after = null;
  if (clicked.ok) {
    while (Date.now() - started < timeoutMs) {
      after = await readNavigationState(page);
      if (after.form?.entity === controlDef.expectedEntity && after.form.id && after.form.id !== before.form?.id) {
        return { ok: true, before, after, ...clicked, elapsedMs: Date.now() - started };
      }
      await page.waitForTimeout(500);
    }
  }
  if (recordId) {
    await cleanupDirtyFormBeforeNavigation(page).catch(() => {});
    await page.waitForTimeout(1000);
    const guarded = await navigateWithDirtyFormDiscard(page, () => page.evaluate(async ({ def, id }) => {
      const attempts = [];
      try {
        window.Xrm.Navigation.openForm({ entityName: def.expectedEntity, entityId: id });
        attempts.push({ ok: true, route: 'xrm-navigation-openform' });
      } catch (e) {
        attempts.push({ ok: false, route: 'xrm-navigation-openform', error: String(e?.message || e) });
      }
      try {
        window.Xrm.Navigation.navigateTo({ pageType: 'entityrecord', entityName: def.expectedEntity, entityId: id });
        attempts.push({ ok: true, route: 'xrm-navigation-navigateto' });
      } catch (e) {
        attempts.push({ ok: false, route: 'xrm-navigation-navigateto', error: String(e?.message || e) });
      }
      return { ok: attempts.some((a) => a.ok), route: 'xrm-navigation-fallbacks', id, attempts };
    }, { def: controlDef, id: recordId }));
    const fallback = {
      ...guarded.navigation,
      dirtyNavigationGuard: { before: guarded.before, cleanup: guarded.cleanup, ok: guarded.ok },
    };
    const fallbackStarted = Date.now();
    while (Date.now() - fallbackStarted < timeoutMs) {
      after = await readNavigationState(page);
      if (after.form?.entity === controlDef.expectedEntity && after.form.id === String(recordId).replace(/[{}]/g, '').toLowerCase()) {
        return { ...clicked, ok: true, before, after, fallback, elapsedMs: Date.now() - started };
      }
      await page.waitForTimeout(500);
    }
    return { ...clicked, ok: false, reason: 'open-created-row-timeout-after-fallback', before, after, fallback, elapsedMs: Date.now() - started };
  }
  return { ...clicked, ok: false, reason: 'open-created-row-timeout', before, after, elapsedMs: Date.now() - started };
}

export async function readNavigationState(page) {
  return page.evaluate(() => {
    let form = null;
    try {
      const P = window.Xrm?.Page;
      form = {
        entity: P?.data?.entity?.getEntityName?.() || null,
        id: (P?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
        dirty: P?.data?.entity?.getIsDirty?.() ?? null,
      };
    } catch {}
    return {
      title: document.title,
      href: location.href,
      form,
      bodyText: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 800),
    };
  });
}

export function renderSpecialistControlMarkdown(control) {
  const lines = [
    `# ${control?.label || 'Field Service specialist control'} evidence`,
    '',
    `Control: \`${control?.controlName || ''}\``,
    `Client API control type: \`${control?.clientApiControlType || ''}\``,
    `Route: \`${control?.route || ''}\``,
    `Power Apps Grid identity: \`${Boolean(control?.powerAppsGridIdentity)}\``,
    '',
    '| Capability | Value |',
    '|---|---|',
  ];
  for (const [key, value] of Object.entries(control?.capabilities || {})) {
    lines.push(`| ${key} | ${JSON.stringify(value)} |`);
  }
  lines.push('', '## Sample rows', '');
  if (!control?.sampleRows?.length) {
    lines.push('_No sample rows detected._');
  } else {
    for (const row of control.sampleRows) lines.push(`- ${row.aria || row.text || row.dataId}`);
  }
  return lines.join('\n');
}

// Keep module imports explicit even when only helper tests currently use them.
void routeForControlType;
void routeForDomIdentity;
