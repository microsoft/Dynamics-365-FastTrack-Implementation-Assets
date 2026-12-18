export const OFFLINE_PROFILE_EXECUTION_MODES = Object.freeze({
  ANALYZE: 'analyze',
  BENCHMARK_FETCHXML: 'benchmark-fetchxml',
  VALIDATE_CANDIDATE: 'validate-candidate',
});

const MODE_ALIASES = new Map([
  ['analyze', OFFLINE_PROFILE_EXECUTION_MODES.ANALYZE],
  ['report', OFFLINE_PROFILE_EXECUTION_MODES.ANALYZE],
  ['benchmark', OFFLINE_PROFILE_EXECUTION_MODES.BENCHMARK_FETCHXML],
  ['benchmark-fetchxml', OFFLINE_PROFILE_EXECUTION_MODES.BENCHMARK_FETCHXML],
  ['validate', OFFLINE_PROFILE_EXECUTION_MODES.VALIDATE_CANDIDATE],
  ['validate-candidate', OFFLINE_PROFILE_EXECUTION_MODES.VALIDATE_CANDIDATE],
]);

export function normalizeOfflineProfileExecutionMode(value = 'analyze') {
  const normalized = String(value).trim().toLowerCase();
  const mode = MODE_ALIASES.get(normalized);
  if (!mode) {
    throw new Error(
      `Unsupported offline-profile mode "${value}". Use analyze, benchmark-fetchxml, or validate-candidate.`,
    );
  }
  return mode;
}

export function buildOfflineProfileExecutionPlan(modeValue, options = {}) {
  const mode = normalizeOfflineProfileExecutionMode(modeValue);
  const common = {
    schemaVersion: 1,
    mode,
    profilePolicy: 'duplicate-candidate-only',
    productionProfileWritesAllowed: false,
    identifiersIncluded: options.includeIdentifiers === true,
  };

  if (mode === OFFLINE_PROFILE_EXECUTION_MODES.ANALYZE) {
    return {
      ...common,
      purpose: 'Analyze the selected app and offline profile without changing configuration.',
      deviceRequirement: 'optional',
      writePolicy: 'read-only',
      approvalRequired: false,
      stages: [
        stage('inventory', 'Inventory selected app and offline profile metadata.'),
        stage('dependencies', 'Analyze forms, views, scripts, workflows, commands, selected-app form PCFs, relationships, and offline filters.'),
        stage('fetchxml', 'Review FetchXML shape, row exposure, projection width, and conservative optimization candidates.'),
        stage('report', 'Produce a redacted evidence report with recommendations, blockers, and validation requirements.'),
      ],
      requiredInputs: ['org-url', 'profile', 'selected-app'],
      outputs: ['advisor-report'],
    };
  }

  if (mode === OFFLINE_PROFILE_EXECUTION_MODES.BENCHMARK_FETCHXML) {
    return {
      ...common,
      purpose: 'Compare a candidate carrying all approved FetchXML changes against a matched baseline.',
      deviceRequirement: 'required',
      writePolicy: 'approved-duplicate-profile-only',
      approvalRequired: true,
      comparisonPolicy: {
        singleCandidateWithAllSelectedChanges: true,
        measuredSignalsOnly: true,
        matchedConditions: ['device', 'user', 'data-state', 'network-profile'],
        repeatPolicy: 'repeat-only-when-variance-prevents-credible-comparison',
        promotionAllowed: false,
      },
      syncTypes: [
        syncType('initial', 'Clean local data and measure complete profile hydration.'),
        syncType('grid', 'Open the agreed grid and measure its explicit refresh/check-for-updates path.'),
        syncType('delta', 'Apply a deterministic server-side change and measure incremental synchronization.'),
        syncType('single-record', 'Apply a deterministic change to one target record and measure its targeted hydration path.'),
      ],
      stages: [
        stage('preflight', 'Verify the duplicate candidate, approval evidence, device, user, data fixture, and network profile.'),
        stage('baseline', 'Run the matched baseline sync matrix.'),
        stage('candidate', 'Run the same sync matrix against the approved duplicate-profile candidate.'),
        stage('compare', 'Compare duration, transferred bytes, hydrated records, local storage, and sync errors.'),
        stage('decision', 'Return benchmark evidence only; require full candidate validation before promotion.'),
      ],
      requiredInputs: [
        'baseline-profile',
        'candidate-profile',
        'approval-evidence',
        'device',
        'dedicated-test-user',
        'deterministic-data-fixture',
        'network-profile',
      ],
      outputs: ['baseline-measurements', 'candidate-measurements', 'comparison-report'],
    };
  }

  return {
    ...common,
    purpose: 'Validate an approved duplicate profile through the primary offline technician journey.',
    deviceRequirement: 'required',
    writePolicy: 'approved-duplicate-profile-only',
    approvalRequired: true,
    decisionValues: ['promote', 'revise', 'reject'],
    stages: [
      stage('preflight', 'Verify approval, duplicate profile identity, rollback path, dedicated user/device, and clean test data.'),
      stage('clean-sync', 'Clear local offline data and complete a clean candidate-profile synchronization.'),
      stage('primary-journey', 'Run the primary end-to-end offline technician journey.'),
      stage('dependency-surfaces', 'Verify required data plus relevant scripts, commands, and selected-app form PCFs.'),
      stage('offline-writes', 'Create or update the approved offline records and preserve evidence.'),
      stage('reconnect-upsync', 'Reconnect, trigger synchronization, and confirm server-side persistence without sync errors.'),
      stage('decision', 'Return promote, revise, or reject evidence.'),
    ],
    requiredInputs: [
      'candidate-profile',
      'approval-evidence',
      'rollback-plan',
      'device',
      'dedicated-test-user',
      'primary-journey',
      'deterministic-data-fixture',
    ],
    outputs: ['candidate-validation-report', 'promote-revise-reject-decision'],
  };
}

function stage(id, description) {
  return { id, description };
}

function syncType(id, definition) {
  return {
    id,
    definition,
    measurements: ['duration-ms', 'rx-bytes', 'tx-bytes', 'hydrated-records', 'local-storage', 'sync-errors'],
  };
}
