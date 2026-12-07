// mobile-control-catalog.mjs — metadata-first catalog of configured mobile controls.

import { classifyControlRoute } from '../routers/control-routing.mjs';
import { findControlAdapter, loadCustomerControlAdapters } from '../adapters/registry.mjs';
import { escapeMarkdownCell } from '../core/text.mjs';

const SUPPORTED_ROUTES = new Map([
  ['standard-control-helper', { status: 'supported', helper: 'FsmField/FsmControls standard field route' }],
  ['choice-helper', { status: 'supported', helper: 'FsmControls choice route' }],
  ['lookup-helper', { status: 'supported', helper: 'Standard/LookupControl/DrawerLookupControl routes' }],
  ['standard-subgrid-helper', { status: 'supported', helper: 'Standard subgrid helper' }],
  ['powerapps-grid-helper', { status: 'supported', helper: 'Power Apps Grid helper' }],
  ['readonly-grid-helper', { status: 'supported', helper: 'Read Only Grid helper' }],
  ['formcomponent-helper', { status: 'planned', helper: 'Form component helper backlog' }],
  ['timeline-notes-helper', { status: 'planned', helper: 'Timeline/notes helper backlog' }],
  ['embedded-content-helper', { status: 'planned', helper: 'Web resource/iframe helper backlog' }],
  ['customcontrol-helper', { status: 'adapter-required', helper: 'Bring-your-own PCF adapter required' }],
  ['customsubgrid-helper', { status: 'adapter-required', helper: 'Grid PCF adapter or known first-party route required' }],
  ['dom-fallback', { status: 'unknown', helper: 'DOM fallback needs classification' }],
]);

const KNOWN_SPECIALIST_HELPERS = [
  { match: /Microsoft\.AddressInputUCI/i, helper: 'AddressInputUCI helper' },
  { match: /msdyn_MscrmControls\.ProductView\.ProductView/i, helper: 'Product View Control helper' },
  { match: /msdyn_MscrmControls\.ServiceView\.ServiceView/i, helper: 'Service View Control helper' },
  { match: /msdyn_MscrmControls\.ServiceTaskView\.ServiceTaskView/i, helper: 'Service Task View Control helper' },
  { match: /Microsoft\.PowerApps\.PowerAppsOneGrid/i, helper: 'Power Apps Grid helper' },
  { match: /MscrmControls\.Grid\.ReadOnlyGrid/i, helper: 'Read Only Grid helper' },
  { match: /MscrmControls\.FieldControls\.(SimpleLookupControl|DrawerLookupControl)/i, helper: 'Specialized lookup helper' },
];

const GAP_PRIORITIES = [
  {
    bucket: 'field-service-first-party',
    priority: 10,
    match: /^(msdyn_|MicrosoftDynamicsFPS\.|Microsoft\.AddressInputUCI|MscrmControls\.Map\.MapControl)/i,
    recommendation: 'Build or map a built-in Field Service Mobile helper.',
  },
  {
    bucket: 'platform-first-party',
    priority: 30,
    match: /^MscrmControls\./i,
    recommendation: 'Route through a generic model-driven/platform helper when possible.',
  },
  {
    bucket: 'legacy-oob-classid',
    priority: 50,
    match: /^\{[0-9a-f-]{36}\}$/i,
    recommendation: 'Classify legacy OOB class ID to a named route before adding behavior coverage.',
  },
  {
    bucket: 'customer-or-unknown-pcf',
    priority: 70,
    match: /.*/,
    recommendation: 'Require a customer adapter if no built-in helper owns this PCF.',
  },
];

export async function readMobileControlCatalog(page, options = {}) {
  const adapterLoad = await loadCustomerControlAdapters({ adapterPath: options.adapterPath });
  const serialized = await page.evaluate(async ({ maxConcurrency }) => {
    const currentApp = await readCurrentApp();
    const appDefinition = await readAppDefinition(currentApp);
    const app = { ...currentApp, ...appDefinition.app };
    const runtime = readRuntimeContext();
    const components = appDefinition.components;
    const componentIds = componentIdsByType(components.entities);
    const entityDefinitions = await mapLimit(
      componentIds.entities,
      maxConcurrency,
      (metadataId) => readEntityDefinition(metadataId)
    );
    const forms = (await readRowsByIds(
      'systemforms',
      'formid',
      componentIds.forms
    )).map((form) => ({
      ...form,
      id: strip(form.formid),
      name: form.name || null,
      description: form.description || null,
      objecttypecode: String(form.objecttypecode || '').toLowerCase(),
      type: form.type,
      formxmlLength: (form.formxml || '').length,
      ...parseFormXml(form.formxml || ''),
    }));
    const views = (await readRowsByIds(
      'savedqueries',
      'savedqueryid',
      componentIds.views
    )).map((view) => ({
      ...view,
      id: strip(view.savedqueryid),
      name: view.name || null,
      returnedtypecode: view.returnedtypecode,
      querytype: view.querytype,
      fetchxml: view.fetchxml || null,
      layoutxml: view.layoutxml || null,
      isdefault: view.isdefault,
      statecode: view.statecode,
      statuscode: view.statuscode,
    }));
    const charts = await readRowsByIds(
      'savedqueryvisualizations',
      'savedqueryvisualizationid',
      componentIds.charts
    );
    const workflows = await readRowsByIds(
      'workflows',
      'workflowid',
      componentIds.workflows
    );
    const sitemap = await readSitemap(componentIds.sitemaps[0], appDefinition.app);
    const logicalNameByObjectTypeCode = new Map(
      entityDefinitions.map((metadata) => [String(metadata.objectTypeCode), metadata.logicalName])
    );
    const entityResults = entityDefinitions.map((metadata) => {
      const entityForms = forms.filter((form) => form.objecttypecode === metadata.logicalName);
      const entityViews = views.filter((view) => {
        const returned = String(view.returnedtypecode || '').toLowerCase();
        return returned === metadata.logicalName ||
          logicalNameByObjectTypeCode.get(returned) === metadata.logicalName;
      });
      return {
        entity: metadata.logicalName,
        metadata,
        forms: entityForms,
        views: entityViews,
        fields: Object.keys(metadata.attributes).sort(),
        formRead: { ok: true, source: 'appmodulecomponent', count: entityForms.length },
        viewRead: { ok: true, source: 'appmodulecomponent', count: entityViews.length },
      };
    });
    // Keep app-wide metadata out of Playwright's recursive object serializer.
    return JSON.stringify({
      ok: true,
      app,
      runtime,
      sitemap,
      components,
      componentIds,
      entities: entityResults.map((result) => result.entity),
      entityResults,
      forms,
      views,
      charts,
      workflows,
    });

    function readRuntimeContext() {
      try {
        const global = window.Xrm?.Utility?.getGlobalContext?.();
        const entity = window.Xrm?.Page?.data?.entity;
        const currentForm = window.Xrm?.Page?.ui?.formSelector?.getCurrentItem?.();
        return {
          organization: {
            url: global?.getClientUrl?.() || null,
            id: strip(global?.organizationSettings?.organizationId),
            name: global?.organizationSettings?.uniqueName || null,
          },
          user: {
            id: strip(global?.userSettings?.userId),
            name: global?.userSettings?.userName || null,
          },
          client: {
            type: global?.client?.getClient?.() || null,
            state: global?.client?.getClientState?.() || null,
            formFactor: global?.client?.getFormFactor?.() ?? null,
            offline: global?.client?.isOffline?.() ?? null,
          },
          currentRecord: {
            entity: entity?.getEntityName?.() || null,
            id: strip(entity?.getId?.()),
            formId: strip(currentForm?.getId?.()),
            formLabel: currentForm?.getLabel?.() || null,
          },
        };
      } catch (e) {
        return { error: String(e?.message || e) };
      }
    }

    async function readCurrentApp() {
      try {
        const props = await window.Xrm?.Utility?.getGlobalContext?.()?.getCurrentAppProperties?.();
        return { ok: true, ...props, appId: strip(props?.appId || props?.AppId || props?.id) };
      } catch (e) {
        return { ok: false, error: String(e?.message || e) };
      }
    }

    async function readAppDefinition(app) {
      const appId = strip(app?.appId);
      if (!appId) throw new Error('Current app GUID is unavailable');
      const appmodule = await odataGet(
        `appmodules(${appId})?$select=appmoduleid,appmoduleidunique,name,uniquename`
      );
      const uniqueId = strip(appmodule.appmoduleidunique);
      const rows = await odataCollection(
        `appmodulecomponents?$select=componenttype,objectid,appmodulecomponentid,rootcomponentbehavior&` +
        `$filter=_appmoduleidunique_value eq ${uniqueId}&$top=5000`
      );
      return {
        app: {
          ...appmodule,
          appId: strip(appmodule.appmoduleid),
          appModuleUniqueId: uniqueId,
        },
        components: {
          ok: true,
          source: 'odata',
          count: rows.length,
          entities: rows.map((row) => ({
            id: strip(row.appmodulecomponentid),
            componentType: row.componenttype,
            objectId: strip(row.objectid),
            rootComponentBehavior: row.rootcomponentbehavior,
          })),
        },
      };
    }

    function componentIdsByType(components) {
      const ids = {
        entities: [],
        views: [],
        workflows: [],
        charts: [],
        forms: [],
        sitemaps: [],
        other: [],
      };
      for (const component of components || []) {
        const target =
          component.componentType === 1 ? ids.entities :
          component.componentType === 26 ? ids.views :
          component.componentType === 29 ? ids.workflows :
          component.componentType === 59 ? ids.charts :
          component.componentType === 60 ? ids.forms :
          component.componentType === 62 ? ids.sitemaps :
          ids.other;
        if (component.objectId) target.push(component.objectId);
      }
      return {
        ...ids,
        entities: unique(ids.entities),
        views: unique(ids.views),
        workflows: unique(ids.workflows),
        charts: unique(ids.charts),
        forms: unique(ids.forms),
        sitemaps: unique(ids.sitemaps),
      };
    }

    async function readEntityDefinition(metadataId) {
      const query =
        `EntityDefinitions(${metadataId})?` +
        '$expand=Attributes,ManyToOneRelationships,OneToManyRelationships,ManyToManyRelationships,Keys&' +
        'LabelLanguages=1033';
      const raw = await odataGet(query);
      const choiceDefinitions = await readChoiceDefinitions(metadataId);
      const attributes = {};
      for (const attribute of raw.Attributes || []) {
        const logicalName = String(attribute.LogicalName || '').toLowerCase();
        if (!logicalName) continue;
        attributes[logicalName] = {
          ...attribute,
          metadataId: strip(attribute.MetadataId),
          logicalName,
          schemaName: attribute.SchemaName || null,
          attributeType: attribute.AttributeType || attribute.AttributeTypeName?.Value || null,
          displayName: labelValue(attribute.DisplayName),
          description: labelValue(attribute.Description),
          requiredLevel: attribute.RequiredLevel?.Value || null,
          isPrimaryId: Boolean(attribute.IsPrimaryId),
          isPrimaryName: Boolean(attribute.IsPrimaryName),
          isValidForCreate: attribute.IsValidForCreate,
          isValidForRead: attribute.IsValidForRead,
          isValidForUpdate: attribute.IsValidForUpdate,
          optionSet: choiceDefinitions.get(logicalName) || null,
        };
      }
      const {
        Attributes: _attributes,
        ManyToOneRelationships: _manyToOne,
        OneToManyRelationships: _oneToMany,
        ManyToManyRelationships: _manyToMany,
        Keys: _keys,
        ...definition
      } = raw;
      return {
        ...definition,
        ok: true,
        metadataId: strip(raw.MetadataId),
        logicalName: String(raw.LogicalName || '').toLowerCase(),
        schemaName: raw.SchemaName || null,
        entitySetName: raw.EntitySetName || null,
        displayName: labelValue(raw.DisplayName),
        displayCollectionName: labelValue(raw.DisplayCollectionName),
        description: labelValue(raw.Description),
        primaryIdAttribute: raw.PrimaryIdAttribute || null,
        primaryNameAttribute: raw.PrimaryNameAttribute || null,
        objectTypeCode: raw.ObjectTypeCode,
        ownershipType: raw.OwnershipType,
        isActivity: raw.IsActivity,
        isCustomEntity: raw.IsCustomEntity,
        isIntersect: raw.IsIntersect,
        isValidForAdvancedFind: raw.IsValidForAdvancedFind,
        changeTrackingEnabled: raw.ChangeTrackingEnabled,
        attributes,
        count: Object.keys(attributes).length,
        relationships: {
          manyToOne: normalizeRelationships(raw.ManyToOneRelationships),
          oneToMany: normalizeRelationships(raw.OneToManyRelationships),
          manyToMany: normalizeRelationships(raw.ManyToManyRelationships),
        },
        keys: (raw.Keys || []).map((key) => ({
          metadataId: strip(key.MetadataId),
          schemaName: key.SchemaName || null,
          keyAttributes: key.KeyAttributes || [],
        })),
      };
    }

    async function readChoiceDefinitions(entityMetadataId) {
      const types = [
        'PicklistAttributeMetadata',
        'MultiSelectPicklistAttributeMetadata',
        'StateAttributeMetadata',
        'StatusAttributeMetadata',
        'BooleanAttributeMetadata',
      ];
      const collections = await Promise.all(types.map((type) =>
        odataCollection(
          `EntityDefinitions(${entityMetadataId})/Attributes/Microsoft.Dynamics.CRM.${type}?` +
          '$select=MetadataId,LogicalName&$expand=OptionSet,GlobalOptionSet'
        )
      ));
      const definitions = new Map();
      for (const rows of collections) {
        for (const row of rows) {
          const logicalName = String(row.LogicalName || '').toLowerCase();
          if (!logicalName) continue;
          definitions.set(logicalName, normalizeOptionSet(row.OptionSet || row.GlobalOptionSet, {
            attributeMetadataId: row.MetadataId,
            global: Boolean(row.GlobalOptionSet),
          }));
        }
      }
      return definitions;
    }

    function normalizeOptionSet(optionSet, context = {}) {
      if (!optionSet) return null;
      const options = optionSet.Options || [];
      return {
        metadataId: strip(optionSet.MetadataId),
        attributeMetadataId: strip(context.attributeMetadataId),
        name: optionSet.Name || null,
        displayName: labelValue(optionSet.DisplayName),
        description: labelValue(optionSet.Description),
        isGlobal: context.global || Boolean(optionSet.IsGlobal),
        optionSetType: optionSet.OptionSetType || null,
        options: options.map((option) => ({
          metadataId: strip(option.MetadataId),
          value: option.Value,
          label: labelValue(option.Label),
          description: labelValue(option.Description),
          color: option.Color || null,
          state: option.State ?? null,
        })),
      };
    }

    async function readRowsByIds(entitySet, idField, ids) {
      if (!ids?.length) return [];
      const chunks = [];
      for (let index = 0; index < ids.length; index += 20) chunks.push(ids.slice(index, index + 20));
      const rows = await mapLimit(chunks, maxConcurrency, async (chunk) => {
        const filter = chunk.map((id) => `${idField} eq ${id}`).join(' or ');
        return odataCollection(`${entitySet}?$filter=${encodeURIComponent(filter)}`);
      });
      return rows.flat();
    }

    async function readSitemap(sitemapId, appmodule) {
      if (!sitemapId) {
        return {
          ok: false,
          reason: 'sitemap-component-unavailable',
          appmodule,
        };
      }
      const sitemap = await odataGet(
        `sitemaps(${sitemapId})`
      );
      return {
        ok: true,
        source: 'odata',
        appmodule: {
          ...appmodule,
          sitemapxml: sitemap.sitemapxml || appmodule.sitemapxml || null,
        },
        sitemap: {
          ...sitemap,
          sitemapid: strip(sitemap.sitemapid),
        },
      };
    }

    async function odataGet(path) {
      const base = window.Xrm?.Utility?.getGlobalContext?.()?.getClientUrl?.();
      if (!base) throw new Error('Dataverse client URL is unavailable');
      const response = await fetch(`${base}/api/data/v9.2/${path}`, {
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
        },
      });
      if (!response.ok) {
        throw new Error(`Dataverse OData GET failed (${response.status}) ${path}: ${await response.text()}`);
      }
      return response.json();
    }

    async function odataCollection(path) {
      const values = [];
      let next = path;
      while (next) {
        const page = await odataGet(next);
        values.push(...(page.value || []));
        const nextLink = page['@odata.nextLink'];
        next = nextLink ? nextLink.replace(/^.*\/api\/data\/v9\.2\//i, '') : null;
      }
      return values;
    }

    async function mapLimit(values, concurrency, mapper) {
      const results = new Array(values.length);
      let next = 0;
      async function worker() {
        while (next < values.length) {
          const index = next++;
          results[index] = await mapper(values[index], index);
        }
      }
      await Promise.all(Array.from(
        { length: Math.min(Math.max(1, concurrency), Math.max(1, values.length)) },
        () => worker()
      ));
      return results;
    }

    function normalizeRelationships(relationships = []) {
      return relationships.map((relationship) => ({
        ...relationship,
        metadataId: strip(relationship.MetadataId),
        schemaName: relationship.SchemaName || null,
        referencingAttribute: relationship.ReferencingAttribute || null,
        referencedEntity: relationship.ReferencedEntity || null,
        referencingEntity: relationship.ReferencingEntity || null,
        referencingNavigationProperty: relationship.ReferencingEntityNavigationPropertyName || null,
        referencedNavigationProperty: relationship.ReferencedEntityNavigationPropertyName || null,
        entity1LogicalName: relationship.Entity1LogicalName || null,
        entity2LogicalName: relationship.Entity2LogicalName || null,
        entity1NavigationProperty: relationship.Entity1NavigationPropertyName || null,
        entity2NavigationProperty: relationship.Entity2NavigationPropertyName || null,
        intersectEntityName: relationship.IntersectEntityName || null,
      }));
    }

    function labelValue(label) {
      return label?.UserLocalizedLabel?.Label ||
        label?.LocalizedLabels?.find((entry) => entry.LanguageCode === 1033)?.Label ||
        null;
    }

    function parseFormXml(formxml) {
      const doc = new DOMParser().parseFromString(formxml || '', 'text/xml');
      const tabs = [...doc.querySelectorAll('tab')].map((tab) => ({
        name: tab.getAttribute('name') || tab.getAttribute('id') || null,
        label: readLabel(tab),
        visible: tab.getAttribute('visible') !== 'false',
      }));
      const controls = [...doc.querySelectorAll('control')].map((control) => {
        const key = normKey(control.getAttribute('uniqueid') || control.getAttribute('id'));
        return {
          id: control.getAttribute('id') || null,
          uniqueid: strip(control.getAttribute('uniqueid')),
          key,
          datafieldname: control.getAttribute('datafieldname') || null,
          classid: control.getAttribute('classid') || null,
          disabled: control.getAttribute('disabled') || null,
          label: readLabel(control),
        };
      });
      const byKey = new Map();
      for (const control of controls) {
        if (control.key) byKey.set(control.key, control);
        if (control.id) byKey.set(normKey(control.id), control);
      }
      const descriptions = [...doc.querySelectorAll('controlDescription')].map((description) => {
        const forControl = normKey(description.getAttribute('forControl'));
        const base = byKey.get(forControl) || null;
        const customControls = [...description.querySelectorAll('customControl')].map((customControl) => ({
          name: customControl.getAttribute('name') || null,
          id: customControl.getAttribute('id') || null,
          formFactor: customControl.getAttribute('formFactor') || null,
          parameters: readParameters(customControl),
        }));
        return { forControl, base, customControls, selected: pickMobileCustomControl(customControls) };
      });
      const described = new Set(descriptions.map((d) => d.base?.id).filter(Boolean));
      const rows = [
        ...descriptions.map((d) => controlRow(d.base, d)),
        ...controls.filter((c) => c.id && !described.has(c.id)).map((c) => controlRow(c, null)),
      ].filter(Boolean);
      return { tabs, controls: rows, fields: unique(rows.map((r) => r.field).filter(Boolean)) };
    }

    function controlRow(base, description) {
      const selected = description?.selected || null;
      const customName = selected?.name || selected?.id || null;
      const inferredClientApiType = inferClientApiType(base, selected);
      const isDataset = /^(?:customsubgrid:|subgrid$)/i.test(inferredClientApiType || '');
      const field = isDataset
        ? null
        : base?.datafieldname || (base?.id && /^[a-z_][a-z0-9_]*$/i.test(base.id) ? base.id : null);
      return {
        name: base?.id || description?.forControl || customName || null,
        field,
        label: base?.label || null,
        classid: base?.classid || null,
        customControl: selected,
        customControls: description?.customControls || [],
        configuredImplementation: customName || inferredClientApiType || base?.classid || 'standard',
        inferredClientApiType,
      };
    }

    function inferClientApiType(base, selected) {
      const name = selected?.name || selected?.id || '';
      if (/PowerAppsOneGrid|powerapps_onegrid/i.test(name)) return `customsubgrid:${name}`;
      if (/ReadOnlyGrid/i.test(name)) return 'subgrid';
      if (/ModelFormControl/i.test(name)) return 'formcomponent';
      if (/Timeline|TimelineWall|Notes/i.test(name)) return 'timelinewall';
      if (name && !base?.datafieldname) return `customsubgrid:${name}`;
      if (name) return `customcontrol:${name}`;
      if (!base?.datafieldname && /grid|subgrid/i.test(`${base?.id || ''} ${base?.classid || ''}`)) return 'subgrid';
      return null;
    }

    function readParameters(customControl) {
      const parameters = {};
      customControl.querySelectorAll(':scope > parameters > *').forEach((p) => {
        parameters[p.tagName] = {
          text: (p.textContent || '').trim(),
          type: p.getAttribute('type') || null,
          static: p.getAttribute('static') || null,
        };
      });
      return parameters;
    }

    function pickMobileCustomControl(customControls) {
      return customControls.find((c) => c.formFactor === '0') || customControls[0] || null;
    }

    function readLabel(node) {
      const label = node?.querySelector?.('labels label');
      return label?.getAttribute('description') || label?.textContent?.trim() || null;
    }

    function unique(values) {
      return [...new Set(values.filter(Boolean))];
    }

    function strip(value) {
      return value == null ? null : String(value).replace(/[{}]/g, '').toLowerCase();
    }

    function normKey(value) {
      return strip(value);
    }
  }, {
    maxConcurrency: options.maxConcurrency || 6,
  });
  return enrichCatalog(JSON.parse(serialized), { adapters: adapterLoad.adapters, adapterLoad });
}

export function enrichCatalog(raw, options = {}) {
  const adapters = options.adapters || [];
  const controls = [];
  for (const entityResult of raw.entityResults || []) {
    for (const form of entityResult.forms || []) {
      for (const control of form.controls || []) {
        const attribute = control.field ? entityResult.metadata?.attributes?.[control.field] || null : null;
        const routeDetails = classifyControlRoute({
          clientApiType: control.inferredClientApiType,
          attributeType: normalizeAttributeType(attribute?.attributeType),
          fallback: control.field ? 'standard-control-helper' : 'dom-fallback',
        });
        const partial = {
          entity: entityResult.entity,
          formId: form.id,
          formName: form.name,
          controlName: control.name,
          field: control.field,
          label: control.label,
          attributeType: attribute?.attributeType || null,
          configuredImplementation: control.configuredImplementation,
          inferredClientApiType: control.inferredClientApiType,
          route: routeDetails.route,
          routeDetails,
          customControl: control.customControl,
          customControls: control.customControls,
          classid: control.classid,
        };
        const adapter = findControlAdapter(partial, adapters);
        const support = supportForRoute(routeDetails, control, adapter);
        controls.push({
          ...partial,
          support,
          customerAdapter: adapter ? { id: adapter.id, name: adapter.name || adapter.id, hasExercise: typeof adapter.exercise === 'function', hasAssert: typeof adapter.assert === 'function' } : null,
        });
      }
    }
  }
  const tracker = summarizeControlTracker(controls);
  return { ...raw, controls, tracker, adapterLoad: options.adapterLoad || null, ok: raw.ok && controls.length > 0 };
}

export function summarizeControlTracker(controls) {
  const byImplementation = group(controls, (c) => c.configuredImplementation || '(unknown)');
  const byRoute = group(controls, (c) => c.route || '(unknown)');
  const bySupportStatus = group(controls, (c) => c.support.status || '(unknown)');
  const byEntity = group(controls, (c) => c.entity || '(unknown)');
  return {
    controls: controls.length,
    entities: Object.keys(byEntity).length,
    forms: new Set(controls.map((c) => `${c.entity}:${c.formId}`).filter(Boolean)).size,
    byImplementation,
    byRoute,
    bySupportStatus,
    unsupported: controls.filter((c) => c.support.status !== 'supported'),
    gapReport: buildGapReport(controls),
  };
}

export function buildGapReport(controls) {
  const gaps = controls.filter((c) => c.support.status !== 'supported');
  const groups = new Map();
  for (const control of gaps) {
    const implementation = control.configuredImplementation || '(unknown)';
    const priority = classifyGapPriority(control);
    const key = implementation;
    const existing = groups.get(key) || {
      implementation,
      bucket: priority.bucket,
      priority: priority.priority,
      recommendation: priority.recommendation,
      status: control.support.status,
      route: control.route,
      count: 0,
      entities: new Set(),
      forms: new Set(),
      fields: [],
    };
    existing.count += 1;
    existing.entities.add(control.entity);
    existing.forms.add(`${control.entity}:${control.formId}`);
    if (existing.fields.length < 12) {
      existing.fields.push({
        entity: control.entity,
        form: control.formName || control.formId,
        field: control.field || control.controlName,
        attributeType: control.attributeType,
      });
    }
    if (control.support.status === 'planned' && existing.status !== 'adapter-required') existing.status = 'planned';
    groups.set(key, existing);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      entities: [...group.entities].sort(),
      forms: group.forms.size,
    }))
    .sort((a, b) => a.priority - b.priority || b.count - a.count || a.implementation.localeCompare(b.implementation));
}

export function renderMobileControlCatalogMarkdown(catalog) {
  const lines = [
    '# Field Service Mobile configured control catalog',
    '',
    `App: ${catalog.app?.displayName || catalog.app?.name || catalog.app?.uniqueName || '(unknown)'}`,
    `App ID: \`${catalog.app?.appId || ''}\``,
    `Entities considered: ${catalog.entities?.join(', ') || '(none)'}`,
    '',
    '## Summary',
    '',
    `- Entities with forms: ${catalog.tracker.entities}`,
    `- Forms parsed: ${catalog.tracker.forms}`,
    `- Controls cataloged: ${catalog.tracker.controls}`,
    `- Customer adapters loaded: ${catalog.adapterLoad?.adapters?.length || 0}`,
    '',
    '## Support by status',
    '',
    '| Status | Count |',
    '|---|---:|',
  ];
  for (const [status, count] of sortedEntries(catalog.tracker.bySupportStatus)) lines.push(`| ${status} | ${count} |`);
  lines.push('', '## Support by route', '', '| Route | Count |', '|---|---:|');
  for (const [route, count] of sortedEntries(catalog.tracker.byRoute)) lines.push(`| ${route} | ${count} |`);
  lines.push('', '## Prioritized coverage backlog', '');
  lines.push('| Priority | Bucket | Implementation | Count | Entities | Current status | Route | Recommendation |');
  lines.push('|---:|---|---|---:|---|---|---|---|');
  for (const gap of catalog.tracker.gapReport || []) {
    lines.push(`| ${gap.priority} | ${gap.bucket} | ${escapeCell(gap.implementation)} | ${gap.count} | ${escapeCell(gap.entities.join(', '))} | ${gap.status} | ${gap.route || ''} | ${escapeCell(gap.recommendation)} |`);
  }
  lines.push('', '## Configured implementations', '', '| Implementation | Count |', '|---|---:|');
  for (const [implementation, count] of sortedEntries(catalog.tracker.byImplementation)) {
    lines.push(`| ${escapeCell(implementation)} | ${count} |`);
  }
  lines.push('', '## Controls needing coverage/adapter', '');
  lines.push('| Status | Entity | Form | Field/control | Attribute type | Implementation | Route | Helper/advice |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const c of catalog.tracker.unsupported.slice(0, 200)) {
    lines.push(`| ${c.support.status} | ${c.entity} | ${escapeCell(c.formName || c.formId || '')} | ${escapeCell(c.field || c.controlName || '')} | ${c.attributeType || ''} | ${escapeCell(c.configuredImplementation || '')} | ${c.route || ''} | ${escapeCell(c.support.helper || '')} |`);
  }
  lines.push('', '## Full catalog', '');
  lines.push('| Entity | Form | Field/control | Attribute type | Implementation | Route | Support |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const c of catalog.controls) {
    lines.push(`| ${c.entity} | ${escapeCell(c.formName || c.formId || '')} | ${escapeCell(c.field || c.controlName || '')} | ${c.attributeType || ''} | ${escapeCell(c.configuredImplementation || '')} | ${c.route || ''} | ${c.support.status} |`);
  }
  return lines.join('\n');
}

function supportForRoute(routeDetails, control, adapter = null) {
  if (adapter) {
    return {
      status: adapter.supportStatus || 'supported',
      helper: adapter.helper || `Customer adapter: ${adapter.id}`,
      adapterId: adapter.id,
    };
  }
  const routeSupport = SUPPORTED_ROUTES.get(routeDetails.route) || { status: 'unknown', helper: 'No route registered yet' };
  const impl = String(control.configuredImplementation || '');
  const specialist = KNOWN_SPECIALIST_HELPERS.find((entry) => entry.match.test(impl));
  if (specialist) {
    return { status: 'supported', helper: specialist.helper };
  }
  return routeSupport;
}

function classifyGapPriority(control) {
  const impl = String(control.configuredImplementation || '');
  if (control.support.status === 'planned') {
    return {
      bucket: 'planned-oob-route',
      priority: 20,
      recommendation: control.support.helper || 'Complete the planned OOB route helper.',
    };
  }
  return GAP_PRIORITIES.find((entry) => entry.match.test(impl)) || GAP_PRIORITIES[GAP_PRIORITIES.length - 1];
}

function normalizeAttributeType(type) {
  const text = String(type || '').toLowerCase();
  if (!text) return null;
  if (text.includes('memo')) return 'memo';
  if (text.includes('string')) return 'string';
  if (text.includes('integer')) return 'integer';
  if (text.includes('decimal')) return 'decimal';
  if (text.includes('double')) return 'double';
  if (text.includes('money')) return 'money';
  if (text.includes('boolean')) return 'boolean';
  if (text.includes('datetime')) return 'datetime';
  if (text.includes('picklist') || text.includes('optionset')) return 'optionset';
  if (text.includes('lookup') || text.includes('customer') || text.includes('owner')) return 'lookup';
  return text;
}

function group(items, keyFn) {
  const result = {};
  for (const item of items) {
    const key = keyFn(item);
    result[key] = (result[key] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

function sortedEntries(obj) {
  return Object.entries(obj || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function escapeCell(value) {
  return escapeMarkdownCell(String(value ?? '').replace(/\s+/g, ' ').slice(0, 160));
}
