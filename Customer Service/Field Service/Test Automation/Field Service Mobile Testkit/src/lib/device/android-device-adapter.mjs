// android-device-adapter.mjs — Android/adb implementation of the device boundary.
//
// Self-hosted-friendly: no hardcoded paths to a specific user's machine.
// Resolution order for the adb binary:
//   1. ADB env var (full path)
//   2. `adb` on PATH (works if Android SDK platform-tools is installed and on PATH)
//   3. Common Windows install locations (LocalAppData, Program Files, WinGet packages)
//
// Resolution order for the device serial:
//   1. DEVICE_SERIAL env var
//   2. First device returned by `adb devices` (errors if multiple devices and no env var set)
//
// Resolution order for the FS Mobile package name:
//   1. APP_PKG env var (override for branded builds, work-profile installs, etc.)
//   2. Default `com.microsoft.crm.crmphone.fieldServices`

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CAPABILITY_STATUS, DeviceAdapter } from './device-adapter.mjs';
import { AndroidPushNotificationAdapter } from '../adapters/notifications/android-push-notification-adapter.mjs';

const DEFAULT_PKG = 'com.microsoft.crm.crmphone.fieldServices';
const DEFAULT_FSM_ACTIVITY = 'com.microsoft.msapps.MainActivity';
const DEFAULT_ADB_COMMAND_TIMEOUT_MS = 30_000;

export function normalizeAdbCommandTimeout(value) {
  if (value == null || value === '') return DEFAULT_ADB_COMMAND_TIMEOUT_MS;
  const timeoutMs = Number(value);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1_000) {
    throw new Error(`ADB command timeout must be a finite number of at least 1000ms; received ${value}.`);
  }
  return Math.trunc(timeoutMs);
}

function resolveAdbBinary(explicit) {
  if (explicit) {
    if (!existsSync(explicit)) {
      throw new Error(`ADB binary not found at provided path: ${explicit}`);
    }
    return explicit;
  }
  if (process.env.ADB) {
    if (!existsSync(process.env.ADB)) {
      throw new Error(`ADB env var points to non-existent path: ${process.env.ADB}`);
    }
    return process.env.ADB;
  }
  // Try `adb` on PATH.
  const where = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['adb'], { encoding: 'utf8' });
  if (where.status === 0 && where.stdout.trim()) {
    return where.stdout.trim().split(/\r?\n/)[0];
  }
  // Common Windows install locations.
  if (process.platform === 'win32') {
    const candidates = [
      join(homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
      join(homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages', 'Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe', 'platform-tools', 'adb.exe'),
      'C:\\Android\\platform-tools\\adb.exe',
      'C:\\Program Files\\Android\\platform-tools\\adb.exe',
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
  }
  throw new Error('Could not locate adb. Set the ADB env var or add platform-tools to PATH.');
}

function resolveSerial(adb, explicit) {
  if (explicit) return explicit;
  if (process.env.DEVICE_SERIAL) return process.env.DEVICE_SERIAL;
  for (let attempt = 0; attempt < 3; attempt++) {
    const out = execFileSync(adb, ['devices'], { encoding: 'utf8' });
    const lines = out.split(/\r?\n/).slice(1).map((l) => l.trim()).filter((l) => l && l.includes('\tdevice'));
    if (lines.length > 1) {
      throw new Error(`Multiple devices connected (${lines.length}). Set DEVICE_SERIAL env var to disambiguate.`);
    }
    if (lines.length === 1) return lines[0].split('\t')[0];
    if (attempt < 2) {
      try {
        execFileSync(adb, ['wait-for-device'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 5_000,
        });
      } catch {
        // Retry enumeration so the final error remains specific and actionable.
      }
    }
  }
  throw new Error('No adb devices connected. Plug in a device with USB debugging enabled.');
}

export class AndroidDeviceAdapter extends DeviceAdapter {
  /**
   * @param {object} [opts]
   * @param {string} [opts.adb]      Path to adb binary. Default: env ADB, then PATH, then well-known locations.
   * @param {string} [opts.serial]   Device serial. Default: env DEVICE_SERIAL, then sole connected device.
   * @param {string} [opts.pkg]      App package. Default: env APP_PKG, then com.microsoft.crm.crmphone.fieldServices.
   * @param {number} [opts.adbCommandTimeoutMs] Maximum duration for one adb command.
   */
  constructor(opts = {}) {
    super({ platform: 'android', adapterVersion: '0.1.0' });
    this.adb = resolveAdbBinary(opts.adb);
    this.serial = resolveSerial(this.adb, opts.serial);
    this.pkg = opts.pkg ?? process.env.APP_PKG ?? DEFAULT_PKG;
    this.adbCommandTimeoutMs = normalizeAdbCommandTimeout(
      opts.adbCommandTimeoutMs ?? process.env.FSM_ADB_COMMAND_TIMEOUT_MS,
    );
    this._cachedUid = null;
    this._notifications = null;
    this._stayAwakeState = null;
  }

  async capabilities() {
    return {
      platform: this.platform,
      adapterVersion: this.adapterVersion,
      webViewAutomation: CAPABILITY_STATUS.SUPPORTED,
      appLifecycle: CAPABILITY_STATUS.SUPPORTED,
      screenshots: CAPABILITY_STATUS.SUPPORTED,
      screenRecording: CAPABILITY_STATUS.SUPPORTED,
      pushNotifications: CAPABILITY_STATUS.SUPPORTED,
      networkDisconnect: CAPABILITY_STATUS.SUPPORTED,
      networkEmulation: CAPABILITY_STATUS.SUPPORTED,
      deviceContext: CAPABILITY_STATUS.SUPPORTED,
      logs: CAPABILITY_STATUS.SUPPORTED,
      camera: CAPABILITY_STATUS.SUPPORTED,
      workProfileShellAccess: CAPABILITY_STATUS.UNKNOWN,
    };
  }

  /** Fail fast with an actionable message when adb/the emulator no longer answers shell commands. */
  assertResponsive({ timeoutMs = 10_000 } = {}) {
    try {
      this.shell('echo fsm-testkit-alive', { timeoutMs });
    } catch (error) {
      const timedOut = error?.code === 'ETIMEDOUT' || /ETIMEDOUT|timed out/i.test(String(error?.message || ''));
      throw new Error(
        `Device ${this.serial} is unresponsive (adb shell ${timedOut ? `did not answer within ${timeoutMs}ms` : 'failed'}). ` +
        'Restart the emulator/device and FSM, then re-run. ' +
        `Detail: ${String(error?.message || error).split('\n')[0]}`,
      );
    }
  }

  async prepare() {
    this.assertResponsive();
    this.captureStayAwakeSetting();
    try {
      this.shell('svc power stayon true');
      this.shell('input keyevent KEYCODE_WAKEUP');
      this.shell('am force-stop com.android.chrome');
      this.shell('cmd statusbar collapse');
    } catch {
      // The readiness result below provides the actionable failure.
    }

    let state = this.readInteractiveState();
    if (!state.locked && /Awake|unknown/i.test(state.wakefulness) && !state.focus.includes(this.pkg)) {
      try {
        this.shell(`monkey -p ${this.pkg} -c android.intent.category.LAUNCHER 1`);
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          state = this.readInteractiveState();
          if (!state.locked && /Awake|unknown/i.test(state.wakefulness) && state.focus.includes(this.pkg)) break;
        }
      } catch {
        // Fall through to the prerequisite error.
      }
    }

    if (state.locked || !/Awake|unknown/i.test(state.wakefulness) || !state.focus.includes(this.pkg)) {
      this.restoreStayAwakeSetting();
      throw new Error(
        `Device is not unlocked/awake with Field Service Mobile visible (wakefulness=${state.wakefulness}, ` +
        `locked=${state.locked}, focus=${state.focus || 'unknown'}). Unlock the device, leave Field Service ` +
        'Mobile visible, then rerun npm run test:smoke.'
      );
    }
    return state;
  }

  readInteractiveState() {
    const power = this.shell('dumpsys power');
    const window = this.shell('dumpsys window');
    return {
      wakefulness: power.match(/mWakefulness=([A-Za-z]+)/)?.[1] || 'unknown',
      locked:
        /mDreamingLockscreen=true/.test(window) ||
        /mShowingLockscreen=true/.test(window) ||
        /isStatusBarKeyguard=true/.test(window),
      focus: window.match(/mCurrentFocus=([^\r\n]+)/)?.[1]?.trim() || '',
    };
  }

  assertAppForeground(action = 'Android action') {
    const focus = this.shell('dumpsys window').match(/mCurrentFocus=([^\r\n]+)/)?.[1]?.trim() || '';
    if (!focus.includes(this.pkg)) {
      throw new Error(
        `${action} did not leave Field Service Mobile in the foreground. ` +
        `Expected package ${this.pkg}; current focus: ${focus || '(unknown)'}.`,
      );
    }
    return focus;
  }

  async launchApp(options = {}) {
    if (options.deepLink) return this.startDeepLink(options.deepLink);
    return this.shell(`monkey -p ${this.pkg} -c android.intent.category.LAUNCHER 1`);
  }

  async terminateApp() {
    this.forceStop();
    // Profile and app-module changes are only safe once FSM is provably closed.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (!this.isAppRunning()) return;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      this.forceStop();
    }
    throw new Error(`${this.pkg} is still running after force-stop.`);
  }

  isAppRunning() {
    return String(this.shell(`pidof ${this.pkg} || true`) ?? '').trim().length > 0;
  }

  async backgroundApp() {
    this.shell('input keyevent KEYCODE_HOME');
  }

  async waitForNotification(match, options = {}) {
    return this.notifications().waitFor(match, options);
  }

  async openNotification(notification, options = {}) {
    return this.notifications().open(notification, options);
  }

  notifications() {
    this._notifications ??= new AndroidPushNotificationAdapter({ device: this });
    return this._notifications;
  }

  async deviceContext() {
    const model = this.shell('getprop ro.product.model').trim();
    const manufacturer = this.shell('getprop ro.product.manufacturer').trim();
    const sdk = this.shell('getprop ro.build.version.sdk').trim();
    const osVersion = this.shell('getprop ro.build.version.release').trim();
    const build = this.shell('getprop ro.build.display.id').trim();
    const size = parseWmValue(this.shell('wm size'), /(?:Override|Physical) size:\s*(\d+)x(\d+)/i);
    const density = parseWmValue(this.shell('wm density'), /(?:Override|Physical) density:\s*(\d+)/i);
    const memory = parseMeminfo(this.shell('cat /proc/meminfo'));
    const storage = parseDf(this.shell('df -k /data'));
    const app = parsePackageInfo(this.shell(`dumpsys package ${this.pkg}`));
    const widthPx = size[0] || 0;
    const heightPx = size[1] || 0;
    const densityDpi = density[0] || 0;
    const shortestWidthDp = densityDpi
      ? Math.round(Math.min(widthPx, heightPx) * 160 / densityDpi)
      : null;
    return {
      platform: this.platform,
      adapterVersion: this.adapterVersion,
      serial: this.serial,
      model,
      manufacturer,
      osVersion,
      build,
      sdk: Number(sdk) || null,
      app: {
        package: this.pkg,
        versionName: app.versionName,
        versionCode: app.versionCode,
      },
      screen: { widthPx, heightPx, densityDpi, shortestWidthDp },
      memory,
      storage,
      orientation: widthPx > heightPx ? 'landscape' : 'portrait',
      formFactor: shortestWidthDp != null && shortestWidthDp >= 600 ? 'tablet' : 'phone',
    };
  }

  async cleanup() {
    const restored = this.restoreStayAwakeSetting();
    try {
      this.adbCmd(['forward', '--remove-all']);
    } catch {
      // Cleanup is best effort after the browser has already disconnected.
    }
    if (!restored.ok) {
      throw new Error(`Could not restore Android stay-awake setting: ${restored.error}`);
    }
  }

  captureStayAwakeSetting() {
    if (this._stayAwakeState) return this._stayAwakeState;
    let value = null;
    try {
      const current = this.shell('settings get global stay_on_while_plugged_in').trim();
      value = /^\d+$/.test(current) ? current : null;
    } catch {
      // A missing setting is restored by deleting the temporary override.
    }
    this._stayAwakeState = { value };
    return this._stayAwakeState;
  }

  restoreStayAwakeSetting() {
    const captured = this._stayAwakeState;
    if (!captured) return { ok: true, skipped: 'not-captured' };
    try {
      if (captured.value == null) {
        this.shell('settings delete global stay_on_while_plugged_in');
      } else {
        this.shell(`settings put global stay_on_while_plugged_in ${captured.value}`);
      }
      this._stayAwakeState = null;
      return { ok: true, value: captured.value };
    } catch (error) {
      return {
        ok: false,
        value: captured.value,
        error: String(error?.message || error),
      };
    }
  }

  /** Run an adb shell command, returning stdout as a string. Throws on non-zero exit. */
  shell(cmd, options = {}) {
    return this.#runAdb(['shell', cmd], options.timeoutMs);
  }

  /** Run an adb command other than `shell` (e.g. pull, install). */
  adbCmd(args, options = {}) {
    return this.#runAdb(args, options.timeoutMs);
  }

  #runAdb(args, timeoutMs = this.adbCommandTimeoutMs) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return execFileSync(this.adb, ['-s', this.serial, ...args], {
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: normalizeAdbCommandTimeout(timeoutMs),
        });
      } catch (error) {
        const detail = `${error?.stderr || ''}\n${error?.message || ''}`;
        if (attempt === 2 || !/device (?:'[^'\r\n]*' )?not found|device offline|error:\s*closed/i.test(detail)) {
          throw error;
        }
        execFileSync(this.adb, ['wait-for-device'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 5_000,
        });
      }
    }
  }

  /** Resolve the FS Mobile app's UID on this device. Cached. */
  getAppUid() {
    if (this._cachedUid != null) return this._cachedUid;
    const out = this.shell(`cmd package list packages -U ${this.pkg}`);
    const m = out.match(/package:[^\s]+\s+uid:(\d+)/);
    if (!m) throw new Error(`Could not resolve UID for ${this.pkg}:\n${out}`);
    this._cachedUid = parseInt(m[1], 10);
    return this._cachedUid;
  }

  /** Force-stop the FS Mobile process. */
  forceStop() {
    this.shell(`am force-stop ${this.pkg}`);
  }

  /** Clear all app data (signs out, wipes offline cache). Use before initial-sync measurements. */
  clearAppData() {
    return this.shell(`pm clear ${this.pkg}`);
  }

  
  startDeepLink(url) {
    if (!url.startsWith('ms-apps-fs://')) {
      throw new Error(`Deep link URL must use the ms-apps-fs:// scheme. Got: ${url}`);
    }
    // The URL must NOT be passed as a separate adb shell arg — that re-splits on &.
    // Pass it as a single quoted command string so the device shell sees one token.
    // Restrict resolution to FSM so another browser can never receive the intent.
    const cmd = `am start -W -a android.intent.action.VIEW -d "${url}" -p ${this.pkg}`;
    const result = this.shell(cmd);
    this.assertAppForeground('FSM deep-link launch');
    return result;
  }

  /**
   * Build a Field Service Mobile deep-link URL.
   *
   * Reference: https://learn.microsoft.com/en-us/dynamics365/guidance/resources/field-service-mobile-use-deep-links
   *
   * @param {object} args
   * @param {string} args.orgUrl       Org host, schema-less (e.g. "contoso.crm.dynamics.com"). NOT "https://...".
   * @param {string} args.appId        App module GUID from the configured test environment.
   * @param {string} args.tenantId     Azure AD tenant GUID.
   * @param {boolean} [args.forceOfflineDataSync=true]  Triggers a sync on launch — primary use case for measurement.
   * @param {boolean} [args.restartApp=false]           Cold-restart FSM (returns to org-picker). Use ONLY for initial-sync repro; leave false to bring app forward warm.
   * @param {object} [args.record]     Optional record-targeting: { etn, pagetype='entityrecord', id?, viewid?, viewtype? }.
   * @returns {string}
   */
  static buildDeepLink({ orgUrl, appId, tenantId, forceOfflineDataSync = true, restartApp = false, record = null }) {
    if (orgUrl.startsWith('http')) {
      throw new Error(`orgUrl must be schema-less (no https://). Got: ${orgUrl}`);
    }
    const params = new URLSearchParams({
      tenantId,
      isShortcut: 'true',
      appType: 'AppModule',
      openApp: 'true',
      restartApp: String(restartApp),
      forceOfflineDataSync: String(forceOfflineDataSync),
    });
    if (record) {
      if (record.etn) params.set('etn', record.etn);
      if (record.pagetype) params.set('pagetype', record.pagetype);
      if (record.id != null) params.set('id', record.id);
      if (record.viewid) params.set('viewid', record.viewid);
      if (record.viewtype != null) params.set('viewtype', String(record.viewtype));
      if (record.extraqs) params.set('extraqs', record.extraqs);
    }
    return `ms-apps-fs://${orgUrl}_${appId}?${params.toString()}`;
  }

  /** Whether FS Mobile remote debugging socket is exposed (offers a WebView context to Appium / CDP). */
  hasWebViewSocket() {
    try {
      const out = this.shell('cat /proc/net/unix');
      return out.includes('webview_devtools_remote');
    } catch {
      return false;
    }
  }

  /**
   * Set FSM app-list settings (omit a key to leave it unchanged):
   * { remoteDebugging, optimizeImages, showNonProduction } as booleans.
   * Opens the app-list menu, flips only switches that differ, then re-opens the target app.
   */
  async configureAppSettings(desired = {}) {
    const events = [];
    const changed = {};
    const opened = await this.#openAppListMenu(events);
    if (!opened.ok) return { ...opened, events, changed };
    let nodes = opened.nodes;

    for (const [key, switchId] of Object.entries(APP_SETTING_SWITCHES)) {
      if (typeof desired[key] !== 'boolean') continue;
      let toggle = null;
      for (let attempt = 0; attempt < 4 && !toggle; attempt += 1) {
        nodes = this.#readUiNodes();
        toggle = nodes.find((node) => node.resourceId === switchId) || null;
        if (!toggle) {
          this.#swipeUp();
          await delay(500);
        }
      }
      if (!toggle) return { ok: false, reason: `${key}-switch-unavailable`, events, changed };
      if (toggle.checked === desired[key]) {
        changed[key] = false;
        continue;
      }
      this.#tapUiNode(toggle);
      events.push(`toggle-${key}`);
      await delay(500);
      nodes = this.#readUiNodes();
      const confirm = findUiNode(nodes, (node) =>
        node.clickable && (node.text === 'Confirm' || node.contentDesc === 'Confirm')
      );
      if (confirm) {
        this.#tapUiNode(confirm);
        events.push(`confirm-${key}`);
        await delay(750);
      }
      changed[key] = true;
    }

    this.shell('input keyevent KEYCODE_BACK');
    events.push('close-power-apps-menu');
    await delay(750);
    nodes = this.#readUiNodes();
    const app = findUiNode(nodes, (node) => node.clickable && isAppListCard(node));
    if (!app) return { ok: false, reason: 'target-app-card-unavailable', events, changed };
    this.#tapUiNode(app);
    events.push('reopen-target-app');
    await delay(3_000);
    return { ok: true, events, changed };
  }

  /** Navigate (from inside an app or the app list) to the app-list drawer. Returns the drawer's UI nodes. */
  async #openAppListMenu(events) {
    let nodes = this.#readUiNodes();
    if (!findUiNode(nodes, isAppListCard)) {
      let menu = null;
      for (let attempt = 0; attempt < 10 && !menu; attempt += 1) {
        menu = findUiNode(nodes, (node) =>
          ['Menu', 'Site Map'].some((label) => node.contentDesc === label || node.text === label)
        ) || findTopLeftUnlabeledButton(nodes);
        if (!menu) {
          await delay(1_500);
          nodes = this.#readUiNodes();
          if (findUiNode(nodes, isAppListCard)) break;
        }
      }
      if (!menu && !findUiNode(nodes, isAppListCard)) return { ok: false, reason: 'fsm-menu-unavailable', events };
      if (menu) {
        this.#tapUiNode(menu);
        await delay(750);
        nodes = this.#readUiNodes();
        let apps = findUiNode(nodes, (node) => node.text === 'Apps' || node.contentDesc === 'Apps');
        if (!apps) {
          // Phone shell: drawer -> Settings page -> rendered app row leads to the app list.
          const settings = findUiNode(nodes, (node) => node.clickable && node.contentDesc === 'Settings');
          if (settings) {
            this.#tapUiNode(settings);
            await delay(1_500);
            nodes = this.#readUiNodes();
            apps = findUiNode(nodes, (node) => node.clickable && /^Field Service Mobile,/.test(node.contentDesc));
          }
        }
        if (!apps) return { ok: false, reason: 'power-apps-link-unavailable', events };
        this.#tapUiNode(apps);
        events.push('open-power-apps-list');
        await delay(2_000);
        nodes = this.#readUiNodes();
      }
    }
    const appListMenu = findUiNode(nodes, (node) => node.contentDesc === 'Menu');
    if (!appListMenu) return { ok: false, reason: 'power-apps-menu-unavailable', events };
    this.#tapUiNode(appListMenu);
    events.push('open-power-apps-menu');
    await delay(750);
    return { ok: true, nodes: this.#readUiNodes() };
  }

  /**
   * Reset FSM's local offline database through its own Reconfigure command
   * (hamburger -> profile avatar -> Reconfigure). FSM then lands on the app
   * list, so the next app open performs a fresh initial sync. Must be called
   * while FSM is inside an app; every control is found by accessibility token.
   */
  async reconfigureApp({ timeoutMs = 60_000 } = {}) {
    const events = [];
    let nodes = this.#readUiNodes();
    if (findUiNode(nodes, isAppListCard)) {
      return { ok: false, reason: 'open-an-app-before-reconfigure', events };
    }

    if (!findUiNode(nodes, isReconfigureNode)) {
      const profile = findProfileAvatar(nodes);
      if (!profile) {
        let menu = findTopLeftUnlabeledButton(nodes);
        // Right after launch FSM is still rendering its header; poll before giving up.
        for (let attempt = 0; attempt < 12 && !menu; attempt += 1) {
          await delay(1_500);
          nodes = this.#readUiNodes();
          menu = findTopLeftUnlabeledButton(nodes);
        }
        if (!menu) return { ok: false, reason: 'fsm-menu-unavailable', events };
        this.#tapUiNode(menu);
        events.push('open-fsm-menu');
        await delay(1_000);
        nodes = this.#readUiNodes();
      }
      let avatar = findProfileAvatar(nodes);
      for (let attempt = 0; attempt < 6 && !avatar; attempt += 1) {
        await delay(1_000);
        nodes = this.#readUiNodes();
        avatar = findProfileAvatar(nodes);
      }
      if (!avatar) return { ok: false, reason: 'profile-avatar-unavailable', events };
      this.#tapUiNode(avatar);
      events.push('open-profile');
      await delay(1_500);
      nodes = this.#readUiNodes();
    }

    const reconfigure = findUiNode(nodes, isReconfigureNode);
    if (!reconfigure) return { ok: false, reason: 'reconfigure-unavailable', events };
    this.#tapUiNode(reconfigure);
    events.push('reconfigure');

    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      await delay(1_500);
      nodes = this.#readUiNodes();
      if (findUiNode(nodes, isAppListCard)) {
        return { ok: true, events, elapsedMs: Date.now() - started, remoteDebugging: this.hasWebViewSocket() };
      }
      const confirm = findUiNode(nodes, (node) =>
        node.clickable && /^(confirm|ok|yes|continue)$/i.test(node.text || node.contentDesc)
      );
      if (confirm && !events.includes('confirm-reconfigure')) {
        this.#tapUiNode(confirm);
        events.push('confirm-reconfigure');
      }
    }
    return { ok: false, reason: 'app-list-not-reached', events };
  }

  /**
   * Sign out through the app-list drawer's "Sign out" entry. Leaves FSM on its
   * sign-in screen; local per-org state is cleared by FSM itself.
   */
  async signOutApp({ timeoutMs = 30_000 } = {}) {
    const events = [];
    const opened = await this.#openAppListMenu(events);
    if (!opened.ok) return { ...opened, events };
    let nodes = opened.nodes;
    let signOut = findUiNode(nodes, isSignOutNode);
    for (let attempt = 0; attempt < 4 && !signOut; attempt += 1) {
      this.#swipeUp();
      await delay(500);
      nodes = this.#readUiNodes();
      signOut = findUiNode(nodes, isSignOutNode);
    }
    if (!signOut) return { ok: false, reason: 'sign-out-unavailable', events };
    this.#tapUiNode(signOut);
    events.push('sign-out');

    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      await delay(1_500);
      nodes = this.#readUiNodes();
      const confirm = findUiNode(nodes, (node) =>
        node.clickable && /^(confirm|ok|yes|sign out)$/i.test(node.text || node.contentDesc)
      );
      if (confirm && !events.includes('confirm-sign-out')) {
        this.#tapUiNode(confirm);
        events.push('confirm-sign-out');
        continue;
      }
      if (!findUiNode(nodes, isAppListCard) && !findUiNode(nodes, (node) => node.contentDesc === 'Menu')) {
        return { ok: true, events, elapsedMs: Date.now() - started };
      }
    }
    return { ok: false, reason: 'sign-out-not-completed', events };
  }

  #readUiNodes() {
    const remote =  `/sdcard/fsm-ui-${Date.now()}.xml`;
    try {
      this.shell(`rm -f ${remote}`);
      this.shell(`uiautomator dump ${remote}`);
      return parseUiNodes(this.shell(`cat ${remote}`));
    } finally {
      try {
        this.shell(`rm -f ${remote}`);
      } catch {
        // The next dump uses a unique path, so cleanup failure is non-blocking.
      }
    }
  }

  /** Swipe up through the middle of the screen, scaled to the device's reported size. */
  #swipeUp() {
    const match = this.shell('wm size').match(/(\d+)x(\d+)/);
    const width = match ? Number(match[1]) : null;
    const height = match ? Number(match[2]) : null;
    if (!width || !height) {
      this.shell('input keyevent KEYCODE_PAGE_DOWN');
      return;
    }
    const x = Math.round(width / 2);
    this.shell(`input swipe ${x} ${Math.round(height * 0.85)} ${x} ${Math.round(height * 0.55)} 400`);
  }

  #tapUiNode(node) {
    const [left, top, right, bottom] = node.bounds;
    this.shell(`input tap ${Math.round((left + right) / 2)} ${Math.round((top + bottom) / 2)}`);
  }

  /** Pull the installed FS Mobile APK to a local path. Useful for offline inspection. */
  pullApk(destPath) {
    const out = this.shell(`pm path ${this.pkg}`);
    const m = out.match(/^package:(.+base\.apk)/m);
    if (!m) throw new Error(`Could not locate APK path for ${this.pkg}:\n${out}`);
    return this.adbCmd(['pull', m[1], destPath], { timeoutMs: 120_000 });
  }

  /** Compact summary string for logs / bundle manifests. */
  fingerprint() {
    const model = this.shell('getprop ro.product.model').trim();
    const sdk = this.shell('getprop ro.build.version.sdk').trim();
    const release = this.shell('getprop ro.build.version.release').trim();
    return `${model} (Android ${release} / SDK ${sdk}, serial ${this.serial})`;
  }
}

function parseUiNodes(xml) {
  return [...String(xml || '').matchAll(/<node\b([^>]*)>/g)].map((match) => {
    const attributes = Object.fromEntries(
      [...match[1].matchAll(/([\w-]+)="([^"]*)"/g)]
        .map((attribute) => [attribute[1], decodeXml(attribute[2])]),
    );
    return {
      resourceId: attributes['resource-id'] || '',
      text: attributes.text || '',
      contentDesc: attributes['content-desc'] || '',
      className: attributes.class || '',
      clickable: attributes.clickable === 'true',
      checked: attributes.checked === 'true',
      bounds: parseBounds(attributes.bounds),
    };
  }).filter((node) => node.bounds);
}

function parseBounds(value) {
  const match = String(value || '').match(
    /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/,
  );
  return match ? match.slice(1).map(Number) : null;
}

const REMOTE_DEBUGGING_SWITCH_ID = 'EnableUciWebviewDebugSwitch';
const APP_SETTING_SWITCHES = {
  remoteDebugging: REMOTE_DEBUGGING_SWITCH_ID,
  optimizeImages: 'ImageOptimizationSwitch',
  showNonProduction: 'ShowNonProductionAppModulesSwitch',
};

// Picks the unlabeled clickable button nearest the top-left corner of the screen, by relative order rather than pixel thresholds.
function findTopLeftUnlabeledButton(nodes) {
  const labeled = nodes.find((node) => node.clickable && node.contentDesc === 'Settings panel');
  if (labeled) return labeled;
  const candidates = nodes.filter((node) =>
    node.clickable && node.className === 'android.widget.Button' && !node.text && !node.contentDesc
  );
  candidates.sort((a, b) => (a.bounds[1] - b.bounds[1]) || (a.bounds[0] - b.bounds[0]));
  return candidates[0] || null;
}

function isAppListCard(node) {
  return /app,.*\d+\s+of\s+\d+/i.test(node.contentDesc);
}

function isSignOutNode(node) {
  return node.clickable && (node.text === 'Sign out' || node.contentDesc === 'Sign out');
}

function isReconfigureNode(node) {
  return node.text === 'Reconfigure' || node.contentDesc === 'Reconfigure';
}

// The profile avatar is the first unlabeled button in the open side rail (the labeled "Close" button is excluded).
function findProfileAvatar(nodes) {
  const close = nodes.find((node) => node.contentDesc === 'Close' && node.className === 'android.widget.Button');
  if (!close) return null;
  const rail = nodes.filter((node) =>
    node.clickable && node.className === 'android.widget.Button' && !node.text && !node.contentDesc &&
    node.bounds[0] <= close.bounds[2] && node.bounds[1] >= close.bounds[1]
  );
  rail.sort((a, b) => a.bounds[1] - b.bounds[1]);
  return rail[0] || null;
}

function findUiNode(nodes, predicate) {
  return nodes.find(predicate) || null;
}

function decodeXml(value) {
  return String(value || '')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseWmValue(output, pattern) {
  const matches = [...String(output || '').matchAll(new RegExp(pattern.source, `${pattern.flags}g`))];
  const match = matches.at(-1);
  return match ? match.slice(1).map(Number) : [];
}

function parseMeminfo(output) {
  const readKb = (name) =>
    Number(String(output).match(new RegExp(`^${name}:\\s+(\\d+)\\s+kB`, 'm'))?.[1]) || 0;
  return {
    totalKb: readKb('MemTotal'),
    availableKb: readKb('MemAvailable'),
    freeKb: readKb('MemFree'),
    swapTotalKb: readKb('SwapTotal'),
    swapFreeKb: readKb('SwapFree'),
  };
}

function parseDf(output) {
  const line = String(output).trim().split(/\r?\n/).filter(Boolean).at(-1) || '';
  const columns = line.trim().split(/\s+/);
  return {
    totalKb: Number(columns.at(-5)) || 0,
    usedKb: Number(columns.at(-4)) || 0,
    availableKb: Number(columns.at(-3)) || 0,
    usedPercent: Number(String(columns.at(-2) || '').replace('%', '')) || 0,
    mount: columns.at(-1) || null,
  };
}

function parsePackageInfo(output) {
  return {
    versionName: String(output).match(/\bversionName=([^\s]+)/)?.[1] || null,
    versionCode: Number(String(output).match(/\bversionCode=(\d+)/)?.[1]) || null,
  };
}

export { DEFAULT_PKG, DEFAULT_FSM_ACTIVITY };
