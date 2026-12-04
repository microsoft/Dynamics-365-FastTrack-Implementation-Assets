import { classifyLifecyclePrompt } from '../../core/fsm-lifecycle-prompts.mjs';
import { readMobileScriptErrorDialog } from '../../handlers/dialogs/mobile-script-error.mjs';

const SAFE_CLOSE = /^(?:cancel|close|no|keep editing|not now|ok)$/i;

export class WebViewDialogAdapter {
  constructor({ page, dialog }) {
    if (!page || !dialog) throw new Error('WebViewDialogAdapter requires page and dialog.');
    this.page = page;
    this.dialog = dialog;
    this.id = 'webview-dialogs';
  }

  bind({ page = this.page, dialog = this.dialog } = {}) {
    this.page = page;
    this.dialog = dialog;
    return this;
  }

  async read() {
    const info = await this.dialog.read();
    if (!info.present) return { present: false, platform: 'webview' };
    const lifecycle = classifyLifecyclePrompt({
      text: `${info.title || ''} ${info.message || ''}`,
      buttons: (info.buttons || []).map((button) => ({
        label: button.text || button.aria || button.dataId || '',
      })),
    });
    const detailed = info.kind === 'error'
      ? await readMobileScriptErrorDialog(this.page).catch(() => null)
      : null;
    return {
      ...info,
      ...(detailed?.present ? {
        details: detailed.details,
        form: detailed.form,
        page: detailed.page,
      } : {}),
      platform: 'webview',
      lifecycle: lifecycle?.type || null,
      route: routeForWebViewDialog(info, lifecycle),
    };
  }

  async act(action, { match = null } = {}) {
    const before = await this.read();
    if (!before.present) return { ok: false, reason: 'webview-dialog-not-present', before };
    if (before.kind === 'progress') {
      return { ok: false, reason: 'progress-dialog-is-not-actionable', before };
    }
    const requested = String(action || '').trim().toLowerCase();
    const pattern = match ? asPattern(match) : actionPattern(requested, before);
    if (!pattern) return { ok: false, reason: 'unsupported-dialog-action', action: requested, before };
    if (!before.buttons.some((button) => buttonMatches(button, pattern))) {
      return {
        ok: false,
        reason: 'dialog-action-unavailable',
        action: requested,
        available: before.buttons.map(buttonLabel),
        before,
      };
    }
    const result = await this.dialog.press(pattern);
    return {
      ...result,
      action: requested,
      before,
      after: await this.read(),
    };
  }

  async close() {
    const info = await this.read();
    if (!info.present) return { ok: true, skipped: 'no-webview-dialog' };
    if (info.kind === 'progress') {
      const closed = await this.dialog.waitForClose();
      return closed
        ? { ok: true, waited: true, before: info, after: await this.read() }
        : { ok: false, reason: 'progress-dialog-timeout', before: info };
    }
    const safe = info.buttons.find((button) => SAFE_CLOSE.test(buttonLabel(button)));
    if (!safe) {
      return {
        ok: false,
        reason: 'safe-close-action-unavailable',
        before: info,
        available: info.buttons.map(buttonLabel),
      };
    }
    return this.act('close', { match: new RegExp(`^${escapeRegExp(buttonLabel(safe))}$`, 'i') });
  }
}

export function routeForWebViewDialog(info, lifecycle = null) {
  if (lifecycle?.type) return `dialog-lifecycle-${lifecycle.type}`;
  const text = `${info?.title || ''} ${info?.message || ''}`;
  if (
    /record is unavailable/i.test(text) &&
    /requested record was not found/i.test(text)
  ) {
    return 'dialog-alert';
  }
  return ({
    error: 'dialog-script-error',
    'unsaved-changes': 'dialog-unsaved-changes',
    'duplicate-detection': 'dialog-duplicate-detection',
    'delete-confirm': 'dialog-delete-confirm',
    confirm: 'dialog-confirm',
    alert: 'dialog-alert',
    progress: 'dialog-progress',
    lookup: 'dialog-record-picker',
    custom: 'dialog-custom',
    dialog: 'dialog-unknown',
  })[info.kind] || 'dialog-unknown';
}

function actionPattern(action, info) {
  if (action === 'close') {
    const lifecycleAction = info.lifecycle === 'configuration-reload' ? /^reload$/i : null;
    return lifecycleAction || SAFE_CLOSE;
  }
  return ({
    ok: /^(?:ok|close)$/i,
    confirm: /^(?:ok|yes|confirm|continue)$/i,
    cancel: /^(?:cancel|no|keep editing|not now)$/i,
    save: /^save$/i,
    discard: /^discard(?: changes)?$/i,
    delete: /^delete$/i,
    ignore: /^(?:ignore|save and continue)$/i,
    reload: /^reload$/i,
  })[action] || null;
}

function buttonMatches(button, pattern) {
  return [button.text, button.aria, button.dataId]
    .filter(Boolean)
    .some((value) => {
      pattern.lastIndex = 0;
      return pattern.test(String(value).trim());
    });
}

function buttonLabel(button) {
  return String(button.text || button.aria || button.dataId || '').trim();
}

function asPattern(match) {
  return match instanceof RegExp ? match : new RegExp(escapeRegExp(String(match)), 'i');
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
