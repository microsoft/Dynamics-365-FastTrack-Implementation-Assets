// app-insights.mjs — classic Application Insights correlation helpers.
//
// This module intentionally shells to the Azure CLI only when the caller invokes
// runAppInsightsQuery(). Query construction and report rendering are pure.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { escapeMarkdownCell } from '../core/text.mjs';

const TABLES = ['pageViews', 'requests', 'dependencies', 'exceptions', 'traces', 'customEvents'];
const QUERY_TABLES = ['pageViews', 'requests', 'dependencies', 'exceptions', 'traces', 'customEvents'];

/**
 * Build the validated classic App Insights correlation KQL for FSM/model-driven app telemetry.
 *
 * @param {object} options
 * @param {string} options.startTime ISO timestamp.
 * @param {string} options.endTime ISO timestamp.
 * @param {string} options.externalCorrelationId External operation correlation ID.
 * @param {string} [options.userId] Dataverse/systemuser ID to seed request IDs.
 * @param {'detail'|'summary'} [options.mode]
 * @returns {string}
 */
export function buildCorrelationKql({
  startTime,
  endTime,
  externalCorrelationId,
  userId = '',
  mode = 'summary',
}) {
  if (!startTime || !endTime || !externalCorrelationId) {
    throw new Error('startTime, endTime, and externalCorrelationId are required.');
  }
  if (!['detail', 'summary'].includes(mode)) {
    throw new Error("mode must be 'detail' or 'summary'.");
  }

  const finalClause = mode === 'detail'
    ? '| order by timestamp asc, hop asc'
    : `| summarize
    Count = count(),
    TotalMs = sum(duration),
    P50Ms = percentile(duration, 50),
    P95Ms = percentile(duration, 95),
    First = min(timestamp),
    Last = max(timestamp),
    Examples = make_set(name, 5),
    Targets = make_set(target, 5),
    CorrelationIds = make_set(dependencyCorrelationId, 5),
    AppModules = make_set(appModule, 5),
    EntityNames = make_set(entityName, 5),
    EntityIds = make_set(entityId, 5),
    PageTypes = make_set(pageType, 5),
    FormIds = make_set(formId, 5),
    ViewIds = make_set(viewId, 5),
    ControlNames = make_set(controlName, 5),
    ClientTypes = make_set(clientType, 5),
    EncodedBytes = sum(encodedBodySize),
    DecodedBytes = sum(decodedBodySize),
    AvgStallMs = avg(stallMs),
    AvgTtfbMs = avg(ttfbMs),
    AvgDownloadMs = avg(downloadMs),
    UserAgents = make_set(substring(userAgent, 0, 100), 3)
  by requestId, hop, telemetryTable, dependencyType
| order by requestId asc, hop asc`;

  return `let _startTime = datetime(${startTime});
let _endTime = datetime(${endTime});
let _externalCorrelationId = "${escapeKqlString(externalCorrelationId)}";
let _userId = "${escapeKqlString(userId)}";
let SeedRequestIds = materialize(
    union isfuzzy=true
    (
        pageViews
        | where timestamp between (_startTime.._endTime)
        | where operation_Id startswith strcat(_externalCorrelationId, "_")
           or session_Id == _externalCorrelationId
           or (isnotempty(_userId) and user_AuthenticatedId == _userId)
        | extend requestId = tostring(split(operation_Id, "_")[1])
        | project requestId
    ),
    (
        requests
        | where timestamp between (_startTime.._endTime)
        | where operation_Id startswith strcat(_externalCorrelationId, "_")
           or session_Id == _externalCorrelationId
           or (isnotempty(_userId) and user_AuthenticatedId == _userId)
        | extend requestId = tostring(split(operation_Id, "_")[1])
        | project requestId
    ),
    (
        dependencies
        | where timestamp between (_startTime.._endTime)
        | where operation_Id startswith strcat(_externalCorrelationId, "_")
           or session_Id == _externalCorrelationId
           or (isnotempty(_userId) and user_AuthenticatedId == _userId)
        | extend cd = parse_json(customDimensions)
        | extend requestId = coalesce(tostring(split(operation_Id, "_")[1]), tostring(cd.correlationId))
        | project requestId
    )
    | where isnotempty(requestId)
    | distinct requestId
);
union isfuzzy=true
(
    pageViews
    | where timestamp between (_startTime.._endTime)
    | extend cd = parse_json(customDimensions)
    | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
    | extend requestId = tostring(split(operation_Id, "_")[1])
    | where externalCorrelationId == _externalCorrelationId
       or session_Id == _externalCorrelationId
       or operation_ParentId in (SeedRequestIds)
       or requestId in (SeedRequestIds)
    | project timestamp, telemetryTable = "pageViews", hop = "01 pageView", name, duration,
        success = "", resultCode = "", operation_Id, operation_ParentId, session_Id, user_Id,
        user_AuthenticatedId, externalCorrelationId, requestId,
        dependencyCorrelationId = tostring(cd.correlationId), dependencyType = "", target = "",
        appModule = tostring(cd.appModule),
        entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
        entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
        pageType = tostring(coalesce(cd.pageType, cd.PageType)),
        formId = tostring(coalesce(cd.formId, cd.FormId, cd.formid)),
        viewId = tostring(coalesce(cd.viewId, cd.ViewId, cd.viewid)),
        controlName = tostring(coalesce(cd.controlName, cd.ControlName)),
        clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
        organizationId = tostring(coalesce(cd.organizationId, cd.OrganizationId)),
        userAgent = tostring(cd.userAgent), stallMs = todouble(cd.stall), ttfbMs = todouble(cd.ttfb),
        downloadMs = todouble(cd.download), coldLatencyMs = todouble(cd.coldLatency),
        warmLatencyMs = todouble(cd.warmLatency), warmThroughput = todouble(cd.warmThroughput),
        encodedBodySize = todouble(cd.encodedBodySize), decodedBodySize = todouble(cd.decodedBodySize),
        cached = tostring(cd.cached), message = ""
),
(
    dependencies
    | where timestamp between (_startTime.._endTime)
    | extend cd = parse_json(customDimensions)
    | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
    | extend requestId = tostring(split(operation_Id, "_")[1])
    | extend dependencyCorrelationId = tostring(cd.correlationId)
    | where externalCorrelationId == _externalCorrelationId
       or session_Id == _externalCorrelationId
       or operation_ParentId in (SeedRequestIds)
       or requestId in (SeedRequestIds)
       or dependencyCorrelationId in (SeedRequestIds)
    | project timestamp, telemetryTable = "dependencies",
        hop = case(type == "UCI REQUEST", "02 UCI network",
                   type startswith "Plugin" or name contains "Plugin", "04 plugin",
                   type startswith "SDK", "05 SDK",
                   "03 dependency"),
        name, duration, success, resultCode, operation_Id, operation_ParentId, session_Id, user_Id,
        user_AuthenticatedId, externalCorrelationId, requestId, dependencyCorrelationId,
        dependencyType = type, target, appModule = tostring(cd.appModule),
        entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
        entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
        pageType = tostring(coalesce(cd.pageType, cd.PageType)),
        formId = tostring(coalesce(cd.formId, cd.FormId, cd.formid)),
        viewId = tostring(coalesce(cd.viewId, cd.ViewId, cd.viewid)),
        controlName = tostring(coalesce(cd.controlName, cd.ControlName)),
        clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
        organizationId = tostring(coalesce(cd.organizationId, cd.OrganizationId)),
        userAgent = tostring(cd.userAgent),
        stallMs = todouble(cd.stall), ttfbMs = todouble(cd.ttfb), downloadMs = todouble(cd.download),
        coldLatencyMs = todouble(cd.coldLatency), warmLatencyMs = todouble(cd.warmLatency),
        warmThroughput = todouble(cd.warmThroughput), encodedBodySize = todouble(cd.encodedBodySize),
        decodedBodySize = todouble(cd.decodedBodySize), cached = tostring(cd.cached), message = ""
),
(
    requests
    | where timestamp between (_startTime.._endTime)
    | extend cd = parse_json(customDimensions)
    | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
    | extend requestId = tostring(split(operation_Id, "_")[1])
    | extend dependencyCorrelationId = tostring(cd.correlationId)
    | where externalCorrelationId == _externalCorrelationId
       or session_Id == _externalCorrelationId
       or operation_ParentId in (SeedRequestIds)
       or requestId in (SeedRequestIds)
       or dependencyCorrelationId in (SeedRequestIds)
    | project timestamp, telemetryTable = "requests", hop = "03 server request", name, duration,
        success, resultCode, operation_Id, operation_ParentId, session_Id, user_Id, user_AuthenticatedId,
        externalCorrelationId, requestId, dependencyCorrelationId, dependencyType = "", target = url,
        appModule = tostring(cd.appModule),
        entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
        entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
        pageType = tostring(coalesce(cd.pageType, cd.PageType)),
        formId = tostring(coalesce(cd.formId, cd.FormId, cd.formid)),
        viewId = tostring(coalesce(cd.viewId, cd.ViewId, cd.viewid)),
        controlName = tostring(coalesce(cd.controlName, cd.ControlName)),
        clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
        organizationId = tostring(coalesce(cd.organizationId, cd.OrganizationId)),
        userAgent = tostring(cd.userAgent), stallMs = todouble(cd.stall), ttfbMs = todouble(cd.ttfb),
        downloadMs = todouble(cd.download), coldLatencyMs = todouble(cd.coldLatency),
        warmLatencyMs = todouble(cd.warmLatency), warmThroughput = todouble(cd.warmThroughput),
        encodedBodySize = todouble(cd.encodedBodySize), decodedBodySize = todouble(cd.decodedBodySize),
        cached = tostring(cd.cached), message = ""
),
(
    exceptions
    | where timestamp between (_startTime.._endTime)
    | extend cd = parse_json(customDimensions)
    | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
    | extend requestId = tostring(split(operation_Id, "_")[1])
    | extend dependencyCorrelationId = tostring(cd.correlationId)
    | where externalCorrelationId == _externalCorrelationId
       or session_Id == _externalCorrelationId
       or operation_ParentId in (SeedRequestIds)
       or requestId in (SeedRequestIds)
       or dependencyCorrelationId in (SeedRequestIds)
    | project timestamp, telemetryTable = "exceptions", hop = "90 exception", name = type,
        duration = real(0), success = "False", resultCode = problemId, operation_Id, operation_ParentId,
        session_Id, user_Id, user_AuthenticatedId, externalCorrelationId, requestId, dependencyCorrelationId,
        dependencyType = "", target = "", appModule = tostring(cd.appModule),
        entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
        entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
        pageType = tostring(coalesce(cd.pageType, cd.PageType)),
        formId = tostring(coalesce(cd.formId, cd.FormId, cd.formid)),
        viewId = tostring(coalesce(cd.viewId, cd.ViewId, cd.viewid)),
        controlName = tostring(coalesce(cd.controlName, cd.ControlName)),
        clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
        organizationId = tostring(coalesce(cd.organizationId, cd.OrganizationId)),
        userAgent = tostring(cd.userAgent),
        stallMs = real(null), ttfbMs = real(null), downloadMs = real(null),
        coldLatencyMs = real(null), warmLatencyMs = real(null), warmThroughput = real(null),
        encodedBodySize = real(null), decodedBodySize = real(null), cached = "", message = outerMessage
),
(
    traces
    | where timestamp between (_startTime.._endTime)
    | extend cd = parse_json(customDimensions)
    | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
    | extend requestId = tostring(split(operation_Id, "_")[1])
    | extend dependencyCorrelationId = tostring(cd.correlationId)
    | where externalCorrelationId == _externalCorrelationId
       or session_Id == _externalCorrelationId
       or operation_ParentId in (SeedRequestIds)
       or requestId in (SeedRequestIds)
       or dependencyCorrelationId in (SeedRequestIds)
    | project timestamp, telemetryTable = "traces", hop = "80 trace", name = tostring(severityLevel),
        duration = real(0), success = "", resultCode = "", operation_Id, operation_ParentId,
        session_Id, user_Id, user_AuthenticatedId, externalCorrelationId, requestId,
        dependencyCorrelationId, dependencyType = "", target = "", appModule = tostring(cd.appModule),
        entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
        entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
        pageType = tostring(coalesce(cd.pageType, cd.PageType)),
        formId = tostring(coalesce(cd.formId, cd.FormId, cd.formid)),
        viewId = tostring(coalesce(cd.viewId, cd.ViewId, cd.viewid)),
        controlName = tostring(coalesce(cd.controlName, cd.ControlName)),
        clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
        organizationId = tostring(coalesce(cd.organizationId, cd.OrganizationId)),
        userAgent = tostring(cd.userAgent),
        stallMs = real(null), ttfbMs = real(null), downloadMs = real(null),
        coldLatencyMs = real(null), warmLatencyMs = real(null), warmThroughput = real(null),
        encodedBodySize = real(null), decodedBodySize = real(null), cached = "", message
),
(
    customEvents
    | where timestamp between (_startTime.._endTime)
    | extend cd = parse_json(customDimensions)
    | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
    | extend requestId = tostring(split(operation_Id, "_")[1])
    | extend dependencyCorrelationId = tostring(cd.correlationId)
    | where externalCorrelationId == _externalCorrelationId
       or session_Id == _externalCorrelationId
       or operation_ParentId in (SeedRequestIds)
       or requestId in (SeedRequestIds)
       or dependencyCorrelationId in (SeedRequestIds)
    | project timestamp, telemetryTable = "customEvents", hop = "70 customEvent", name,
        duration = real(0), success = "", resultCode = "", operation_Id, operation_ParentId,
        session_Id, user_Id, user_AuthenticatedId, externalCorrelationId, requestId,
        dependencyCorrelationId, dependencyType = "", target = "", appModule = tostring(cd.appModule),
        entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
        entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
        pageType = tostring(coalesce(cd.pageType, cd.PageType)),
        formId = tostring(coalesce(cd.formId, cd.FormId, cd.formid)),
        viewId = tostring(coalesce(cd.viewId, cd.ViewId, cd.viewid)),
        controlName = tostring(coalesce(cd.controlName, cd.ControlName)),
        clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
        organizationId = tostring(coalesce(cd.organizationId, cd.OrganizationId)),
        userAgent = tostring(cd.userAgent),
        stallMs = real(null), ttfbMs = real(null), downloadMs = real(null),
        coldLatencyMs = real(null), warmLatencyMs = real(null), warmThroughput = real(null),
        encodedBodySize = real(null), decodedBodySize = real(null), cached = "", message = ""
)
${finalClause}`;
}

/**
 * Build a key inventory query for customDimensions across all classic telemetry tables.
 *
 * @param {object} options
 * @param {string} options.startTime
 * @param {string} options.endTime
 * @param {string} options.externalCorrelationId
 * @param {string} [options.userId]
 * @returns {string}
 */
export function buildCustomDimensionInventoryKql({
  startTime,
  endTime,
  externalCorrelationId,
  userId = '',
}) {
  if (!startTime || !endTime || !externalCorrelationId) {
    throw new Error('startTime, endTime, and externalCorrelationId are required.');
  }

  const filters = `timestamp between (_startTime.._endTime)
        and (operation_Id startswith strcat(_externalCorrelationId, "_")
             or session_Id == _externalCorrelationId
             or (isnotempty(_userId) and user_AuthenticatedId == _userId))`;

  return `let _startTime = datetime(${startTime});
let _endTime = datetime(${endTime});
let _externalCorrelationId = "${escapeKqlString(externalCorrelationId)}";
let _userId = "${escapeKqlString(userId)}";
union isfuzzy=true
(
    pageViews
    | where ${filters}
    | project telemetryTable = "pageViews", customDimensions
),
(
    requests
    | where ${filters}
    | project telemetryTable = "requests", customDimensions
),
(
    dependencies
    | where ${filters}
    | project telemetryTable = "dependencies", customDimensions
),
(
    exceptions
    | where ${filters}
    | project telemetryTable = "exceptions", customDimensions
),
(
    traces
    | where ${filters}
    | project telemetryTable = "traces", customDimensions
),
(
    customEvents
    | where ${filters}
    | project telemetryTable = "customEvents", customDimensions
)
| extend cd = parse_json(customDimensions)
| extend keys = bag_keys(cd)
| mv-expand key = keys
| summarize Count = count(), ExampleValue = any(tostring(cd[tostring(key)])) by telemetryTable, Key = tostring(key)
| order by telemetryTable asc, Count desc`;
}

  /**
   * Capture client-side telemetry correlation hints from the live FSM WebView.
   * This does not call Application Insights; it records the keys available in
   * the WebView so a later App Insights poll can join local markers to telemetry.
   *
   * @param {{ send: Function }} cdp
   * @param {{ testRunId?: string }} [options]
   * @returns {Promise<object>}
   */
  export async function captureFsmTelemetryEnvelope(cdp, options = {}) {
    if (!cdp?.send) throw new Error('A connected CDP client is required.');
    const expression = `
      (() => {
        const parseCookie = (name) => {
          const match = document.cookie.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
          if (!match) return null;
          const raw = decodeURIComponent(match.slice(name.length + 1));
          return { raw, id: raw.split('|')[0] || raw };
        };
        const safe = (fn) => { try { return fn(); } catch { return null; } };
        const ctx = safe(() => Xrm.Utility.getGlobalContext());
        const appInsightsSession = parseCookie('ai_session');
        const appInsightsUser = parseCookie('ai_user');
        const offlineButton = document.querySelector('[data-id="offlineButton"]');
        return {
          capturedAt: new Date().toISOString(),
          testRunId: ${JSON.stringify(options.testRunId ?? '')},
          page: {
            title: document.title,
            href: location.href,
            origin: location.origin,
            timeOrigin: performance.timeOrigin,
            now: performance.now(),
          },
          appInsights: {
            sessionId: appInsightsSession && appInsightsSession.id,
            userId: appInsightsUser && appInsightsUser.id,
            hasSessionCookie: !!appInsightsSession,
            hasUserCookie: !!appInsightsUser,
          },
          xrm: {
            clientUrl: safe(() => ctx.getClientUrl()),
            orgUniqueName: safe(() => ctx.getOrgUniqueName()),
            userId: safe(() => String(ctx.userSettings.userId || '').replace(/[{}]/g, '').toLowerCase()),
            userName: safe(() => ctx.userSettings.userName),
            roles: safe(() => ctx.userSettings.roles && ctx.userSettings.roles.getLength ? ctx.userSettings.roles.getLength() : null),
            entityName: safe(() => Xrm.Page && Xrm.Page.data && Xrm.Page.data.entity && Xrm.Page.data.entity.getEntityName()),
            entityId: safe(() => Xrm.Page && Xrm.Page.data && Xrm.Page.data.entity && String(Xrm.Page.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase()),
          },
          mobile: {
            offlineAriaLabel: offlineButton && offlineButton.getAttribute('aria-label'),
            userAgent: navigator.userAgent,
            onLine: navigator.onLine,
          },
          storageHints: {
            sessionKeys: safe(() => Object.keys(sessionStorage).filter(k => /session|correlation|operation|telemetry|ai/i.test(k)).slice(0, 20)),
            localKeys: safe(() => Object.keys(localStorage).filter(k => /session|correlation|operation|telemetry|ai/i.test(k)).slice(0, 20)),
          },
        };
      })()
    `;
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, 10000);
    if (result.exceptionDetails) {
      throw new Error('Telemetry envelope capture failed: ' + (result.exceptionDetails.text || JSON.stringify(result.exceptionDetails)).slice(0, 300));
    }
    return result.result?.value;
  }

  /**
   * Extract App Insights/Dataverse correlation hints from CDP Network events.
   * Only correlation/session/request headers are retained; auth and cookie headers
   * are intentionally ignored.
   *
   * @param {Array<{method?: string, params?: object}>} events
   * @returns {object}
   */
  export function extractTelemetryHeadersFromNetworkEvents(events = []) {
    const byRequestId = new Map();
    const interestingHeader = /(^|[-_])(session|correlation|request|traceparent|tracestate|operation)([-_]|$)/i;
    const blockedHeader = /authorization|cookie|token|secret|key/i;

    for (const event of events) {
      if (!event?.method?.startsWith('Network.')) continue;
      const params = event.params ?? {};
      const requestId = params.requestId ?? params.associatedCookies?.[0]?.requestId;
      if (!requestId) continue;
      const current = byRequestId.get(requestId) ?? {
        requestId,
        url: '',
        method: '',
        status: null,
        resourceType: '',
        startedMonotonic: null,
        headers: {},
      };

      if (params.request?.url) current.url = params.request.url;
      if (params.request?.method) current.method = params.request.method;
      if (params.type) current.resourceType = params.type;
      if (params.timestamp != null && current.startedMonotonic == null) current.startedMonotonic = params.timestamp;
      if (params.response?.status != null) current.status = params.response.status;

      const headerSources = [
        params.request?.headers,
        params.response?.headers,
        params.headers,
      ].filter(Boolean);
      for (const headers of headerSources) {
        for (const [name, value] of Object.entries(headers)) {
          if (blockedHeader.test(name)) continue;
          if (!interestingHeader.test(name)) continue;
          current.headers[name.toLowerCase()] = String(value);
        }
      }
      byRequestId.set(requestId, current);
    }

    const requests = [...byRequestId.values()].filter((r) => Object.keys(r.headers).length > 0);
    const values = collectHeaderValues(requests);
    return {
      capturedAt: new Date().toISOString(),
      requestCount: requests.length,
      sessionIds: unique([
        ...values('x-ms-session-id'),
        ...values('x-ms-client-session-id'),
        ...values('session-id'),
        ...values('sessionid'),
      ]),
      externalCorrelationIds: unique([
        ...values('x-ms-external-correlation-id'),
        ...values('x-ms-correlation-id'),
        ...values('x-ms-client-request-id'),
        ...values('x-ms-request-id'),
        ...values('ms-cv'),
      ]),
      traceparents: unique(values('traceparent')),
      requests,
    };
  }

  /**
   * Wait for CDP Network events and extract correlation/session headers.
   *
   * @param {{ events: Array<object> }} cdp
   * @param {{ durationMs?: number, clearEvents?: boolean }} [options]
   * @returns {Promise<object>}
   */
  export async function captureNetworkTelemetryHeaders(cdp, options = {}) {
    if (!cdp?.events) throw new Error('A connected CDP client with an events buffer is required.');
    const durationMs = options.durationMs ?? 15000;
    const startIndex = options.clearEvents ? (cdp.events.length = 0) : cdp.events.length;
    await new Promise((resolve) => setTimeout(resolve, durationMs));
    const events = cdp.events.slice(options.clearEvents ? 0 : startIndex);
    return extractTelemetryHeadersFromNetworkEvents(events);
  }

  /**
   * Build a single-table query for marker correlation. Keep these separate rather
   * than using a large union so session_Id filtering and troubleshooting stay obvious.
   *
   * @param {object} options
   * @param {string} options.table
   * @param {string} options.startTime
   * @param {string} options.endTime
   * @param {string} [options.sessionId]
   * @param {string} [options.externalCorrelationId]
   * @param {string} [options.userId]
   * @returns {string}
   */
  export function buildMarkerTelemetryTableKql({
    table,
    startTime,
    endTime,
    sessionId = '',
    externalCorrelationId = '',
    userId = '',
  }) {
    if (!QUERY_TABLES.includes(table)) throw new Error(`Unsupported table: ${table}`);
    if (!startTime || !endTime) throw new Error('startTime and endTime are required.');
    if (!sessionId && !externalCorrelationId && !userId) {
      throw new Error('At least one of sessionId, externalCorrelationId, or userId is required.');
    }
    const duration = table === 'exceptions' || table === 'traces' || table === 'customEvents' ? 'real(0)' : 'duration';
    const name = table === 'exceptions' ? 'type' : (table === 'traces' ? 'message' : 'name');
    const target = table === 'requests' ? 'url' : (table === 'dependencies' ? 'target' : '""');
    const depType = table === 'dependencies' ? 'type' : '""';
    const success = table === 'exceptions' ? '"False"' : (table === 'requests' || table === 'dependencies' ? 'tostring(success)' : '""');
    const resultCode = table === 'exceptions' ? 'problemId' : (table === 'requests' || table === 'dependencies' ? 'resultCode' : '""');

    return `let _startTime = datetime(${startTime});
  let _endTime = datetime(${endTime});
  let _sessionId = "${escapeKqlString(sessionId)}";
  let _externalCorrelationId = "${escapeKqlString(externalCorrelationId)}";
  let _userId = "${escapeKqlString(userId)}";
  ${table}
  | where timestamp between (_startTime.._endTime)
  | extend cd = parse_json(customDimensions)
  | extend externalCorrelationId = tostring(split(operation_Id, "_")[0])
  | extend requestId = tostring(split(operation_Id, "_")[1])
  | extend dependencyCorrelationId = tostring(cd.correlationId)
  | where (isnotempty(_sessionId) and session_Id == _sessionId)
     or (isnotempty(_externalCorrelationId) and (operation_Id startswith strcat(_externalCorrelationId, "_") or operation_Id == _externalCorrelationId or session_Id == _externalCorrelationId or externalCorrelationId == _externalCorrelationId or dependencyCorrelationId == _externalCorrelationId))
     or (isnotempty(_userId) and user_AuthenticatedId == _userId)
  | project
      timestamp,
      telemetryTable = "${table}",
      name = tostring(${name}),
      duration = todouble(${duration}),
      dependencyType = tostring(${depType}),
      target = tostring(${target}),
      success = tostring(${success}),
      resultCode = tostring(${resultCode}),
      operation_Id,
      operation_ParentId,
      session_Id,
      user_Id,
      user_AuthenticatedId,
      externalCorrelationId,
      requestId,
      dependencyCorrelationId,
      appModule = tostring(cd.appModule),
      entityName = tostring(coalesce(cd.entityName, cd.EntityName, cd.entityLogicalName, cd.EntityLogicalName)),
      entityId = tostring(coalesce(cd.entityId, cd.EntityId)),
      pageType = tostring(coalesce(cd.pageType, cd.PageType)),
      pageName = tostring(cd.pageName),
      hostType = tostring(cd.hostType),
      clientType = tostring(coalesce(cd.clientType, cd.ClientType)),
      userAgent = tostring(cd.userAgent),
      stallMs = todouble(cd.stall),
      ttfbMs = todouble(cd.ttfb),
      downloadMs = todouble(cd.download),
      encodedBodySize = todouble(cd.encodedBodySize),
      decodedBodySize = todouble(cd.decodedBodySize),
      message = tostring(${table === 'exceptions' ? 'outerMessage' : (table === 'traces' ? 'message' : '""')})
  | order by timestamp asc`;
  }

  /**
   * Extract timestamped local markers from the traffic/performance artifact shape.
   *
   * @param {object} artifact
   * @returns {{ startedAt: string, endedAt: string, markers: Array<object> }}
   */
  export function extractPerformanceMarkers(artifact) {
    const rawMarkers = artifact?.result?.log ?? artifact?.markers ?? [];
    const markers = rawMarkers
      .filter((m) => m?.at)
      .map((m) => {
        const endedAt = new Date(m.at);
        const durationMs = Number(m.ms ?? m.durationMs ?? 0);
        const startedAt = Number.isFinite(durationMs) && durationMs > 0
          ? new Date(endedAt.getTime() - durationMs)
          : endedAt;
        return {
          ...m,
          startedAt: startedAt.toISOString(),
          endedAt: endedAt.toISOString(),
          durationMs,
        };
      });
    return {
      startedAt: artifact?.startedAt ?? markers[0]?.startedAt,
      endedAt: artifact?.endedAt ?? markers.at(-1)?.endedAt,
      markers,
    };
  }

  /**
   * Join local marker windows to telemetry rows by timestamp overlap/proximity.
   *
   * @param {Array<object>} markers
   * @param {Array<Record<string, unknown>>} telemetryRows
   * @param {{ padMs?: number }} [options]
   * @returns {Array<object>}
   */
  export function correlateMarkersToTelemetry(markers, telemetryRows, options = {}) {
    const padMs = options.padMs ?? 1000;
    return markers.map((marker) => {
      const start = new Date(marker.startedAt).getTime() - padMs;
      const end = new Date(marker.endedAt).getTime() + padMs;
      const rows = telemetryRows.filter((row) => {
        const t = new Date(String(row.timestamp)).getTime();
        return Number.isFinite(t) && t >= start && t <= end;
      });
      const byTable = new Map();
      for (const row of rows) {
        const key = String(row.telemetryTable ?? 'unknown');
        const current = byTable.get(key) ?? { table: key, count: 0, totalMs: 0 };
        current.count += 1;
        current.totalMs += Number(row.duration ?? 0);
        byTable.set(key, current);
      }
      return {
        marker: {
          step: marker.step,
          name: marker.name,
          booking: marker.booking,
          title: marker.title,
          offline: marker.offline,
          startedAt: marker.startedAt,
          endedAt: marker.endedAt,
          durationMs: marker.durationMs,
        },
        telemetry: {
          count: rows.length,
          totalMs: rows.reduce((sum, row) => sum + Number(row.duration ?? 0), 0),
          byTable: [...byTable.values()].sort((a, b) => b.count - a.count),
          top: rows
            .sort((a, b) => Number(b.duration ?? 0) - Number(a.duration ?? 0))
            .slice(0, 10)
            .map((row) => ({
              timestamp: row.timestamp,
              table: row.telemetryTable,
              name: row.name,
              type: row.dependencyType,
              durationMs: row.duration,
              entityName: row.entityName,
              pageName: row.pageName,
              appModule: row.appModule,
              sessionId: row.session_Id,
              externalCorrelationId: row.externalCorrelationId,
              correlationId: row.dependencyCorrelationId,
            })),
        },
      };
    });
  }

  /**
   * Render marker correlation results.
   *
   * @param {object} options
   * @param {object} options.context
   * @param {Array<object>} options.correlations
   * @returns {string}
   */
  export function renderMarkerCorrelationMarkdown({ context, correlations }) {
    const lines = [];
    lines.push('# Performance Marker Telemetry Correlation');
    lines.push('');
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push('');
    lines.push('## Correlation envelope');
    lines.push('');
    if (context.sessionId) lines.push(`- Session ID: \`${context.sessionId}\``);
    if (context.externalCorrelationId) lines.push(`- External correlation ID: \`${context.externalCorrelationId}\``);
    if (context.userId) lines.push(`- User ID: \`${context.userId}\``);
    lines.push(`- Window: \`${context.startTime}\` to \`${context.endTime}\``);
    lines.push('');
    lines.push('## Marker summary');
    lines.push('');
    lines.push('| Marker | Local ms | Offline state | Telemetry rows | Telemetry ms | Top telemetry |');
    lines.push('|---|---:|---|---:|---:|---|');
    for (const item of correlations) {
      const markerName = [item.marker.step, item.marker.name || item.marker.booking].filter(Boolean).join(': ');
      const top = item.telemetry.top.slice(0, 3).map((r) => `${r.table}/${r.type || ''} ${r.name || ''} ${formatNumber(r.durationMs)}ms`).join('; ');
      lines.push(`| ${escapeMd(markerName)} | ${formatNumber(item.marker.durationMs)} | ${escapeMd(item.marker.offline)} | ${item.telemetry.count} | ${formatNumber(item.telemetry.totalMs)} | ${escapeMd(top)} |`);
    }
    lines.push('');
    lines.push('A marker with zero telemetry rows means the local step was not represented in App Insights for the chosen session/correlation/time window. For mobile offline flows, that can be expected for local-store navigation unless a pageView/UCI request/offline SDK event is emitted.');
    lines.push('');
    return `${lines.join('\n')}\n`;
  }

/**
 * Execute a KQL query against a classic Application Insights component via Azure CLI.
 *
 * @param {object} options
 * @param {string} options.app
 * @param {string} options.resourceGroup
 * @param {string} options.query
 * @param {string} [options.azPath]
 * @returns {{tables: Array<{name: string, columns: Array<{name: string, type: string}>, rows: unknown[][]}>}}
 */
export function runAppInsightsQuery({
  app,
  resourceGroup,
  query,
  azPath = process.env.AZ_PATH ?? (process.platform === 'win32' ? 'az.cmd' : 'az'),
}) {
  if (!app || !resourceGroup || !query) {
    throw new Error('app, resourceGroup, and query are required.');
  }

  const tempDir = mkdtempSync(join(tmpdir(), 'mobileops-ai-'));
  const queryPath = join(tempDir, 'query.kql');
  writeFileSync(queryPath, query);
  try {
    const azArgs = [
      'monitor',
      'app-insights',
      'query',
      '--app',
      app,
      '--resource-group',
      resourceGroup,
      '--analytics-query',
      `@${queryPath}`,
      '-o',
      'json',
    ];
    const command = process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : azPath;
    const commandArgs = process.platform === 'win32'
      ? ['/d', '/s', '/c', azPath, ...azArgs]
      : azArgs;
    const result = spawnSync(command, commandArgs, {
      encoding: 'utf8',
      maxBuffer: 100 * 1024 * 1024,
    });

    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`az monitor app-insights query failed (${result.status}): ${result.stderr || result.stdout}`);
    }
    return JSON.parse(result.stdout);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Convert the first App Insights result table to objects.
 *
 * @param {{tables?: Array<{columns: Array<{name: string}>, rows: unknown[][]}>}} result
 * @returns {Array<Record<string, unknown>>}
 */
export function firstTableRows(result) {
  const table = result?.tables?.[0];
  if (!table) return [];
  const names = table.columns.map((c) => c.name);
  return table.rows.map((row) => Object.fromEntries(row.map((value, i) => [names[i], value])));
}

/**
 * Summarize compact correlation rows for report rendering.
 *
 * @param {Array<Record<string, unknown>>} rows
 * @returns {object}
 */
export function summarizeCorrelationRows(rows) {
  const byHop = new Map();
  const byTable = new Map();
  const topRows = [...rows]
    .sort((a, b) => Number(b.TotalMs ?? 0) - Number(a.TotalMs ?? 0))
    .slice(0, 15);

  for (const row of rows) {
    addMetric(byHop, String(row.hop ?? 'unknown'), row);
    addMetric(byTable, String(row.telemetryTable ?? 'unknown'), row);
  }

  const totalMs = rows.reduce((sum, row) => sum + Number(row.TotalMs ?? 0), 0);
  const totalEncodedBytes = rows.reduce((sum, row) => sum + Number(row.EncodedBytes ?? 0), 0);
  const totalDecodedBytes = rows.reduce((sum, row) => sum + Number(row.DecodedBytes ?? 0), 0);

  return {
    rowCount: rows.length,
    totalMs,
    totalEncodedBytes,
    totalDecodedBytes,
    byHop: [...byHop.values()].sort((a, b) => b.totalMs - a.totalMs),
    byTable: [...byTable.values()].sort((a, b) => b.count - a.count),
    topRows,
  };
}

/**
 * Render a Markdown telemetry attribution report.
 *
 * @param {object} options
 * @param {object} options.context
 * @param {ReturnType<summarizeCorrelationRows>} options.summary
 * @param {Array<Record<string, unknown>>} [options.keyInventory]
 * @returns {string}
 */
export function renderTelemetryMarkdown({ context, summary, keyInventory = [] }) {
  const lines = [];
  lines.push('# App Insights Telemetry Attribution');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('## Scope');
  lines.push('');
  lines.push(`- App Insights: \`${context.resourceGroup} / ${context.app}\``);
  lines.push(`- Time window: \`${context.startTime}\` to \`${context.endTime}\``);
  lines.push(`- External correlation ID: \`${context.externalCorrelationId}\``);
  if (context.userId) lines.push(`- User ID: \`${context.userId}\``);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Correlated summary rows: ${summary.rowCount}`);
  lines.push(`- Total attributed duration: ${formatNumber(summary.totalMs)} ms`);
  lines.push(`- UCI/network encoded bytes: ${formatBytes(summary.totalEncodedBytes)}`);
  lines.push(`- UCI/network decoded bytes: ${formatBytes(summary.totalDecodedBytes)}`);
  lines.push('');
  lines.push('## By hop');
  lines.push('');
  lines.push('| Hop | Rows | Count | Total ms | Encoded bytes | Decoded bytes |');
  lines.push('|---|---:|---:|---:|---:|---:|');
  for (const row of summary.byHop) {
    lines.push(`| ${escapeMd(row.key)} | ${row.rows} | ${row.count} | ${formatNumber(row.totalMs)} | ${formatBytes(row.encodedBytes)} | ${formatBytes(row.decodedBytes)} |`);
  }
  lines.push('');
  lines.push('## By table');
  lines.push('');
  lines.push('| Table | Rows | Count | Total ms |');
  lines.push('|---|---:|---:|---:|');
  for (const row of summary.byTable) {
    lines.push(`| ${escapeMd(row.key)} | ${row.rows} | ${row.count} | ${formatNumber(row.totalMs)} |`);
  }
  lines.push('');
  lines.push('## Top contributors');
  lines.push('');
  lines.push('| Hop | Table | Type | Count | Total ms | P95 ms | Page types | Entities | App modules | Examples | Targets |');
  lines.push('|---|---|---|---:|---:|---:|---|---|---|---|---|');
  for (const row of summary.topRows) {
    lines.push(`| ${escapeMd(row.hop)} | ${escapeMd(row.telemetryTable)} | ${escapeMd(row.dependencyType)} | ${row.Count ?? 0} | ${formatNumber(row.TotalMs)} | ${formatNumber(row.P95Ms)} | ${escapeMd(formatSet(row.PageTypes))} | ${escapeMd(formatSet(row.EntityNames))} | ${escapeMd(formatSet(row.AppModules))} | ${escapeMd(formatSet(row.Examples))} | ${escapeMd(formatSet(row.Targets))} |`);
  }
  lines.push('');
  if (keyInventory.length) {
    lines.push('## Custom dimension inventory');
    lines.push('');
    lines.push('| Table | Key | Count | Example |');
    lines.push('|---|---|---:|---|');
    for (const row of keyInventory.slice(0, 80)) {
      lines.push(`| ${escapeMd(row.telemetryTable)} | ${escapeMd(row.Key)} | ${row.Count ?? 0} | ${escapeMd(truncate(row.ExampleValue, 120))} |`);
    }
    lines.push('');
  }
  lines.push('## Correlation model');
  lines.push('');
  lines.push('The query decodes `customDimensions` across `pageViews`, `requests`, `dependencies`, `exceptions`, `traces`, and `customEvents`. It correlates with `operation_Id` (`<externalCorrelationId>_<requestId>`), `session_Id`, `operation_ParentId`, and `customDimensions.correlationId`.');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function addMetric(map, key, row) {
  const current = map.get(key) ?? {
    key,
    rows: 0,
    count: 0,
    totalMs: 0,
    encodedBytes: 0,
    decodedBytes: 0,
  };
  current.rows += 1;
  current.count += Number(row.Count ?? 0);
  current.totalMs += Number(row.TotalMs ?? 0);
  current.encodedBytes += Number(row.EncodedBytes ?? 0);
  current.decodedBytes += Number(row.DecodedBytes ?? 0);
  map.set(key, current);
}

function collectHeaderValues(requests) {
  return (headerName) => requests
    .map((request) => request.headers?.[headerName.toLowerCase()])
    .filter(Boolean);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function escapeKqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeMd(value) {
  return escapeMarkdownCell(value);
}

function truncate(value, max) {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}...` : s;
}

function formatSet(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join('; ');
  return value ?? '';
}

function formatNumber(value) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(0);
}

function formatBytes(value) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n.toFixed(0)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export { TABLES as APP_INSIGHTS_CLASSIC_TABLES };
