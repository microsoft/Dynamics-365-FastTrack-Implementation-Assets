import { CONDITIONS } from '../../src/lib/telemetry/index.mjs';

export const UPSYNC_MODES = Object.freeze(['plain', 'inject']);
export const UPSYNC_CONDITIONS = Object.freeze(Object.keys(CONDITIONS));
export const UPSYNC_PRESETS = Object.freeze({
  smoke: Object.freeze({
    modes: ['plain'],
    conditions: ['good'],
    reps: 1,
    timeoutMinutes: 30,
  }),
  full: Object.freeze({
    modes: [...UPSYNC_MODES],
    conditions: [...UPSYNC_CONDITIONS],
    reps: 3,
    timeoutMinutes: 180,
  }),
});

export function normalizeUpsyncMatrix({
  preset = 'smoke',
  modes,
  conditions,
  reps,
  timeoutMinutes,
} = {}) {
  const selectedPreset = UPSYNC_PRESETS[preset];
  if (!selectedPreset) {
    throw new Error(
      `Unknown upsync preset "${preset}". Expected one of: ${Object.keys(UPSYNC_PRESETS).join(', ')}.`,
    );
  }

  return {
    preset,
    modes: normalizeList(modes ?? selectedPreset.modes, UPSYNC_MODES, 'mode'),
    conditions: normalizeList(
      conditions ?? selectedPreset.conditions,
      UPSYNC_CONDITIONS,
      'condition',
    ),
    reps: positiveInteger(reps ?? selectedPreset.reps, 'reps'),
    timeoutMinutes: positiveInteger(
      timeoutMinutes ?? selectedPreset.timeoutMinutes,
      'timeoutMinutes',
    ),
  };
}

export function hostLocalDayTag(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('');
}

function normalizeList(value, allowed, label) {
  const values = Array.isArray(value)
    ? value
    : String(value || '').split(',');
  const normalized = [...new Set(values.map((entry) => String(entry).trim()).filter(Boolean))];
  if (!normalized.length) throw new Error(`At least one upsync ${label} is required.`);
  const invalid = normalized.filter((entry) => !allowed.includes(entry));
  if (invalid.length) {
    throw new Error(
      `Unknown upsync ${label}${invalid.length > 1 ? 's' : ''}: ${invalid.join(', ')}. ` +
      `Expected: ${allowed.join(', ')}.`,
    );
  }
  return normalized;
}

function positiveInteger(value, label) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error(`Upsync ${label} must be a positive integer.`);
  }
  return parsed;
}
