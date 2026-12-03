import { actionFailure, actionSuccess } from '../../core/result.mjs';

const DESTRUCTIVE_ACTIONS = new Set(['discard', 'delete', 'ignore', 'reload', 'allow']);

export class DialogSurfaceHandler {
  constructor({ adapter, info, route }) {
    this.adapter = adapter;
    this.info = info;
    this.route = route;
  }

  read() {
    return this.adapter.read();
  }

  async capabilities() {
    const info = await this.read();
    const actions = availableActions(info);
    return actionSuccess({
      route: this.route,
      platform: info.platform,
      kind: info.kind,
      blocking: info.blocking !== false,
      actions,
      destructiveActions: actions.filter((action) => DESTRUCTIVE_ACTIONS.has(action)),
      safeClose: actions.some((action) => ['cancel', 'close', 'ok'].includes(action)),
    });
  }

  async act(action, options = {}) {
    if (!action) return actionFailure('dialog-action-required');
    return this.adapter.act(action, options);
  }

  close() {
    return this.adapter.close();
  }
}

export class ProgressDialogHandler extends DialogSurfaceHandler {
  async act() {
    return actionFailure('progress-dialog-is-not-actionable', {
      info: await this.read(),
    });
  }

  async close({ timeoutMs = 30_000, pollMs = 250 } = {}) {
    const before = await this.read();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const after = await this.read();
      if (!after.present) {
        return actionSuccess({ waited: true, before, after });
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    return actionFailure('progress-dialog-timeout', {
      before,
      after: await this.read(),
    });
  }
}

export class ScriptErrorDialogHandler extends DialogSurfaceHandler {
  async capabilities() {
    const capabilities = await super.capabilities();
    return {
      ...capabilities,
      detailsAvailable: Boolean(this.info.details?.length),
      safeClose: true,
    };
  }
}

export class NativeDialogHandler extends DialogSurfaceHandler {}

export function availableActions(info) {
  if (!info?.present || info.kind === 'progress') return [];
  const labels = (info.buttons || [])
    .map((button) => String(button.label || button.text || button.aria || button.dataId || '').trim())
    .filter(Boolean);
  const actions = new Set();
  for (const label of labels) {
    if (/^(?:ok|done|set)$/i.test(label)) actions.add('ok');
    if (/^(?:yes|confirm|continue)$/i.test(label)) actions.add('confirm');
    if (/^(?:cancel|no|keep editing|not now|back)$/i.test(label)) actions.add('cancel');
    if (/^close$/i.test(label)) actions.add('close');
    if (/^save$/i.test(label)) actions.add('save');
    if (/^discard(?: changes)?$/i.test(label)) actions.add('discard');
    if (/^delete$/i.test(label)) actions.add('delete');
    if (/^(?:ignore|save and continue)$/i.test(label)) actions.add('ignore');
    if (/^reload$/i.test(label)) actions.add('reload');
    if (/^(?:allow|while using the app|only this time)$/i.test(label)) actions.add('allow');
    if (/^(?:deny|don't allow)$/i.test(label)) actions.add('deny');
  }
  return [...actions];
}
