import {
  cleanupOpenOverlays,
  renderControlCapabilitiesMarkdown,
} from '../../discovery/control-capability.mjs';
import {
  cleanupDirtyFormBeforeNavigation,
  dismissMobileNavigationOverlays,
} from '../../core/playwright-mobile-overlays.mjs';
import { openFirstGridRow } from '../list/powerapps-grid-control.mjs';
import { controlValueChanged } from './field-control-handler.mjs';
import { escapeMarkdownCell } from '../../core/text.mjs';

export const OOB_FIELD_COVERAGE_KEYS = ['text', 'memo', 'number', 'money', 'boolean', 'datetime', 'optionset', 'multiselect'];
export const OOB_CORE_FIELD_KEYS = ['text', 'memo', 'number', 'boolean', 'datetime', 'optionset'];

const BOOKING_ROWS = '[role="button"][aria-label*="booked" i]';
const COMMON_ENTITY_LIST_GRID = {
  key: 'sitemap-list',
  label: 'Sitemap list',
  controlName: 'entitylist',
  dataSetRoot: 'dataSetRoot_',
  kind: 'sitemap-list',
};
const PREFERRED_FIELDS = {
  bookableresourcebooking: {
    text: ['name'],
    boolean: ['msdyn_allowoverlapping'],
    optionset: ['bookingtype', 'msdyn_bookingmethod'],
  },
  msdyn_workorder: {
    text: ['msdyn_name'],
    memo: ['msdyn_instructions', 'msdyn_summary', 'msdyn_primaryincidentdescription'],
    boolean: ['msdyn_taxable'],
    money: ['msdyn_estimatesubtotalamount', 'msdyn_subtotalamount', 'msdyn_totalestimatedaftertaxprice', 'msdyn_totalsalestax', 'msdyn_totalamount'],
    optionset: ['msdyn_systemstatus'],
  },
};

export async function exerciseOobFieldControlsOnOpenForm({ page, form, controls, native, controlRouter }, options = {}) {
  const needed = new Set(normalizeNeededKeys(options.neededKeys));
  const structure = await form.structure();
  if (!structure.ok) return { ok: false, reason: 'form-structure-unavailable', structure };

  const exercised = [];
  const skipped = [];
  const tabResults = [];
  const tabs = (structure.tabs || []).filter((t) => t.visible !== false);

  for (const tab of tabs) {
    if (!needed.size) break;
    const opened = await form.openTab(tab.name).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    await page.waitForTimeout(1000);
    if (!opened.ok) {
      tabResults.push({ tab, opened });
      continue;
    }

    const tabResult = { tab, opened, candidates: [], exercised: [] };
    tabResults.push(tabResult);
    for (let sweep = 0; sweep < 4 && needed.size; sweep++) {
      const capabilities = { controls: structure.attrs || [] };
      let foundThisSweep = false;
      for (const key of [...needed]) {
        const candidate = await pickCandidateForKey(
          page,
          controls,
          capabilities,
          structure.entity,
          key,
          [...exercised, ...skipped]
        );
        if (!candidate.ok) {
          tabResult.candidates.push({ key, sweep, ...candidate });
          continue;
        }
        foundThisSweep = true;
        tabResult.candidates.push({ key, sweep, candidate: candidate.field });
        const result = await exerciseFieldByKey({ form, controlRouter }, key, candidate.field);
        tabResult.exercised.push(result);
        await cleanupOpenOverlays({ controls, native });
        await page.waitForTimeout(400);
        if (result.ok) {
          exercised.push(result);
          needed.delete(key);
        } else {
          skipped.push({ key, field: candidate.field.name, reason: result.reason || 'exercise-failed', result });
        }
      }
      const scrolled = await scrollFormViewport(page);
      tabResult[`sweep${sweep}`] = { foundThisSweep, scrolled };
      if (!scrolled.ok || scrolled.atEnd) break;
      await page.waitForTimeout(700);
    }
  }

  const dirtyCleanup = await cleanupDirtyFormBeforeNavigation(page)
    .catch((e) => ({ ok: false, error: String(e?.message || e) }));
  const coveredKeys = [...new Set(exercised.map((x) => x.key))].sort();
  return {
    ok: needed.size === 0,
    entity: structure.entity,
    coveredKeys,
    missingKeys: [...needed].sort(),
    exercised,
    skipped,
    tabResults,
    dirtyCleanup,
  };
}

export function summarizeOobFieldCoverage(results) {
  const byKey = Object.fromEntries(OOB_FIELD_COVERAGE_KEYS.map((key) => [key, null]));
  const entities = new Set();
  for (const result of results) {
    if (result.entity) entities.add(result.entity);
    for (const exercise of result.exercised || []) {
      byKey[exercise.key] ??= {
        key: exercise.key,
        entity: result.entity,
        field: exercise.field,
        type: exercise.type,
        route: exercise.route,
      };
    }
  }
  const coveredKeys = Object.entries(byKey).filter(([, v]) => v).map(([k]) => k).sort();
  const missingKeys = Object.entries(byKey).filter(([, v]) => !v).map(([k]) => k).sort();
  return { ok: missingKeys.length === 0, coveredKeys, missingKeys, byKey, entities: [...entities].sort() };
}

export function renderOobFieldCoverageMarkdown(results, summary) {
  const lines = [
    '# OOB field control interaction coverage',
    '',
    `Entities covered: ${summary.entities.join(', ') || '(none)'}`,
    `Covered keys: ${summary.coveredKeys.join(', ') || '(none)'}`,
    `Missing keys: ${summary.missingKeys.join(', ') || '(none)'}`,
    '',
    '| Coverage key | Entity | Field | Attribute type | UI route |',
    '|---|---|---|---|---|',
  ];
  for (const key of OOB_FIELD_COVERAGE_KEYS) {
    const item = summary.byKey[key];
    lines.push(`| ${key} | ${item?.entity || ''} | ${item?.field || ''} | ${item?.type || ''} | ${item?.route || ''} |`);
  }
  lines.push('', '## Per form results', '');
  for (const result of results) {
    lines.push(`### ${result.label || result.entity || 'Form'}`, '');
    lines.push(`- Entity: \`${result.entity || ''}\``);
    lines.push(`- Covered: ${result.coveredKeys?.join(', ') || '(none)'}`);
    lines.push(`- Missing after this form: ${result.missingKeys?.join(', ') || '(none)'}`);
    if (result.exercised?.length) {
      lines.push('', '| Key | Field | Type | Route | Before | After | Restored |');
      lines.push('|---|---|---|---|---|---|---|');
      for (const e of result.exercised) {
        lines.push(`| ${e.key} | ${e.field} | ${e.type} | ${e.route} | ${fmt(e.beforeValue)} | ${fmt(e.afterValue)} | ${Boolean(e.restore?.ok)} |`);
      }
    }
    if (result.skipped?.length) {
      lines.push('', 'Skipped/failed probes:');
      for (const s of result.skipped.slice(0, 10)) lines.push(`- ${s.key} / ${s.field || ''}: ${s.reason}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export async function openOobBookingForm({ page, booking, form }) {
  await dismissMobileNavigationOverlays(page).catch(() => {});
  const dynamicBookings = await findOpenableBookingIds(page);
  const candidateIds = dynamicBookings.ids.filter((id, index, ids) =>
    id &&
    !/^0{8}-0{4}-0{4}-0{4}-0{12}$/i.test(id) &&
    ids.indexOf(id) === index
  );
  for (const id of candidateIds) {
    const hydration = await confirmOfflineBooking(page, id);
    if (!hydration.ok) continue;
    const opened = await booking.openBookingById(id, 45_000);
    if (opened.ok) return { ...opened, hydration, candidate: dynamicBookings.records.find((row) => row.id === id) ?? null };
  }
  const home = await booking.ensureHome({ maxBacks: 2 });
  if (!home.ok) return { ok: false, reason: 'bookings-home-unavailable', home, dynamicBookings };
  await page.locator(BOOKING_ROWS).first().click({ force: true });
  return booking.waitForForm?.(45_000) ??
    waitForOobEntityForm(booking.channel, 'bookableresourcebooking');
}

export async function openOobEntityList({ page, fsm, entityName }) {
  const opened = await fsm.list.openSitemapTable(entityName);
  const list = compactNavigationResult(opened);
  if (!opened.ok) return list;
  const row = await openFirstGridRow(page, {
    ...COMMON_ENTITY_LIST_GRID,
    key: `${entityName}-sitemap-list`,
    controlName: entityName,
  }, 30_000);
  const compactRow = compactNavigationResult(row);
  if (!row.ok) return { ...compactRow, list };
  const context = await waitForOobFormContext(fsm.form, entityName);
  return { ok: context.ok, list, row: compactRow, context };
}

export async function openOobRelatedWorkOrder({ page, form, bookingId }) {
  const source = await page.evaluate(async (requestedBookingId) => {
    const api = window.Xrm?.WebApi?.offline;
    const bookingId = String(requestedBookingId || '').replace(/[{}]/g, '').toLowerCase();
    if (!api?.retrieveRecord) return { ok: false, reason: 'offline-api-unavailable', bookingId };
    if (!bookingId) return { ok: false, reason: 'booking-context-unavailable' };
    try {
      const booking = await api.retrieveRecord(
        'bookableresourcebooking',
        bookingId,
        '?$select=_msdyn_workorder_value'
      );
      const workOrderId = String(booking._msdyn_workorder_value || '').replace(/[{}]/g, '').toLowerCase();
      if (!workOrderId) return { ok: false, reason: 'booking-work-order-unavailable', bookingId };
      const workOrder = await api.retrieveRecord(
        'msdyn_workorder',
        workOrderId,
        '?$select=msdyn_workorderid,msdyn_name'
      );
      const hydratedId = String(workOrder.msdyn_workorderid || '').replace(/[{}]/g, '').toLowerCase();
      if (hydratedId !== workOrderId) {
        return { ok: false, reason: 'offline-work-order-id-mismatch', bookingId, workOrderId, hydratedId };
      }
      return { ok: true, source: 'offline', bookingId, workOrderId, name: workOrder.msdyn_name ?? null };
    } catch (error) {
      return { ok: false, reason: 'offline-work-order-unavailable', bookingId, error: String(error?.message || error) };
    }
  }, bookingId).catch((error) => ({ ok: false, reason: 'evaluate-failed', error: String(error?.message || error) }));
  if (!source.ok) return source;

  const navigation = await page.evaluate(async ({ entityName, entityId }) => {
    try {
      await window.Xrm.Navigation.openForm({ entityName, entityId });
      return { ok: true, route: 'xrm-navigation-openform' };
    } catch (error) {
      return { ok: false, route: 'xrm-navigation-openform', error: String(error?.message || error) };
    }
  }, { entityName: 'msdyn_workorder', entityId: source.workOrderId });
  if (!navigation.ok) return { ok: false, reason: 'work-order-navigation-failed', source, navigation };
  const context = await waitForOobFormContext(form, 'msdyn_workorder');
  return { ok: context.ok, source, navigation, context };
}

function compactNavigationResult(result) {
  if (!result || typeof result !== 'object') return result;
  return {
    ok: Boolean(result.ok),
    reason: result.reason ?? null,
    route: result.route ?? null,
    table: result.table ?? null,
    family: result.family ?? null,
    source: result.source ?? null,
    elapsedMs: result.elapsedMs ?? null,
    row: result.row ? {
      id: result.row.id ?? null,
      text: result.row.text ?? result.row.name ?? null,
    } : undefined,
  };
}

export async function findOpenableBookingIds(page) {
  return page.evaluate(async () => {
    const query = '?$select=bookableresourcebookingid,name,starttime&$orderby=starttime desc&$top=10';
    const api = window.Xrm?.WebApi?.offline;
    if (!api?.retrieveMultipleRecords) {
      return { ok: false, source: 'offline', ids: [], records: [], reason: 'offline-api-unavailable' };
    }
    try {
      const result = await api.retrieveMultipleRecords('bookableresourcebooking', query);
      const records = (result.entities || []).map((entity) => ({
        id: String(entity.bookableresourcebookingid || '').replace(/[{}]/g, '').toLowerCase(),
        name: entity.name ?? null,
        starttime: entity.starttime ?? null,
      })).filter((entity) => entity.id);
      return { ok: records.length > 0, source: 'offline', ids: records.map((record) => record.id), records, count: records.length };
    } catch (error) {
      return { ok: false, source: 'offline', ids: [], records: [], reason: 'offline-query-failed', error: String(error?.message || error) };
    }
  }).catch((error) => ({
    ok: false,
    source: 'offline',
    ids: [],
    records: [],
    reason: 'evaluate-failed',
    error: String(error?.message || error),
  }));
}

export async function confirmOfflineBooking(page, bookingId) {
  return page.evaluate(async (id) => {
    const api = window.Xrm?.WebApi?.offline;
    if (!api?.retrieveRecord) return { ok: false, source: 'offline', id, reason: 'offline-api-unavailable' };
    try {
      const row = await api.retrieveRecord('bookableresourcebooking', id, '?$select=bookableresourcebookingid,name,starttime');
      const hydratedId = String(row.bookableresourcebookingid || '').replace(/[{}]/g, '').toLowerCase();
      return hydratedId === id
        ? { ok: true, source: 'offline', id: hydratedId, name: row.name ?? null, starttime: row.starttime ?? null }
        : { ok: false, source: 'offline', id, reason: 'offline-id-mismatch', hydratedId };
    } catch (error) {
      return { ok: false, source: 'offline', id, reason: 'offline-record-unavailable', error: String(error?.message || error) };
    }
  }, String(bookingId).replace(/[{}]/g, '').toLowerCase()).catch((error) => ({
    ok: false,
    source: 'offline',
    id: String(bookingId).replace(/[{}]/g, '').toLowerCase(),
    reason: 'evaluate-failed',
    error: String(error?.message || error),
  }));
}

export async function waitForOobFormContext(form, entityName, timeoutMs = 30_000) {
  const started = Date.now();
  let context = null;
  while (Date.now() - started < timeoutMs) {
    context = await form.context().catch(() => null);
    if (context?.ok && (!entityName || context.entity === entityName)) return context;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { ok: false, reason: 'form-context-timeout', expected: entityName, context };
}

export async function waitForOobEntityForm(channel, entityName) {
  const result = await channel.waitFor(`
    (() => {
      try {
        const form = window.Xrm && window.Xrm.Page;
        if (form && form.data && form.data.entity) {
          return {
            ready: true,
            entity: form.data.entity.getEntityName(),
            id: (form.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase()
          };
        }
      } catch {}
      return { ready: false };
    })()
  `, {
    predicate: (value) => value?.ready && value.entity === entityName,
    timeoutMs: 45_000,
    intervalMs: 500,
  });
  return { ok: result.ok, entity: result.value?.entity, id: result.value?.id };
}

export function oobCoreCovered(results) {
  const summary = summarizeOobFieldCoverage(results);
  return OOB_CORE_FIELD_KEYS.every((key) => summary.coveredKeys.includes(key));
}

export function safeOobArtifactName(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

export function summarizeOobControlTargets(targets) {
  const captured = targets.filter((target) => target.capabilities?.ok);
  const types = new Set();
  const routes = new Set();
  const entities = new Set();
  for (const target of captured) {
    if (target.capabilities.entity) entities.add(target.capabilities.entity);
    for (const control of target.capabilities.controls || []) {
      if (control.type) types.add(control.type);
      if (control.route) routes.add(control.route);
    }
  }
  return {
    formsCaptured: captured.length,
    skippedTargets: targets
      .filter((target) => target.skipped)
      .map((target) => ({ label: target.label, reason: target.reason })),
    entitiesCovered: [...entities].sort(),
    typesCovered: [...types].sort(),
    routesCovered: [...routes].sort(),
  };
}

export function renderOobControlCoverageMarkdown(targets, summary) {
  const lines = [
    '# OOB control coverage matrix',
    '',
    `Forms captured: ${summary.formsCaptured}`,
    `Entities covered: ${summary.entitiesCovered.join(', ') || '(none)'}`,
    `Attribute types covered: ${summary.typesCovered.join(', ') || '(none)'}`,
    `Routes covered: ${summary.routesCovered.join(', ') || '(none)'}`,
    '',
    '## Targets',
    '',
    '| Target | Entity | Form id | Controls | Types | Focused | Skipped |',
    '|---|---|---|---:|---|---:|---:|',
  ];
  for (const target of targets) {
    if (target.skipped) {
      lines.push(`| ${target.label} | skipped |  | 0 |  | 0 | 1 |`);
      continue;
    }
    const capabilities = target.capabilities || {};
    const types = Object.entries(capabilities.byType || {})
      .filter(([, count]) => count)
      .map(([type, count]) => `${type}:${count}`)
      .join(', ');
    lines.push(`| ${target.label} | ${capabilities.entity || ''} | ${target.context?.id || ''} | ${(capabilities.controls || []).length} | ${types} | ${(target.focusResult?.focused || []).length} | ${(target.focusResult?.skipped || []).length} |`);
  }
  for (const target of targets) {
    if (!target.capabilities?.ok) continue;
    lines.push('', `## ${target.label}`, '');
    lines.push(renderControlCapabilitiesMarkdown(target.capabilities, target.focusResult));
  }
  if (summary.skippedTargets.length) {
    lines.push('', '## Skipped targets', '');
    for (const skipped of summary.skippedTargets) {
      lines.push(`- ${skipped.label}: ${skipped.reason}`);
    }
  }
  return lines.join('\n');
}

export function matchesCoverageKey(type, key) {
  if (key === 'text') return type === 'string';
  if (key === 'memo') return type === 'memo';
  if (key === 'number') return type === 'integer' || type === 'double' || type === 'decimal';
  if (key === 'money') return type === 'money';
  if (key === 'boolean') return type === 'boolean';
  if (key === 'datetime') return type === 'datetime';
  if (key === 'optionset') return type === 'optionset';
  if (key === 'multiselect') return type === 'multioptionset' || type === 'multiselectoptionset' || type === 'choices';
  return false;
}

export function candidateScore(c, detail, key) {
  let score = 100;
  if (c.required === 'none') score += 20;
  if (/description|notes|address|name|number|amount|duration|date|time|status|priority|tax|discount/i.test(c.name)) score += 10;
  if (/statuscode|statecode|ownerid|transactioncurrencyid/i.test(c.name)) score -= 50;
  if (/email|phone|fax|url|website/i.test(c.name)) score -= 30;
  if (key === 'datetime' && /start|end|date|time/i.test(c.name)) score += 15;
  if (detail.value == null || detail.value === '') score -= 5;
  return score;
}

export function coverageKind(key) {
  if (key === 'optionset') return 'choice';
  return key;
}

export function textValueForField(name) {
  const stamp = Date.now();
  if (/email/i.test(name)) return `fsm.oob.${stamp}@example.test`;
  if (/phone|fax/i.test(name)) return '+1 555 010 1234';
  if (/url|website/i.test(name)) return `https://example.test/fsm-oob-${stamp}`;
  return `FSM OOB text ${stamp}`;
}

export function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function pickCandidateForKey(page, controls, capabilities, entityName, key, exercised) {
  const used = new Set(exercised.map((e) => e.field).filter(Boolean));
  const preferred = PREFERRED_FIELDS[entityName]?.[key] || [];
  const candidates = [];
  const preferredAttempts = [];
  const matching = (capabilities.controls || [])
    .filter((c) => !used.has(c.name) && matchesCoverageKey(c.type, key) && c.controlCount > 0)
    .sort((left, right) => {
      const leftRank = preferred.indexOf(left.name);
      const rightRank = preferred.indexOf(right.name);
      return (leftRank < 0 ? Number.MAX_SAFE_INTEGER : leftRank) -
        (rightRank < 0 ? Number.MAX_SAFE_INTEGER : rightRank);
    });
  for (const c of matching) {
    if (used.has(c.name) || !matchesCoverageKey(c.type, key) || c.controlCount <= 0) continue;
    let detail = await readFieldExerciseDetail(page, c.name);
    if ((!detail.ok || !detail.rendered) && preferred.includes(c.name) && typeof controls?.hydrateField === 'function') {
      const focused = await page.evaluate(async (fieldName) => {
        const attr = window.Xrm?.Page?.getAttribute?.(fieldName);
        let control = attr?.controls?.get?.(0) || null;
        if (!control) {
          try {
            attr?.controls?.forEach?.((candidate) => {
              if (!control) control = candidate;
            });
          } catch {}
        }
        if (!control) return { ok: false, reason: 'control-unavailable' };
        if (control.getVisible?.() === false) return { ok: false, reason: 'control-hidden' };
        if (control.getDisabled?.() === true) return { ok: false, reason: 'control-disabled' };
        try {
          const section = control.getParent?.();
          const tab = section?.getParent?.();
          if (tab?.getVisible?.() === false) return { ok: false, reason: 'tab-hidden', tab: tab.getName?.() || null };
          tab?.setDisplayState?.('expanded');
          const tabName = tab?.getName?.() || null;
          const header = tabName
            ? document.querySelector('[data-id="tablist-' + CSS.escape(tabName) + '"]')
            : null;
          if (header?.getAttribute('aria-selected') !== 'true') header?.click();
          await new Promise((resolve) => setTimeout(resolve, 300));
          control?.setFocus?.();
          return { ok: true, tab: tabName };
        } catch (error) {
          return { ok: false, error: String(error?.message || error) };
        }
      }, c.name).catch((error) => ({ ok: false, reason: 'focus-evaluate-failed', error: String(error?.message || error) }));
      await page.waitForTimeout(300);
      const hydration = await controls.hydrateField(c.name, { timeoutMs: 2_000 }).catch((error) => ({
        ok: false,
        reason: 'hydrate-failed',
        error: String(error?.message || error),
      }));
      detail = await readFieldExerciseDetail(page, c.name);
      preferredAttempts.push({ field: c.name, focused, hydration, detail });
    }
    if (!detail.ok || !detail.rendered || !detail.editable) continue;
    if (key === 'optionset' && (!detail.options || detail.options.length < 2)) continue;
    if (key === 'multiselect' && (!detail.options || detail.options.length < 1)) continue;
    candidates.push({ ...c, ...detail, score: candidateScore(c, detail, key) });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]
    ? { ok: true, field: candidates[0] }
    : { ok: false, reason: 'candidate-not-found', key, preferredAttempts };
}

async function scrollFormViewport(page) {
  return page.evaluate(() => {
    const candidates = [
      document.querySelector('[data-id="editFormRoot"]'),
      document.querySelector('[role="main"]'),
      document.scrollingElement,
      document.documentElement,
    ].filter(Boolean);
    const scrollables = [];
    for (const root of candidates) {
      scrollables.push(root);
      scrollables.push(...[...root.querySelectorAll('div,section,main')].filter((e) => {
        const style = getComputedStyle(e);
        return /(auto|scroll)/i.test(`${style.overflowY} ${style.overflow}`) && e.scrollHeight > e.clientHeight + 20;
      }));
    }
    const host = scrollables.find((e) => e.scrollHeight > e.clientHeight + 20) || document.scrollingElement || document.documentElement;
    const before = host.scrollTop;
    const max = Math.max(0, host.scrollHeight - host.clientHeight);
    host.scrollTop = Math.min(max, before + Math.max(250, Math.floor(host.clientHeight * 0.75)));
    host.dispatchEvent(new Event('scroll', { bubbles: true }));
    return { ok: true, before, after: host.scrollTop, max, atEnd: host.scrollTop >= max - 4 };
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

async function readFieldExerciseDetail(page, name) {
  return page.evaluate((fieldName) => {
    const P = window.Xrm?.Page;
    const attr = P?.getAttribute?.(fieldName);
    const controls = [];
    try {
      attr?.controls?.forEach?.((c) => controls.push({
        name: c.getName?.() || null,
        type: c.getControlType?.() || null,
        disabled: c.getDisabled?.() ?? false,
        visible: c.getVisible?.() ?? true,
      }));
    } catch {}
    const container = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
    const r = container?.getBoundingClientRect?.();
    const rendered = !!r && r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    const domEditable = Boolean(container && [...container.querySelectorAll(
      'input,textarea,button,[role="combobox"],[role="switch"],[role="checkbox"],[role="button"]'
    )].some((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        element.disabled !== true &&
        element.getAttribute('aria-disabled') !== 'true' &&
        element.getAttribute('readonly') == null;
    }));
    const options = [];
    try {
      for (const o of attr?.getOptions?.() || []) {
        options.push({ text: o.text, value: o.value });
      }
    } catch {}
    return {
      ok: !!attr,
      name: fieldName,
      type: attr?.getAttributeType?.() || null,
      value: serialise(attr?.getValue?.()),
      formatted: attr?.getText?.() || null,
      required: attr?.getRequiredLevel?.() || null,
      controls,
      rendered,
      editable: rendered && (
        controls.some((c) => c.visible !== false && c.disabled !== true) ||
        domEditable
      ),
      options,
      rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
    };

    function serialise(value) {
      if (value instanceof Date) return value.toISOString();
      return value;
    }
  }, name).catch((e) => ({ ok: false, name, error: String(e?.message || e) }));
}

async function exerciseFieldByKey(deps, key, candidate) {
  const before = await deps.form.getAttribute(candidate.name);
  const original = before.value;
  const routed = await deps.controlRouter.forField(candidate.name);
  if (!routed.ok) {
    return { ok: false, key, field: candidate.name, type: candidate.type, reason: routed.reason, routed };
  }
  const action = await exerciseRoutedHandler(routed.handler, key, candidate, original);
  const after = await deps.form.getAttribute(candidate.name);
  const changed = controlValueChanged(original, after.value, coverageKind(key));
  return {
    ok: Boolean(action.ok && changed),
    key,
    field: candidate.name,
    type: candidate.type,
    route: routed.route,
    handler: routed.handler.constructor.name,
    beforeValue: original,
    afterValue: after.value,
    action,
    restore: { ok: true, skipped: 'form-discard-at-end' },
    reason: action.ok ? (changed ? undefined : 'model-did-not-change') : action.reason,
  };
}

async function exerciseRoutedHandler(handler, key, candidate, original) {
  if (key === 'text') return handler.set(textValueForField(candidate.name));
  if (key === 'memo') return handler.set(`FSM OOB memo ${Date.now()}\nsecond line`);
  if (key === 'number' || key === 'money') {
    const base = Number(original);
    const isDuration = handler?.constructor?.name === 'DurationControlHandler';
    const increment = key === 'money' ? 1.25 : (isDuration ? 30 : 1);
    const next = Number.isFinite(base) ? base + increment : (key === 'money' ? 12.34 : (isDuration ? 30 : 7));
    return handler.set(next);
  }
  if (key === 'boolean') return handler.set(!Boolean(original));
  if (key === 'datetime') {
    const base = original ? new Date(original) : new Date();
    return handler.set(new Date(base.getTime() + 24 * 60 * 60 * 1000));
  }
  if (key === 'optionset' || key === 'multiselect') {
    const currentValues = new Set(Array.isArray(original) ? original.map(Number) : [Number(original)]);
    const available = (candidate.options || []).filter((item) =>
      item.value != null &&
      !currentValues.has(Number(item.value)) &&
      !/^--|^$/i.test(item.text || '')
    );
    const currentIndex = (candidate.options || []).findIndex((item) => currentValues.has(Number(item.value)));
    const option = [
      ...(candidate.options || []).slice(currentIndex + 1),
      ...(candidate.options || []).slice(0, Math.max(0, currentIndex)),
    ].find((item) => available.includes(item));
    if (!option) return { ok: false, reason: 'alternate-option-not-found', options: candidate.options };
    return key === 'multiselect'
      ? handler.selectMany([escapeRegex(option.text)])
      : handler.select(escapeRegex(option.text));
  }
  return { ok: false, reason: 'unsupported-key', key };
}

function normalizeNeededKeys(neededKeys) {
  if (!neededKeys) return OOB_FIELD_COVERAGE_KEYS;
  if (neededKeys instanceof Set) return [...neededKeys];
  return [...new Set(Array.isArray(neededKeys) ? neededKeys : [neededKeys])];
}

function fmt(value) {
  if (value == null) return '';
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return escapeMarkdownCell(s.replace(/\s+/g, ' ').slice(0, 80));
}
