export const CAPABILITY_STATUS = Object.freeze({
  SUPPORTED: 'supported',
  UNSUPPORTED: 'unsupported',
  REQUIRES_SETUP: 'requires-setup',
  REQUIRES_MANUAL_STEP: 'requires-manual-step',
  UNKNOWN: 'unknown',
});

export class DeviceAdapter {
  constructor({ platform, adapterVersion = '0.1.0' }) {
    if (!platform) throw new Error('DeviceAdapter requires platform');
    this.platform = platform;
    this.adapterVersion = adapterVersion;
  }

  async capabilities() {
    return {};
  }

  async prepare() {
    throw this.unsupported('prepare');
  }

  async launchApp() {
    throw this.unsupported('appLifecycle');
  }

  async terminateApp() {
    throw this.unsupported('appLifecycle');
  }

  async waitForNotification() {
    throw this.unsupported('pushNotifications');
  }

  async openNotification() {
    throw this.unsupported('pushNotifications');
  }

  async deviceContext() {
    throw this.unsupported('deviceContext');
  }

  async cleanup() {}

  unsupported(capability) {
    const error = new Error(`${this.platform} device adapter does not support ${capability}`);
    error.code = 'DEVICE_CAPABILITY_UNSUPPORTED';
    error.capability = capability;
    error.platform = this.platform;
    return error;
  }
}
