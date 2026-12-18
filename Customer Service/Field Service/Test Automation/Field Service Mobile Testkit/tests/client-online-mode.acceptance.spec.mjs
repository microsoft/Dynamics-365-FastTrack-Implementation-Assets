import { test, expect } from './fixtures.mjs';
import { readClientOnlineMode, setClientOnlineMode } from '../src/lib/index.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('compares client state with Field Service Mobile Online mode off and on', async ({ fsm }, testInfo) => {
  test.setTimeout(10 * 60_000);
  test.skip(
    process.env.FSM_ALLOW_ONLINE_MODE_TOGGLE !== '1',
    'Set FSM_ALLOW_ONLINE_MODE_TOGGLE=1 to permit temporary Online mode changes.',
  );

  const evidence = {};
  let original = null;

  try {
    await test.step('open the offline status surface and locate Online mode', async () => {
      const routed = await fsm.sync.route({ surface: 'offline-status' });
      expect(routed.ok, diagnostic(routed)).toBeTruthy();
      const opened = await routed.handler.open();
      expect(opened.ok, diagnostic(opened)).toBeTruthy();
      original = await readClientOnlineMode(fsm.page);
      evidence.originalToggle = original;
      expect(original.ok, diagnostic(original)).toBeTruthy();
    });

    await test.step('set Online mode off and read the client APIs', async () => {
      evidence.onlineModeOff = await setClientOnlineMode(fsm, false);
      expect(evidence.onlineModeOff.ok, diagnostic(evidence.onlineModeOff)).toBeTruthy();
      evidence.clientWithOnlineModeOff = await readClientState(fsm.page);
    });

    await test.step('set Online mode on and read the client APIs', async () => {
      evidence.onlineModeOn = await setClientOnlineMode(fsm, true);
      expect(evidence.onlineModeOn.ok, diagnostic(evidence.onlineModeOn)).toBeTruthy();
      evidence.clientWithOnlineModeOn = await readClientState(fsm.page);
    });

    evidence.comparison = compareClientStates(
      evidence.clientWithOnlineModeOff,
      evidence.clientWithOnlineModeOn,
    );
    console.log('Online mode client comparison:', JSON.stringify(evidence, null, 2));

    expect(evidence.clientWithOnlineModeOff.isOffline).toEqual(expect.any(Boolean));
    expect(evidence.clientWithOnlineModeOn.isOffline).toEqual(expect.any(Boolean));
    expect(evidence.onlineModeOff.after.onlineMode).toBe(false);
    expect(evidence.onlineModeOn.after.onlineMode).toBe(true);
  } finally {
    if (original?.ok) {
      evidence.restored = await setClientOnlineMode(fsm, original.onlineMode).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
    }
    const routed = await fsm.sync.route({ surface: 'offline-status' }).catch(() => null);
    if (routed?.ok) {
      await routed.handler.close().catch(() => {});
    }
    await testInfo.attach('client-online-mode-comparison', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function readClientState(page) {
  return page.evaluate(() => {
    const safe = (fn) => {
      try {
        return fn();
      } catch (error) {
        return { error: String(error?.message || error) };
      }
    };
    const client = safe(() => Xrm.Utility.getGlobalContext().client);
    const offlineButton = document.querySelector('[data-id="offlineButton"]');
    return {
      capturedAt: new Date().toISOString(),
      clientType: safe(() => client.getClient()),
      clientState: safe(() => client.getClientState()),
      isOffline: safe(() => client.isOffline()),
      isNetworkAvailable: safe(() => client.isNetworkAvailable()),
      navigatorOnLine: navigator.onLine,
      connectivityLabel: offlineButton?.getAttribute('aria-label') || null,
    };
  });
}

function compareClientStates(off, on) {
  return {
    isOfflineChanged: off.isOffline !== on.isOffline,
    clientStateChanged: off.clientState !== on.clientState,
    isNetworkAvailableChanged: off.isNetworkAvailable !== on.isNetworkAvailable,
    navigatorOnLineChanged: off.navigatorOnLine !== on.navigatorOnLine,
    connectivityLabelChanged: off.connectivityLabel !== on.connectivityLabel,
  };
}

function diagnostic(result) {
  return JSON.stringify({
    ok: result?.ok,
    reason: result?.reason,
    desired: result?.desired,
    context: result?.context,
    candidates: result?.candidates,
  });
}
