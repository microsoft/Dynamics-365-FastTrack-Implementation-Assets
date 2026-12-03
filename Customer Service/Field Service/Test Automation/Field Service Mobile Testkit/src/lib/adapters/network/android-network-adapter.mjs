import { startBracket } from '../../device/data-transfer.mjs';

export class AndroidNetworkAdapter {
  constructor({ device }) {
    if (!device) throw new Error('AndroidNetworkAdapter requires a device.');
    this.device = device;
    this.id = 'android';
    this.bracket = null;
  }

  async goOffline() {
    return this.setOnline(false);
  }

  async goOnline() {
    return this.setOnline(true);
  }

  async setOnline(online, { timeoutMs = 30_000, pollMs = 500 } = {}) {
    const command = online ? 'enable' : 'disable';
    this.device.shell(`svc wifi ${command}`);
    this.device.shell(`svc data ${command}`);
    const started = Date.now();
    let state = readAndroidConnectivityState(this.device);
    while (!connectivityMatches(state, online) && Date.now() - started < timeoutMs) {
      await delay(pollMs);
      state = readAndroidConnectivityState(this.device);
    }
    if (!connectivityMatches(state, online)) {
      return {
        ok: false,
        reason: 'radio-state-timeout',
        adapter: this.id,
        online,
        state,
        elapsedMs: Date.now() - started,
      };
    }
    return {
      ok: true,
      adapter: this.id,
      online,
      radios: { wifi: online, data: online },
      state,
      elapsedMs: Date.now() - started,
    };
  }

  async restore() {
    return this.goOnline();
  }

  async startMeasurement() {
    if (this.bracket) throw new Error('Android network measurement is already active.');
    this.bracket = startBracket(this.device);
    this.linkStart = readWifiLinkState(this.device);
    return {
      ok: true,
      adapter: this.id,
      uid: this.bracket.uid,
      startedAt: new Date(this.bracket.pre.ts).toISOString(),
      link: this.linkStart,
    };
  }

  async stopMeasurement() {
    if (!this.bracket) throw new Error('Android network measurement is not active.');
    const bracket = this.bracket;
    this.bracket = null;
    const result = bracket.close();
    const linkEnd = readWifiLinkState(this.device);
    return {
      ok: true,
      adapter: this.id,
      uid: result.uid,
      durationMs: result.durationMs,
      bytes: result.diff,
      startedAt: new Date(result.pre.ts).toISOString(),
      endedAt: new Date(result.post.ts).toISOString(),
      link: {
        start: this.linkStart,
        end: linkEnd,
      },
    };
  }
}

function readWifiLinkState(device) {
  const capturedAt = new Date().toISOString();
  try {
    const output = device.shell('cmd wifi status');
    const info = output.match(/^WifiInfo:\s*(.+)$/m)?.[1] || '';
    return {
      ok: true,
      capturedAt,
      enabled: /Wifi is enabled/i.test(output),
      connected: /Wifi is connected to/i.test(output),
      supplicantState: readText(info, 'Supplicant state'),
      standard: readText(info, 'Wi-Fi standard'),
      rssiDbm: readNumber(info, 'RSSI'),
      linkSpeedMbps: readNumber(info, 'Link speed'),
      txLinkSpeedMbps: readNumber(info, 'Tx Link speed'),
      rxLinkSpeedMbps: readNumber(info, 'Rx Link speed'),
      frequencyMhz: readNumber(info, 'Frequency'),
      score: readNumber(info, 'score'),
      usable: readBoolean(info, 'isUsable'),
      primary: readNumber(info, 'IsPrimary') === 1,
    };
  } catch (error) {
    return {
      ok: false,
      capturedAt,
      error: String(error?.message || error),
    };
  }
}

function readAndroidConnectivityState(device) {
  const wifi = device.shell('cmd wifi status');
  const connectivity = device.shell('dumpsys connectivity');
  const activeDefaultNetwork = connectivity.match(/^Active default network:\s*(.+)$/m)?.[1]?.trim() || null;
  return {
    wifiEnabled: /Wifi is enabled/i.test(wifi),
    wifiDisabled: /Wifi is disabled/i.test(wifi),
    activeDefaultNetwork:
      !activeDefaultNetwork || /^none$/i.test(activeDefaultNetwork)
        ? null
        : activeDefaultNetwork,
  };
}

function connectivityMatches(state, online) {
  return online
    ? state.wifiEnabled && state.activeDefaultNetwork != null
    : state.wifiDisabled && state.activeDefaultNetwork == null;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readText(info, name) {
  return info.match(new RegExp(`${escapeRegExp(name)}:\\s*([^,]+)`, 'i'))?.[1]?.trim() || null;
}

function readNumber(info, name) {
  const value = info.match(new RegExp(`${escapeRegExp(name)}:\\s*(-?\\d+(?:\\.\\d+)?)`, 'i'))?.[1];
  return value == null ? null : Number(value);
}

function readBoolean(info, name) {
  const value = readText(info, name);
  return value == null ? null : /^true$/i.test(value);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
