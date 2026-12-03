export const DEFAULT_DECISION_THRESHOLDS = Object.freeze({
  materialImprovementPct: 10,
  materialRegressionPct: 10,
});

/**
 * Turns sync comparisons plus per-profile primary-journey results into a
 * recommendation. Functional correctness always outranks speed. The result is
 * a recommendation for a human; nothing is promoted automatically.
 */
export function decideCandidate({ comparisons = [], journeys = {}, thresholds = {} } = {}) {
  const limits = { ...DEFAULT_DECISION_THRESHOLDS, ...thresholds };
  const reasons = [];
  const baselineJourney = journeys.baseline;
  const candidateJourney = journeys.candidate;

  if (!baselineJourney?.ok) {
    return outcome('blocked', 'revise', ['Baseline primary journey did not pass, so the candidate cannot be judged.',
      detail(baselineJourney)]);
  }
  if (!candidateJourney?.ok) {
    return outcome('functional-regression', 'reject', [
      'Primary journey passed on the baseline but failed on the candidate.', detail(candidateJourney)]);
  }

  const baselineFailures = new Set((baselineJourney.evidence?.failureFindings ?? []).map((f) => f.title));
  const newFailures = (candidateJourney.evidence?.failureFindings ?? []).filter((f) => !baselineFailures.has(f.title));
  if (newFailures.length) {
    return outcome('functional-regression', 'reject', [
      `Candidate journey evidence shows new failures: ${newFailures.map((f) => f.title).join('; ')}.`]);
  }

  const usable = comparisons.filter((c) => c.durationRatio != null && c.totalBytesRatio != null);
  if (usable.length === 0) {
    return outcome('insufficient-evidence', 'revise', ['No comparable sync measurements were recorded.']);
  }
  const newErrors = usable.filter((c) => c.candidateSyncErrors > c.baselineSyncErrors);
  if (newErrors.length) {
    return outcome('functional-regression', 'reject', [
      `Candidate introduced sync errors for: ${newErrors.map((c) => c.syncType).join(', ')}.`]);
  }

  const improve = 1 - limits.materialImprovementPct / 100;
  const regress = 1 + limits.materialRegressionPct / 100;
  const worse = usable.filter((c) => c.durationRatio > regress || c.totalBytesRatio > regress);
  if (worse.length) {
    reasons.push(`Slower or heavier than baseline for: ${worse.map((c) => c.syncType).join(', ')}.`);
    return outcome('performance-regression', 'reject', reasons);
  }
  const better = usable.filter((c) => c.durationRatio < improve || c.totalBytesRatio < improve);
  if (better.length) {
    reasons.push(`Material improvement for: ${better.map((c) => c.syncType).join(', ')}; primary journey passed on both profiles.`);
    return outcome('measured-improvement', 'promote', reasons);
  }
  return outcome('no-material-change', 'revise', [
    `Within ${limits.materialImprovementPct}% of baseline; primary journey passed on both profiles.`]);
}

function outcome(classification, recommendation, reasons) {
  return {
    classification,
    recommendation,
    reasons: reasons.filter(Boolean),
    promotionAllowed: false,
    requiresHumanApproval: true,
  };
}

function detail(journey) {
  if (!journey) return 'No journey result was recorded.';
  return journey.error ? `Journey error: ${journey.error}` : null;
}
