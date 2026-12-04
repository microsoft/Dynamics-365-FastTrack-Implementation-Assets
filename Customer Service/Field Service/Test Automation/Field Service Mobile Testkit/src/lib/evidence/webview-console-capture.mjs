import { writeFileSync } from 'node:fs';

export function createWebViewConsoleRecorder({
  maxEntries = 5_000,
  maxTextLength = 4_000,
} = {}) {
  const entries = [];
  const attachedPages = new WeakSet();
  const pending = new Set();
  let droppedEntries = 0;

  function append(entry) {
    if (entries.length >= maxEntries) {
      droppedEntries += 1;
      return null;
    }
    const capturedEntry = {
      timestamp: new Date().toISOString(),
      ...entry,
    };
    entries.push(capturedEntry);
    return capturedEntry;
  }

  function track(promise) {
    pending.add(promise);
    promise.finally(() => pending.delete(promise));
  }

  function attachPage(page) {
    if (!page?.on || attachedPages.has(page)) return false;
    attachedPages.add(page);
    page.on('console', (message) => {
      const entry = append({
        kind: 'console',
        level: message.type?.() || 'log',
        text: redactSensitiveText(message.text?.() || '', maxTextLength),
        args: [],
        location: sanitizeLocation(message.location?.(), maxTextLength),
        pageUrl: redactSensitiveText(page.url?.() || '', maxTextLength),
      });
      if (!entry) return;
      track((async () => {
        const args = [];
        for (const handle of message.args?.() || []) {
          try {
            args.push(sanitizeValue(await handle.jsonValue(), maxTextLength));
          } catch {
            args.push(redactSensitiveText(handle.toString?.() || '[unavailable]', maxTextLength));
          }
        }
        entry.args = args;
      })());
    });
    page.on('pageerror', (error) => {
      append({
        kind: 'pageerror',
        level: 'error',
        name: error?.name || null,
        text: redactSensitiveText(error?.message || String(error), maxTextLength),
        stack: redactSensitiveText(error?.stack || '', maxTextLength),
        pageUrl: redactSensitiveText(page.url?.() || '', maxTextLength),
      });
    });
    // Passive observer only: dialogs are accepted/dismissed by the shared handlers.
    page.on('dialog', (dialog) => {
      append({
        kind: 'dialog',
        level: 'warning',
        dialogType: dialog.type?.() || null,
        text: redactSensitiveText(dialog.message?.() || '', maxTextLength),
        pageUrl: redactSensitiveText(page.url?.() || '', maxTextLength),
      });
    });
    return true;
  }

  async function flush() {
    await Promise.allSettled([...pending]);
  }

  async function snapshot() {
    await flush();
    return {
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      entryCount: entries.length,
      droppedEntries,
      entries: [...entries],
    };
  }

  async function writeJsonl(file) {
    const result = await snapshot();
    const lines = [
      JSON.stringify({
        kind: 'capture-metadata',
        schemaVersion: result.schemaVersion,
        capturedAt: result.capturedAt,
        entryCount: result.entryCount,
        droppedEntries: result.droppedEntries,
      }),
      ...result.entries.map((entry) => JSON.stringify(entry)),
    ];
    writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
    return { file, ...result };
  }

  return {
    attachPage,
    flush,
    snapshot,
    writeJsonl,
  };
}

function sanitizeLocation(location, maxTextLength) {
  if (!location) return null;
  return {
    url: redactSensitiveText(location.url || '', maxTextLength),
    lineNumber: location.lineNumber ?? null,
    columnNumber: location.columnNumber ?? null,
  };
}

function sanitizeValue(value, maxTextLength, depth = 0) {
  if (depth > 4) return '[truncated-depth]';
  if (typeof value === 'string') return redactSensitiveText(value, maxTextLength);
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeValue(item, maxTextLength, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => [
      key,
      /authorization|cookie|password|secret|token/i.test(key)
        ? '[REDACTED]'
        : sanitizeValue(item, maxTextLength, depth + 1),
    ]));
  }
  return redactSensitiveText(String(value), maxTextLength);
}

function redactSensitiveText(value, maxTextLength) {
  return String(value || '')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:access_token|token|code|client_secret)=)[^&#\s]+/gi, '$1[REDACTED]')
    .replace(/\b(Authorization|Cookie|Set-Cookie)\s*[:=]\s*[^\r\n]+/gi, '$1: [REDACTED]')
    .slice(0, maxTextLength);
}
