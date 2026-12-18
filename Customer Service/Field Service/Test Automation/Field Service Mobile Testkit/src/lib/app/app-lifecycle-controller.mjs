import { actionFailure, actionSuccess } from '../core/result.mjs';

export class AppLifecycleController {
  constructor({ device, reacquire = null }) {
    if (!device) throw new Error('AppLifecycleController requires a device.');
    this.device = device;
    this.reacquire = reacquire;
  }

  bindReacquire(reacquire) {
    if (reacquire != null && typeof reacquire !== 'function') {
      throw new Error('AppLifecycleController reacquire callback must be a function.');
    }
    this.reacquire = reacquire;
    return this;
  }

  async terminate() {
    await this.device.terminateApp();
    return actionSuccess({ state: 'terminated' });
  }

  async background() {
    await this.device.backgroundApp();
    await delay(500);
    const deviceState = this.device.readInteractiveState?.() || null;
    if (deviceState?.focus?.includes(this.device.pkg)) {
      return actionFailure('app-remained-foreground', { deviceState });
    }
    return actionSuccess({
      state: 'backgrounded',
      deviceState,
    });
  }

  async reconfigure({ timeoutMs = 60_000 } = {}) {
    if (typeof this.device.reconfigureApp !== 'function') {
      return actionFailure('reconfigure-unsupported', { reason: 'Device adapter has no reconfigureApp().' });
    }
    const outcome = await this.device.reconfigureApp({ timeoutMs });
    if (!outcome.ok) return actionFailure(outcome.reason || 'reconfigure-failed', outcome);
    let remoteDebugRecovery = null;
    if (this.device.hasWebViewSocket?.() === false) {
      remoteDebugRecovery = await this.configureSettings({ remoteDebugging: true });
    }
    return actionSuccess({ state: 'reconfigured', ...outcome, remoteDebugRecovery });
  }

  /** Apply FSM app-list settings: { remoteDebugging, optimizeImages, showNonProduction } (booleans; omit to leave unchanged). */
  async configureSettings(settings = {}) {
    if (typeof this.device.configureAppSettings !== 'function') {
      return actionFailure('settings-unsupported', { detail: 'Device adapter has no configureAppSettings().' });
    }
    const outcome = await this.device.configureAppSettings(settings);
    return outcome.ok
      ? actionSuccess({ state: 'settings-applied', ...outcome })
      : actionFailure(outcome.reason || 'settings-failed', outcome);
  }

  async launch({ delayBeforeMs = 0, timeoutMs = 60_000, pollMs = 500 } = {}) {
    if (delayBeforeMs > 0) await delay(delayBeforeMs);
    await this.device.launchApp();
    if (!this.reacquire) return actionSuccess({ state: 'launched', reacquired: false });
    const started = Date.now();
    let page = null;
    let error = null;
    let remoteDebugRecovery = null;
    while (Date.now() - started < timeoutMs) {
      try {
        page = await this.reacquire();
        if (page && !page.isClosed?.()) {
          await page.title();
          return actionSuccess({
            state: 'launched',
            reacquired: true,
            elapsedMs: Date.now() - started,
            remoteDebugRecovery,
          });
        }
      } catch (caught) {
        error = String(caught?.message || caught);
      }
      if (
        !remoteDebugRecovery &&
        Date.now() - started >= 10_000 &&
        this.device.hasWebViewSocket?.() === false
      ) {
        remoteDebugRecovery = await this.configureSettings({ remoteDebugging: true });
      }
      await delay(pollMs);
    }
    return actionFailure('app-webview-reacquire-timeout', {
      elapsedMs: Date.now() - started,
      error,
      remoteDebugRecovery,
    });
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
