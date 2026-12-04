import { boundedDialogEvidence, routeForAndroidDialog } from '../routers/dialog-router.mjs';
import { readMobileScriptErrorDialog } from '../handlers/dialogs/mobile-script-error.mjs';
import { persistSystemError } from '../evidence/system-error-store.mjs';
import { readPlaywrightReproduction } from '../evidence/reproduction-steps.mjs';

export class UnexpectedFsmDialogError extends Error {
  constructor({ stepTitle, evidence }) {
    const detail = evidence.details?.find((entry) => entry.text)?.text;
    const buttons = (evidence.buttons || []).map((button) => button.label).filter(Boolean);
    super([
      `Unexpected FSM dialog interrupted "${stepTitle}": ${evidence.route || evidence.kind || 'unknown dialog'}.`,
      evidence.title ? `Title: ${evidence.title}.` : '',
      evidence.message ? `Message: ${evidence.message}.` : '',
      detail ? `Detail: ${detail}.` : '',
      buttons.length ? `Buttons: ${buttons.join(', ')}.` : '',
    ].filter(Boolean).join(' '));
    this.name = 'UnexpectedFsmDialogError';
    this.evidence = evidence;
  }
}

export class DeviceTransportError extends Error {
  constructor({ stepTitle, cause }) {
    super(`Android device disconnected during "${stepTitle}". ${cause || ''}`.trim());
    this.name = 'DeviceTransportError';
  }
}

export function createGuardedStep({
  runStep,
  dialogs,
  device = null,
  page,
  testInfo = null,
  webviewPollMs = 300,
  nativePollMs = 5000,
  persistError = persistSystemError,
  allowScriptErrors = null,
}) {
  if (typeof runStep !== 'function') throw new Error('createGuardedStep requires runStep(title, body).');
  if (!dialogs?.webview?.read || !dialogs?.native?.read) {
    throw new Error('createGuardedStep requires a DialogRouter with WebView and native adapters.');
  }

  return async function guardedStep(title, body, {
    allowDialogs = [],
  } = {}) {
    if (typeof body !== 'function') throw new Error('guardedStep requires a step body function.');
    const allowed = allowDialogs.map(normalizeAllowedDialog);

    return runStep(title, async () => {
      const before = await readUnexpectedDialog(dialogs, allowed, device, title);
      if (before) throw await reportUnexpectedDialog({
        title,
        info: before,
        page,
        device,
        testInfo,
        persistError,
      });

      const controller = new AbortController();
      // An allowed script-error dialog is also an expected script error for the UI policy (no fail-fast).
      const expectsScriptError = allowScriptErrors && allowed.some((item) => item.route === 'dialog-script-error');
      const action = Promise.resolve().then(() => (expectsScriptError ? allowScriptErrors(body) : body()));
      const webviewMonitor = monitorDialogAdapter({
        adapter: dialogs.webview,
        allowed,
        intervalMs: webviewPollMs,
        signal: controller.signal,
      });
      const nativeMonitor = monitorDialogAdapter({
        adapter: dialogs.native,
        allowed,
        intervalMs: nativePollMs,
        signal: controller.signal,
        normalize: normalizeNativeDialog,
        device,
        stepTitle: title,
      });

      try {
        const result = await Promise.race([action, webviewMonitor, nativeMonitor]);
        controller.abort();
        await Promise.allSettled([webviewMonitor, nativeMonitor]);
        const after = await readUnexpectedDialog(dialogs, [], device, title);
        if (after) throw await reportUnexpectedDialog({
          title,
          info: after,
          page,
          device,
          testInfo,
          persistError,
        });
        return result;
      } catch (error) {
        if (error?.systemErrorRecord) throw error;
        const current = error?.dialogInfo || await readUnexpectedDialog(dialogs, allowed, device, title);
        if (current) throw await reportUnexpectedDialog({
          title,
          info: current,
          page,
          device,
          testInfo,
          persistError,
        });
        const systemErrorRecord = await reportStepFailure({
          title,
          error,
          page,
          device,
          testInfo,
          persistError,
        });
        if (error && typeof error === 'object') error.systemErrorRecord = systemErrorRecord;
        throw error;
      } finally {
        controller.abort();
        await Promise.allSettled([webviewMonitor, nativeMonitor]);
      }
    });
  };
}

export function createExpectedDialogScope(options) {
  const { runStep } = options;
  const guardedStep = createGuardedStep(options);

  return async function expectedDialogScope(title, {
    route,
    routes = [],
  }, body) {
    if (typeof body !== 'function') {
      throw new Error('expectedDialogScope requires a modal-scope body function.');
    }
    const allowDialogs = [route, ...routes].filter(Boolean);
    if (!allowDialogs.length) {
      throw new Error('expectedDialogScope requires an expected dialog route.');
    }

    return guardedStep(title, () => body({
      step: (nestedTitle, nestedBody) => runStep(nestedTitle, nestedBody),
    }), { allowDialogs });
  };
}

async function monitorDialogAdapter({
  adapter,
  allowed,
  intervalMs,
  signal,
  normalize = (value) => value,
  device = null,
  stepTitle = 'Playwright step',
}) {
  while (!signal.aborted) {
    let info;
    try {
      info = normalize(await adapter.read());
    } catch (error) {
      if (device && !(await deviceIsConnectedWithGrace(device))) {
        throw new DeviceTransportError({
          stepTitle,
          cause: String(error?.message || error),
        });
      }
      info = { present: false };
    }
    if (isUnexpected(info, allowed)) {
      const error = new Error('Unexpected FSM dialog detected.');
      error.dialogInfo = info;
      throw error;
    }
    await delay(intervalMs, signal);
  }
  return undefined;
}

async function readUnexpectedDialog(dialogs, allowed, device = null, stepTitle = 'Playwright step') {
  let native;
  try {
    native = normalizeNativeDialog(await dialogs.native.read());
  } catch (error) {
    if (device && !(await deviceIsConnectedWithGrace(device))) {
      throw new DeviceTransportError({
        stepTitle,
        cause: String(error?.message || error),
      });
    }
    native = { present: false };
  }
  if (isUnexpected(native, allowed)) return native;
  const webview = await dialogs.webview.read().catch(() => ({ present: false }));
  return isUnexpected(webview, allowed) ? webview : null;
}

async function deviceIsConnectedWithGrace(device, {
  attempts = 3,
  delayMs = 500,
} = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      if (String(device.adbCmd(['get-state']) || '').trim() === 'device') {
        return true;
      }
    } catch {
      // ADB can briefly report offline while the same USB device re-enumerates.
    }
    if (attempt < attempts - 1) await delay(delayMs);
  }
  return false;
}

function normalizeNativeDialog(info) {
  if (!info?.present) return info;
  return {
    ...info,
    route: info.route || routeForAndroidDialog(info.kind, info),
  };
}

function isUnexpected(info, allowed) {
  if (!info?.present || info.blocking === false) return false;
  if (normalizeDialogRoute(info.route || info.kind) === 'dialog-progress') return false;
  return !allowed.some((expected) => dialogMatches(info, expected));
}

function normalizeDialogRoute(value) {
  const route = String(value || '').trim().toLowerCase();
  return route.startsWith('dialog-') ? route : `dialog-${route}`;
}

function normalizeAllowedDialog(value) {
  if (typeof value === 'string') return { route: normalizeDialogRoute(value) };
  if (!value || typeof value !== 'object') {
    throw new Error('Allowed dialogs must be route strings or dialog matcher objects.');
  }
  return {
    route: normalizeDialogRoute(value.route || value.kind),
    title: value.title || null,
    message: value.message || null,
  };
}

function dialogMatches(info, expected) {
  if (normalizeDialogRoute(info.route || info.kind) !== expected.route) return false;
  const combined = `${info.title || ''} ${info.message || ''}`.trim();
  const titleMatches = textMatches(info.title, expected.title) || textMatches(combined, expected.title);
  const messageMatches = textMatches(info.message, expected.message) || textMatches(combined, expected.message);
  return titleMatches && messageMatches;
}

function textMatches(actual, expected) {
  if (expected == null) return true;
  if (expected instanceof RegExp) {
    expected.lastIndex = 0;
    return expected.test(String(actual || ''));
  }
  return String(actual || '').toLowerCase().includes(String(expected).toLowerCase());
}

async function reportUnexpectedDialog({
  title,
  info,
  page,
  device,
  testInfo,
  persistError,
}) {
  const livePage = typeof page === 'function' ? page() : page;
  let evidence = boundedDialogEvidence(info);
  if (evidence.route === 'dialog-script-error' && livePage && !livePage.isClosed?.()) {
    const structured = await readMobileScriptErrorDialog(livePage).catch(() => null);
    if (structured?.present) {
      evidence = {
        ...evidence,
        title: structured.title || evidence.title,
        message: structured.message || evidence.message,
        details: structured.details || evidence.details,
        page: structured.page,
        form: structured.form,
      };
    }
  }
  if (testInfo?.attach) {
    const stem = `unexpected-dialog-${slug(title)}-${Date.now()}`;
    await testInfo.attach(`${stem}.json`, {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    }).catch(() => {});
    const screenshot = await livePage?.screenshot?.({ animations: 'disabled' }).catch(() => null);
    if (screenshot) {
      await testInfo.attach(`${stem}.png`, {
        body: screenshot,
        contentType: 'image/png',
      }).catch(() => {});
    }
  }
  const error = new UnexpectedFsmDialogError({ stepTitle: title, evidence });
  error.systemErrorRecord = await persistError({
    stepTitle: title,
    category: 'unexpected-dialog',
    error,
    evidence,
    reproduction: readPlaywrightReproduction(testInfo),
    page: livePage,
    device,
    testInfo,
  }).catch((captureError) => ({
    error: String(captureError?.message || captureError),
  }));
  await attachSystemErrorRecord(testInfo, error.systemErrorRecord);
  return error;
}

async function reportStepFailure({
  title,
  error,
  page,
  device,
  testInfo,
  persistError,
}) {
  const livePage = typeof page === 'function' ? page() : page;
  const record = await persistError({
    stepTitle: title,
    category: error instanceof DeviceTransportError ? 'device-transport' : 'step-failure',
    error,
    reproduction: readPlaywrightReproduction(testInfo),
    page: livePage,
    device,
    testInfo,
  }).catch((captureError) => ({
    error: String(captureError?.message || captureError),
  }));
  await attachSystemErrorRecord(testInfo, record);
  return record;
}

async function attachSystemErrorRecord(testInfo, record) {
  if (!testInfo?.attach || !record) return;
  await testInfo.attach('persistent-system-error-record.json', {
    body: JSON.stringify(record, null, 2),
    contentType: 'application/json',
  }).catch(() => {});
}

function delay(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

function slug(value) {
  return String(value || 'step')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'step';
}
