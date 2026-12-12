// Attach to the live FSM WebView and break on the Microsoft Booking onload
// handler. Entry pauses are captured and resumed automatically; the matching
// null getName exception is captured and held for interactive DevTools review.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  attachFsmCdp,
  createDeviceAdapter,
} from '../src/lib/index.mjs';

const TARGET_EXPRESSION = `
  typeof globalThis.FS?.BookableResourceBooking?.Library?.Load === 'function'
    ? globalThis.FS.BookableResourceBooking.Library.Load
    : null
`;
const TARGET_FUNCTION = 'FS.BookableResourceBooking.Library.Load';
const TARGET_RESOURCE = 'BookableResourceBooking/FS.BookableResourceBooking.Library.js';
const TARGET_EXCEPTION = "Cannot read properties of null (reading 'getName')";
const OUTPUT_DIR = process.env.FSM_BOOKING_ONLOAD_DEBUG_OUT
  || join(process.cwd(), 'local-artifacts', 'm3.5', 'fsm-booking-onload-null-getname', 'debug');
const HOLD_ON_EXCEPTION = process.env.FSM_DEBUG_HOLD_ON_EXCEPTION !== '0';

function truncate(value, maxLength = 500) {
  const text = String(value ?? '');
  return text.length <= maxLength ? text : `${text.slice(0, maxLength)}...`;
}

function summarizeRemoteObject(remoteObject) {
  if (!remoteObject) return null;
  if (remoteObject.subtype === 'null') return null;
  if (Object.hasOwn(remoteObject, 'value')) return remoteObject.value;
  if (remoteObject.unserializableValue) return remoteObject.unserializableValue;
  return {
    type: remoteObject.type,
    subtype: remoteObject.subtype || null,
    className: remoteObject.className || null,
    description: truncate(remoteObject.description || ''),
  };
}

async function readScope(cdp, scope) {
  if (!scope.object?.objectId) {
    return {
      type: scope.type,
      name: scope.name || '',
      properties: [],
    };
  }

  const response = await cdp.send('Runtime.getProperties', {
    objectId: scope.object.objectId,
    ownProperties: true,
    accessorPropertiesOnly: false,
    generatePreview: true,
  });
  const properties = response.result
    .filter((property) => !property.name.startsWith('__'))
    .slice(0, 100)
    .map((property) => ({
      name: property.name,
      value: summarizeRemoteObject(property.value),
    }));

  return {
    type: scope.type,
    name: scope.name || '',
    properties,
  };
}

async function capturePause(cdp, event, kind) {
  const frames = [];
  for (const frame of event.callFrames.slice(0, 12)) {
    const scopes = [];
    for (const scope of frame.scopeChain.slice(0, 5)) {
      scopes.push(await readScope(cdp, scope));
    }
    frames.push({
      callFrameId: frame.callFrameId,
      functionName: frame.functionName || '(anonymous)',
      url: frame.url,
      location: frame.location,
      thisValue: summarizeRemoteObject(frame.this),
      scopes,
    });
  }

  const snapshot = {
    capturedAt: new Date().toISOString(),
    kind,
    reason: event.reason,
    exception: summarizeRemoteObject(event.data),
    hitBreakpoints: event.hitBreakpoints || [],
    frames,
  };
  await mkdir(OUTPUT_DIR, { recursive: true });
  const timestamp = snapshot.capturedAt.replaceAll(':', '-');
  const path = join(OUTPUT_DIR, `${timestamp}-${kind}.json`);
  await writeFile(path, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return path;
}

async function main() {
  const device = createDeviceAdapter();
  await device.prepare();
  const port = Number(process.env.FSM_DEBUG_CDP_PORT || 9222);
  let cdp = null;
  let breakpointId = null;
  let armed = false;
  let held = false;
  let stopped = false;

  async function armBreakpoint() {
    if (!cdp || cdp.closed || held || armed) return;
    const evaluated = await cdp.send('Runtime.evaluate', {
      expression: TARGET_EXPRESSION,
      objectGroup: 'fsm-booking-onload-debug',
      includeCommandLineAPI: false,
      silent: true,
      returnByValue: false,
    });
    if (!evaluated.result.objectId) return;

    const breakpoint = await cdp.send('Debugger.setBreakpointOnFunctionCall', {
      objectId: evaluated.result.objectId,
    });
    breakpointId = breakpoint.breakpointId;
    armed = true;
    console.log(`Breakpoint armed on ${TARGET_FUNCTION}.`);
    console.log('Open or reopen a Booking in Field Service Mobile to reproduce the onload failure.');
    console.log(`DevTools target discovery: http://127.0.0.1:${port}/json`);
  }

  async function handlePause(event) {
    const description = String(event.data?.description || event.data?.value || '');
    const targetFrame = event.callFrames.find((frame) =>
      frame.url.includes(TARGET_RESOURCE)
      || frame.functionName.includes('BookableResourceBooking')
    );
    const hitFunctionBreakpoint = Boolean(
      breakpointId && event.hitBreakpoints?.includes(breakpointId)
    );
    const hitTargetException = event.reason === 'exception'
      && (description.includes(TARGET_EXCEPTION) || (
        description.includes('getName') && targetFrame
      ));

    if (hitFunctionBreakpoint) {
      const path = await capturePause(cdp, event, 'handler-entry');
      console.log(`Captured Booking onload handler entry: ${path}`);
      await cdp.send('Debugger.resume');
      return;
    }

    if (hitTargetException) {
      held = HOLD_ON_EXCEPTION;
      const path = await capturePause(cdp, event, 'getname-exception');
      console.log(`Captured the null getName exception: ${path}`);
      if (HOLD_ON_EXCEPTION) {
        console.log('Execution is paused at the exception. Press Ctrl+C to resume and detach.');
      } else {
        await cdp.send('Debugger.resume');
      }
      return;
    }

    await cdp.send('Debugger.resume');
  }

  async function attachAndMonitor() {
    const attached = await attachFsmCdp(device, {
      port,
      preserveAdbForwards: true,
      enableNetwork: false,
    });
    cdp = attached.cdp;
    breakpointId = null;
    armed = false;
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.setPauseOnExceptions', { state: 'all' });
    console.log(`Debugger attached to FSM WebView on port ${port}.`);

    while (!stopped && !cdp.closed && !held) {
      const eventIndex = cdp.events.findIndex((event) =>
        event.method === 'Debugger.paused'
        || event.method === 'Runtime.executionContextsCleared'
      );
      const event = eventIndex >= 0 ? cdp.events.splice(eventIndex, 1)[0] : null;
      if (!event) {
        cdp.events.length = 0;
        await new Promise((resolve) => setTimeout(resolve, 50));
        await armBreakpoint().catch(() => {});
        continue;
      }
      if (event.method === 'Runtime.executionContextsCleared') {
        breakpointId = null;
        armed = false;
        continue;
      }
      if (event.method !== 'Debugger.paused') continue;
      try {
        await handlePause(event.params);
      } catch (error) {
        console.error(`Failed while handling a debugger pause: ${error.message || error}`);
        await cdp.send('Debugger.resume').catch(() => {});
      }
    }
  }

  async function monitorLifecycle() {
    while (!stopped && !held) {
      try {
        await attachAndMonitor();
      } catch (error) {
        if (!stopped) console.error(`Debugger attach retry: ${error.message || error}`);
      }
      if (!stopped && !held) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    while (!stopped && held) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  async function shutdown() {
    stopped = true;
    if (held) await cdp?.send('Debugger.resume').catch(() => {});
    await cdp?.send('Runtime.releaseObjectGroup', {
      objectGroup: 'fsm-booking-onload-debug',
    }).catch(() => {});
    cdp?.close();
  }

  process.once('SIGINT', () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown().finally(() => process.exit(0));
  });

  await monitorLifecycle();
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
