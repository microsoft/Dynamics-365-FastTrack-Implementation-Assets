const TIME_OPERATORS = new Set([
  'today',
  'yesterday',
  'tomorrow',
  'last-seven-days',
  'next-seven-days',
  'last-week',
  'this-week',
  'next-week',
  'last-month',
  'this-month',
  'next-month',
  'last-x-days',
  'next-x-days',
  'olderthan-x-days',
  'on',
  'on-or-after',
  'on-or-before',
  'between',
]);

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

export function analyzeOfflineFetchXml(offlineInventory) {
  if (!offlineInventory?.items) {
    throw new Error('analyzeOfflineFetchXml: an offline-profile inventory is required.');
  }
  const tables = offlineInventory.items.map((item) => {
    const xml = String(item.configuredFetchXml ?? '').trim();
    const conditions = [...xml.matchAll(/<condition\b([^>]*)>/gi)].map((match) => {
      const attributes = match[1];
      return {
        attribute: attributes.match(/\battribute\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? null,
        operator: attributes.match(/\boperator\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? null,
        value: attributes.match(/\bvalue\s*=\s*["']([^"']*)["']/i)?.[1] ?? null,
      };
    });
    const linkTags = [...xml.matchAll(/<link-entity\b([^>]*)>/gi)].map((match) => ({
      table: match[1].match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? null,
      linkType: match[1].match(/\blink-type\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? null,
    }));
    const partialStringConditions = conditions.filter((condition) => (
      ['like', 'not-like', 'begins-with', 'not-begin-with', 'ends-with', 'not-end-with'].includes(condition.operator)
    ));
    const timeConditions = conditions.filter((condition) => TIME_OPERATORS.has(condition.operator));
    const orCount = [...xml.matchAll(/<filter\b[^>]*\btype\s*=\s*["']or["']/gi)].length;
    const unionHintCount = [...xml.matchAll(/<filter\b[^>]*\bhint\s*=\s*["']union["']/gi)].length;
    const hasLateMaterialize = /<fetch\b[^>]*\blatematerialize\s*=\s*["']true["']/i.test(xml);
    const queryOptions = xml.match(/<fetch\b[^>]*\boptions\s*=\s*["']([^"']+)["']/i)?.[1]
      ?.split(',')
      .map((value) => value.trim())
      .filter(Boolean) ?? [];
    const recommendations = [];
    if (item.distributionCriteria === 1) {
      recommendations.push({
        id: 'bound-all-records',
        priority: 'high',
        recommendation: 'Measure the accessible population and replace All records with a business-use boundary unless this is a small reference table.',
      });
    }
    if (xml && conditions.length > 0 && timeConditions.length === 0) {
      recommendations.push({
        id: 'consider-time-bound',
        priority: 'medium',
        applicability: 'conditional',
        recommendation: 'First determine whether this is time-sensitive operational data. If it is, evaluate a rolling date boundary; reference and configuration tables should not be time-bounded merely because no date predicate exists.',
      });
    }
    if (partialStringConditions.length) {
      recommendations.push({
        id: 'replace-partial-string-when-equivalent',
        priority: 'medium',
        recommendation: 'Replace partial-string matching only when an equality, choice, ownership, assignment, geography, or date predicate preserves the same business requirement.',
      });
    }
    if (linkTags.length >= 5) {
      recommendations.push({
        id: 'simplify-complex-joins',
        priority: linkTags.length >= 10 ? 'high' : 'medium',
        recommendation: 'Measure each relationship branch and remove or flatten joins that do not materially reduce the selected population.',
      });
    }
    if (orCount >= 3) {
      recommendations.push({
        id: 'simplify-or-branches',
        priority: 'medium',
        recommendation: 'Consolidate equivalent OR branches and measure whether they broaden the offline population unexpectedly.',
      });
    }
    if (item.distributionCriteria === 0 && item.customFilterPresent) {
      recommendations.push({
        id: 'related-plus-custom-union',
        priority: 'high',
        recommendation: 'Review Related rows plus custom-filter OR behavior and consider one explicit custom FetchXML query when an AND boundary is intended.',
      });
    }
    if (linkTags.length >= 3 && !hasLateMaterialize) {
      recommendations.push({
        id: 'benchmark-late-materialize',
        priority: 'experiment',
        recommendation: 'Benchmark latematerialize=true only as a candidate experiment; it can slow simple queries.',
      });
    }
    if (orCount > 0 && linkTags.length > 1 && unionHintCount === 0) {
      recommendations.push({
        id: 'assess-union-hint',
        priority: 'experiment',
        recommendation: 'Assess a union hint only for a qualifying cross-table OR filter and retain it only when measured performance improves.',
      });
    }
    if (queryOptions.length) {
      recommendations.push({
        id: 'verify-support-directed-query-options',
        priority: 'high',
        recommendation: 'Verify every SQL query option was recommended by Microsoft technical support; incorrect options can reduce performance.',
      });
    }
    return {
      table: item.entity,
      distributionMode: item.distributionMode,
      hasConfiguredFetchXml: Boolean(xml),
      conditionCount: conditions.length,
      timeBoundConditionCount: timeConditions.length,
      partialStringConditionCount: partialStringConditions.length,
      orFilterCount: orCount,
      linkCount: linkTags.length,
      linkedTables: unique(linkTags.map((link) => link.table)),
      linkTypes: unique(linkTags.map((link) => link.linkType)),
      hasLateMaterialize,
      unionHintCount,
      queryOptions,
      recommendations,
      volume: {
        status: 'not-measured',
        reason: 'Bounded baseline and candidate count queries are a separate connected step.',
      },
    };
  });
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    summary: {
      tables: tables.length,
      filtersReviewed: tables.filter((table) => table.hasConfiguredFetchXml).length,
      recommendations: tables.reduce((sum, table) => sum + table.recommendations.length, 0),
      sqlOptionTables: tables.filter((table) => table.queryOptions.length).length,
    },
    tables,
  };
}
