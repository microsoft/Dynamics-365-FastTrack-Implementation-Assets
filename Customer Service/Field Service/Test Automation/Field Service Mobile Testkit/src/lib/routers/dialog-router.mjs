import { routerFailure, routerSuccess } from '../core/result.mjs';
import { AndroidDialogAdapter } from '../adapters/dialogs/android-dialog-adapter.mjs';
import { WebViewDialogAdapter } from '../adapters/dialogs/webview-dialog-adapter.mjs';
import { createDialogHandlerRegistry } from '../handlers/dialogs/registry.mjs';

export class DialogRouter {
  constructor({
    page,
    device,
    dialog,
    webviewAdapter,
    nativeAdapter,
    handlerRegistry,
    customerAdapters = [],
  }) {
    if (!page || !device || !dialog) {
      throw new Error('DialogRouter requires page, device, and dialog.');
    }
    this.page = page;
    this.device = device;
    this.dialog = dialog;
    this.webview = webviewAdapter || new WebViewDialogAdapter({ page, dialog });
    this.native = nativeAdapter || new AndroidDialogAdapter({ device });
    this.handlerRegistry = handlerRegistry || createDialogHandlerRegistry(customerAdapters);
  }

  bindPage(page, { dialog = this.dialog } = {}) {
    this.page = page;
    this.dialog = dialog;
    this.webview.bind({ page, dialog });
    return this;
  }

  async current() {
    const native = await this.native.read();
    if (native.present) {
      return {
        ...native,
        route: routeForAndroidDialog(native.kind, native),
        adapter: this.native,
      };
    }
    const webview = await this.webview.read();
    if (webview.present) return { ...webview, adapter: this.webview };
    return { present: false };
  }

  async route({ source = 'runtime' } = {}) {
    const info = await this.current();
    if (!info.present) {
      return routerFailure('dialog-unavailable', {
        source,
        evidence: { webview: false, native: false },
      });
    }
    const descriptor = {
      route: info.route,
      platform: info.platform,
      kind: info.kind,
      blocking: info.blocking,
      lifecycle: info.lifecycle || null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      adapter: info.adapter,
      info,
      route: info.route,
      router: this,
      page: this.page,
      device: this.device,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        route: info.route,
        source,
        evidence: { info: boundedDialogEvidence(info), resolution: resolved },
      });
    }
    return routerSuccess({
      route: info.route,
      family: 'field-service-mobile-dialog',
      source,
      platform: info.platform,
      kind: info.kind,
      evidence: {
        dialog: boundedDialogEvidence(info),
        registration: resolved.registration,
      },
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }
}

export function boundedDialogEvidence(info) {
  if (!info?.present) return { present: false };
  return {
    present: true,
    platform: info.platform,
    route: info.route,
    kind: info.kind,
    lifecycle: info.lifecycle || null,
    blocking: info.blocking !== false,
    dataId: info.dataId || null,
    title: bounded(info.title, 120),
    message: bounded(info.message, 500),
    buttons: (info.buttons || []).slice(0, 12).map((button) => ({
      label: bounded(button.label || button.text || button.aria || button.dataId, 80),
      dataId: button.dataId || button.resourceId || null,
    })),
    details: (info.details || []).slice(0, 20).map((detail) => ({
      dataId: detail.dataId || null,
      text: bounded(detail.text, 500),
    })),
  };
}

export function routeForAndroidDialog(kind, info = null) {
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
    'native-date-picker': 'dialog-native-date-picker',
    'native-time-picker': 'dialog-native-time-picker',
    'booking-status-picker': 'dialog-booking-status-picker',
    'native-permission': 'dialog-native-permission',
    'native-coachmark': 'dialog-native-coachmark',
    'native-dialog': 'dialog-native',
  })[kind] || 'dialog-native';
}

function bounded(value, maxLength) {
  const normalized = String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}
