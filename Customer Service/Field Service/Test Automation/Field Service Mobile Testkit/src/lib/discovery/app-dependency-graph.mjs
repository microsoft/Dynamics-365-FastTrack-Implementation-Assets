function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function evidenceKey(table, column = '') {
  return `${normalize(table)}:${normalize(column)}`;
}

function addEvidence(map, table, column, evidence) {
  const key = evidenceKey(table, column);
  if (!table || map.has(`${key}:${evidence.sourceType}:${evidence.sourceId ?? ''}:${evidence.detail ?? ''}`)) return;
  map.set(`${key}:${evidence.sourceType}:${evidence.sourceId ?? ''}:${evidence.detail ?? ''}`, {
    table: normalize(table),
    column: normalize(column) || null,
    ...evidence,
  });
}

function scanXmlReferences(xml, defaultTable, source, evidence) {
  const text = String(xml ?? '');
  for (const match of text.matchAll(/<control\b[^>]*\bdatafieldname\s*=\s*["']([^"']+)["']/gi)) {
    addEvidence(evidence, defaultTable, match[1], { ...source, kind: 'direct', detail: 'Form-bound control' });
  }
  for (const match of text.matchAll(/<(?:cell|row)\b[^>]*\bname\s*=\s*["']([a-z_][a-z0-9_]*)["']/gi)) {
    addEvidence(evidence, defaultTable, match[1], { ...source, kind: 'direct', detail: 'Form layout reference' });
  }
  for (const match of text.matchAll(/<(?:TargetEntityType|targetentitytype)>([^<]+)<\//gi)) {
    addEvidence(evidence, match[1], '', { ...source, kind: 'indirect', detail: 'Form subgrid target' });
  }
  for (const match of text.matchAll(/<(?:RelationshipName|relationshipname)>([^<]+)<\//gi)) {
    addEvidence(evidence, defaultTable, '', { ...source, kind: 'indirect', detail: `Form relationship ${match[1]}` });
  }
}

function scanPcfBindings(
  xml,
  defaultTable,
  entity,
  source,
  evidence,
  unresolved,
  pcfControls,
  pcfResourcesByControl,
  pcfImplementationAnalyses,
  allEntities,
) {
  const text = String(xml ?? '');
  const attributes = new Set((entity?.attributes ?? []).map((attribute) => attribute.logicalName));
  for (const match of text.matchAll(/<customControl\b([^>]*)>([\s\S]*?)<\/customControl>/gi)) {
    const controlName = match[1].match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1] ?? null;
    if (controlName) pcfControls.add(controlName);
    const body = match[2];
    for (const parameter of body.matchAll(/<([a-z_][a-z0-9_.-]*)\b[^>]*>([^<]+)<\/\1>/gi)) {
      const value = normalize(parameter[2]);
      if (!attributes.has(value)) continue;
      addEvidence(evidence, defaultTable, value, {
        ...source,
        sourceType: 'pcf-binding',
        sourceName: controlName,
        kind: 'direct',
        detail: `PCF parameter ${parameter[1]}`,
      });
    }
    const resources = pcfResourcesByControl.get(normalize(controlName)) ?? [];
    const bundle = resources.find((resource) => resource.resourceKind === 'bundle');
    const manifest = resources.find((resource) => resource.resourceKind === 'manifest');
    const bundleText = decodeContent(bundle?.content);
    const manifestText = decodeContent(manifest?.content);
    if (manifestText) {
      scanKnownTokens(manifestText, [entity].filter(Boolean), {
        sourceType: 'pcf-manifest',
        sourceName: controlName,
      }, evidence);
    }
    if (bundleText) {
      scanKnownTokens(bundleText, allEntities, {
        sourceType: 'pcf-implementation-source',
        sourceName: controlName,
      }, evidence);
    }
    const dynamic = bundleText ? hasDynamicCode(bundleText) : false;
    const status = !bundleText
      ? 'bundle-unavailable'
      : dynamic
        ? 'dynamic-unresolved'
        : 'static-token-scan-completed';
    pcfImplementationAnalyses.push({
      control: controlName,
      hostTable: defaultTable,
      status,
      bundleAvailable: Boolean(bundleText),
      manifestAvailable: Boolean(manifestText),
    });
    if (status !== 'static-token-scan-completed') {
      unresolved.push({
        table: defaultTable,
        column: null,
        sourceType: 'pcf-implementation',
        sourceName: controlName,
        reason: !bundleText
          ? 'The PCF form binding is visible, but its deployed JavaScript bundle was not accessible for static analysis.'
          : 'The PCF bundle was scanned for known table and column tokens, but dynamic Dataverse access remains unresolved.',
      });
    }
  }
}

function scanFetchXml(xml, source, evidence) {
  const text = String(xml ?? '');
  const stack = [];
  const tokens = text.match(/<\/?(?:entity|link-entity)\b[^>]*>|<(?:attribute|condition|order)\b[^>]*>/gi) ?? [];
  for (const token of tokens) {
    if (/^<\/(?:entity|link-entity)/i.test(token)) {
      stack.pop();
      continue;
    }
    if (/^<(?:entity|link-entity)\b/i.test(token)) {
      const table = token.match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1];
      if (table) {
        stack.push(normalize(table));
        addEvidence(evidence, table, '', {
          ...source,
          kind: stack.length === 1 ? 'direct' : 'indirect',
          detail: stack.length === 1 ? 'FetchXML root table' : 'FetchXML linked table',
        });
      }
      if (/\/>\s*$/.test(token)) stack.pop();
      continue;
    }
    const column = token.match(/\battribute\s*=\s*["']([^"']+)["']/i)?.[1]
      ?? token.match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1];
    const table = token.match(/\bentityname\s*=\s*["']([^"']+)["']/i)?.[1] ?? stack.at(-1);
    if (table && column) {
      addEvidence(evidence, table, column, {
        ...source,
        kind: stack.length <= 1 ? 'direct' : 'indirect',
        detail: /^<condition/i.test(token)
          ? 'FetchXML filter column'
          : /^<order/i.test(token)
            ? 'FetchXML sort column'
            : 'FetchXML projected column',
      });
    }
  }
}

function decodeContent(content) {
  if (!content) return '';
  try {
    return Buffer.from(content, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function scanKnownTokens(text, entities, source, evidence) {
  const tokens = new Set((String(text ?? '').match(/[a-z_][a-z0-9_]{2,}/gi) ?? []).map(normalize));
  const attributeOwners = new Map();
  for (const entity of entities) {
    for (const attribute of entity.attributes ?? []) {
      if (!attributeOwners.has(attribute.logicalName)) attributeOwners.set(attribute.logicalName, new Set());
      attributeOwners.get(attribute.logicalName).add(entity.logicalName);
    }
  }
  for (const entity of entities) {
    const tableReferenced = tokens.has(entity.logicalName);
    if (tableReferenced) {
      addEvidence(evidence, entity.logicalName, '', { ...source, kind: 'direct', detail: 'Code or rule table reference' });
    }
    for (const attribute of entity.attributes ?? []) {
      const owners = attributeOwners.get(attribute.logicalName);
      if (tokens.has(attribute.logicalName) && (tableReferenced || owners?.size === 1)) {
        addEvidence(evidence, entity.logicalName, attribute.logicalName, {
          ...source,
          kind: 'direct',
          detail: 'Code or rule column reference',
        });
      }
    }
  }
}

function hasDynamicCode(text) {
  return /\b(?:eval|Function)\s*\(|getAttribute\s*\(\s*[a-z_$]|retrieve(?:Record|MultipleRecords)\s*\(\s*[a-z_$]|fetchXml\s*[:=]\s*[a-z_$]/i.test(String(text ?? ''));
}

function commandScope(action) {
  if (action._appmoduleid_value) return 'app';
  if (Number(action.context) === 1) return 'table';
  return 'global';
}

function isSharedSystemLibrary(name) {
  return /(?:^|\/)[^/]*_system_library\.js$/i.test(String(name ?? ''));
}

function modernCommandImplementation(action, resource) {
  if (action.onclickeventformulacomponentname || action.onclickeventformulafunctionname) return 'power-fx';
  if (resource?.name) return isSharedSystemLibrary(resource.name) ? 'platform-javascript' : 'managed-or-custom-javascript';
  return 'no-explicit-implementation';
}

function countBy(values, selector) {
  const counts = {};
  for (const value of values) {
    const key = selector(value);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function scanLegacyRibbon(
  ribbon,
  entities,
  webResourcesByName,
  evidence,
  unresolved,
  unresolvedKeys,
) {
  if (ribbon.status !== 'completed' || !ribbon.xml) return {
    commandCount: 0,
    platformResources: new Set(),
    customResources: new Set(),
  };
  const platformResources = new Set();
  const customResources = new Set();
  let commandCount = 0;
  addEvidence(evidence, ribbon.table, '', {
    sourceType: 'legacy-ribbon-surface',
    kind: 'direct',
    detail: 'Effective ribbon retrieved for selected-app table',
  });
  for (const match of ribbon.xml.matchAll(/<CommandDefinition\b([^>]*)>([\s\S]*?)<\/CommandDefinition>/gi)) {
    commandCount += 1;
    const commandId = match[1].match(/\bId\s*=\s*["']([^"']+)["']/i)?.[1] ?? null;
    const body = match[2];
    scanKnownTokens(body, entities, {
      sourceType: 'legacy-ribbon-command',
      sourceName: commandId,
    }, evidence);
    for (const field of body.matchAll(/\b(?:Field|FieldName|Attribute|AttributeName|DataFieldName)\s*=\s*["']([^"']+)["']/gi)) {
      addEvidence(evidence, ribbon.table, field[1], {
        sourceType: 'legacy-ribbon-rule',
        sourceName: commandId,
        kind: 'direct',
        detail: 'Legacy ribbon enable or display rule column',
      });
    }
    for (const library of body.matchAll(/\bLibrary\s*=\s*["'](?:\$webresource:)?([^"']+\.js)["']/gi)) {
      const resourceName = normalize(library[1]);
      const resource = webResourcesByName.get(resourceName);
      if (isSharedSystemLibrary(resourceName)) {
        platformResources.add(resourceName);
      } else {
        customResources.add(resourceName);
        scanKnownTokens(decodeContent(resource?.content), entities, {
          sourceType: 'legacy-ribbon-javascript',
          sourceName: resource?.name ?? library[1],
        }, evidence);
      }
      const shared = isSharedSystemLibrary(resourceName);
      const unresolvedKey = shared
        ? `platform:${resourceName}`
        : `custom:${ribbon.table}:${resourceName}`;
      if (!unresolvedKeys.has(unresolvedKey)) {
        unresolvedKeys.add(unresolvedKey);
        unresolved.push({
          table: shared ? null : ribbon.table,
          column: null,
          sourceType: 'legacy-ribbon-implementation',
          sourceName: resource?.name ?? library[1],
          reason: shared
            ? 'Shared platform ribbon implementation is intentionally not token-scanned because it is broad, minified, and not app-specific.'
            : 'Legacy ribbon JavaScript can contain runtime dependencies not recoverable by static token matching.',
        });
      }
    }
  }
  return { commandCount, platformResources, customResources };
}

export function buildAppDependencyGraph(appInventory, offlineInventory) {
  if (!appInventory?.entities || !offlineInventory?.items) {
    throw new Error('buildAppDependencyGraph: app and offline-profile inventories are required.');
  }
  const evidenceMap = new Map();
  const unresolved = [];
  const resourceTables = new Map();
  const pcfControls = new Set();
  const pcfImplementationAnalyses = [];
  const entityByName = new Map(appInventory.entities.map((entity) => [normalize(entity.logicalName), entity]));
  const pcfResourcesByControl = new Map();
  for (const resource of appInventory.pcfResources ?? []) {
    const key = normalize(resource.controlName);
    if (!pcfResourcesByControl.has(key)) pcfResourcesByControl.set(key, []);
    pcfResourcesByControl.get(key).push(resource);
  }

  for (const entity of appInventory.entities) {
    addEvidence(evidenceMap, entity.logicalName, '', {
      sourceType: 'app-membership',
      sourceId: entity.metadataId,
      kind: 'direct',
      detail: 'Table is an app component',
    });
    for (const attribute of entity.attributes ?? []) {
      if (attribute.isPrimaryId || attribute.isPrimaryName) {
        addEvidence(evidenceMap, entity.logicalName, attribute.logicalName, {
          sourceType: 'entity-metadata',
          sourceId: attribute.metadataId,
          kind: 'protected',
          detail: attribute.isPrimaryId ? 'Primary ID column' : 'Primary name column',
        });
      }
      if (attribute.sourceType != null && attribute.sourceType !== 0) {
        unresolved.push({
          table: entity.logicalName,
          column: attribute.logicalName,
          sourceType: 'computed-column',
          reason: 'Calculated, rollup, or formula dependencies require additional metadata resolution.',
        });
      }
    }
  }

  for (const form of appInventory.forms ?? []) {
    const table = normalize(form.objecttypecode);
    const source = {
      sourceType: 'form',
      sourceId: form.formid,
      sourceName: form.name ?? null,
    };
    scanXmlReferences(form.formxml, table, {
      ...source,
    }, evidenceMap);
    scanPcfBindings(
      form.formxml,
      table,
      entityByName.get(table),
      source,
      evidenceMap,
      unresolved,
      pcfControls,
      pcfResourcesByControl,
      pcfImplementationAnalyses,
      appInventory.entities,
    );
    if (/\b(?:libraryName|functionName)\s*=/i.test(form.formxml ?? '')) {
      unresolved.push({
        table,
        column: null,
        sourceType: 'form-script',
        reason: 'Form event handlers can contain dynamic table or column references.',
      });
    }
    for (const match of String(form.formxml ?? '').matchAll(/\b(?:libraryName|name)\s*=\s*["']([^"']+\.js)["']/gi)) {
      const resourceName = normalize(match[1]);
      if (!resourceTables.has(resourceName)) resourceTables.set(resourceName, new Set());
      resourceTables.get(resourceName).add(table);
    }
  }

  for (const view of appInventory.views ?? []) {
    scanFetchXml(view.fetchxml, {
      sourceType: 'view',
      sourceId: view.savedqueryid,
      sourceName: view.name ?? null,
    }, evidenceMap);
    const table = normalize(view.returnedtypecode);
    for (const match of String(view.layoutxml ?? '').matchAll(/<cell\b[^>]*\bname\s*=\s*["']([^"']+)["']/gi)) {
      addEvidence(evidenceMap, table, match[1], {
        sourceType: 'view-layout',
        sourceId: view.savedqueryid,
        sourceName: view.name ?? null,
        kind: 'direct',
        detail: 'View layout column',
      });
    }
  }

  for (const workflow of appInventory.workflows ?? []) {
    const text = [workflow.clientdata, workflow.xaml].filter(Boolean).join('\n');
    scanKnownTokens(text, appInventory.entities, {
      sourceType: workflow.category === 2 ? 'business-rule' : 'workflow',
      sourceId: workflow.workflowid,
      sourceName: workflow.name ?? null,
    }, evidenceMap);
    if (text && /(?:expression|formula|javascript|customapi|action)/i.test(text)) {
      unresolved.push({
        table: normalize(workflow.primaryentity) || null,
        column: null,
        sourceType: 'workflow',
        reason: 'Workflow or business-rule expressions can contain references not recoverable by static token matching.',
      });
    }
  }

  const webResourceById = new Map(
    (appInventory.webResources ?? []).map((resource) => [
      normalize(resource.webresourceid),
      resource,
    ]),
  );
  const webResourceByName = new Map(
    (appInventory.webResources ?? []).map((resource) => [
      normalize(resource.name),
      resource,
    ]),
  );
  const modernCommandRows = [];
  for (const action of appInventory.appActions ?? []) {
    const contextTable = Number(action.context) === 1 ? normalize(action.contextvalue) : null;
    if (contextTable) {
      addEvidence(evidenceMap, contextTable, '', {
        sourceType: 'modern-command',
        sourceId: action.appactionid,
        sourceName: action.name ?? action.buttonlabeltext ?? null,
        kind: 'direct',
        detail: 'Modern command context table',
      });
    }
    const resource = webResourceById.get(
      normalize(action._onclickeventjavascriptwebresourceid_value),
    );
    const scanImplementation = resource?.name && !isSharedSystemLibrary(resource.name);
    modernCommandRows.push({
      scope: commandScope(action),
      implementation: modernCommandImplementation(action, resource),
    });
    const text = [
      action.name,
      action.uniquename,
      action.onclickeventjavascriptfunctionname,
      action.onclickeventjavascriptparameters,
      action.onclickeventformulacomponentname,
      action.onclickeventformulafunctionname,
      scanImplementation ? decodeContent(resource?.content) : null,
    ].filter(Boolean).join('\n');
    scanKnownTokens(text, appInventory.entities, {
      sourceType: 'modern-command',
      sourceId: action.appactionid,
      sourceName: action.name ?? action.buttonlabeltext ?? null,
    }, evidenceMap);
    if (action.onclickeventtype != null) {
      unresolved.push({
        table: contextTable,
        column: null,
        sourceType: 'modern-command-implementation',
        sourceName: action.name ?? action.buttonlabeltext ?? null,
        reason: scanImplementation
          ? 'Modern command implementation can contain runtime dependencies not recoverable by static token matching.'
          : 'Shared platform command implementation is intentionally not token-scanned because it is broad, minified, and not app-specific.',
      });
    }
  }

  const legacyCommandRows = [];
  const legacyUnresolvedKeys = new Set();
  for (const ribbon of appInventory.legacyRibbons ?? []) {
    legacyCommandRows.push({
      table: ribbon.table,
      status: ribbon.status,
      ...scanLegacyRibbon(
        ribbon,
        appInventory.entities,
        webResourceByName,
        evidenceMap,
        unresolved,
        legacyUnresolvedKeys,
      ),
    });
  }

  for (const resource of appInventory.webResources ?? []) {
    if (Number(resource.webresourcetype) !== 3) continue;
    const text = decodeContent(resource.content);
    scanKnownTokens(text, appInventory.entities, {
      sourceType: 'javascript',
      sourceId: resource.webresourceid,
      sourceName: resource.name ?? null,
    }, evidenceMap);
    if (hasDynamicCode(text)) {
      const tables = [...(resourceTables.get(normalize(resource.name)) ?? [])];
      for (const table of tables.length ? tables : [null]) {
        unresolved.push({
          table,
          column: null,
          sourceType: 'javascript',
          sourceName: resource.name ?? null,
          reason: 'Dynamic JavaScript references prevent proving non-use from static analysis.',
        });
      }
    }
  }

  for (const item of offlineInventory.items) {
    const source = {
      sourceType: 'offline-filter',
      sourceId: item.id,
      sourceName: item.name ?? null,
    };
    scanFetchXml(item.configuredFetchXml, source, evidenceMap);
    for (const linkedEntity of item.relationshipSignals?.linkedEntities ?? []) {
      addEvidence(evidenceMap, linkedEntity, '', {
        ...source,
        kind: 'indirect',
        detail: `Offline relationship from ${item.entity}`,
      });
    }
  }

  const evidence = [...evidenceMap.values()];
  const byTableColumn = new Map();
  for (const row of evidence) {
    const key = evidenceKey(row.table, row.column);
    if (!byTableColumn.has(key)) byTableColumn.set(key, []);
    byTableColumn.get(key).push(row);
  }

  for (const entity of appInventory.entities) {
    for (const relationship of entity.manyToOneRelationships ?? []) {
      const lookupEvidence = byTableColumn.get(evidenceKey(entity.logicalName, relationship.referencingAttribute)) ?? [];
      if (!lookupEvidence.length) continue;
      addEvidence(evidenceMap, relationship.referencedEntity, relationship.referencedAttribute, {
        sourceType: 'lookup-relationship',
        sourceName: relationship.schemaName,
        kind: 'indirect',
        detail: `${entity.logicalName}.${relationship.referencingAttribute} lookup target`,
      });
      const target = entityByName.get(relationship.referencedEntity);
      if (target?.primaryNameAttribute) {
        addEvidence(evidenceMap, target.logicalName, target.primaryNameAttribute, {
          sourceType: 'lookup-label',
          sourceName: relationship.schemaName,
          kind: 'indirect',
          detail: 'Lookup display value',
        });
      }
    }
  }

  const finalEvidence = [...evidenceMap.values()];
  const tableEvidence = new Map();
  const columnEvidence = new Map();
  for (const row of finalEvidence) {
    if (!tableEvidence.has(row.table)) tableEvidence.set(row.table, []);
    tableEvidence.get(row.table).push(row);
    if (row.column) {
      const key = evidenceKey(row.table, row.column);
      if (!columnEvidence.has(key)) columnEvidence.set(key, []);
      columnEvidence.get(key).push(row);
    }
  }

  const tables = offlineInventory.items.map((item) => {
    const table = normalize(item.entity);
    const entity = entityByName.get(table);
    const rows = tableEvidence.get(table) ?? [];
    const inApp = Boolean(entity);
    const indirectOnly = rows.length > 0 && !rows.some((row) => row.kind === 'direct');
    const tableUnresolved = unresolved.filter((row) => !row.table || row.table === table);
    const classification = inApp
      ? 'required'
      : indirectOnly
        ? 'indirectly-required'
        : 'outside-app-scope';
    const columns = (entity?.attributes ?? []).map((attribute) => {
      const rowsForColumn = columnEvidence.get(evidenceKey(table, attribute.logicalName)) ?? [];
      const unresolvedForColumn = unresolved.filter((row) => (
        (!row.table || row.table === table) && (!row.column || row.column === attribute.logicalName)
      ));
      let columnClassification = 'apparently-unused';
      if (rowsForColumn.some((row) => row.kind === 'protected')) columnClassification = 'protected-default';
      else if (rowsForColumn.some((row) => row.kind === 'direct')) columnClassification = 'required';
      else if (rowsForColumn.length) columnClassification = 'indirectly-required';
      return {
        column: attribute.logicalName,
        classification: columnClassification,
        dependencyStatus: unresolvedForColumn.length ? 'dynamic-unresolved' : 'resolved',
        evidence: rowsForColumn,
        unresolved: unresolvedForColumn,
      };
    });
    return {
      table,
      classification,
      dependencyStatus: tableUnresolved.length ? 'dynamic-unresolved' : 'resolved',
      protectedBaseline: offlineInventory.profile.isManaged === true || item.isManaged === true,
      evidence: rows,
      unresolved: tableUnresolved,
      columns,
    };
  });

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    analysisCoverage: {
      appMembership: 'completed',
      forms: 'completed',
      views: 'completed',
      workflowsAndBusinessRules: 'partial-static-analysis',
      javascript: 'partial-static-analysis',
      modernCommandDefinitions: 'completed',
      legacyRibbonCommands: legacyCommandRows.length > 0
        && legacyCommandRows.every((row) => row.status === 'completed')
        ? 'effective-table-ribbons-partial-static-analysis'
        : 'partial-with-retrieval-errors',
      commandDefinitions: 'partial-static-analysis',
      pcfScope: 'selected-app-forms-only',
      pcfFormBindings: 'completed',
      pcfImplementationDependencies: pcfImplementationAnalyses.length > 0
        && pcfImplementationAnalyses.every((row) => row.status === 'static-token-scan-completed')
        ? 'completed-supported-static-analysis'
        : 'partial-static-analysis',
    },
    pcfControls: {
      formInstances: unresolved.filter((row) => row.sourceType === 'pcf-implementation').length,
      uniqueControls: [...pcfControls].sort(),
      implementationAnalysis: {
        placements: pcfImplementationAnalyses.length,
        byStatus: countBy(pcfImplementationAnalyses, (row) => row.status),
      },
      byControl: [...pcfControls].sort().map((control) => {
        const instances = unresolved.filter(
          (row) => row.sourceType === 'pcf-implementation' && row.sourceName === control,
        );
        return {
          control,
          instances: instances.length,
          hostTables: unique(instances.map((row) => row.table)).sort(),
          implementationStatus: unique(
            pcfImplementationAnalyses
              .filter((row) => row.control === control)
              .map((row) => row.status),
          ).sort(),
        };
      }),
    },
    commands: {
      modern: {
        total: modernCommandRows.length,
        byScope: countBy(modernCommandRows, (row) => row.scope),
        byImplementation: countBy(modernCommandRows, (row) => row.implementation),
      },
      legacy: {
        scope: 'effective-ribbons-for-selected-app-tables',
        tablesRequested: legacyCommandRows.length,
        tablesCompleted: legacyCommandRows.filter((row) => row.status === 'completed').length,
        tablesErrored: legacyCommandRows.filter((row) => row.status === 'error').length,
        erroredTables: legacyCommandRows
          .filter((row) => row.status === 'error')
          .map((row) => row.table)
          .sort(),
        commandDefinitions: legacyCommandRows.reduce((total, row) => total + row.commandCount, 0),
        platformJavascriptResources: unique(
          legacyCommandRows.flatMap((row) => [...row.platformResources]),
        ).length,
        managedOrCustomJavascriptResources: unique(
          legacyCommandRows.flatMap((row) => [...row.customResources]),
        ).length,
        limitation: 'RetrieveEntityRibbon returns the effective table ribbon and does not prove that every definition is specific to the selected app.',
      },
    },
    summary: {
      profileTables: tables.length,
      appTables: appInventory.entities.length,
      evidenceCount: finalEvidence.length,
      unresolvedCount: unresolved.length,
      tablesByClassification: Object.fromEntries(
        unique(tables.map((table) => table.classification)).map((classification) => [
          classification,
          tables.filter((table) => table.classification === classification).length,
        ]),
      ),
    },
    tables,
    unresolved,
  };
}
