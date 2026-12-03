function countBy(values, selector) {
  const counts = {};
  for (const value of values) {
    const key = selector(value);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function uniqueMessages(values) {
  return [...new Set(values.filter(Boolean))];
}

function localUnresolvedForTable(table) {
  return (table.unresolved ?? []).filter((row) => row.table === table.table);
}

function globalUnresolvedForTable(table) {
  return (table.unresolved ?? []).filter((row) => !row.table);
}

function unresolvedMessages(rows, fallback) {
  const types = [...new Set(rows.map((row) => row.sourceType).filter(Boolean))].sort();
  return types.length
    ? types.map((type) => `${fallback} (${type}).`)
    : [];
}

function confidence(score) {
  const bounded = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score: bounded,
    tier: bounded >= 80 ? 'high' : bounded >= 50 ? 'medium' : 'low',
  };
}

export function buildOfflineUsageRecommendations(graph, fetchXmlAnalysis) {
  if (!graph?.tables || !fetchXmlAnalysis?.tables) {
    throw new Error('buildOfflineUsageRecommendations: dependency graph and FetchXML analysis are required.');
  }
  const coverageBlockers = [
    graph.analysisCoverage?.commandDefinitions !== 'completed'
      ? 'Modern commands and effective legacy ribbon metadata are analyzed, but runtime command implementations remain unresolved.'
      : null,
    graph.analysisCoverage?.pcfImplementationDependencies !== 'completed'
      ? 'Selected-app form PCF bindings are analyzed, but PCF implementation-time dependencies remain unresolved.'
      : null,
  ].filter(Boolean);
  const volumeByTable = new Map(
    fetchXmlAnalysis.tables.map((table) => [table.table, table.volume]),
  );
  const tableRecommendations = [];
  const columnRecommendations = [];
  for (const table of graph.tables) {
    if (table.classification === 'outside-app-scope') {
      const localUnresolved = localUnresolvedForTable(table);
      const globalUnresolved = globalUnresolvedForTable(table);
      const blockers = unresolvedMessages(
        localUnresolved,
        'Table-specific runtime dependencies remain unresolved',
      );
      const cautions = uniqueMessages([
        ...coverageBlockers,
        ...(globalUnresolved.length
          ? ['Global runtime implementations could access additional tables and remain unresolved.']
          : []),
        ...(table.protectedBaseline
          ? ['This table belongs to a managed or protected baseline profile.']
          : []),
      ]);
      const assessedConfidence = confidence(
        75
        - (blockers.length ? 40 : 0)
        - (cautions.length ? 15 : 0)
        - (table.protectedBaseline ? 10 : 0),
      );
      tableRecommendations.push({
        table: table.table,
        classification: table.classification,
        status: blockers.length
          ? 'blocked'
          : cautions.length
            ? 'review-candidate'
            : 'candidate-experiment',
        protectedBaseline: table.protectedBaseline,
        confidence: assessedConfidence.tier,
        confidenceScore: assessedConfidence.score,
        confidenceBasis: {
          outsideSelectedApp: true,
          tableSpecificDependenciesResolved: blockers.length === 0,
          globalRuntimeCautions: cautions.length,
          protectedBaseline: table.protectedBaseline,
        },
        blockers,
        cautions,
        volume: volumeByTable.get(table.table) ?? { status: 'not-measured' },
        recommendation: blockers.length === 0
          ? 'Evaluate this table in a cloned candidate profile because it is outside the selected app scope and has no table-specific unresolved dependency.'
          : 'Resolve all dependency blockers before evaluating removal from a cloned candidate profile.',
        validation: 'Measure record reduction, complete a clean sync, and pass the primary offline journey before promotion.',
      });
    }
    const candidates = table.columns.filter((column) => column.classification === 'apparently-unused');
    for (const column of candidates) {
      const localUnresolved = (column.unresolved ?? []).filter((row) =>
        row.table === table.table && (!row.column || row.column === column.column)
      );
      const globalUnresolved = (column.unresolved ?? []).filter((row) => !row.table);
      const blockers = unresolvedMessages(
        localUnresolved,
        'Column or table-specific runtime dependencies remain unresolved',
      );
      const cautions = uniqueMessages([
        ...coverageBlockers,
        ...(globalUnresolved.length
          ? ['Global runtime implementations could access additional columns and remain unresolved.']
          : []),
        ...(table.protectedBaseline
          ? ['This column belongs to a managed or protected baseline table.']
          : []),
      ]);
      const assessedConfidence = confidence(
        70
        - (blockers.length ? 40 : 0)
        - (cautions.length ? 15 : 0)
        - (table.protectedBaseline ? 10 : 0),
      );
      columnRecommendations.push({
        table: table.table,
        column: column.column,
        classification: column.classification,
        status: blockers.length
          ? 'blocked'
          : cautions.length
            ? 'review-candidate'
            : 'candidate-experiment',
        protectedBaseline: table.protectedBaseline,
        confidence: assessedConfidence.tier,
        confidenceScore: assessedConfidence.score,
        confidenceBasis: {
          noSupportedStaticReference: true,
          localRuntimeDependenciesResolved: blockers.length === 0,
          globalRuntimeCautions: cautions.length,
          protectedBaseline: table.protectedBaseline,
        },
        blockers,
        cautions,
        recommendation: blockers.length === 0
          ? 'Evaluate excluding this column only in a cloned candidate profile; static analysis found no supported reference and no local unresolved dependency.'
          : 'Resolve all dependency blockers before excluding this column.',
        validation: 'Verify forms, views, lookups, commands, PCFs, scripts, offline writes, and upsync on the candidate.',
      });
    }
  }
  const filterRecommendations = fetchXmlAnalysis.tables
    .filter((table) => table.recommendations.length)
    .map((table) => ({
      table: table.table,
      status: ['measured', 'capped'].includes(table.volume.status) ? 'review' : 'measurement-required',
      currentSignals: {
        conditions: table.conditionCount,
        timeBounds: table.timeBoundConditionCount,
        partialStrings: table.partialStringConditionCount,
        orFilters: table.orFilterCount,
        links: table.linkCount,
        queryOptions: table.queryOptions,
      },
      recommendations: table.recommendations,
      volume: table.volume,
    }));
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    summary: {
      tableRecommendations: tableRecommendations.length,
      columnRecommendations: columnRecommendations.length,
      filterRecommendations: filterRecommendations.length,
      tableStatus: countBy(tableRecommendations, (item) => item.status),
      columnStatus: countBy(columnRecommendations, (item) => item.status),
      coverageBlockers,
    },
    tableRecommendations,
    columnRecommendations,
    filterRecommendations,
  };
}

export function buildDependencyGraphSummary(graph, {
  maxCandidateColumnsPerTable = 100,
} = {}) {
  return {
    summary: graph.summary,
    analysisCoverage: graph.analysisCoverage,
    pcfControls: graph.pcfControls,
    commands: graph.commands,
    tables: graph.tables.map((table) => {
      const columnCounts = countBy(table.columns, (column) => column.classification);
      const candidateColumns = table.columns
        .filter((column) => column.classification === 'apparently-unused')
        .map((column) => column.column);
      return {
        table: table.table,
        classification: table.classification,
        dependencyStatus: table.dependencyStatus,
        protectedBaseline: table.protectedBaseline,
        evidenceTypes: [...new Set(table.evidence.map((row) => row.sourceType))].sort(),
        unresolvedTypes: [...new Set(table.unresolved.map((row) => row.sourceType))].sort(),
        columnCounts,
        candidateColumns: candidateColumns.slice(0, maxCandidateColumnsPerTable),
        candidateColumnsTruncated: candidateColumns.length > maxCandidateColumnsPerTable,
      };
    }),
  };
}
