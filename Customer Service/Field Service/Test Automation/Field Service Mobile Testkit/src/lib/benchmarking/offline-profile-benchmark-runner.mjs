import {
  applyOfflineProfileMutation,
  cloneOnlyMutation,
  deleteOfflineProfileCopy,
  deleteStaleOfflineProfileCopies,
  inspectionLateMaterializeMutation,
  prepareOfflineProfileCandidate,
} from '../discovery/offline-profile-candidate.mjs';
import { decideCandidate } from './offline-profile-decision.mjs';
import { compareJourneyEvidence } from './offline-profile-spec-journey.mjs';
import {
  buildOfflineProfileBenchmarkReport,
  measureOfflineProfile,
  normalizeBenchmarkProfiles,
  normalizeBenchmarkSyncTypes,
  validateBenchmarkDriver,
} from './offline-profile-sync-benchmark.mjs';

/**
 * Runs the focused FetchXML benchmark on ONE testkit working copy of the source
 * profile: measure it as the platform-normalized control, apply the one-change
 * candidate to the same copy in place, measure again, then always restore the
 * user's original profile and (by default) delete the working copy. Never
 * promotes a candidate.
 *
 * `prepare`, `applyMutation`, `deleteCopy`, `deleteStale` and `driver` are
 * injectable so the whole loop can be dry-run with a fixture Dataverse and a
 * fake device.
 */
export async function runFetchXmlBenchmarkWorkflow({
  org,
  sourceProfileName,
  approvalEvidence,
  mutation = inspectionLateMaterializeMutation(),
  syncTypes,
  switcher,
  driver,
  prepare = prepareOfflineProfileCandidate,
  applyMutation = applyOfflineProfileMutation,
  deleteCopy = deleteOfflineProfileCopy,
  deleteStale = deleteStaleOfflineProfileCopies,
  closeApp = async () => {},
  settleApp = async () => ({ skipped: true }),
  restoreApp = async () => ({ skipped: true }),
  prepareOptions = {},
  journey = null,
  thresholds,
  cleanup = true,
}) {
  if (!String(approvalEvidence ?? '').trim()) {
    throw new Error('Benchmark workflow requires explicit approval evidence.');
  }
  if (!sourceProfileName) throw new Error('sourceProfileName is required.');
  if (!switcher || !driver) throw new Error('switcher and driver are required.');

  const copyName = `${sourceProfileName} - testkit working copy`;
  // FSM must be closed before any profile, membership or app-module change; closeApp throws if it cannot be.
  await closeApp();
  const staleCopies = cleanup ? await deleteStale(org, copyName) : [];
  let control;
  try {
    control = await prepare(org, {
      sourceProfileName,
      approvalEvidence,
      ...prepareOptions,
      candidateProfileName: `${copyName} ${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`,
      mutation: cloneOnlyMutation(),
    });
  } catch (error) {
    // prepare may have swapped the app link before failing; put the org back.
    await closeApp();
    await restoreApp(org).catch(() => {});
    if (cleanup) await deleteStale(org, copyName).catch(() => {});
    throw error;
  }
  const copyId = control.candidateProfile.id;

  const profiles = normalizeBenchmarkProfiles([
    { role: 'baseline', label: 'Control (platform-normalized copy)', ref: copyId },
    { role: 'candidate', label: `Candidate (${mutation.id})`, ref: copyId },
  ]);
  const phaseSyncTypes = normalizeBenchmarkSyncTypes(syncTypes);
  validateBenchmarkDriver(driver);

  const createdAt = new Date().toISOString();
  const measurements = [];
  let matchedContext = null;
  let candidate = null;
  let journeys = journey ? {} : null;
  let restore = { restored: false };
  let appRestore = { skipped: true };
  let settle = { skipped: true };
  let copyCleanup = { skipped: true, profileId: copyId };
  try {
    for (const profile of profiles) {
      if (profile.role === 'candidate') {
        // FSM must be closed while the profile changes underneath it.
        await closeApp();
        candidate = await applyMutation(org, { sourceProfileName, profileId: copyId, mutation });
      }
      const phase = await measureOfflineProfile({
        profile, syncTypes: phaseSyncTypes, driver, matchedContext,
      });
      matchedContext = phase.matchedContext;
      measurements.push(...phase.measurements);
      if (journey) {
        try {
          journeys[profile.role] = { ...(await journey({ profile })), profileLabel: profile.label };
        } catch (error) {
          journeys[profile.role] = { ok: false, error: String(error?.message ?? error), profileLabel: profile.label };
        }
      }
    }
  } finally {
    // Restore order, always with FSM closed: membership, then the app link, then delete the copy.
    // If FSM cannot be closed, closeApp throws and the org is left for manual restore rather than changed under a running app.
    await closeApp();
    restore = await switcher.restore();
    appRestore = await restoreApp(org);
    if (cleanup) copyCleanup = await deleteCopy(org, copyId);
    if (cleanup && (restore.restored || appRestore.restored)) {
      // Reopen on the restored profile to prove FSM still syncs, then close it again.
      settle = await settleApp().catch((error) => ({ ok: false, error: String(error?.message ?? error) }));
      await closeApp().catch(() => {});
    }
  }

  const report = buildOfflineProfileBenchmarkReport({
    profiles, syncTypes: phaseSyncTypes, createdAt, matchedContext, measurements,
  });
  const validation = journey
    ? { mode: 'validate-candidate', journeys, journeyComparison: compareJourneyEvidence(journeys.baseline, journeys.candidate), decision: decideCandidate({ comparisons: report.comparisons, journeys, thresholds }) }
    : {};

  return {
    ...report,
    ...validation,
    switchStrategy: switcher.strategy,
    control: { verification: control.verification, status: control.status },
    candidate: {
      mutation: candidate.mutation,
      verification: candidate.verification,
      status: 'applied-in-place-verified',
    },
    restore,
    appRestore,
    workingCopy: { cleanup: copyCleanup, staleCopiesRemoved: staleCopies, restoreSettle: settle },
  };
}
