// control-routing.mjs — generic model-driven control routing.
//
// First signal: supported Client API metadata (`getControl()` and
// `getControlType()`). DOM/card-list heuristics are only fallback. This is used
// for all controls: fields, subgrids, form components, timeline/notes, and PCF
// custom controls.

export async function readControlRouting(page) {
  return page.evaluate(`(() => {
    const controls = [];
    try {
      const P = window.Xrm?.Page;
      P?.ui?.controls?.forEach?.(c => {
        const name = c.getName?.() || null;
        let type = null, label = null;
        try { type = c.getControlType?.() || null; } catch(e) {}
        try { label = c.getLabel?.() || null; } catch(e) {}
        const route = helperRouteFor(type);
        controls.push({ name, type, label, route, custom: parseCustomControlType(type) });
      });
    } catch(e) {}
    return controls;

    function helperRouteFor(type) {
      if (!type) return 'dom-fallback';
      if (/PowerAppsOneGrid|powerapps_onegrid/i.test(type)) return 'powerapps-grid-helper';
      if (/MscrmControls\\.Grid\\.ReadOnlyGrid|ReadOnlyGrid/i.test(type)) return 'readonly-grid-helper';
      if (type.startsWith('customsubgrid:')) return 'customsubgrid-helper';
      if (type.startsWith('customcontrol:')) return 'customcontrol-helper';
      if (type === 'subgrid') return 'standard-subgrid-helper';
      if (type === 'formcomponent') return 'formcomponent-helper';
      if (type === 'timelinewall' || type === 'notes') return 'timeline-notes-helper';
      if (type === 'lookup') return 'lookup-helper';
      if (type === 'choice' || type === 'choices') return 'choice-helper';
      if (type === 'iframe' || type === 'webresource') return 'embedded-content-helper';
      return 'standard-control-helper';
    }

    function parseCustomControlType(type) {
      if (!type || !/^custom(subgrid|control):/i.test(type)) return null;
      const [kind, rawName = ''] = String(type).split(':');
      const parts = rawName.split('.').filter(Boolean);
      return {
        kind,
        rawName,
        namespace: parts.length > 1 ? parts.slice(0, -1).join('.') : null,
        constructor: parts[parts.length - 1] || rawName || null,
        isPowerAppsGrid: /PowerAppsOneGrid|powerapps_onegrid/i.test(rawName),
      };
    }
  })()`);
}

export async function readDomControlIdentities(page) {
  return page.evaluate(`(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const identities = [];
    const seen = new Set();
    const add = (source, e, logicalName = null) => {
      const dataId = e.getAttribute('data-id') || '';
      const id = e.getAttribute('id') || '';
      const lp = e.getAttribute('data-lp-id') || '';
      const key = [source, logicalName, dataId, id, lp].join('|');
      if (seen.has(key)) return;
      seen.add(key);
      const lpParts = lp.split('|').filter(Boolean);
      identities.push({
        source,
        logicalName,
        id,
        dataId,
        lp,
        lpParts,
        family: /PowerAppsOneGrid/i.test(lpParts[0] || '') ? 'Microsoft.PowerApps.PowerAppsOneGrid' : (lpParts[0] || null),
        controlName:
          logicalName ||
          lpParts[1] ||
          dataId.match(/^(.+?)-FieldSectionItemContainer$/)?.[1] ||
          dataId.match(/^(.+?)\\.fieldControl/)?.[1] ||
          dataId.match(/^(.+?)-powerapps_onegrid_control_container$/)?.[1] ||
          dataId.match(/^dataSetRoot_(.+)$/)?.[1] ||
          null,
        parentEntity: lpParts[2] || null,
        viewId: lpParts[3] || null,
        childEntity: lpParts[4] || null,
        relationship: lpParts[5] || null,
        role: e.getAttribute('role'),
        aria: e.getAttribute('aria-label'),
        text: norm(e.innerText || e.textContent).slice(0, 120),
        visible: visible(e),
      });
    };

    document.querySelectorAll('[data-id$="-FieldSectionItemContainer"]').forEach((e) => {
      add('field-section', e, (e.getAttribute('data-id') || '').replace(/-FieldSectionItemContainer$/, ''));
    });
    document.querySelectorAll('[data-id*=".fieldControl"]').forEach((e) => {
      add('field-control', e, (e.getAttribute('data-id') || '').match(/^(.+?)\\.fieldControl/)?.[1] || null);
    });
    document.querySelectorAll('[data-lp-id], [data-id^="dataSetRoot_"], [data-id$="-powerapps_onegrid_control_container"]').forEach((e) => {
      add('lp-or-grid', e);
    });
    return identities;
  })()`);
}

export function routeForControlType(type, fallback = 'dom-fallback', domIdentity = null) {
  return classifyControlRoute({ clientApiType: type, domIdentity, fallback }).route;
}

export function routeForDomIdentity(domIdentity, fallback = 'dom-fallback') {
  if (domIdentity?.family === 'Microsoft.PowerApps.PowerAppsOneGrid') return 'powerapps-grid-helper';
  if (domIdentity?.family === 'MscrmControls.Grid.ReadOnlyGrid') return 'readonly-grid-helper';
  if (domIdentity?.dataId?.includes?.('powerapps_onegrid_control_container')) return 'powerapps-grid-helper';
  if (domIdentity?.dataId === 'entity_control_container') return 'readonly-grid-helper';
  if (domIdentity?.dataId?.startsWith?.('dataSetRoot_')) return 'dataset-root-helper';
  if (domIdentity?.dataId?.endsWith?.('-FieldSectionItemContainer')) return 'field-section-helper';
  if (domIdentity?.dataId?.includes?.('.fieldControl')) return 'field-control-helper';
  return fallback;
}

export function parseCustomControlType(type) {
  if (!type || !/^custom(subgrid|control):/i.test(String(type))) return null;
  const [kind, rawName = ''] = String(type).split(':');
  const parts = rawName.split('.').filter(Boolean);
  return {
    kind,
    rawName,
    namespace: parts.length > 1 ? parts.slice(0, -1).join('.') : null,
    constructor: parts[parts.length - 1] || rawName || null,
    isPowerAppsGrid: /PowerAppsOneGrid|powerapps_onegrid/i.test(rawName),
  };
}

export function classifyControlRoute({ clientApiType = null, attributeType = null, domIdentity = null, fallback = 'dom-fallback' } = {}) {
  const custom = parseCustomControlType(clientApiType);
  const domRoute = domIdentity ? routeForDomIdentity(domIdentity, null) : null;
  const type = clientApiType || null;
  const typeText = String(type || '');

  if (custom?.isPowerAppsGrid || domRoute === 'powerapps-grid-helper' || /PowerAppsOneGrid|powerapps_onegrid/i.test(typeText)) {
    return route('powerapps-grid-helper', 'dataset-grid', 'powerapps-onegrid', 'client-api-or-dom', custom);
  }
  if (domRoute === 'readonly-grid-helper' || /MscrmControls\.Grid\.ReadOnlyGrid|ReadOnlyGrid/i.test(typeText)) {
    return route('readonly-grid-helper', 'dataset-grid', 'readonly-grid', 'client-api-or-dom', custom);
  }
  if (!type) {
    const attributeRoute = routeForAttributeType(attributeType);
    return route(domRoute || attributeRoute || fallback, categoryForDomRoute(domRoute || attributeRoute || fallback, attributeType), attributeType || 'dom-fallback', domRoute ? 'dom' : attributeType ? 'attribute' : 'none', custom);
  }
  if (type.startsWith?.('customsubgrid:')) {
    return route('customsubgrid-helper', 'customsubgrid', custom?.constructor || 'customsubgrid', 'client-api', custom);
  }
  if (type.startsWith?.('customcontrol:')) {
    return route('customcontrol-helper', 'customcontrol', custom?.constructor || 'customcontrol', 'client-api', custom);
  }
  if (type === 'subgrid') return route('standard-subgrid-helper', 'subgrid', 'standard-subgrid', 'client-api', custom);
  if (type === 'formcomponent') return route('formcomponent-helper', 'formcomponent', 'formcomponent', 'client-api', custom);
  if (type === 'timelinewall' || type === 'notes') return route('timeline-notes-helper', 'timeline-notes', type, 'client-api', custom);
  if (type === 'lookup') return route('lookup-helper', 'field', 'lookup', 'client-api', custom);
  if (type === 'choice' || type === 'choices' || type === 'optionset') return route('choice-helper', 'field', type, 'client-api', custom);
  if (type === 'iframe' || type === 'webresource') return route('embedded-content-helper', 'embedded-content', type, 'client-api', custom);
  return route(routeForAttributeType(attributeType) || 'standard-control-helper', 'field', attributeType || type || 'standard', 'client-api', custom);
}

function routeForAttributeType(attributeType) {
  const type = String(attributeType || '').toLowerCase();
  if (type === 'string') return 'text-control';
  if (type === 'memo') return 'memo-control';
  if (type === 'integer' || type === 'double' || type === 'decimal') return 'number-control';
  if (type === 'money') return 'money-control';
  if (type === 'boolean') return 'boolean-control';
  if (type === 'datetime') return 'datetime-control';
  if (type === 'optionset' || type === 'choice') return 'choice-control';
  if (type === 'multioptionset' || type === 'multiselectoptionset' || type === 'choices') return 'multiselect-control';
  if (type === 'lookup') return 'standard-lookup-control';
  return null;
}

function route(routeName, category, family, source, custom) {
  return {
    route: routeName,
    category,
    family,
    source,
    custom,
  };
}

function categoryForDomRoute(routeName, attributeType) {
  if (routeName === 'powerapps-grid-helper' || routeName === 'dataset-root-helper') return 'dataset-grid';
  if (routeName === 'readonly-grid-helper') return 'dataset-grid';
  if (routeName === 'field-section-helper' || routeName === 'field-control-helper') return 'field';
  if (attributeType) return 'field';
  return 'unknown';
}
