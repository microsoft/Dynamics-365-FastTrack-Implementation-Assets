const SAFE_CLOSE_LABEL = /^(?:cancel|close|no|deny|keep editing|not now|back)$/i;
const BACK_CANCEL_KINDS = new Set([
  'confirm',
  'alert',
  'native-date-picker',
  'native-time-picker',
  'native-coachmark',
]);

export class AndroidDialogAdapter {
  constructor({ device }) {
    if (!device) throw new Error('AndroidDialogAdapter requires a device.');
    this.device = device;
    this.id = 'android-native-dialogs';
  }

  async read() {
    const nodes = parseUiAutomatorNodes(this._dumpUiHierarchy());
    return classifyAndroidDialog(nodes);
  }

  async act(action, { match = null } = {}) {
    const before = await this.read();
    if (!before.present) return { ok: false, reason: 'native-dialog-not-present', before };
    const requested = normalizeAction(action);
    if (
      requested === 'cancel' &&
      !match &&
      !before.buttons.some((button) => actionPattern('cancel').test(button.label)) &&
      BACK_CANCEL_KINDS.has(before.kind)
    ) {
      this.device.shell('input keyevent KEYCODE_BACK');
      await delay(500);
      const after = await this.read({ fresh: true });
      return {
        ok: dialogTransitioned(before, after),
        reason: dialogTransitioned(before, after) ? null : 'dialog-action-did-not-transition',
        action: requested,
        pressed: 'KEYCODE_BACK',
        before,
        after,
      };
    }
    const pattern = match ? asPattern(match) : actionPattern(requested);
    if (!pattern) return { ok: false, reason: 'unsupported-dialog-action', action: requested, before };
    const button = findActionButton(before.buttons, requested, pattern, Boolean(match));
    if (!button?.bounds) {
      return {
        ok: false,
        reason: 'dialog-action-unavailable',
        action: requested,
        available: before.buttons.map((candidate) => candidate.label),
        before,
      };
    }
    this.device.shell(`input tap ${button.bounds.cx} ${button.bounds.cy}`);
    await delay(500);
    let after = await this.read({ fresh: true });
    let transitioned = dialogTransitioned(before, after);
    let fallback = null;
    if (!transitioned && button.focused) {
      this.device.shell('input keyevent KEYCODE_ENTER');
      await delay(500);
      after = await this.read({ fresh: true });
      transitioned = dialogTransitioned(before, after);
      fallback = 'KEYCODE_ENTER';
    }
    return {
      ok: transitioned,
      ...(transitioned ? {} : { reason: 'dialog-action-did-not-transition' }),
      action: requested,
      pressed: button.label,
      fallback,
      before,
      after,
    };
  }

  async close() {
    const info = await this.read();
    if (!info.present) return { ok: true, skipped: 'no-native-dialog' };
    const safe = info.buttons.find((button) => SAFE_CLOSE_LABEL.test(button.label));
    if (safe) {
      return this.act('cancel', { match: new RegExp(`^${escapeRegExp(safe.label)}$`, 'i') });
    }
    if (BACK_CANCEL_KINDS.has(info.kind)) return this.act('cancel');
    return {
      ok: false,
      reason: 'safe-close-action-unavailable',
      before: info,
      available: info.buttons.map((button) => button.label),
    };
  }

  _dumpUiHierarchy() {
    let output = this.device.shell('uiautomator dump /dev/tty 2>/dev/null');
    if (output.includes('<hierarchy')) return output.slice(output.indexOf('<hierarchy'));
    this.device.shell('uiautomator dump /sdcard/fsm-dialog.xml');
    output = this.device.shell('cat /sdcard/fsm-dialog.xml');
    const start = output.indexOf('<hierarchy');
    if (start < 0) throw new Error('Android UI hierarchy was not available.');
    return output.slice(start);
  }
}

export function classifyAndroidDialog(nodes) {
  const allVisible = nodes.filter((node) => node.visible && node.bounds);
  const explicitModalRoots = allVisible
    .filter((node) => /^modalDialogView_/i.test(node.resourceId))
    .sort((left, right) => right.depth - left.depth || right.index - left.index);
  const alertClassRoots = allVisible
    .filter((node) => /AlertDialog$/.test(node.className))
    .sort((left, right) => right.depth - left.depth || right.index - left.index);
  const progressRoots = allVisible
    .filter((node) => /appProgressIndicatorView_popupContainer/i.test(node.resourceId))
    .sort((left, right) => right.depth - left.depth || right.index - left.index);
  const explicitModalRoot = explicitModalRoots[0] || null;
  const alertClassRoot = alertClassRoots[0] || null;
  const progressRoot = progressRoots[0] || null;
  const root = explicitModalRoot || progressRoot || alertClassRoot || null;
  const visible = root
    ? allVisible.filter((node) => node.index === root.index || isDescendantOf(node, root.index, nodes))
    : allVisible;
  const text = visible
    .map((node) => node.text || node.contentDescription)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const ids = visible.map((node) => node.resourceId).filter(Boolean).join(' ');
  const classes = visible.map((node) => node.className).filter(Boolean).join(' ');
  const buttons = visible
    .filter((node) => /Button$/.test(node.className) || node.clickable)
    .map((node) => ({
      label: bounded(node.text || node.contentDescription || resourceName(node.resourceId), 80),
      resourceId: node.resourceId || null,
      bounds: node.bounds,
      focused: node.focused,
    }))
    .filter((button) => button.label);
  const progressNode = visible.find((node) =>
    /appProgressIndicator|progressIndicator/i.test(node.resourceId)
  );
  const hasSystemPicker = /DatePicker|TimePicker|datePicker|timePicker/i.test(`${classes} ${ids}`);
  const hasPermissionSurface =
    visible.some((node) => /permissioncontroller/i.test(node.packageName)) ||
    /permission_allow|permission_deny|permission_message/i.test(ids);
  const hasActionableDialogControls =
    /confirmButton|cancelButton|errorOkButton|dialogErrorViewlink/i.test(ids);
  const hasCoachmark = /press and hold the back button to go home/i.test(text);
  const labels = buttons.map((button) => button.label);
  const actionLabels = labels.filter((label) => !/^(?:browser webview|webview)$/i.test(label));
  const hasLoadingSurface =
    /\bloading\b/i.test(text) &&
    actionLabels.length > 0 &&
    actionLabels.every((label) => /^cancel$/i.test(label));
  const hasGenericDialogAction =
    buttons.length <= 4 &&
    labels.some((label) =>
      /^(?:ok|cancel|yes|no|confirm|continue|close|delete|discard(?: changes)?|save|allow|deny|not now)$/i.test(label)
    );
  const hasKnownDialogText =
    /edit booking status|record is unavailable|requested record was not found|duplicate|script error|error code|download log file|\bdelete\b|\bcontinue\?/i.test(text) ||
    hasUnsavedChangesText(text);
  const hasDialogWindow =
    Boolean(explicitModalRoot) ||
    Boolean(progressRoot) ||
    hasSystemPicker ||
    hasPermissionSurface ||
    hasActionableDialogControls ||
    hasCoachmark ||
    (Boolean(alertClassRoot) && hasGenericDialogAction && hasKnownDialogText);
  if (!hasDialogWindow) return { present: false, platform: 'android', nodes: visible.length };

  const hasLabel = (pattern) => labels.some((label) => pattern.test(label));
  let kind = 'native-dialog';
  if (/datePicker|DatePicker/i.test(`${ids} ${classes}`)) kind = 'native-date-picker';
  else if (/timePicker|TimePicker|input_hour|input_minute/i.test(`${ids} ${classes}`)) kind = 'native-time-picker';
  else if (/edit booking status/i.test(text)) kind = 'booking-status-picker';
  else if (hasPermissionSurface) kind = 'native-permission';
  else if (hasCoachmark) kind = 'native-coachmark';
  else if (progressNode || hasLoadingSurface) kind = 'progress';
  else if (hasUnsavedChangesText(text) || hasLabel(/^discard(?: changes)?$/i)) kind = 'unsaved-changes';
  else if (/duplicate/i.test(text)) kind = 'duplicate-detection';
  else if (/\bdelete\b/i.test(text) && hasLabel(/^delete$/i)) kind = 'delete-confirm';
  else if (
    /errorDialog|dialogErrorViewlink|errorOkButton/i.test(ids) ||
    /(?:^|\s)error(?:\s|$)|script error|error code|download log file/i.test(text)
  ) kind = 'error';
  else if (
    hasLabel(/^(?:yes|confirm|continue)$/i) &&
    hasLabel(/^(?:no|cancel)$/i)
  ) kind = 'confirm';
  else if (
    hasLabel(/^(?:ok|close)$/i) &&
    !hasLabel(/^(?:yes|no|cancel|delete|discard|save)$/i)
  ) kind = 'alert';

  return {
    present: true,
    platform: 'android',
    kind,
    blocking: true,
    title: bounded(visible.find((node) => /title/i.test(node.resourceId))?.text, 120),
    message: bounded(progressNode?.text || text, 500),
    buttons: kind === 'progress' ? [] : buttons,
  };
}

function hasUnsavedChangesText(text) {
  const lower = text.toLowerCase();
  return lower.includes('unsaved') || ['discard', 'save'].some((action) => {
    const start = lower.indexOf(action);
    return start >= 0 && lower.indexOf('changes', start + action.length) >= 0;
  });
}

export function parseUiAutomatorNodes(xml) {
  const nodes = [];
  const stack = [];
  for (const match of String(xml || '').matchAll(/<\/node>|<node\b([^>]*?)(\/?)>/g)) {
    if (match[0] === '</node>') {
      stack.pop();
      continue;
    }
    const attributes = {};
    for (const attribute of String(match[1] || '').matchAll(/(?:^|\s)([\w:-]+)="([^"]*)"/g)) {
      attributes[attribute[1]] = decodeXml(attribute[2]);
    }
    const node = {
      index: nodes.length,
      parentIndex: stack.at(-1) ?? null,
      depth: stack.length,
      text: attributes.text || '',
      contentDescription: attributes['content-desc'] || '',
      resourceId: attributes['resource-id'] || '',
      className: attributes.class || '',
      packageName: attributes.package || '',
      clickable: attributes.clickable === 'true',
      focused: attributes.focused === 'true',
      visible: attributes['visible-to-user'] !== 'false',
      bounds: parseBounds(attributes.bounds),
    };
    nodes.push(node);
    if (match[2] !== '/') stack.push(node.index);
  }
  return nodes;
}

function findActionButton(buttons, action, pattern, hasExplicitMatch) {
  if (!hasExplicitMatch) {
    const preferred = ({
      ok: /^ok$/i,
      close: /^close$/i,
    })[action];
    const exact = preferred && buttons.find((candidate) => preferred.test(candidate.label));
    if (exact) return exact;
  }
  return buttons.find((candidate) => pattern.test(candidate.label));
}

function actionPattern(action) {
  return ({
    ok: /^(?:ok|done|set|close)$/i,
    confirm: /^(?:ok|yes|confirm|continue)$/i,
    cancel: /^(?:cancel|no|deny|keep editing|not now|back)$/i,
    close: /^(?:close|ok)$/i,
    allow: /^(?:allow|while using the app|only this time)$/i,
    deny: /^(?:deny|don't allow)$/i,
    save: /^save$/i,
    discard: /^discard(?: changes)?$/i,
    delete: /^delete$/i,
  })[action] || null;
}

function normalizeAction(action) {
  return String(action || '').trim().toLowerCase();
}

function asPattern(match) {
  return match instanceof RegExp ? match : new RegExp(escapeRegExp(String(match)), 'i');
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

function resourceName(value) {
  return String(value || '').split('/').at(-1)?.replaceAll('_', ' ') || '';
}

function bounded(value, length) {
  const normalized = String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized ? normalized.slice(0, length) : null;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDescendantOf(node, ancestorIndex, nodes) {
  let parentIndex = node.parentIndex;
  while (parentIndex != null) {
    if (parentIndex === ancestorIndex) return true;
    parentIndex = nodes[parentIndex]?.parentIndex ?? null;
  }
  return false;
}

function dialogTransitioned(before, after) {
  if (!after?.present) return true;
  return dialogFingerprint(before) !== dialogFingerprint(after);
}

function dialogFingerprint(info) {
  return JSON.stringify({
    kind: info?.kind || null,
    title: info?.title || null,
    message: info?.message || null,
    buttons: (info?.buttons || []).map((button) => button.label),
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
