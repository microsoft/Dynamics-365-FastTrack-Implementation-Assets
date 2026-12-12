import { AndroidDeviceAdapter } from './android-device-adapter.mjs';

export const DEVICE_PLATFORM_ENV = 'FSM_DEVICE_PLATFORM';

const BUILT_IN_ADAPTER_FACTORIES = Object.freeze({
  android: (options) => new AndroidDeviceAdapter(options),
});

export function createDeviceAdapter(options = {}) {
  const {
    platform = process.env[DEVICE_PLATFORM_ENV] || 'android',
    factories = BUILT_IN_ADAPTER_FACTORIES,
    ...adapterOptions
  } = options;
  const normalizedPlatform = String(platform).trim().toLowerCase();
  const factory = factories[normalizedPlatform];
  if (!factory) {
    throw new Error(
      `Device platform "${normalizedPlatform}" is not implemented. ` +
      `Available platforms: ${Object.keys(factories).sort().join(', ') || '(none)'}.`
    );
  }
  return factory(adapterOptions);
}

export { BUILT_IN_ADAPTER_FACTORIES };
