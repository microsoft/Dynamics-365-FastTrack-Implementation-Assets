export const FORM_COMPONENT_ROUTES = Object.freeze({
  FORM_COMPONENT: 'form-component-control',
  STANDARD_SUBGRID: 'form-component-standard-subgrid',
  POWERAPPS_GRID: 'form-component-powerapps-grid',
  READONLY_GRID: 'form-component-readonly-grid',
  SERVICE_TASK_VIEW: 'form-component-service-task-view',
  SERVICE_VIEW: 'form-component-service-view',
  PRODUCT_VIEW: 'form-component-product-view',
  QUICK_VIEW: 'form-component-quick-view',
  IFRAME: 'form-component-iframe',
  WEB_RESOURCE: 'form-component-web-resource',
  CUSTOM: 'form-component-custom',
});

export async function readFormComponentSurfaces(page) {
  return page.evaluate((routes) => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return Boolean(rect && rect.width > 2 && rect.height > 2 &&
        element.getAttribute('aria-hidden') !== 'true' &&
        !element.closest('[aria-hidden="true"]'));
    };
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const brief = (element) => {
      const rect = element.getBoundingClientRect();
      return {
        dataId: element.getAttribute('data-id') || null,
        lpId: element.getAttribute('data-lp-id') || null,
        role: element.getAttribute('role') || element.tagName.toLowerCase(),
        aria: norm(element.getAttribute('aria-label')) || null,
        title: norm(element.getAttribute('title')) || null,
        text: norm(element.innerText || element.textContent).slice(0, 240) || null,
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      };
    };
    const controls = (() => {
      try {
        return window.Xrm?.Page?.ui?.controls?.get?.().map((control) => ({
          name: control.getName?.() || null,
          label: control.getLabel?.() || null,
          type: control.getControlType?.() || null,
          visible: control.getVisible?.() ?? null,
        })) || [];
      } catch {
        return [];
      }
    })();
    const form = (() => {
      try {
        const page = window.Xrm?.Page;
        return {
          entity: page?.data?.entity?.getEntityName?.() || null,
          id: String(page?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase() || null,
          formId: String(page?.ui?.formSelector?.getCurrentItem?.()?.getId?.() || '').replace(/[{}]/g, '').toLowerCase() || null,
        };
      } catch {
        return { entity: null, id: null, formId: null };
      }
    })();

    const controlRoots = controls
      .filter((control) => control.visible !== false && control.type === 'formcomponent')
      .map((control) => [...document.querySelectorAll('[data-id],[data-lp-id]')].find((element) =>
        visible(element) && (
          element.getAttribute('data-id') === control.name ||
          element.getAttribute('data-id') === `${control.name}_container` ||
          element.getAttribute('data-lp-id')?.includes(`|${control.name}|`)
        )
      ))
      .filter(Boolean);
    const nestedSelectors = [
      '[data-id="entity_control_container"]',
      '[data-id^="dataSetRoot_"]',
      '[data-id*="quickform" i]',
      '[data-id*="quickview" i]',
      'iframe[data-id]',
      '[data-id*="webresource" i]',
    ].join(',');
    const candidates = [...new Set([
      ...controlRoots,
      ...controlRoots.flatMap((root) => [...root.querySelectorAll(nestedSelectors)]),
    ])].filter(visible).filter((element) => {
      const dataset = element.closest?.('[data-id^="dataSetRoot_"]');
      return !dataset || dataset === element;
    });

    const surfaces = [];
    for (const element of candidates) {
      const dom = brief(element);
      const identity = `${dom.dataId || ''} ${dom.lpId || ''} ${dom.aria || ''} ${dom.title || ''}`;
      const control = controls.find((item) => item.name && item.name === dom.dataId) || null;
      let route = routes.CUSTOM;
      let family = 'form-component-child';
      if (control?.type === 'formcomponent') {
        route = routes.FORM_COMPONENT;
        family = 'MscrmControls.ModelForm.ModelFormControl';
      } else if (/dataSetRoot_FsWorkOrderServiceTasksGrid/i.test(identity)) {
        route = routes.SERVICE_TASK_VIEW;
        family = 'msdyn_FieldService.ServiceTaskViewControl';
      } else if (/dataSetRoot_FsWorkOrderServicesGrid/i.test(identity)) {
        route = routes.SERVICE_VIEW;
        family = 'msdyn_FieldService.ServiceViewControl';
      } else if (/dataSetRoot_FsWorkOrderProductsGrid/i.test(identity)) {
        route = routes.PRODUCT_VIEW;
        family = 'msdyn_FieldService.ProductViewControl';
      } else if (
        /powerapps_onegrid|PowerAppsOneGrid/i.test(identity) ||
        element.querySelector?.('[data-id$="-powerapps_onegrid_control_container"],[data-lp-id*="PowerAppsOneGrid"]')
      ) {
        route = routes.POWERAPPS_GRID;
        family = 'Microsoft.PowerApps.PowerAppsOneGrid';
      } else if (/entity_control_container|entity_control-GridList/i.test(identity) ||
        element.querySelector?.('[data-id="entity_control-GridList"]')) {
        route = routes.READONLY_GRID;
        family = 'MscrmControls.Grid.ReadOnlyGrid';
      } else if (control?.type === 'subgrid') {
        route = routes.STANDARD_SUBGRID;
        family = 'subgrid';
      } else if (control?.type === 'quickform' || /quickform|quickview/i.test(identity)) {
        route = routes.QUICK_VIEW;
        family = 'quickform';
      } else if (control?.type === 'iframe' || element.tagName === 'IFRAME') {
        route = routes.IFRAME;
        family = 'iframe';
      } else if (control?.type === 'webresource' || /webresource/i.test(identity)) {
        route = routes.WEB_RESOURCE;
        family = 'webresource';
      } else if (/subgrid|grid/i.test(identity)) {
        route = routes.STANDARD_SUBGRID;
        family = 'subgrid';
      }
      surfaces.push({
        id: surfaceId(route, dom, surfaces.length),
        route,
        family,
        name: control?.name || controlNameFor(dom, controls),
        label: dom.aria || dom.title || controlLabelFor(dom, controls) || dom.text,
        routable: true,
        dom,
      });
    }

    for (const control of controls) {
      const route = control.type === 'formcomponent' ? routes.FORM_COMPONENT : null;
      if (!route) continue;
      if (surfaces.some((surface) => surface.name && surface.name === control.name)) continue;
      surfaces.push({
        id: `${route}:${control.name || surfaces.length}`,
        route,
        family: control.type,
        name: control.name,
        label: control.label,
        routable: false,
        configuredVisible: control.visible,
        dom: null,
        clientApi: control,
      });
    }

    return {
      ok: true,
      title: document.title,
      form,
      surfaces: dedupeSurfaces(surfaces),
      hydrationPending: controlRoots.some((root) =>
        /getting things ready|loading/i.test(norm(root.innerText || root.textContent))
      ),
    };

    function surfaceId(route, dom, index) {
      return `${route}:${dom.dataId || dom.lpId || dom.aria || index}`;
    }

    function controlNameFor(dom, items) {
      if (dom.dataId?.startsWith('dataSetRoot_')) {
        return dom.dataId.slice('dataSetRoot_'.length);
      }
      return items.find((control) =>
        control.name && (
          dom.dataId === control.name ||
          dom.dataId === `${control.name}_container` ||
          dom.lpId?.includes(`|${control.name}|`)
        )
      )?.name || null;
    }

    function controlLabelFor(dom, items) {
      return items.find((control) =>
        control.name && (
          dom.dataId?.includes(control.name) ||
          dom.lpId?.includes(control.name)
        )
      )?.label || null;
    }

    function dedupeSurfaces(items) {
      return items.filter((item, index) => items.findIndex((candidate) =>
        candidate.route === item.route &&
        (candidate.name && item.name
          ? candidate.name === item.name
          : candidate.dom?.dataId === item.dom?.dataId &&
            candidate.dom?.lpId === item.dom?.lpId)
      ) === index);
    }
  }, FORM_COMPONENT_ROUTES);
}

export function selectFormComponentSurface(inventory, target = {}) {
  const allSurfaces = inventory?.surfaces || [];
  const surfaces = allSurfaces.filter((surface) => surface.routable !== false);
  if (!surfaces.length) return { ok: false, reason: 'form-component-surface-unavailable', inventory };
  const requested = normalizeTarget(target);
  if (!Object.values(requested).some(Boolean)) {
    if (surfaces.length === 1) return { ok: true, surface: surfaces[0], inventory };
    return {
      ok: false,
      reason: 'form-component-surface-target-required',
      available: surfaces.map(surfaceSummary),
      inventory,
    };
  }
  const matches = surfaces.filter((surface) =>
    (!requested.id || includes(surface.id, requested.id)) &&
    (!requested.route || equals(surface.route, requested.route)) &&
    (!requested.family || includes(surface.family, requested.family)) &&
    (!requested.name || equals(surface.name, requested.name)) &&
    (!requested.label || includes(surface.label, requested.label))
  );
  if (matches.length === 1) return { ok: true, surface: matches[0], inventory };
  return {
    ok: false,
    reason: matches.length ? 'ambiguous-form-component-surface' : 'form-component-surface-not-found',
    target: requested,
    matches: matches.map(surfaceSummary),
    available: surfaces.map(surfaceSummary),
    inventory,
  };
}

export function surfaceSummary(surface) {
  return {
    id: surface.id,
    route: surface.route,
    family: surface.family,
    name: surface.name,
    label: surface.label,
    routable: surface.routable !== false,
  };
}

function normalizeTarget(target) {
  if (typeof target === 'string') return { label: target };
  return {
    id: normalize(target?.id),
    route: normalize(target?.route),
    family: normalize(target?.family),
    name: normalize(target?.name),
    label: normalize(target?.label),
  };
}

function normalize(value) {
  return value == null ? null : String(value).trim().toLowerCase();
}

function includes(actual, expected) {
  return String(actual || '').toLowerCase().includes(String(expected || '').toLowerCase());
}

function equals(actual, expected) {
  return String(actual || '').toLowerCase() === String(expected || '').toLowerCase();
}
