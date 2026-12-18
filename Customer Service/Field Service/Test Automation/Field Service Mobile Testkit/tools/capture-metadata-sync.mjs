// capture-metadata-sync.mjs — capture FSM WebView network traffic during metadata sync.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AndroidDeviceAdapter, attachFsmCdp, evalInFsm } from '../src/lib/index.mjs';

const DEFAULT_SECONDS = 180;
const DEFAULT_OUT_ROOT = 'benchmark-output\\metadata-sync';
const BODY_LIMIT = 200_000;
const FULL_BODY_LIMIT = 2_000_000;

const METADATA_HINTS = [
  /metadata/i,
  /customi[sz]ation/i,
  /solution/i,
  /webresource/i,
  /control/i,
  /manifest/i,
  /entitydefinitions/i,
  /attributemetadata/i,
  /appmodule/i,
  /appmetadata/i,
  /ribbon/i,
  /formxml/i,
  /retrieve.*metadata/i,
  /client.*metadata/i,
  /component/i,
  /pcf/i,
];

const RECORD_DATA_HINTS = [
  /\/api\/data\/v\d+\.\d+\//i,
  /\$select=/i,
  /\$filter=/i,
  /\$expand=/i,
  /\$top=/i,
  /retrieveMultiple/i,
  /retrieveRecord/i,
  /CreateMultiple/i,
  /UpdateMultiple/i,
  /Execute/i,
];

function parseArgs(argv) {
  const args = {
    seconds: Number(process.env.METADATA_CAPTURE_SECONDS || DEFAULT_SECONDS),
    outDir: process.env.METADATA_CAPTURE_OUT_DIR || '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seconds') args.seconds = Number(argv[++i]);
    else if (a === '--out-dir') args.outDir = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node tools/capture-metadata-sync.mjs [--seconds 180] [--out-dir benchmark-output\\metadata-sync\\run-id]`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!Number.isFinite(args.seconds) || args.seconds < 1) throw new Error('--seconds must be at least 1');
  if (!args.outDir) args.outDir = join(DEFAULT_OUT_ROOT, new Date().toISOString().replace(/[:.]/g, '-'));
  return args;
}

function pickHeaders(headers = {}) {
  const wanted = {};
  for (const [rawKey, value] of Object.entries(headers || {})) {
    const key = String(rawKey).toLowerCase();
    if (
      key === 'content-type' ||
      key === 'content-length' ||
      key === 'cache-control' ||
      key === 'etag' ||
      key === 'x-ms-service-request-id' ||
      key === 'x-ms-request-id' ||
      key === 'x-ms-correlation-id' ||
      key === 'x-ms-client-request-id' ||
      key === 'x-ms-session-id' ||
      key === 'x-ms-client-session-id' ||
      key === 'x-ms-external-correlation-id' ||
      key === 'traceparent'
    ) {
      wanted[rawKey] = value;
    }
  }
  return wanted;
}

function isMetadataLike(entry) {
  const haystack = [
    entry.url,
    entry.method,
    entry.type,
    entry.mimeType,
    entry.initiatorType,
    entry.requestPostDataPreview,
  ].filter(Boolean).join('\n');
  return METADATA_HINTS.some((r) => r.test(haystack));
}

function isRecordDataLike(entry) {
  if (isMetadataLike(entry)) return false;
  const haystack = [
    entry.url,
    entry.method,
    entry.type,
    entry.mimeType,
    entry.initiatorType,
    entry.requestPostDataPreview,
  ].filter(Boolean).join('\n');
  return RECORD_DATA_HINTS.some((r) => r.test(haystack));
}

function requestCategory(entry) {
  if (isMetadataLike(entry)) return 'metadata';
  if (isRecordDataLike(entry)) return 'record-data';
  let host = '';
  try { host = new URL(entry.url).host; } catch {}
  if (/events\.data\.microsoft\.com$/i.test(host)) return 'microsoft-telemetry';
  if (/\.dynamics\.com$/i.test(host)) return 'dynamics-other';
  if (/\.microsoft\.com$|\.office\.com$/i.test(host)) return 'microsoft-other';
  return host ? 'external-other' : 'unknown';
}

function summarizeBody(bodyResult) {
  if (!bodyResult || typeof bodyResult.body !== 'string') return null;
  const body = bodyResult.base64Encoded ? '[base64 response omitted]' : bodyResult.body;
  return {
    base64Encoded: !!bodyResult.base64Encoded,
    length: body.length,
    body: !bodyResult.base64Encoded && body.length <= FULL_BODY_LIMIT ? body : undefined,
    preview: body.slice(0, BODY_LIMIT),
    truncated: body.length > BODY_LIMIT,
    fullBodySaved: !bodyResult.base64Encoded && body.length <= FULL_BODY_LIMIT,
  };
}

function renderMarkdown(capture) {
  const byHost = new Map();
  for (const r of capture.requests) {
    let host = '(unknown)';
    try { host = new URL(r.url).host; } catch {}
    byHost.set(host, (byHost.get(host) || 0) + 1);
  }

  const metadata = capture.requests.filter((r) => r.category === 'metadata');
  const recordData = capture.requests.filter((r) => r.category === 'record-data');
  const byCategory = new Map();
  for (const r of capture.requests) byCategory.set(r.category, (byCategory.get(r.category) || 0) + 1);
  return [
    '# Field Service Mobile metadata-sync network capture',
    '',
    `Captured: ${capture.startedAt} -> ${capture.endedAt}`,
    `Duration: ${capture.durationSeconds}s`,
    `Device: ${capture.device.serial}`,
    `Page: ${capture.page.title || capture.page.url}`,
    `Offline button: ${capture.webContext.offlineAriaLabel || '(missing)'}`,
    '',
    '## Summary',
    '',
    `- Total requests: ${capture.requests.length}`,
    `- Metadata-like requests: ${metadata.length}`,
    `- Record-data requests: ${recordData.length}`,
    `- Response bodies sampled: ${metadata.filter((r) => r.responseBody).length}`,
    '',
    '## Requests by category',
    '',
    '| Category | Requests |',
    '|---|---:|',
    ...[...byCategory.entries()].sort((a, b) => b[1] - a[1]).map(([category, count]) => `| ${category} | ${count} |`),
    '',
    '## Requests by host',
    '',
    '| Host | Requests |',
    '|---|---:|',
    ...[...byHost.entries()].sort((a, b) => b[1] - a[1]).map(([host, count]) => `| ${host} | ${count} |`),
    '',
    '## Metadata-like requests',
    '',
    '| Time offset | Status | Method | Resource type | URL | Body sample |',
    '|---:|---:|---|---|---|---|',
    ...metadata.map((r) => {
      const offset = r.wallTime ? `${Math.max(0, Math.round((r.wallTime * 1000) - new Date(capture.startedAt).getTime()))} ms` : '';
      const body = r.responseBody ? `${r.responseBody.length} chars${r.responseBody.truncated ? ' (truncated)' : ''}` : '';
      return `| ${offset} | ${r.status ?? ''} | ${r.method || ''} | ${r.type || ''} | ${(r.url || '').replace(/\|/g, '%7C')} | ${body} |`;
    }),
    '',
    '## Record-data requests',
    '',
    '| Time offset | Status | Method | Resource type | URL | Size |',
    '|---:|---:|---|---|---|---:|',
    ...recordData.map((r) => {
      const offset = r.wallTime ? `${Math.max(0, Math.round((r.wallTime * 1000) - new Date(capture.startedAt).getTime()))} ms` : '';
      return `| ${offset} | ${r.status ?? ''} | ${r.method || ''} | ${r.type || ''} | ${(r.url || '').replace(/\|/g, '%7C')} | ${r.encodedDataLength ?? ''} |`;
    }),
  ].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.outDir, { recursive: true });

  const device = new AndroidDeviceAdapter();
  const { cdp, page, port } = await attachFsmCdp(device);
  console.log(`Attached to ${page.title || page.url} via CDP :${port}`);
  console.log(`Capturing Network events for ${args.seconds}s...`);

  const startedAt = new Date();
  cdp.events.length = 0;

  const requests = new Map();
  const bodyPromises = new Map();
  let processed = 0;

  const webContext = await evalInFsm(cdp, `(() => {
    const ctx = window.Xrm?.Utility?.getGlobalContext?.();
    return {
      title: document.title,
      href: location.href,
      offlineAriaLabel: document.querySelector('[data-id="offlineButton"]')?.getAttribute('aria-label') || null,
      org: ctx?.getClientUrl?.() || null,
      user: ctx?.userSettings?.userName || null,
      appName: ctx?.getCurrentAppName?.() || null,
    };
  })()`).catch((e) => ({ error: String(e.message || e) }));

  const pump = async () => {
    while (processed < cdp.events.length) {
      const event = cdp.events[processed++];
      const id = event.params?.requestId;
      if (!id) continue;

      if (event.method === 'Network.requestWillBeSent') {
        const request = event.params.request || {};
        const entry = requests.get(id) || { requestId: id };
        Object.assign(entry, {
          requestId: id,
          wallTime: event.params.wallTime,
          timestamp: event.params.timestamp,
          url: request.url,
          method: request.method,
          type: event.params.type,
          initiatorType: event.params.initiator?.type,
          requestHeaders: pickHeaders(request.headers),
          requestPostDataPreview: request.postData ? request.postData.slice(0, 2000) : null,
        });
        entry.metadataLike = isMetadataLike(entry);
        entry.recordDataLike = isRecordDataLike(entry);
        entry.category = requestCategory(entry);
        requests.set(id, entry);
      } else if (event.method === 'Network.responseReceived') {
        const response = event.params.response || {};
        const entry = requests.get(id) || { requestId: id };
        Object.assign(entry, {
          requestId: id,
          url: entry.url || response.url,
          type: event.params.type || entry.type,
          status: response.status,
          mimeType: response.mimeType,
          encodedDataLength: response.encodedDataLength,
          responseHeaders: pickHeaders(response.headers),
        });
        entry.metadataLike = isMetadataLike(entry);
        entry.recordDataLike = isRecordDataLike(entry);
        entry.category = requestCategory(entry);
        requests.set(id, entry);
      } else if (event.method === 'Network.loadingFinished') {
        const entry = requests.get(id);
        if (entry?.metadataLike && !bodyPromises.has(id)) {
          bodyPromises.set(id, cdp.send('Network.getResponseBody', { requestId: id }, 5000)
            .then((body) => { entry.responseBody = summarizeBody(body); })
            .catch((e) => { entry.responseBodyError = String(e.message || e); }));
        }
      } else if (event.method === 'Network.loadingFailed') {
        const entry = requests.get(id) || { requestId: id };
        entry.failed = true;
        entry.errorText = event.params.errorText;
        requests.set(id, entry);
      }
    }
  };

  const until = Date.now() + args.seconds * 1000;
  while (Date.now() < until) {
    await pump();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await pump();
  await Promise.allSettled([...bodyPromises.values()]);

  const endedAt = new Date();
  const capture = {
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    durationSeconds: Math.round((endedAt - startedAt) / 1000),
    device: {
      serial: device.serial,
      fingerprint: device.fingerprint(),
    },
    page,
    webContext,
    requests: [...requests.values()]
      .sort((a, b) => (a.wallTime || 0) - (b.wallTime || 0))
      .map((r) => ({ ...r, metadataLike: isMetadataLike(r), recordDataLike: isRecordDataLike(r), category: requestCategory(r) })),
  };

  const jsonPath = join(args.outDir, 'metadata-sync-network.json');
  const mdPath = join(args.outDir, 'metadata-sync-network.md');
  writeFileSync(jsonPath, JSON.stringify(capture, null, 2));
  writeFileSync(mdPath, renderMarkdown(capture));

  const metadataCount = capture.requests.filter((r) => r.category === 'metadata').length;
  const recordDataCount = capture.requests.filter((r) => r.category === 'record-data').length;
  console.log(`Captured ${capture.requests.length} requests; ${metadataCount} metadata-like; ${recordDataCount} record-data.`);
  console.log(`Wrote ${jsonPath}`);
  console.log(`Wrote ${mdPath}`);

  cdp.close();
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
