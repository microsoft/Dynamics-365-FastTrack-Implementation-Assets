import { snapshotDeviceContext } from '../device/device-context.mjs';
import { captureDeviceScreenshot } from './capture.mjs';

export { captureDeviceScreenshot } from './capture.mjs';

export async function shot(device, testInfo, name = 'device-screenshot') {
  const body = captureDeviceScreenshot(device);
  if (testInfo?.attach) {
    await testInfo.attach(name, { body, contentType: 'image/png' });
  }
  return body;
}

export async function attachJson(testInfo, name, obj) {
  if (testInfo?.attach) {
    await testInfo.attach(name, { body: JSON.stringify(obj, null, 2), contentType: 'application/json' });
  }
}

export function summarizeDeviceContextSnapshot(snapshot, { topCpuCount = 5 } = {}) {
  const mem = snapshot?.mem || {};
  const topCpu = Array.isArray(snapshot?.topCpu) ? snapshot.topCpu.slice(0, topCpuCount) : [];
  return {
    ts: snapshot?.ts ?? null,
    memAvailableMb: Math.round((Number(mem.availableKb) || 0) / 1024),
    swapFreeMb: Math.round((Number(mem.swapFreeKb) || 0) / 1024),
    topCpu: topCpu.map((proc) => ({
      cmd: proc?.cmd ?? null,
      cpuSec: proc?.cpuSec ?? null,
      rssMb: Math.round((Number(proc?.rssKb) || 0) / 1024),
    })),
  };
}

export async function monitor(device, testInfo, name = 'device-context') {
  const snap = snapshotDeviceContext(device);
  const summary = summarizeDeviceContextSnapshot(snap);
  if (testInfo?.attach) {
    await testInfo.attach(name, { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  }
  return summary;
}
