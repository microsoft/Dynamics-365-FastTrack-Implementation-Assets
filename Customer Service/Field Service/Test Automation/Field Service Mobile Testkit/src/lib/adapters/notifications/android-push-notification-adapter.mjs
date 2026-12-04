const DEFAULT_TIMEOUT_MS = 2 * 60_000;
const DEFAULT_POLL_MS = 1_000;
const MAX_TEXT_LENGTH = 500;

export class AndroidPushNotificationAdapter {
  constructor({ device, pkg = device?.pkg }) {
    if (!device) throw new Error('AndroidPushNotificationAdapter requires a device.');
    if (!pkg) throw new Error('AndroidPushNotificationAdapter requires an app package.');
    this.device = device;
    this.pkg = pkg;
    this.id = 'android-push-notifications';
  }

  async inventory({ includeService = false, includeGroupSummaries = false } = {}) {
    const output = this.device.shell('dumpsys notification --noredact');
    return parseNotificationRecords(output, { packageName: this.pkg })
      .filter((notification) =>
        (includeService || !notification.service) &&
        (includeGroupSummaries || !notification.groupSummary)
      )
      .sort((left, right) => (right.postedAtMs || 0) - (left.postedAtMs || 0));
  }

  async waitFor(match, {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    pollMs = DEFAULT_POLL_MS,
    includeExisting = true,
    afterMs = null,
    exclude = [],
  } = {}) {
    if (!(timeoutMs > 0)) throw new Error('Notification timeoutMs must be greater than zero.');
    if (!(pollMs > 0)) throw new Error('Notification pollMs must be greater than zero.');
    const baseline = includeExisting
      ? new Set()
      : new Set((await this.inventory()).map(notificationInstanceKey));
    const excluded = new Set(exclude.map((notification) =>
      typeof notification === 'string' ? notification : notificationInstanceKey(notification)
    ));
    const deadline = Date.now() + timeoutMs;
    let observed = [];
    do {
      observed = await this.inventory();
      const found = observed.find((notification) =>
        !baseline.has(notificationInstanceKey(notification)) &&
        !excluded.has(notificationInstanceKey(notification)) &&
        (afterMs == null || (notification.postedAtMs != null && notification.postedAtMs >= afterMs)) &&
        notificationMatches(notification, match)
      );
      if (found) return found;
      if (Date.now() >= deadline) break;
      await delay(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    } while (Date.now() <= deadline);

    const error = new Error(
      `Timed out after ${timeoutMs}ms waiting for an FSM push notification ` +
      `(observed ${observed.length} non-service notification(s)).`
    );
    error.code = 'NOTIFICATION_WAIT_TIMEOUT';
    error.observed = observed.map(notificationEvidence);
    throw error;
  }

  async waitForPayload(match, {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    pollMs = DEFAULT_POLL_MS,
    afterMs = null,
  } = {}) {
    const deadline = Date.now() + timeoutMs;
    let observed = [];
    do {
      observed = parsePushPayloadLog(
        this.device.shell("logcat -d -v epoch | grep -i 'ms-apps-fs://' || true"),
      ).filter((payload) => afterMs == null || payload.observedAtMs >= afterMs);
      const found = observed.find((payload) => payloadMatches(payload, match));
      if (found) return found;
      if (Date.now() >= deadline) break;
      await delay(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    } while (Date.now() <= deadline);

    const error = new Error(`Timed out after ${timeoutMs}ms waiting for an FSM push payload.`);
    error.code = 'NOTIFICATION_PAYLOAD_WAIT_TIMEOUT';
    error.observed = observed;
    throw error;
  }

  async open(notification, {
    timeoutMs = 15_000,
    tapOnly = false,
    preTapDwellMs = 0,
    settleMs = 3_000,
  } = {}) {
    if (!notification?.key) throw new Error('A notification returned by inventory() or waitFor() is required.');
    if (preTapDwellMs < 0) throw new Error('Notification preTapDwellMs cannot be negative.');
    if (notification.package !== this.pkg) {
      throw new Error(`Notification package ${notification.package} does not match ${this.pkg}.`);
    }
    if (notification.service) {
      throw new Error('Foreground-service notifications cannot be opened as push notifications.');
    }

    // Animated media controls can prevent UIAutomator from ever reaching idle.
    this.device.shell('input keyevent KEYCODE_MEDIA_PAUSE');
    this.device.shell('cmd statusbar expand-notifications');
    try {
      await delay(750);
      const deadline = Date.now() + timeoutMs;
      let lastHierarchyError = null;
      let lastShadeEvidence = null;
      let shadeRefreshes = 0;
      const expandedGroups = new Set();
      do {
        let nodes;
        try {
          nodes = parseUiAutomatorNodes(this._dumpUiHierarchy());
          lastHierarchyError = null;
        } catch (error) {
          lastHierarchyError = String(error?.message || error);
          await delay(500);
          continue;
        }
        const target = findNotificationNode(nodes, notification, { requireRow: true });
        if (target) {
          const bounds = parseBounds(target.bounds);
          if (!bounds) throw new Error('Matching notification node has no tappable bounds.');
          if (preTapDwellMs > 0) await delay(preTapDwellMs);
          this.device.shell(`input tap ${bounds.cx} ${bounds.cy}`);
          if (tapOnly) {
            return {
              ok: true,
              adapter: this.id,
              notification: notificationEvidence(notification),
              tapped: {
                text: boundedText(target.text || target.contentDescription),
                bounds,
              },
              presentation: 'shade',
              foreground: null,
              tapOnly: true,
              preTapDwellMs,
            };
          }
          if (typeof this.device.readInteractiveState === 'function') {
            await delay(settleMs);
            const foregroundDeadline = Math.min(deadline, Date.now() + 5_000);
            let state;
            do {
              await delay(250);
              state = this.device.readInteractiveState();
              if (state.focus?.includes(this.pkg)) {
                return {
                  ok: true,
                  adapter: this.id,
                  notification: notificationEvidence(notification),
                  tapped: {
                    text: boundedText(target.text || target.contentDescription),
                    bounds,
                  },
                  presentation: 'shade',
                  foreground: state,
                  preTapDwellMs,
                };
              }
              if (
                state.focus &&
                !/NotificationShade|systemui|launcher|HomeScreen/i.test(state.focus)
              ) {
                throw new Error(
                  `Notification tap foregrounded an unexpected app instead of ${this.pkg}: ${state.focus}`
                );
              }
            } while (Date.now() < foregroundDeadline);
            continue;
          }
          return {
            ok: true,
            adapter: this.id,
            notification: notificationEvidence(notification),
            tapped: {
              text: boundedText(target.text || target.contentDescription),
              bounds,
            },
            presentation: 'shade',
            preTapDwellMs,
          };
        }
        const expandableGroup = findExpandableNotificationGroup(
          nodes,
          notification,
          expandedGroups,
        );
        if (expandableGroup) {
          const bounds = parseBounds(expandableGroup.control.bounds);
          if (bounds) {
            expandedGroups.add(expandableGroup.fingerprint);
            await delay(250);
            this.device.shell(`input tap ${bounds.cx} ${bounds.cy}`);
            await delay(500);
            continue;
          }
        }
        lastShadeEvidence = summarizeShade(nodes);
        if (lastShadeEvidence.length === 0 && shadeRefreshes < 2) {
          shadeRefreshes += 1;
          this.device.shell('cmd statusbar collapse');
          await delay(250);
          this.device.shell('cmd statusbar expand-notifications');
          await delay(750);
          continue;
        }
        await delay(250);
      } while (Date.now() < deadline);
      throw new Error(
        `FSM notification ${notification.key} was present in notification state but not visible in the shade.` +
        (lastHierarchyError ? ` Last UI hierarchy error: ${lastHierarchyError}` : '') +
        (lastShadeEvidence ? ` Visible shade rows: ${JSON.stringify(lastShadeEvidence)}` : '')
      );
    } catch (error) {
      this.device.shell('cmd statusbar collapse');
      throw error;
    }
  }

  _dumpUiHierarchy() {
    let output = '';
    try {
      output = this.device.shell('uiautomator dump /dev/tty 2>/dev/null');
    } catch {
      // Retry through a file because UIAutomator can transiently fail while the
      // notification shade is still settling.
    }
    if (output.includes('<hierarchy')) return output.slice(output.indexOf('<hierarchy'));
    this.device.shell('rm -f /sdcard/fsm-notifications.xml');
    this.device.shell('uiautomator dump /sdcard/fsm-notifications.xml');
    output = this.device.shell('cat /sdcard/fsm-notifications.xml');
    const start = output.indexOf('<hierarchy');
    if (start < 0) throw new Error('Android notification shade hierarchy was not available.');
    return output.slice(start);
  }
}

export function parseNotificationRecords(output, { packageName } = {}) {
  const text = String(output || '');
  const starts = [...text.matchAll(/^\s*NotificationRecord\(/gm)].map((match) => match.index);
  return starts.map((start, index) => parseNotificationRecord(
    text.slice(start, starts[index + 1] ?? text.length)
  )).filter((notification) =>
    notification && (!packageName || notification.package === packageName)
  );
}

export function notificationMatches(notification, match) {
  if (typeof match === 'function') return Boolean(match(notification));
  const searchable = notificationSearchText(notification);
  if (match instanceof RegExp) {
    match.lastIndex = 0;
    return match.test(searchable);
  }
  if (typeof match === 'string') return searchable.toLowerCase().includes(match.toLowerCase());
  if (!match || typeof match !== 'object') return true;
  return Object.entries(match).every(([field, expected]) => {
    if (expected == null) return true;
    const actual = field === 'text' ? searchable : String(notification[field] ?? '');
    if (expected instanceof RegExp) {
      expected.lastIndex = 0;
      return expected.test(actual);
    }
    if (Array.isArray(expected)) {
      return expected.some((candidate) => actual.toLowerCase().includes(String(candidate).toLowerCase()));
    }
    return actual.toLowerCase().includes(String(expected).toLowerCase());
  });
}

export function notificationEvidence(notification) {
  return {
    instanceKey: notificationInstanceKey(notification),
    key: notification.key,
    package: notification.package,
    userId: notification.userId,
    id: notification.id,
    tag: notification.tag,
    channel: notification.channel,
    importance: notification.importance,
    postedAtMs: notification.postedAtMs,
    title: notification.title,
    text: notification.text,
    bigText: notification.bigText,
    subText: notification.subText,
    service: notification.service,
    groupSummary: notification.groupSummary,
    ongoing: notification.ongoing,
    clearable: notification.clearable,
    hasContentIntent: notification.hasContentIntent,
  };
}

export function parsePushPayloadLog(output) {
  const payloads = [];
  for (const line of String(output || '').split(/\r?\n/)) {
    const uriStart = line.indexOf('ms-apps-fs://');
    if (uriStart < 0) continue;
    const epochSeconds = Number(line.match(/^\s*(\d+(?:\.\d+)?)/)?.[1]);
    const normalized = line.slice(uriStart)
      .replaceAll('\\u0026', '&')
      .replaceAll('&amp;', '&');
    const uri = normalized.match(/^ms-apps-fs:\/\/[^\s"',}]+/)?.[0] || null;
    if (!uri) continue;
    const bookingId = normalizeGuid(uri.match(/[?&]id=([0-9a-f-]{36})/i)?.[1]);
    payloads.push({
      observedAtMs: Number.isFinite(epochSeconds) ? Math.round(epochSeconds * 1000) : null,
      uri,
      bookingId,
    });
  }
  return payloads.sort((left, right) => (right.observedAtMs || 0) - (left.observedAtMs || 0));
}

function parseNotificationRecord(record) {
  const header = record.match(/^\s*NotificationRecord\((.+)$/m)?.[1] || '';
  const packageName = header.match(/\bpkg=([^\s]+)/)?.[1];
  if (!packageName) return null;
  const flags = readHeaderValue(header, 'flags') || readLineValue(record, 'flags') || '';
  const originalFlags = readLineValue(record, 'originalFlags') || '';
  const combinedFlags = `${flags}|${originalFlags}`;
  const postedAtMs = readPostedAtMs(record);
  return {
    key: readLineValue(record, 'key') || header.match(/\bkey=([^:]+):\s+Notification\(/)?.[1] || null,
    package: packageName,
    userId: Number(header.match(/\buser=UserHandle\{(\d+)\}/)?.[1]) || 0,
    id: Number(header.match(/\bid=(-?\d+)/)?.[1]) || 0,
    tag: normalizeNullable(header.match(/\btag=([^\s]+)/)?.[1]),
    channel: header.match(/Notification\(channel=([^\s,)]+)/)?.[1] || null,
    importance: Number(header.match(/\bimportance=(-?\d+)/)?.[1]) || null,
    postedAtMs,
    title: readStringExtra(record, 'android.title'),
    text: readStringExtra(record, 'android.text'),
    bigText: readStringExtra(record, 'android.bigText'),
    subText: readStringExtra(record, 'android.subText'),
    service: /\bFOREGROUND_SERVICE\b/.test(combinedFlags),
    groupSummary: /\bGROUP_SUMMARY\b|\bAUTOGROUP_SUMMARY\b/.test(combinedFlags),
    ongoing: /\bONGOING_EVENT\b|\bNO_CLEAR\b/.test(combinedFlags),
    clearable: !/\bNO_CLEAR\b/.test(combinedFlags),
    hasContentIntent: /^\s*contentIntent=PendingIntent\{/m.test(record),
  };
}

function readPostedAtMs(record) {
  const when = record.match(/^\s*when=(\d+)(?:\/(\d+))?/m);
  for (const value of when?.slice(1) || []) {
    const timestamp = Number(value);
    if (timestamp > 0) return timestamp;
  }
  for (const name of ['postTime', 'creationTime', 'updateTime']) {
    const value = readLineValue(record, name);
    if (!value) continue;
    const numeric = Number(value);
    if (numeric > 0) return numeric;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function notificationInstanceKey(notification) {
  return `${notification?.key || ''}@${notification?.postedAtMs || 0}`;
}

function readHeaderValue(header, name) {
  return header.match(new RegExp(`\\b${escapeRegExp(name)}=([^\\s)]+)`))?.[1] || null;
}

function readLineValue(record, name) {
  return record.match(new RegExp(`^\\s*${escapeRegExp(name)}=(.+)$`, 'm'))?.[1]?.trim() || null;
}

function readStringExtra(record, name) {
  const value = record.match(new RegExp(
    `^\\s*${escapeRegExp(name)}=String \\((.*)\\)\\s*$`,
    'm'
  ))?.[1];
  return boundedText(value);
}

function notificationSearchText(notification) {
  return [
    notification.title,
    notification.text,
    notification.bigText,
    notification.subText,
    notification.channel,
    notification.tag,
  ].filter(Boolean).join('\n');
}

function payloadMatches(payload, match) {
  if (typeof match === 'function') return Boolean(match(payload));
  if (typeof match === 'string') {
    const expected = normalizeGuid(match);
    return payload.bookingId === expected || payload.uri.toLowerCase().includes(match.toLowerCase());
  }
  if (!match || typeof match !== 'object') return true;
  const expectedId = normalizeGuid(
    match.id || match.bookingId || match.bookableresourcebookingid,
  );
  return !expectedId || payload.bookingId === expectedId;
}

function findNotificationNode(nodes, notification, { requireRow = false } = {}) {
  const candidates = [
    notification.bigText,
    notification.text,
    notification.title,
  ].map((value) => normalizeMatchText(value)).filter((value) => value.length >= 3);
  for (const candidate of candidates) {
    const exactMatches = nodes.filter((node) =>
      normalizeMatchText(node.text) === candidate ||
      normalizeMatchText(node.contentDescription) === candidate
    );
    for (const exact of exactMatches) {
      const target = notificationTapNode(nodes, exact, { requireRow });
      if (target && notificationRowMatches(nodes, target, notification)) return target;
    }
    const partialMatches = nodes.filter((node) => {
      const text = normalizeMatchText(`${node.text} ${node.contentDescription}`);
      if (text.length < Math.min(12, Math.ceil(candidate.length * 0.6))) return false;
      return text.includes(candidate) || candidate.includes(text);
    });
    for (const partial of partialMatches) {
      const target = notificationTapNode(nodes, partial, { requireRow });
      if (target && notificationRowMatches(nodes, target, notification)) return target;
    }
  }
  return null;
}

function notificationRowMatches(nodes, row, notification) {
  const bounds = parseBounds(row.bounds);
  if (!bounds) return false;
  const rowText = notificationRowText(nodes, bounds);
  const expected = [notification.title, notification.bigText || notification.text]
    .map(normalizeMatchText)
    .filter((value, index, values) => value.length >= 3 && values.indexOf(value) === index);
  return expected.length > 0 && expected.every((value) => rowText.includes(value));
}

function findExpandableNotificationGroup(nodes, notification, expandedGroups) {
  const title = normalizeMatchText(notification.title);
  const controls = nodes.filter((node) =>
    /(?:^|[:/])(?:expand_button|expandButton|group_expansion_button)$/i.test(node.resourceId) ||
    /\bexpand\b/i.test(`${node.text} ${node.contentDescription}`)
  );
  for (const control of controls) {
    const controlBounds = parseBounds(control.bounds);
    if (!controlBounds) continue;
    const rows = nodes
      .filter((node) => /(?:^|[:/])expandableNotificationRow$/.test(node.resourceId))
      .map((node) => ({ node, bounds: parseBounds(node.bounds) }))
      .filter(({ bounds }) =>
        bounds &&
        bounds.x1 <= controlBounds.cx &&
        bounds.x2 >= controlBounds.cx &&
        bounds.y1 <= controlBounds.cy &&
        bounds.y2 >= controlBounds.cy
      )
      .sort((left, right) =>
        ((left.bounds.x2 - left.bounds.x1) * (left.bounds.y2 - left.bounds.y1)) -
        ((right.bounds.x2 - right.bounds.x1) * (right.bounds.y2 - right.bounds.y1))
      );
    const row = rows[0];
    if (!row) continue;
    const rowText = notificationRowText(nodes, row.bounds);
    const looksLikeTargetGroup =
      (title.length >= 3 && rowText.includes(title)) ||
      (
        rowText.includes('field service mobile') &&
        /\b\d+\s+notifications?\b/.test(rowText)
      );
    if (!looksLikeTargetGroup) continue;
    const fingerprint = `${row.node.bounds}|${control.bounds}|${rowText}`;
    if (expandedGroups.has(fingerprint)) continue;
    return {
      control,
      row: row.node,
      rowText,
      fingerprint,
    };
  }
  return null;
}

function summarizeShade(nodes) {
  return nodes
    .filter((node) => /(?:^|[:/])expandableNotificationRow$/.test(node.resourceId))
    .map((row) => {
      const bounds = parseBounds(row.bounds);
      return bounds
        ? {
            bounds: row.bounds,
            text: boundedText(notificationRowText(nodes, bounds)),
          }
        : null;
    })
    .filter(Boolean)
    .slice(0, 12);
}

function notificationRowText(nodes, bounds) {
  return normalizeMatchText(nodes
    .filter((node) => {
      const nodeBounds = parseBounds(node.bounds);
      return nodeBounds &&
        nodeBounds.cx >= bounds.x1 &&
        nodeBounds.cx <= bounds.x2 &&
        nodeBounds.cy >= bounds.y1 &&
        nodeBounds.cy <= bounds.y2;
    })
    .map((node) => `${node.text} ${node.contentDescription}`)
    .join(' '));
}

function notificationTapNode(nodes, contentNode, { requireRow = false } = {}) {
  const contentBounds = parseBounds(contentNode.bounds);
  if (!contentBounds) return requireRow ? null : contentNode;
  const rows = nodes
    .filter((node) => /(?:^|[:/])expandableNotificationRow$/.test(node.resourceId))
    .map((node) => ({ node, bounds: parseBounds(node.bounds) }))
    .filter(({ bounds }) =>
      bounds &&
      bounds.x1 <= contentBounds.cx &&
      bounds.x2 >= contentBounds.cx &&
      bounds.y1 <= contentBounds.cy &&
      bounds.y2 >= contentBounds.cy
    )
    .sort((left, right) =>
      ((left.bounds.x2 - left.bounds.x1) * (left.bounds.y2 - left.bounds.y1)) -
      ((right.bounds.x2 - right.bounds.x1) * (right.bounds.y2 - right.bounds.y1))
    );
  if (!rows.length) return requireRow ? null : contentNode;
  return {
    ...rows[0].node,
    text: contentNode.text,
    contentDescription: contentNode.contentDescription,
  };
}

function parseUiAutomatorNodes(xml) {
  return [...String(xml || '').matchAll(/<node\b([^>]*)\/?>/g)].map((match) => {
    const attributes = {};
    for (const attribute of match[1].matchAll(/([\w:-]+)="([^"]*)"/g)) {
      attributes[attribute[1]] = decodeXml(attribute[2]);
    }
    return {
      text: attributes.text || '',
      contentDescription: attributes['content-desc'] || '',
      bounds: attributes.bounds || '',
      clickable: attributes.clickable === 'true',
      resourceId: attributes['resource-id'] || '',
    };
  });
}

function parseBounds(value) {
  const match = String(value || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  const [x1, y1, x2, y2] = match.slice(1).map(Number);
  if (x2 <= x1 || y2 <= y1) return null;
  return {
    x1,
    y1,
    x2,
    y2,
    cx: Math.round((x1 + x2) / 2),
    cy: Math.round((y1 + y2) / 2),
  };
}

function decodeXml(value) {
  return String(value)
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function boundedText(value) {
  if (value == null) return null;
  const normalized = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return normalized ? normalized.slice(0, MAX_TEXT_LENGTH) : null;
}

function normalizeNullable(value) {
  return !value || value === 'null' ? null : value;
}

function normalizeMatchText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeGuid(value) {
  return String(value || '').replace(/[{}]/g, '').trim().toLowerCase() || null;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
