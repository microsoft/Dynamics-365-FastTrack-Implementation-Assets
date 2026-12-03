import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MANIFEST = 'run-manifest.json';
const resolved = new WeakMap();

export function defaultRunsRoot() {
  return path.resolve(process.env.FSM_RUNS_DIR || path.join('local-artifacts', 'runs'));
}

/**
 * Every test run owns one self-contained folder; deleting the folder deletes the run.
 * The folder is stable across Playwright's per-run wipe of `test-results`.
 */
export function resolveRunDir(testInfo, { runsRoot = defaultRunsRoot(), now = new Date() } = {}) {
  if (!testInfo) return path.join(runsRoot, 'unscoped');
  const cached = resolved.get(testInfo);
  if (cached) return cached;
  const base = `${fileTimestamp(now)}-${slug(testInfo.title)}`;
  let dir = path.join(runsRoot, base);
  for (let suffix = 1; existsSync(dir); suffix += 1) dir = path.join(runsRoot, `${base}-${suffix}`);
  mkdirSync(dir, { recursive: true });
  resolved.set(testInfo, dir);
  writeManifest(dir, {
    schemaVersion: 1,
    id: path.basename(dir),
    startedAt: now.toISOString(),
    test: {
      title: testInfo.title || null,
      file: testInfo.file || null,
      project: testInfo.project?.name || null,
    },
    status: 'running',
  });
  return dir;
}

export function runPath(testInfo, ...segments) {
  return path.join(resolveRunDir(testInfo), ...segments);
}

export function runIncidentsDir(testInfo) {
  return runPath(testInfo, 'incidents');
}

export function finalizeRunManifest(testInfo, extra = {}) {
  const dir = resolveRunDir(testInfo);
  const manifest = readManifest(dir) || { schemaVersion: 1, id: path.basename(dir) };
  const incidents = listIncidents(dir);
  writeManifest(dir, {
    ...manifest,
    finishedAt: new Date().toISOString(),
    status: testInfo.status || null,
    expectedStatus: testInfo.expectedStatus || null,
    durationMs: testInfo.duration ?? null,
    incidents,
    ...extra,
  });
}

export function listRuns({ runsRoot = defaultRunsRoot() } = {}) {
  if (!existsSync(runsRoot)) return [];
  return readdirSync(runsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = path.join(runsRoot, entry.name);
      const manifest = readManifest(dir) || {};
      return {
        id: entry.name,
        dir,
        startedAt: manifest.startedAt || statSync(dir).birthtime.toISOString(),
        status: manifest.status || 'unknown',
        failed: Boolean(manifest.status && manifest.status !== 'running' && manifest.status !== manifest.expectedStatus),
        test: manifest.test || null,
        incidents: Array.isArray(manifest.incidents) ? manifest.incidents : listIncidents(dir),
      };
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function searchRuns(term, options = {}) {
  const needle = String(term || '').toLowerCase();
  return listRuns(options).filter((run) =>
    JSON.stringify([run.id, run.test, run.status, run.incidents]).toLowerCase().includes(needle)
  );
}

export function selectRunsForDeletion({ ids = [], olderThanDays = null, failedOnly = false, runsRoot, now = Date.now() } = {}) {
  const wanted = new Set(ids);
  return listRuns({ runsRoot }).filter((run) => {
    if (wanted.size && !wanted.has(run.id)) return false;
    if (olderThanDays != null && now - Date.parse(run.startedAt) < olderThanDays * 86_400_000) return false;
    if (failedOnly && !run.failed) return false;
    return wanted.size > 0 || olderThanDays != null || failedOnly;
  });
}

export function deleteRuns(runs, { apply = false } = {}) {
  if (apply) for (const run of runs) rmSync(run.dir, { recursive: true, force: true });
  return { applied: apply, deleted: runs.map((run) => run.id) };
}

function listIncidents(runDir) {
  const root = path.join(runDir, 'incidents');
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      try {
        const record = JSON.parse(readFileSync(path.join(root, entry.name, 'record.json'), 'utf8'));
        return {
          id: entry.name,
          category: record.category || null,
          step: record.step || null,
          message: record.error?.message || null,
          sessionId: record.sessionId || null,
        };
      } catch {
        return { id: entry.name };
      }
    });
}

function readManifest(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch {
    return null;
  }
}

function writeManifest(dir, manifest) {
  writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2));
}

function fileTimestamp(value) {
  return value.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('Z', '');
}

function slug(value) {
  return String(value || 'run').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'run';
}
