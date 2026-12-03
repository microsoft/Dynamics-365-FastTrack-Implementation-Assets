/**
 * Create a successful router result.
 *
 * @param {{
 *   route: string,
 *   handler: object,
 *   family?: string | null,
 *   source?: string,
 *   evidence?: object,
 *   [key: string]: unknown
 * }} options
 */
export function routerSuccess({
  route,
  handler,
  family = null,
  source = 'runtime',
  evidence = {},
  ...details
}) {
  if (!route) throw new Error('routerSuccess requires route');
  if (!handler) throw new Error('routerSuccess requires handler');
  return {
    ...details,
    ok: true,
    route,
    family,
    source,
    evidence,
    handler,
  };
}

/**
 * Create an explicit router failure.
 *
 * @param {string} reason
 * @param {{
 *   route?: string | null,
 *   family?: string | null,
 *   source?: string,
 *   evidence?: object,
 *   [key: string]: unknown
 * }} [options]
 */
export function routerFailure(reason, {
  route = null,
  family = null,
  source = 'runtime',
  evidence = {},
  ...details
} = {}) {
  if (!reason) throw new Error('routerFailure requires reason');
  return {
    ...details,
    ok: false,
    reason,
    route,
    family,
    source,
    evidence,
  };
}

export function actionSuccess(details = {}) {
  return { ...details, ok: true };
}

export function actionFailure(reason, details = {}) {
  if (!reason) throw new Error('actionFailure requires reason');
  return { ...details, ok: false, reason };
}

export function assertResultOk(result, message = 'Framework action failed') {
  if (result?.ok) return result;
  const reason = result?.reason ? `: ${result.reason}` : '';
  throw new Error(`${message}${reason}`);
}
