// readiness.mjs — environment readiness checks for Field Service Mobile tests.
//
// This module is deliberately assertion-free so Playwright specs can attach the
// same structured readiness report to HTML output and decide how strictly to
// fail.

import { escapeMarkdownCell } from '../../src/lib/core/text.mjs';

import {
  connectFsm,
  DEFAULT_FSM_ACTIVITY,
  AndroidDeviceAdapter,
  findFsmWebViewSocketSuffix,
  probeConnectable,
  readFixtureConfig,
  settleFsmLifecyclePrompts,
} from '../../src/lib/index.mjs';
import { classifyConnectivityStatus } from './connectivity-status.mjs';

export function createReadinessReport() {
  const checks = [];
  return {
    checks,
    pass(name, detail = '') {
      checks.push({ ok: true, name, detail });
    },
    fail(name, detail = '') {
      checks.push({ ok: false, name, detail });
    },
    warn(name, detail = '') {
      checks.push({ ok: true, warning: true, name, detail });
    },
  };
}

function safeShell(device, cmd) {
  try {
    return { ok: true, out: device.shell(cmd).trim() };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

function readScreenState(device) {
  const power = safeShell(device, 'dumpsys power');
  const window = safeShell(device, 'dumpsys window');
  const powerText = power.ok ? power.out : '';
  const windowText = window.ok ? window.out : '';
  const wakefulness = powerText.match(/mWakefulness=([A-Za-z]+)/)?.[1] || 'unknown';
  const locked =
    /mDreamingLockscreen=true/.test(windowText) ||
    /mShowingLockscreen=true/.test(windowText) ||
    /isStatusBarKeyguard=true/.test(windowText);
  const focus = windowText.match(/mCurrentFocus=([^\r\n]+)/)?.[1]?.trim() || '';
  return { wakefulness, locked, focus };
}

async function foregroundFsm(device, pkg) {
  let screen = readScreenState(device);
  if (screen.focus.includes(pkg)) return { screen, attempted: false };
  if (screen.locked) return { screen, attempted: false };

  safeShell(device, `monkey -p ${pkg} 1`);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  screen = readScreenState(device);
  if (screen.focus.includes(pkg)) return { screen, attempted: true };

  safeShell(device, `am start -W -n ${pkg}/${DEFAULT_FSM_ACTIVITY}`);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  screen = readScreenState(device);
  return { screen, attempted: true };
}

export function renderReadinessMarkdown(result) {
  const lines = [
    '# Field Service Mobile readiness report',
    '',
    `Generated: ${result.generatedAt}`,
    '',
    '| Check | Status | Detail |',
    '|---|---|---|',
  ];
  for (const check of result.checks) {
    const status = check.ok ? (check.warning ? 'WARN' : 'OK') : 'FAIL';
    lines.push(`| ${escapeMarkdownCell(check.name)} | ${status} | ${escapeMarkdownCell(check.detail)} |`);
  }
  return lines.join('\n');
}

export async function collectReadiness() {
  const report = createReadinessReport();
  let fixture = null;

  try {
    const loaded = readFixtureConfig();
    fixture = loaded.fixture;
    report.pass('fixture config loaded', `${loaded.path} (${fixture.org?.url || 'no org url'})`);
  } catch (e) {
    report.fail('fixture config loaded', String(e.message || e));
    return finish(report);
  }

  let device;
  try {
    device = new AndroidDeviceAdapter();
    report.pass('adb device visible', device.serial);
    report.pass('device fingerprint', device.fingerprint());
  } catch (e) {
    report.fail('adb device visible', String(e.message || e));
    return finish(report);
  }

  const pkg = device.pkg;
  const installed = safeShell(device, `cmd package list packages ${pkg}`);
  if (installed.ok && installed.out.includes(pkg)) {
    report.pass('Field Service Mobile package installed', pkg);
  } else {
    report.fail('Field Service Mobile package installed', `Package ${pkg} not found. Set APP_PKG for branded builds.`);
  }

  const stayAwake = safeShell(device, 'svc power stayon true');
  if (stayAwake.ok) report.pass('device stay-awake requested');
  else report.warn('device stay-awake requested', stayAwake.error);

  const wake = safeShell(device, 'input keyevent KEYCODE_WAKEUP');
  if (wake.ok) report.pass('device wake requested');
  else report.warn('device wake requested', wake.error);

  const foreground = await foregroundFsm(device, pkg);
  if (foreground.attempted) {
    if (foreground.screen.focus.includes(pkg)) report.pass('Field Service Mobile foregrounded');
    else report.warn('Field Service Mobile foregrounded', `Tried to launch/foreground FSM, focus is still ${foreground.screen.focus || '(unknown)'}`);
  }

  const screen = foreground.screen;
  if (!screen.locked && /Awake|unknown/i.test(screen.wakefulness) && screen.focus.includes(pkg)) {
    report.pass('device unlocked and awake', `${screen.wakefulness}${screen.focus ? `, focus=${screen.focus}` : ''}`);
  } else {
    report.fail(
      'device unlocked and awake',
      `wakefulness=${screen.wakefulness}, locked=${screen.locked}, focus=${screen.focus || '(unknown)'}. Unlock the device and leave Field Service Mobile visible before running the smoke test.`
    );
  }

  const chromeStop = safeShell(device, 'am force-stop com.android.chrome');
  if (chromeStop.ok) report.pass('Chrome force-stopped');
  else report.warn('Chrome force-stopped', chromeStop.error);

  const pid = safeShell(device, `pidof ${pkg}`);
  if (pid.ok && pid.out) {
    report.pass('Field Service Mobile process running', pid.out.replace(/\s+/g, ', '));
  } else {
    report.fail('Field Service Mobile process running', 'Open Field Service Mobile on the device, sign in to the target org, and leave it unlocked on a WebView screen.');
  }

  let suffix = '';
  try {
    suffix = findFsmWebViewSocketSuffix(device);
    report.pass('FSM WebView remote-debug socket exposed', `webview_devtools_remote_${suffix}`);
  } catch (e) {
    report.fail('FSM WebView remote-debug socket exposed', `${String(e.message || e)} In FSM, enable hamburger menu > Enable remote debugging for model-driven apps.`);
  }

  if (suffix) {
    const ok = await probeConnectable(device);
    if (ok) report.pass('Playwright connectOverCDP can attach');
    else report.fail('Playwright connectOverCDP can attach', 'CDP socket exists but Playwright could not attach. Try closing Chrome, reopening FSM, or use the raw-ws fallback on older WebView builds.');
  }

  if (suffix) {
    try {
      const { browser, context, page: connectedPage } = await connectFsm(device);
      const lifecycle = await settleFsmLifecyclePrompts({
        context,
        page: connectedPage,
      });
      const page = lifecycle.page;
      for (const event of lifecycle.events) {
        report.pass(`FSM lifecycle prompt handled: ${event.type}`, `${event.action}: ${event.message}`);
      }
      const state = await page.evaluate(`(() => {
        const offline = document.querySelector('[data-id="offlineButton"]')?.getAttribute('aria-label') || null;
        const ctx = window.Xrm?.Utility?.getGlobalContext?.();
        return {
          title: document.title,
          href: location.href,
          offline,
          org: ctx?.getClientUrl?.() || null,
          user: ctx?.userSettings?.userName || null,
        };
      })()`);
      await browser.close().catch(() => {});

      report.pass('active FSM page', state.title || state.href || '(unknown)');
      if (state.org) report.pass('active FSM org', state.org);
      else report.warn('active FSM org', 'Could not read Xrm global context.');
      if (fixture?.org?.url && state.org && !state.org.toLowerCase().includes(String(fixture.org.url).toLowerCase())) {
        report.fail('active FSM org matches fixture', `Fixture=${fixture.org.url}, active=${state.org}`);
      } else if (fixture?.org?.url && state.org) {
        report.pass('active FSM org matches fixture', fixture.org.url);
      }
      if (state.user) report.pass('active FSM user', state.user);
      else report.warn('active FSM user', 'Could not read Xrm user settings.');
      const connectivityStatus = classifyConnectivityStatus(state.offline);
      if (connectivityStatus === 'connected') {
        report.pass('FSM connectivity status', state.offline);
      } else if (connectivityStatus === 'refreshing') {
        report.warn('FSM connectivity status', `${state.offline}. General UI interaction is allowed while sync refreshes; run sync:wait for tests that require sync idle.`);
      } else if (connectivityStatus === 'error') {
        report.fail('FSM connectivity status', `${state.offline}. Resolve the sync/device error before running tests.`);
      } else {
        report.fail('FSM connectivity status', `${state.offline || '(missing)'}. Resolve offline/sync errors before running tests.`);
      }
    } catch (e) {
      report.fail('active FSM readiness details', String(e.message || e));
    }
  }

  return finish(report);
}

function finish(report) {
  const checks = report.checks;
  const failures = checks.filter((r) => !r.ok);
  const warnings = checks.filter((r) => r.warning);
  return {
    generatedAt: new Date().toISOString(),
    ok: failures.length === 0,
    passed: checks.length - failures.length,
    total: checks.length,
    warnings: warnings.length,
    failures,
    checks,
  };
}
