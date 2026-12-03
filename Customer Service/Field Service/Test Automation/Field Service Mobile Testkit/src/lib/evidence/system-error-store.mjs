import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runIncidentsDir } from './run-folder.mjs';

const SESSION_ID_PATTERN =
  /\bsession\s*id\s*[:=]\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

export async function persistSystemError({
  stepTitle,
  category = 'step-failure',
  error = null,
  evidence = null,
  reproduction = null,
  page = null,
  device = null,
  testInfo = null,
  rootDir = runIncidentsDir(testInfo),
  now = new Date(),
} = {}) {
  return persistIncident({
    recordType: 'system-error',
    stepTitle,
    category,
    error,
    evidence,
    reproduction,
    page,
    device,
    testInfo,
    rootDir,
    now,
  });
}

async function persistIncident({
  recordType,
  stepTitle,
  category,
  error,
  evidence,
  reproduction,
  page,
  device,
  testInfo,
  rootDir,
  now,
}) {
  const timestamp = now.toISOString();
  const id = `${fileTimestamp(now)}-${slug(stepTitle)}`;
  const outDir = uniqueDirectory(rootDir, id);
  mkdirSync(outDir, { recursive: true });

  const captureErrors = [];
  const artifacts = {
    deviceScreenshot: await captureDeviceScreenshot(device, outDir, captureErrors),
    webviewScreenshot: await captureWebviewScreenshot(page, outDir, captureErrors),
    androidWindow: captureDeviceText(device, 'dumpsys window windows', outDir, 'android-window.txt', captureErrors),
    logcat: captureDeviceText(device, 'logcat -d -v threadtime -t 2500', outDir, 'logcat.txt', captureErrors),
  };
  const pageContext = await readPageContext(page, captureErrors);
  const sessionId = extractSessionId({ evidence, error, pageContext });
  const record = {
    schemaVersion: 3,
    id: path.basename(outDir),
    timestamp,
    timestampMs: now.getTime(),
    recordType,
    sessionId,
    category,
    step: stepTitle || null,
    test: testInfo
      ? {
          title: testInfo.title || null,
          file: testInfo.file || null,
          project: testInfo.project?.name || null,
          retry: testInfo.retry ?? null,
        }
      : null,
    error: serializeError(error),
    evidence: evidence || null,
    reproduction: reproduction || null,
    page: pageContext,
    device: readDeviceContext(device, captureErrors),
    artifacts,
    captureErrors,
  };
  const recordPath = path.join(outDir, 'record.json');
  writeFileSync(recordPath, JSON.stringify(record, null, 2));
  return { ...record, outDir, recordPath };
}

async function captureDeviceScreenshot(device, outDir, captureErrors) {
  if (!device?.shell || !device?.adbCmd) return null;
  const remote = `/sdcard/fsm-system-error-${Date.now()}.png`;
  const file = path.join(outDir, 'device.png');
  try {
    device.shell(`screencap -p ${remote}`);
    device.adbCmd(['pull', remote, file]);
    return file;
  } catch (error) {
    captureErrors.push(captureError('device-screenshot', error));
    return null;
  } finally {
    try {
      device.shell(`rm -f ${remote}`);
    } catch (error) {
      captureErrors.push(captureError('device-screenshot-cleanup', error));
    }
  }
}

async function captureWebviewScreenshot(page, outDir, captureErrors) {
  if (!page?.screenshot || page.isClosed?.()) return null;
  const file = path.join(outDir, 'webview.png');
  try {
    await page.screenshot({ path: file, animations: 'disabled' });
    return file;
  } catch (error) {
    captureErrors.push(captureError('webview-screenshot', error));
    return null;
  }
}

function captureDeviceText(device, command, outDir, filename, captureErrors) {
  if (!device?.shell) return null;
  const file = path.join(outDir, filename);
  try {
    writeFileSync(file, device.shell(command));
    return file;
  } catch (error) {
    captureErrors.push(captureError(filename, error));
    return null;
  }
}

async function readPageContext(page, captureErrors) {
  if (!page?.evaluate || page.isClosed?.()) return null;
  try {
    return await page.evaluate(() => {
      const pageContext = {
        title: document.title,
        href: location.href,
      };
      try {
        const model = window.Xrm?.Page;
        pageContext.form = {
          entity: model?.data?.entity?.getEntityName?.() || null,
          id: (model?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
          dirty: model?.data?.entity?.getIsDirty?.() ?? null,
          formId: model?.ui?.formSelector?.getCurrentItem?.()?.getId?.() || null,
        };
      } catch (error) {
        pageContext.form = { error: String(error?.message || error) };
      }
      pageContext.errorDetails = [...document.querySelectorAll('[data-id^="errorDetail_"]')]
        .map((node) => String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      pageContext.progressIndicators = [
        ...document.querySelectorAll('[role="progressbar"],.spinner,.loadingContainer,[aria-label*="loading" i]'),
      ].filter(visible).map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          role: node.getAttribute('role'),
          ariaLabel: node.getAttribute('aria-label'),
          text: String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim() || null,
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        };
      });
      return pageContext;
    });
  } catch (error) {
    captureErrors.push(captureError('page-context', error));
    return null;
  }
}

function readDeviceContext(device, captureErrors) {
  if (!device?.readInteractiveState) return null;
  try {
    return device.readInteractiveState();
  } catch (error) {
    captureErrors.push(captureError('device-context', error));
    return null;
  }
}

function extractSessionId({ evidence, error, pageContext }) {
  const text = [
    evidence,
    error?.message,
    error?.stack,
    pageContext?.errorDetails,
  ].map(toSearchText).join('\n');
  return text.match(SESSION_ID_PATTERN)?.[1]?.toLowerCase() || null;
}

function serializeError(error) {
  if (!error) return null;
  return {
    name: error.name || null,
    message: String(error.message || error),
    stack: error.stack || null,
  };
}

function toSearchText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function captureError(stage, error) {
  return {
    stage,
    message: String(error?.message || error),
  };
}

function uniqueDirectory(rootDir, id) {
  let candidate = path.join(rootDir, id);
  let suffix = 1;
  while (existsSync(candidate)) {
    candidate = path.join(rootDir, `${id}-${suffix++}`);
  }
  return candidate;
}

function fileTimestamp(value) {
  return value.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('Z', '');
}

function slug(value) {
  return String(value || 'system-error')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'system-error';
}
