import { normalizeLogicalName } from '../discovery/app-metadata-catalog.mjs';
import { actionFailure, actionSuccess } from './result.mjs';
import { navigateWithDirtyFormDiscard } from './playwright-mobile-overlays.mjs';

export const WORK_ORDER_LOOKUP_CANDIDATES = [
  'msdyn_serviceaccount',
  'msdyn_billingaccount',
  'msdyn_primaryincidenttype',
  'msdyn_pricelist',
];

export const BOOKING_DISABLED_CLICKTHROUGH_CANDIDATES = [
  'resource',
  'bookableresourceid',
  'msdyn_resource',
  'ownerid',
];

export class RecordNavigator {
  constructor({
    page = null,
    form = null,
    list = null,
    sitemap = null,
    runNavigation = null,
    withDirtyFormDiscard = navigateWithDirtyFormDiscard,
    waitForContext = waitForRecordContext,
  } = {}) {
    this.page = page;
    this.form = form;
    this.list = list;
    this.sitemap = sitemap;
    this.runNavigation = runNavigation;
    this.withDirtyFormDiscard = withDirtyFormDiscard;
    this.waitForContext = waitForContext;
  }

  bindRuntime(runtime = {}) {
    if ('page' in runtime) this.page = runtime.page;
    if ('form' in runtime) this.form = runtime.form;
    if ('list' in runtime) this.list = runtime.list;
    if ('sitemap' in runtime) this.sitemap = runtime.sitemap;
    if ('runNavigation' in runtime) this.runNavigation = runtime.runNavigation;
    if ('withDirtyFormDiscard' in runtime) this.withDirtyFormDiscard = runtime.withDirtyFormDiscard;
    if ('waitForContext' in runtime) this.waitForContext = runtime.waitForContext;
    return this;
  }

  async open(input = {}, options = {}) {
    const request = normalizeRecordNavigationTarget(input, options);
    if (!request.entityName) {
      return normalizeRecordNavigationResult(actionFailure('record-navigation-entity-unavailable', {
        request,
      }), request);
    }

    if (request.entityId) {
      return openRecordById(this.page, this.form, request, {
        runNavigation: this.runNavigation,
        withDirtyFormDiscard: this.withDirtyFormDiscard,
        waitForContext: this.waitForContext,
        maxActions: request.maxActions ?? options.maxActions ?? 6,
      });
    }

    const discovery = await discoverRecordNavigationTarget({
      page: this.page,
      form: this.form,
      target: request,
      waitForContext: this.waitForContext,
    });
    if (!discovery.ok) {
      return normalizeRecordNavigationResult({
        ...discovery,
        source: discovery.source || request.source || null,
      }, request);
    }

    return openRecordById(this.page, this.form, discovery, {
      runNavigation: this.runNavigation,
      withDirtyFormDiscard: this.withDirtyFormDiscard,
      waitForContext: this.waitForContext,
      maxActions: discovery.maxActions ?? request.maxActions ?? options.maxActions ?? 6,
    });
  }

  openById(entityName, entityId, options = {}) {
    return this.open({ entityName, entityId }, options);
  }

  openByLookupFields(entityName, lookupFields, options = {}) {
    return this.open({ entityName, lookupFields }, options);
  }

  openByQuery(entityName, query, options = {}) {
    return this.open({ entityName, query }, options);
  }

}

export function createRecordNavigator(options = {}) {
  return new RecordNavigator(options);
}

export function normalizeRecordNavigationTarget(input = {}, defaults = {}) {
  const source = normalizeInput(input);
  const merged = { ...defaults, ...source };
  const entityName = normalizeLogicalName(
    merged.entityName ??
    merged.table ??
    merged.entity ??
    merged.logicalName ??
    defaults.entityName ??
    defaults.table ??
    defaults.entity ??
    defaults.logicalName ??
    null,
  );
  const entityId = normalizeId(
    merged.entityId ??
    merged.id ??
    defaults.entityId ??
    defaults.id ??
    null,
  );
  const lookupFields = normalizeLookupFields(
    merged.lookupFields ??
    merged.lookupCandidates ??
    defaults.lookupFields ??
    defaults.lookupCandidates ??
    [],
  );
  const query = normalizeQueryDescriptor(
    merged.query ?? defaults.query ?? null,
    {
      entityName: normalizeLogicalName(
        merged.queryEntityName ??
        merged.discoveryEntityName ??
        defaults.queryEntityName ??
        defaults.discoveryEntityName ??
        entityName ??
        null,
      ),
      idField: merged.idField ?? defaults.idField ?? null,
      orderBy: merged.orderBy ?? defaults.orderBy ?? null,
      select: merged.select ?? defaults.select ?? null,
      top: merged.top ?? defaults.top ?? null,
    },
  );
  const timeoutMs = normalizeTimeout(merged.timeoutMs ?? defaults.timeoutMs ?? 45_000);
  const reopenCurrent = merged.reopenCurrent ?? defaults.reopenCurrent ?? true;
  const sourceLabel = merged.source ?? defaults.source ?? null;

  return {
    ...merged,
    source: sourceLabel,
    entityName,
    table: entityName,
    entityId,
    id: entityId,
    lookupFields,
    query,
    timeoutMs,
    reopenCurrent,
  };
}

export function normalizeRecordNavigationResult(result = {}, defaults = {}) {
  const request = normalizeRecordNavigationTarget(defaults);
  const value = result || {};
  const entityName = normalizeLogicalName(
    value.entityName ??
    value.table ??
    value.entity ??
    request.entityName ??
    request.table ??
    null,
  );
  const entityId = normalizeId(
    value.entityId ??
    value.id ??
    request.entityId ??
    request.id ??
    null,
  );
  const attempts = Array.isArray(value.attempts)
    ? value.attempts.map((attempt) => normalizeRecordNavigationAttempt(attempt))
    : [];
  const route = value.route ??
    value.navigation?.route ??
    (value.ok ? null : attempts.at(-1)?.route ?? null) ??
    null;
  const reason = value.ok
    ? (value.reason ?? null)
    : (value.reason ?? 'record-navigation-failed');

  return {
    ...value,
    ok: Boolean(value.ok),
    source: value.source ?? request.source ?? null,
    route,
    reason,
    entityName,
    table: entityName,
    entityId,
    id: entityId,
    attempts,
  };
}

export async function discoverRecordNavigationTarget({
  page = null,
  form = null,
  target = {},
  waitForContext = waitForRecordContext,
} = {}) {
  const request = normalizeRecordNavigationTarget(target);
  const attempts = [];

  if (!request.entityName) {
    return actionFailure('record-navigation-entity-unavailable', {
      request,
      attempts,
    });
  }

  if (request.entityId) {
    return actionSuccess({
      ...request,
      source: request.source ?? 'explicit-id',
      attempts,
    });
  }

  const current = form?.context ? await form.context().catch(() => null) : null;
  if (isMatchingContext(current, request.entityName) && current?.id) {
    return actionSuccess({
      ...request,
      source: 'current-context',
      entityId: normalizeId(current.id),
      id: normalizeId(current.id),
      current,
      attempts,
    });
  }

  if (request.lookupFields.length) {
    const lookup = await readRecordLookup(form, request.lookupFields);
    attempts.push(...lookup.attempts);
    if (lookup.ok) {
      return actionSuccess({
        ...request,
        source: lookup.source,
        entityName: lookup.entityName || request.entityName,
        entityId: lookup.entityId,
        id: lookup.entityId,
        lookup: lookup.lookup,
        lookupField: lookup.lookupField,
        current,
        attempts,
      });
    }
  }

  if (request.query) {
    const queried = await queryOpenableRecordId(page, request.entityName, request.query);
    attempts.push(...queried.attempts);
    if (queried.ok) {
      return actionSuccess({
        ...request,
        source: queried.source,
        entityName: queried.entityName || request.entityName,
        entityId: queried.entityId,
        id: queried.entityId,
        query: queried.query,
        queryEntityName: queried.queryEntityName,
        row: queried.row,
        current,
        attempts,
      });
    }
  }

  return actionFailure('record-navigation-target-unavailable', {
    ...request,
    current,
    attempts,
  });
}

export async function readRecordLookup(form, lookupFields = []) {
  const fields = normalizeLookupFields(lookupFields);
  const attempts = [];
  if (!form?.getAttribute) {
    return actionFailure('lookup-form-unavailable', {
      lookupFields: fields,
      attempts,
    });
  }

  for (const field of fields) {
    const attribute = await form.getAttribute(field).catch(() => null);
    if (!attribute?.ok) {
      attempts.push({ ok: false, field, reason: 'attribute-unavailable' });
      continue;
    }
    const lookup = firstLookup(attribute.value);
    if (!lookup?.id) {
      attempts.push({ ok: false, field, reason: 'lookup-empty', attribute });
      continue;
    }
    const entityName = normalizeLogicalName(lookup.entityType || lookup.entityName || null);
    const entityId = normalizeId(lookup.id);
    if (!entityName || !entityId) {
      attempts.push({ ok: false, field, reason: 'lookup-incomplete', lookup, attribute });
      continue;
    }
    return actionSuccess({
      source: 'lookup-field',
      field,
      lookup,
      lookupField: field,
      entityName,
      entityId,
      id: entityId,
      attempts,
    });
  }

  return actionFailure('lookup-record-not-found', {
    lookupFields: fields,
    attempts,
  });
}

export async function queryOpenableRecordId(page, entityName, query = null) {
  const normalizedEntityName = normalizeLogicalName(entityName);
  const descriptor = normalizeQueryDescriptor(query, {
    entityName: normalizedEntityName,
    idField: normalizedEntityName ? `${normalizedEntityName}id` : null,
  });
  const attempts = [];
  if (!page?.evaluate) {
    return actionFailure('record-query-page-unavailable', {
      entityName: normalizedEntityName,
      query: descriptor,
      attempts,
    });
  }
  if (!descriptor?.query) {
    return actionFailure('record-query-empty', {
      entityName: normalizedEntityName,
      query: descriptor,
      attempts,
    });
  }

  const result = await page.evaluate(async ({ entityName: queryEntityName, queryText, idField }) => {
    const normalizeRowId = (value) => String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
    const sources = [
      ['offline', window.Xrm?.WebApi?.offline],
      ['default', window.Xrm?.WebApi],
      ['online', window.Xrm?.WebApi?.online],
    ].filter(([, api]) => api?.retrieveMultipleRecords);
    const attempts = [];
    for (const [source, api] of sources) {
      try {
        const rows = await api.retrieveMultipleRecords(queryEntityName, queryText);
        const row = rows.entities?.find((candidate) => normalizeRowId(candidate?.[idField]));
        if (row) {
          return {
            ok: true,
            source: `webapi-${source}`,
            queryEntityName,
            row,
            entityId: normalizeRowId(row[idField]),
            idField,
            query: queryText,
            attempts,
          };
        }
        attempts.push({ ok: false, source, reason: 'no-rows' });
      } catch (error) {
        attempts.push({ ok: false, source, error: String(error?.message || error) });
      }
    }
    return {
      ok: false,
      reason: 'record-query-not-found',
      queryEntityName,
      query: queryText,
      idField,
      attempts,
    };
  }, {
    entityName: descriptor.entityName || normalizedEntityName,
    queryText: descriptor.query,
    idField: descriptor.idField || (normalizedEntityName ? `${normalizedEntityName}id` : 'id'),
  });

  const normalized = normalizeRecordNavigationResult(result, {
    entityName: normalizedEntityName,
  });
  normalized.queryEntityName = descriptor.entityName || normalizedEntityName;
  normalized.query = descriptor.query;
  normalized.idField = descriptor.idField || (normalizedEntityName ? `${normalizedEntityName}id` : 'id');
  return normalized;
}

export async function findRenderedLookupTarget(form, controls, candidates, options = {}) {
  const list = await findRenderedLookupTargets(form, controls, candidates, options);
  if (!list.ok) return list;
  return list.targets[0];
}

export async function findRenderedLookupTargets(form, controls, candidates, options = {}) {
  const structure = await form.structure();
  if (!structure.ok) return structure;
  const lookupAttrs = structure.attrs.filter((a) => a.type === 'lookup' && a.controlCount > 0);
  const candidateNames = normalizeLookupFields(candidates);
  const ordered = [
    ...candidateNames.map((name) => lookupAttrs.find((a) => a.name === name)).filter(Boolean),
    ...lookupAttrs.filter((a) => !candidateNames.includes(a.name)),
  ];
  const tried = [];
  const targets = [];
  for (const attr of ordered) {
    if (options.requireOptional && attr.required === 'required') {
      tried.push({ field: attr.name, reason: 'required-lookup-skipped' });
      continue;
    }
    const current = await form.getAttribute(attr.name);
    const lookup = firstLookup(current.value);
    if (!lookup?.id || !lookup?.name) {
      tried.push({ field: attr.name, reason: 'lookup-empty-or-no-name', current });
      continue;
    }
    const surface = await controls.inspectLookup(attr.name).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    if (!surface.ok || (!surface.hasSearchIcon && !surface.valueTapPoint && !surface.visibleDataIds?.length)) {
      tried.push({ field: attr.name, reason: 'not-rendered', current, surface });
      continue;
    }
    if (options.requireClearIcon && !surface.visibleDataIds?.some((id) => /_selected_tag_delete$/i.test(id))) {
      tried.push({ field: attr.name, reason: 'clear-icon-not-rendered', current, surface });
      continue;
    }
    targets.push({ ok: true, field: attr.name, lookup, current, surface, attr });
    if (!options.all && !options.requireValue) return { ok: true, targets, tried, lookupAttrs: lookupAttrs.map((a) => a.name) };
  }
  return targets.length
    ? { ok: true, targets, tried, lookupAttrs: lookupAttrs.map((a) => a.name) }
    : { ok: false, reason: 'no-rendered-valued-lookup', tried, lookupAttrs: lookupAttrs.map((a) => a.name) };
}

export async function probeLookupByDetectedControlType(controls, routed) {
  const family = routed?.detection?.family || null;
  if (family === 'LookupControl') {
    return {
      ...routed,
      probe: await controls.probeLookupClickThrough(routed.target.field),
      route: 'LookupControl.disableLookupClickthrough',
    };
  }
  if (family === 'DrawerLookupControl') {
    return {
      ...routed,
      probe: { ok: false, reason: 'drawer-lookup-route-not-part-of-resource-test' },
      route: 'DrawerLookupControl',
    };
  }
  return {
    ...routed,
    probe: { ok: false, reason: 'unsupported-control-family-for-lookup-clickthrough-test' },
    route: family || 'unknown',
  };
}

export async function runRecordNavigation({
  entityName,
  entityId,
  openRecord,
  navigateRecord,
  waitForContext,
  preferOpenForm = true,
} = {}) {
  const target = normalizeRecordNavigationTarget({ entityName, entityId });
  if (!target.entityName || !target.entityId) {
    return normalizeRecordNavigationResult(actionFailure('record-navigation-target-incomplete', {
      ...target,
      attempts: [],
    }), target);
  }

  const attempts = [];
  if (preferOpenForm !== false && typeof openRecord === 'function') {
    const openAttempt = normalizeRecordNavigationAttempt(
      await safeInvokeAttempt(openRecord, target),
      'xrm-navigation-openform',
    );
    attempts.push(openAttempt);
    if (openAttempt.ok) {
      const context = await safeContext(waitForContext, target);
      if (!waitForContext || isMatchingContext(context, target.entityName, target.entityId)) {
        return normalizeRecordNavigationResult(actionSuccess({
          ...target,
          route: openAttempt.route,
          attempts,
          navigation: openAttempt,
          context,
        }), target);
      }
    }
  }

  if (typeof navigateRecord === 'function') {
    const navigateAttempt = normalizeRecordNavigationAttempt(
      await safeInvokeAttempt(navigateRecord, target),
      'xrm-navigation-navigateto',
    );
    attempts.push(navigateAttempt);
    if (navigateAttempt.ok) {
      const context = await safeContext(waitForContext, target);
      if (!waitForContext || isMatchingContext(context, target.entityName, target.entityId)) {
        return normalizeRecordNavigationResult(actionSuccess({
          ...target,
          route: attempts.length > 1 ? 'xrm-navigation-fallbacks' : navigateAttempt.route,
          attempts,
          navigation: navigateAttempt,
          context,
          fallback: attempts.length > 1 ? 'navigateTo' : null,
        }), target);
      }
    }
  }

  return normalizeRecordNavigationResult(actionFailure('record-navigation-failed', {
    ...target,
    route: attempts.length > 1 ? 'xrm-navigation-fallbacks' : attempts[0]?.route ?? null,
    attempts,
    navigation: attempts.at(-1) || null,
  }), target);
}

export async function openRecordById(page, form, target = {}, options = {}) {
  const request = normalizeRecordNavigationTarget(target, options);
  if (!request.entityName || !request.entityId) {
    return normalizeRecordNavigationResult(actionFailure('record-navigation-target-incomplete', {
      ...request,
      attempts: [],
    }), request);
  }

  const runNavigation = options.runNavigation || defaultRunNavigation(page);
  const withDirtyFormDiscard = options.withDirtyFormDiscard === false
    ? null
    : (options.withDirtyFormDiscard || navigateWithDirtyFormDiscard);
  const waitForContext = options.waitForContext || ((contextRequest) =>
    waitForRecordContext(form, contextRequest?.entityName || request.entityName, contextRequest?.entityId || request.entityId, request.timeoutMs));

  const navigationAction = () => runNavigation({
    entityName: request.entityName,
    entityId: request.entityId,
    timeoutMs: request.timeoutMs,
    waitForContext,
    preferOpenForm: options.preferOpenForm,
  });
  const guarded = withDirtyFormDiscard
    ? await withDirtyFormDiscard(page, navigationAction, { maxActions: options.maxActions ?? 6 })
    : { ok: true, before: null, cleanup: null, navigation: await navigationAction() };

  return normalizeRecordNavigationResult({
    ...(guarded.navigation || guarded),
    source: request.source ?? 'explicit-id',
    dirtyNavigationGuard: guarded.before || guarded.cleanup
      ? {
          before: guarded.before || null,
          cleanup: guarded.cleanup || null,
          ok: guarded.ok !== false,
        }
      : null,
  }, request);
}

export async function waitForRecordContext(form, entityName, entityId = null, timeoutMs = 45_000) {
  const started = Date.now();
  let context = null;
  while (Date.now() - started < timeoutMs) {
    context = await form?.context?.().catch(() => null);
    if (isMatchingContext(context, entityName, entityId)) {
      return actionSuccess({
        entity: context.entity,
        id: normalizeId(context.id),
        formId: context.formId ?? null,
        formLabel: context.formLabel ?? null,
        dirty: context.dirty ?? null,
        title: context.title ?? null,
      });
    }

    await delay(500);
  }
  return actionFailure('record-context-timeout', {
    expected: {
      entityName: normalizeLogicalName(entityName),
      entityId: normalizeId(entityId),
    },
    ctx: context,
  });
}

export async function waitForFormContext(form, entityName, timeoutMs = 45_000) {
  const started = Date.now();
  let ctx = null;
  while (Date.now() - started < timeoutMs) {
    ctx = await form.context().catch(() => null);
    if (ctx?.ok && (!entityName || ctx.entity === entityName)) return ctx;
    await delay(500);
  }
  return { ok: false, reason: 'form-context-timeout', expected: entityName, ctx };
}

function defaultRunNavigation(page) {
  return async ({ entityName, entityId, waitForContext, preferOpenForm }) => runRecordNavigation({
    entityName,
    entityId,
    openRecord: async () => defaultOpenRecord(page, entityName, entityId),
    navigateRecord: async () => defaultNavigateRecord(page, entityName, entityId),
    waitForContext,
    preferOpenForm,
  });
}

async function defaultOpenRecord(page, entityName, entityId) {
  return page.evaluate(async ({ entityName: name, entityId: id }) => {
    try {
      await window.Xrm.Navigation.openForm({ entityName: name, entityId: id });
      return { ok: true, route: 'xrm-navigation-openform' };
    } catch (error) {
      return { ok: false, route: 'xrm-navigation-openform', error: String(error?.message || error) };
    }
  }, { entityName, entityId });
}

async function defaultNavigateRecord(page, entityName, entityId) {
  return page.evaluate(async ({ entityName: name, entityId: id }) => {
    try {
      await window.Xrm.Navigation.navigateTo({ pageType: 'entityrecord', entityName: name, entityId: id });
      return { ok: true, route: 'xrm-navigation-navigateto' };
    } catch (error) {
      return { ok: false, route: 'xrm-navigation-navigateto', error: String(error?.message || error) };
    }
  }, { entityName, entityId });
}

function normalizeRecordNavigationAttempt(attempt, fallbackRoute = null) {
  const value = attempt || {};
  return {
    ...value,
    ok: Boolean(value.ok),
    route: value.route || fallbackRoute || null,
    error: value.error || null,
    reason: value.reason || null,
  };
}

function normalizeQueryDescriptor(query, defaults = {}) {
  if (query == null) return null;
  if (typeof query === 'string') {
    return {
      entityName: normalizeLogicalName(defaults.entityName ?? null),
      query: ensureQueryPrefix(query),
      idField: normalizeFieldName(defaults.idField || null),
    };
  }

  const value = query || {};
  const entityName = normalizeLogicalName(
    value.entityName ??
    value.table ??
    value.sourceEntityName ??
    defaults.entityName ??
    null,
  );
  const queryText = value.query ??
    value.queryText ??
    buildQueryText(value, {
      entityName,
      idField: defaults.idField,
      orderBy: defaults.orderBy,
      select: defaults.select,
      top: defaults.top,
    });

  return {
    entityName,
    query: ensureQueryPrefix(queryText),
    idField: normalizeFieldName(value.idField ?? defaults.idField ?? (entityName ? `${entityName}id` : null)),
    orderBy: value.orderBy ?? defaults.orderBy ?? null,
    select: value.select ?? defaults.select ?? null,
    top: value.top ?? defaults.top ?? null,
  };
}

function buildQueryText(value, { idField, orderBy, select, top } = {}) {
  const parts = [];
  const selected = toQuerySelect(value.select ?? select ?? idField);
  if (selected) parts.push(`$select=${selected}`);
  const filter = normalizeText(value.filter ?? value.where ?? null);
  if (filter) parts.push(`$filter=${filter}`);
  const order = normalizeText(value.orderBy ?? orderBy ?? null);
  if (order) parts.push(`$orderby=${order}`);
  const topValue = value.top ?? top;
  if (topValue != null) parts.push(`$top=${Number(topValue)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

function toQuerySelect(value) {
  if (value == null) return null;
  if (Array.isArray(value)) {
    const items = value.map((item) => normalizeFieldName(item)).filter(Boolean);
    return items.length ? items.join(',') : null;
  }
  const text = normalizeText(value);
  return text || null;
}

function normalizeLookupFields(value) {
  const list = toArray(value)
    .map((item) => normalizeFieldName(item))
    .filter(Boolean);
  return [...new Set(list)];
}

function normalizeFieldName(value) {
  const text = normalizeText(value);
  return text ? text.toLowerCase() : null;
}

function normalizeTimeout(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 45_000;
}

function normalizeText(value) {
  return value == null ? '' : String(value).trim();
}

function ensureQueryPrefix(value) {
  const text = normalizeText(value);
  if (!text) return '';
  return text.startsWith('?') ? text : `?${text}`;
}

function normalizeInput(value) {
  if (value == null) return {};
  if (typeof value === 'string' || typeof value === 'number') {
    return { entityId: value };
  }
  return { ...value };
}

function normalizeId(value) {
  return value == null ? null : String(value).replace(/[{}]/g, '').trim().toLowerCase() || null;
}

export function firstLookup(value) {
  return Array.isArray(value) ? (value[0] ?? null) : null;
}

function normalizeRowId(value) {
  return normalizeId(value);
}

function toArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function isMatchingContext(context, entityName, entityId = null) {
  if (!context || context.ok === false) return false;
  if (normalizeLogicalName(context.entity) !== normalizeLogicalName(entityName)) return false;
  return !entityId || normalizeId(context.id) === normalizeId(entityId);
}

async function safeInvokeAttempt(fn, target) {
  try {
    return await fn({
      entityName: target.entityName,
      entityId: target.entityId,
      target,
    });
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

async function safeContext(waitForContext, target) {
  if (typeof waitForContext !== 'function') return null;
  try {
    return await waitForContext({
      entityName: target.entityName,
      entityId: target.entityId,
      target,
    });
  } catch (error) {
    return { ok: false, reason: String(error?.message || error) };
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
