import {
  classifyLifecyclePrompt,
  clickLifecyclePrompt,
  readLifecyclePrompt,
} from './fsm-lifecycle-prompts.mjs';
import { dismissMobileNavigationOverlays } from './playwright-mobile-overlays.mjs';
import { readMobileScriptErrorDialog } from '../handlers/dialogs/mobile-script-error.mjs';

export const DEFAULT_FSM_UI_POLICY = Object.freeze({
  notifications: Object.freeze({
    mode: 'auto-dismiss',
    types: Object.freeze([
      'configuration-reload',
      'offline-ready',
      'dataverse-capacity-warning',
      'data-refresh',
    ]),
  }),
  scriptErrors: 'fail',
});

export function normalizeFsmUiPolicy(value = {}) {
  const notifications = value.notifications || {};
  const notificationMode = notifications.mode || DEFAULT_FSM_UI_POLICY.notifications.mode;
  const scriptErrors = value.scriptErrors || DEFAULT_FSM_UI_POLICY.scriptErrors;
  if (!['auto-dismiss', 'preserve'].includes(notificationMode)) {
    throw new Error(`Unsupported FSM notification mode: ${notificationMode}`);
  }
  if (!['ignore', 'fail', 'wait'].includes(scriptErrors)) {
    throw new Error(`Unsupported FSM script-error mode: ${scriptErrors}`);
  }
  return {
    notifications: {
      mode: notificationMode,
      types: [...(notifications.types || DEFAULT_FSM_UI_POLICY.notifications.types)],
    },
    scriptErrors,
  };
}

export class FsmUiPolicyMonitor {
  constructor({ page, policy, pollMs = 250, reacquire = null, onUnexpectedScriptError = null } = {}) {
    this.page = page;
    this.policy = normalizeFsmUiPolicy(policy);
    this.pollMs = pollMs;
    this.onUnexpectedScriptError = onUnexpectedScriptError;
    this.allowScriptErrorDepth = 0;
    this.events = [];
    this.monitorErrors = [];
    this.running = false;
    this.loopPromise = null;
    this.activeNotification = null;
    this.activeScriptError = false;
    this.reacquire = reacquire;
  }

  bindPage(page) {
    this.page = page;
    this.activeNotification = null;
    this.activeScriptError = false;
    return this;
  }

  bindReacquire(reacquire) {
    this.reacquire = reacquire;
    return this;
  }

  start() {
    if (!this.running) {
      this.running = true;
      this.loopPromise = this.#run();
    }
    return this;
  }

  async stop() {
    this.running = false;
    await this.loopPromise?.catch(() => {});
    return this.summary();
  }

  summary() {
    const scriptErrors = this.events.filter((event) => event.kind === 'script-error');
    return {
      policy: this.policy,
      events: [...this.events],
      monitorErrors: [...this.monitorErrors],
      scriptErrorCount: scriptErrors.length,
    };
  }

  assertSatisfied() {
    const scriptErrors = this.events.filter((event) => event.kind === 'script-error');
    if (this.monitorErrors.length) {
      throw new Error(`FSM UI policy monitor failed: ${this.monitorErrors[0].error}`);
    }
    const unexpected = scriptErrors.filter((event) => !event.expected);
    if (this.policy.scriptErrors === 'fail' && unexpected.length) {
      throw new Error(`FSM script error detected: ${unexpected[0].title || unexpected[0].message || 'Script Error'}`);
    }
    if (this.policy.scriptErrors === 'wait' && !scriptErrors.length) {
      throw new Error('Expected an FSM script error, but none was observed during the test');
    }
    return this.summary();
  }

  async waitForNotification({ type, timeoutMs = 30_000 } = {}) {
    return this.#waitFor((event) => event.kind === 'notification' && (!type || event.type === type), timeoutMs);
  }

  async waitForScriptError({ timeoutMs = 30_000 } = {}) {
    return this.#waitFor((event) => event.kind === 'script-error', timeoutMs);
  }

  async #waitFor(predicate, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = this.events.find(predicate);
      if (match) return match;
      await new Promise((resolve) => setTimeout(resolve, Math.min(this.pollMs, 250)));
    }
    throw new Error(`Expected FSM UI event was not observed within ${timeoutMs}ms`);
  }

  async #run() {
    while (this.running) {
      const page = this.page;
      if (page && !page.isClosed()) {
        await this.#inspectNotifications(page).catch((error) => {
          if (!this.#isExpectedPageReplacement(page, error)) {
            this.#recordMonitorError('notification', error);
          }
        });
        await this.#inspectScriptErrors(page).catch((error) => {
          if (!this.#isExpectedPageReplacement(page, error)) {
            this.#recordMonitorError('script-error', error);
          }
        });
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollMs));
    }
  }

  async #inspectNotifications(page) {
    const snapshot = await readLifecyclePrompt(page);
    const prompt = classifyLifecyclePrompt(snapshot);
    if (!prompt) {
      this.activeNotification = null;
      return;
    }
    const signature = `${prompt.type}:${prompt.action}`;
    if (signature === this.activeNotification) return;
    this.activeNotification = signature;
    const shouldDismiss =
      this.policy.notifications.mode === 'auto-dismiss' &&
      this.policy.notifications.types.includes(prompt.type);
    const event = {
      kind: 'notification',
      type: prompt.type,
      action: prompt.action,
      disposition: shouldDismiss ? 'dismissed' : 'preserved',
      observedAt: new Date().toISOString(),
    };
    this.events.push(event);
    if (shouldDismiss) {
      await clickLifecyclePrompt(page, prompt.action);
      if (['configuration-reload', 'data-refresh'].includes(prompt.type)) {
        await page.waitForTimeout(750).catch(() => {});
        if (page.isClosed() && this.reacquire) {
          event.reacquired = true;
          await this.reacquire();
        }
        const activePage = this.page && !this.page.isClosed() ? this.page : page;
        event.followUpCleanup = await dismissMobileNavigationOverlays(activePage);
        if (!event.followUpCleanup.gone) {
          throw new Error(
            `${prompt.type} left a blocking navigation overlay: ${JSON.stringify(event.followUpCleanup)}`,
          );
        }
      }
    }
  }

  async #inspectScriptErrors(page) {
    const error = await readMobileScriptErrorDialog(page);
    if (!error.present) {
      this.activeScriptError = false;
      return;
    }
    if (this.activeScriptError) return;
    this.activeScriptError = true;
    const expected = this.allowScriptErrorDepth > 0 || this.policy.scriptErrors === 'wait';
    const event = {
      kind: 'script-error',
      mode: this.policy.scriptErrors,
      disposition: 'detected',
      expected,
      observedAt: new Date().toISOString(),
      ...error,
    };
    this.events.push(event);
    if (this.policy.scriptErrors === 'fail' && !expected && this.onUnexpectedScriptError) {
      // Fail fast: hand the live (undismissed) dialog to the owner for evidence capture and abort.
      await this.onUnexpectedScriptError(event, page);
      event.disposition = 'aborted';
      return;
    }
    event.dismissAction = await dismissScriptError(page);
    event.disposition = 'dismissed';
  }

  // Scope in which a script error is an expected part of the scenario (e.g. negative tests).
  async allowScriptErrors(fn) {
    this.allowScriptErrorDepth += 1;
    try {
      return await fn();
    } finally {
      this.allowScriptErrorDepth -= 1;
    }
  }

  #recordMonitorError(kind, error) {
    const message = String(error?.message || error);
    const previous = this.monitorErrors.at(-1);
    if (previous?.kind === kind && previous.error === message) return;
    this.monitorErrors.push({
      kind,
      error: message,
      observedAt: new Date().toISOString(),
    });
  }

  #isExpectedPageReplacement(page, error) {
    if (page !== this.page || page.isClosed()) return true;
    return /target page, context or browser has been closed|execution context was destroyed/i
      .test(String(error?.message || error));
  }
}

async function dismissScriptError(page) {
  const selectors = [
    '[data-id="errorOkButton"]',
    '[data-id="dialogCloseIconButton"]',
  ];
  for (const selector of selectors) {
    const button = page.locator(selector).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click({ force: true });
      return selector;
    }
  }
  throw new Error('FSM script error was detected but no dismiss action was available');
}
