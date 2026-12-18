const DEFAULT_THINK_MS = 250;
const MAX_THINK_MS = 2_000;

export function humanThinkMs(value = process.env.FSM_HUMAN_THINK_MS) {
  if (value === undefined || value === null || value === '') return DEFAULT_THINK_MS;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_THINK_MS;
  return Math.min(MAX_THINK_MS, Math.max(0, Math.round(parsed)));
}

export async function waitForHumanThinkTime(page, thinkMs = humanThinkMs()) {
  if (thinkMs <= 0) return;
  if (page?.waitForTimeout) {
    await page.waitForTimeout(thinkMs);
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, thinkMs));
}
