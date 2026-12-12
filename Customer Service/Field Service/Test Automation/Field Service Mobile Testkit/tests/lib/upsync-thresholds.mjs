export const UPSYNC_METRICS = [
  'saveReturnMs',
  'homeReturnMs',
  'bookingBOpenMs',
  'upsyncConfirmedMs',
  'upsyncAfterReconnectMs',
];
export const DEFAULT_UPSYNC_MIN_SAMPLES = 3;

export const DEFAULT_UPSYNC_THRESHOLDS = {
  saveReturnMs: {
    byMode: {
      inject: {
        fallback: { warnP95Ms: 1_000, failP95Ms: 3_000 },
      },
    },
    byCondition: {
      offline: { warnP95Ms: 2_500, failP95Ms: 5_000 },
    },
    fallback: { warnP95Ms: 1_000, failP95Ms: 2_500 },
    interpretation: 'Local save should return quickly; high values mean OnSave/custom logic is blocking the technician UI.',
  },
  homeReturnMs: {
    warnP95Ms: 3_000,
    failP95Ms: 7_000,
    interpretation: 'Back navigation should remain responsive while upsync continues in the background.',
  },
  bookingBOpenMs: {
    warnP95Ms: 3_000,
    failP95Ms: 7_000,
    interpretation: 'Opening the next booking should not be blocked by the previous booking upsync.',
  },
  upsyncConfirmedMs: {
    byCondition: {
      good: { warnP95Ms: 5_000, failP95Ms: 15_000 },
      slow: { warnP95Ms: 30_000, failP95Ms: 60_000 },
      'very-slow': { warnP95Ms: 90_000, failP95Ms: 180_000 },
      offline: { warnP95Ms: null, failP95Ms: null },
    },
    fallback: { warnP95Ms: 60_000, failP95Ms: 120_000 },
    interpretation: 'Server confirmation depends on network condition; compare within the same shaped profile.',
  },
  upsyncAfterReconnectMs: {
    byCondition: {
      offline: { warnP95Ms: 30_000, failP95Ms: 90_000 },
    },
    fallback: { warnP95Ms: null, failP95Ms: null },
    interpretation: 'Offline rows measure server confirmation from the moment Android radios are restored.',
  },
};

export function summariseUpsyncResults(results, {
  modes,
  conditions,
  reps,
} = {}) {
  const rows = [];
  for (const mode of modes || []) {
    for (const condition of conditions || []) {
      const cellResults = (results || []).filter((result) =>
        result.mode === mode && result.condition === condition
      );
      const successes = cellResults.filter((result) => result.ok);
      const row = {
        mode,
        condition,
        expectedN: reps,
        attemptedN: cellResults.length,
        n: successes.length,
        failedN: cellResults.length - successes.length,
        missingN: Math.max(0, reps - cellResults.length),
      };
      for (const metric of UPSYNC_METRICS) {
        const values = successes.map((result) => result[metric]);
        row[metric] = {
          p50: percentile(values, 50),
          p95: percentile(values, 95),
        };
      }
      rows.push(row);
    }
  }
  return rows;
}

export function evaluateUpsyncSummary(
  summary,
  thresholds = DEFAULT_UPSYNC_THRESHOLDS,
  { minSamples = DEFAULT_UPSYNC_MIN_SAMPLES } = {},
) {
  return (summary || []).map((row) => {
    const metrics = {};
    for (const metric of UPSYNC_METRICS) {
      metrics[metric] = evaluateMetric(row, metric, thresholds, minSamples);
    }
    const coverage = coverageStatus(row);
    return {
      mode: row.mode,
      condition: row.condition,
      n: row.n,
      expectedN: row.expectedN ?? row.n,
      attemptedN: row.attemptedN ?? row.n,
      failedN: row.failedN ?? 0,
      missingN: row.missingN ?? 0,
      coverage,
      status: coverage === 'COMPLETE'
        ? worstStatus(Object.values(metrics).map((m) => m.status))
        : coverage,
      metrics,
    };
  });
}

export function renderUpsyncThresholdMarkdown(evaluations, thresholds = DEFAULT_UPSYNC_THRESHOLDS) {
  const lines = [
    '## Threshold evaluation',
    '',
    `Thresholds are p95-based because technician impact is about tail latency, not just the median. At least ${DEFAULT_UPSYNC_MIN_SAMPLES} successful reps are required for threshold-grade evidence. Status is advisory by default; set \`FSM_UPSYNC_ENFORCE_THRESHOLDS=1\` to fail the Playwright run on threshold failures.`,
    '',
    '| Mode | Condition | Metric | p95 ms | Warn p95 | Fail p95 | Status | Interpretation |',
    '|---|---|---|---:|---:|---:|---|---|',
  ];
  for (const row of evaluations || []) {
    for (const metric of UPSYNC_METRICS) {
      const m = row.metrics[metric];
      lines.push(`| ${row.mode} | ${row.condition} | ${metric} | ${fmt(m.p95)} | ${fmt(m.warnP95Ms)} | ${fmt(m.failP95Ms)} | ${m.status} | ${metricInterpretation(metric, thresholds)} |`);
    }
  }
  return lines.join('\n');
}

export function failedThresholds(evaluations) {
  const failures = [];
  for (const row of evaluations || []) {
    if (['INCOMPLETE', 'FAILED_REPS', 'INSUFFICIENT_DATA', 'NO_DATA'].includes(row.status)) {
      failures.push({
        mode: row.mode,
        condition: row.condition,
        metric: null,
        status: row.status,
        expectedN: row.expectedN,
        attemptedN: row.attemptedN,
        n: row.n,
        failedN: row.failedN,
        missingN: row.missingN,
      });
    }
    for (const [metric, result] of Object.entries(row.metrics || {})) {
      if (result.status === 'FAIL') failures.push({ mode: row.mode, condition: row.condition, metric, ...result });
    }
  }
  return failures;
}

function evaluateMetric(row, metric, thresholds, minSamples) {
  const p95 = row?.[metric]?.p95 ?? null;
  const limits = limitsFor(metric, row?.condition, row?.mode, thresholds);
  if (p95 == null) return { p95, ...limits, status: limits.failP95Ms == null ? 'N/A' : 'NO_DATA' };
  if (limits.warnP95Ms == null && limits.failP95Ms == null) {
    return { p95, ...limits, status: 'N/A' };
  }
  if ((row?.n ?? 0) < minSamples) {
    return { p95, ...limits, status: 'INSUFFICIENT_DATA', minSamples };
  }
  if (limits.failP95Ms != null && p95 >= limits.failP95Ms) return { p95, ...limits, status: 'FAIL' };
  if (limits.warnP95Ms != null && p95 >= limits.warnP95Ms) return { p95, ...limits, status: 'WARN' };
  return { p95, ...limits, status: 'OK' };
}

function limitsFor(metric, condition, mode, thresholds) {
  const t = thresholds[metric] || {};
  const modeThresholds = t.byMode?.[mode] || {};
  if (modeThresholds.byCondition?.[condition]) return modeThresholds.byCondition[condition];
  if (t.byCondition?.[condition]) return t.byCondition[condition];
  if (modeThresholds.fallback) return modeThresholds.fallback;
  if (t.fallback) return t.fallback;
  return { warnP95Ms: t.warnP95Ms ?? null, failP95Ms: t.failP95Ms ?? null };
}

function metricInterpretation(metric, thresholds) {
  return thresholds[metric]?.interpretation || '';
}

function worstStatus(statuses) {
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('WARN')) return 'WARN';
  if (statuses.includes('NO_DATA')) return 'NO_DATA';
  if (statuses.includes('INSUFFICIENT_DATA')) return 'INSUFFICIENT_DATA';
  if (statuses.includes('OK')) return 'OK';
  return 'N/A';
}

function fmt(value) {
  return value == null ? '-' : String(value);
}

function coverageStatus(row) {
  if ((row?.missingN ?? 0) > 0) return 'INCOMPLETE';
  if ((row?.failedN ?? 0) > 0) return 'FAILED_REPS';
  return 'COMPLETE';
}

function percentile(values, percentileValue) {
  const sorted = values
    .filter((value) => typeof value === 'number' && Number.isFinite(value))
    .sort((left, right) => left - right);
  if (!sorted.length) return null;
  const rank = Math.ceil((percentileValue / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))];
}
