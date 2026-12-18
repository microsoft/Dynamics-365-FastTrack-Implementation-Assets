const DEFAULT_MAX_STEPS = 100;

export function readPlaywrightReproduction(testInfo, {
  maxSteps = DEFAULT_MAX_STEPS,
  now = new Date(),
} = {}) {
  const steps = [];
  collectUserSteps(testInfo?._steps, steps, 0, maxSteps);
  const activeStep = [...steps].reverse().find((step) =>
    step.status === 'failed' || step.status === 'running'
  ) || null;
  const titlePath = typeof testInfo?.titlePath === 'function'
    ? testInfo.titlePath()
    : [testInfo?.title].filter(Boolean);
  return {
    schemaVersion: 1,
    capturedAt: now.toISOString(),
    test: {
      title: testInfo?.title || null,
      titlePath,
      file: testInfo?.file || null,
      project: testInfo?.project?.name || null,
      retry: testInfo?.retry ?? null,
      status: testInfo?.status || null,
      expectedStatus: testInfo?.expectedStatus || null,
    },
    activeStep,
    steps,
    truncated: countUserSteps(testInfo?._steps) > steps.length,
  };
}

function collectUserSteps(source, output, depth, maxSteps) {
  if (!Array.isArray(source) || output.length >= maxSteps) return;
  for (const step of source) {
    if (output.length >= maxSteps) return;
    const isUserStep = step?.category === 'test.step';
    if (isUserStep) {
      output.push({
        sequence: output.length + 1,
        depth,
        title: step.title || null,
        status: step.error ? 'failed' : step.endWallTime ? 'completed' : 'running',
        startedAt: toIso(step.startWallTime),
        endedAt: toIso(step.endWallTime),
        durationMs: durationBetween(step.startWallTime, step.endWallTime),
        error: step.error
          ? {
              message: bounded(step.error.message, 1000),
              stack: bounded(step.error.stack, 4000),
            }
          : null,
        location: step.location
          ? {
              file: step.location.file || null,
              line: step.location.line ?? null,
              column: step.location.column ?? null,
            }
          : null,
      });
    }
    collectUserSteps(step?.steps, output, isUserStep ? depth + 1 : depth, maxSteps);
  }
}

function countUserSteps(source) {
  if (!Array.isArray(source)) return 0;
  return source.reduce((count, step) =>
    count +
    Number(step?.category === 'test.step') +
    countUserSteps(step?.steps),
  0);
}

function toIso(value) {
  if (!Number.isFinite(value)) return null;
  return new Date(value).toISOString();
}

function durationBetween(start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

function bounded(value, maxLength) {
  const text = String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, maxLength) : null;
}
