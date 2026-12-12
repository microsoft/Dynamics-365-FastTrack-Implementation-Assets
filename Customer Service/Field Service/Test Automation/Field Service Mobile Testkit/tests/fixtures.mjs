

import { writeFileSync } from 'node:fs';
import { test as base, expect } from '@playwright/test';
import {
  AndroidNetworkAdapter,
  AndroidPushNotificationAdapter,
  AppLifecycleController,
  BookingJourneyHandler,
  BookingLifecycleHandler,
  buildFsmEvidenceModel,
  cleanupDirtyFormBeforeNavigation,
  connectFsm,
  createExpectedDialogScope,
  createGuardedStep,
  createDeviceAdapter,
  createWebViewConsoleRecorder,
  AppChromeRouter,
  AppMetadataCatalog,
  CommandBarRouter,
  DatasetControlRouter,
  DialogRouter,
  FormControlRouter,
  ListViewRouter,
  loadCustomerControlAdapters,
  NetworkController,
  NotificationController,
  FsmTestkit,
  FsmUiPolicyMonitor,
  FsmBookingPage,
  FsmControls,
  FsmDialog,
  FsmField,
  FsmForm,
  FsmNativeControls,
  FormComponentRouter,
  expectAndDiscardUnsavedChanges,
  PlaywrightEvalChannel,
  readPresentationContext,
  readPlaywrightReproduction,
  RelatedRouter,
  readFixtureConfig,
  SitemapDispatcher,
  SyncRouter,
  WebViewNetworkAdapter,
  WorkOrderExecutionHandler,
  settleFsmLifecyclePrompts,
  snapshotDeviceContext,
  diffDeviceContext,
  writeFsmEvidenceArtifacts,
  normalizeFsmUiPolicy,
  persistSystemError,
  runPath,
  finalizeRunManifest,
} from '../src/lib/index.mjs';
import { createRecordNavigator } from '../src/lib/core/record-navigation.mjs';
import { FixtureCleanup } from './lib/fixture-cleanup.mjs';
import { attachAppMetadata } from './lib/fixture-metadata.mjs';

export const test = base.extend({
  fsmAttachMetadata: [true, { option: true }],
  fsmTraceEnabled: [true, { option: true }],
  fsmTraceSnapshots: [true, { option: true }],
  fsmConsoleCapture: [false, { option: true }],
  fsmUiPolicy: [{}, { option: true }],
  device: [
    async ({}, use) => {
      // Throws a clear message if no device / USB debugging not approved.
      const device = createDeviceAdapter();
      await use(device);
    },
    { scope: 'worker' },
  ],

  fsmCleanup: async ({ device }, use, testInfo) => {
    const cleanup = new FixtureCleanup();
    cleanup.add('run manifest', () => finalizeRunManifest(testInfo));
    cleanup.add('device cleanup', () => device.cleanup());
    try {
      await use(cleanup);
    } finally {
      await cleanup.run();
    }
  },

  fsmStep: async ({ fsm }, use, testInfo) => {
    await use(createGuardedStep({
      runStep: (title, body) => base.step(title, body),
      dialogs: fsm.dialogs,
      device: fsm.device,
      page: () => fsm.page,
      testInfo,
      allowScriptErrors: (fn) => fsm.uiPolicy.allowScriptErrors(fn),
    }));
  },

  fsmModal: async ({ fsm }, use, testInfo) => {
    await use(createExpectedDialogScope({
      runStep: (title, body) => base.step(title, body),
      dialogs: fsm.dialogs,
      device: fsm.device,
      page: () => fsm.page,
      testInfo,
      allowScriptErrors: (fn) => fsm.uiPolicy.allowScriptErrors(fn),
    }));
  },

  fsm: async ({
    device,
    fsmCleanup,
    fsmAttachMetadata,
    fsmTraceEnabled,
    fsmTraceSnapshots,
    fsmConsoleCapture,
    fsmUiPolicy,
  }, use, testInfo) => {
    const { fixture: fixtureConfig } = readFixtureConfig();
    // Keep the display awake for the whole run so the WebView keeps rendering
    // and screencap evidence is real (the device sleeping/locking mid-test is
    // the #1 bench flake). Secure-lock UNLOCK still needs a human — see README.
    await device.prepare();
    const resourceBefore = safeDeviceResourceSnapshot(device);

    const { browser, context, page: connectedPage } = await connectFsm(device);
    const connectedBrowsers = new Set([browser]);
    fsmCleanup.add('CDP disconnect', async () => {
      const cleanup = new FixtureCleanup();
      for (const connectedBrowser of connectedBrowsers) {
        cleanup.add('browser close', () => withTeardownTimeout(
          connectedBrowser.close(), 30_000, 'browser close',
        ));
      }
      await cleanup.run();
    });
    const uiPolicy = normalizeFsmUiPolicy(fsmUiPolicy);
    const consoleRecorder = fsmConsoleCapture ? createWebViewConsoleRecorder() : null;
    consoleRecorder?.attachPage(connectedPage);
    const lifecycle = await settleFsmLifecyclePrompts({
      context,
      page: connectedPage,
      dismissTypes: uiPolicy.notifications.mode === 'auto-dismiss'
        ? uiPolicy.notifications.types
        : [],
    });
    const page = lifecycle.page;
    const uiPolicyMonitor = new FsmUiPolicyMonitor({
      page,
      policy: uiPolicy,
      onUnexpectedScriptError: async (event, errorPage) => {
        const error = new Error(
          `FSM script error detected: ${event.title || event.message || 'Script Error'}. Aborting the test run.`,
        );
        const reproduction = readPlaywrightReproduction(testInfo);
        const record = await persistSystemError({
          stepTitle: reproduction.activeStep?.title || testInfo.title,
          category: 'script-error',
          error,
          reproduction,
          page: errorPage,
          device,
          testInfo,
        }).catch((persistError) => ({ error: String(persistError?.message || persistError) }));
        await testInfo.attach('persistent-system-error-record.json', {
          body: JSON.stringify(record, null, 2),
          contentType: 'application/json',
        }).catch(() => {});
        // Disconnecting CDP rejects whatever step is in flight so the run stops now
        // instead of running out its timeout; the app itself is left untouched.
        for (const connectedBrowser of connectedBrowsers) {
          await connectedBrowser.close().catch(() => {});
        }
      },
    }).start();
    fsmCleanup.add('UI policy monitor stop', () => uiPolicyMonitor.stop());
    consoleRecorder?.attachPage(page);
    if (lifecycle.events.length) {
      await testInfo.attach('startup-lifecycle-prompts', {
        body: JSON.stringify(lifecycle.events, null, 2),
        contentType: 'application/json',
      });
    }
    const presentation = await readPresentationContext({ page, device });
    await testInfo.attach('device-context', {
      body: JSON.stringify(presentation, null, 2),
      contentType: 'application/json',
    });
    // Trace the CDP-connected context so failures ship a Playwright trace.zip.
    const tracedContexts = [];
    if (fsmTraceEnabled) {
      await context.tracing.start({
        screenshots: true,
        snapshots: Boolean(fsmTraceSnapshots),
        title: testInfo.title,
      }).catch(() => {});
      tracedContexts.push(context);
    }

    const adapterLoad = await loadCustomerControlAdapters();
    if (!adapterLoad.ok) {
      throw new Error(`Could not load customer control adapters from ${adapterLoad.path}: ${adapterLoad.error}`);
    }
    const customerAdapters = adapterLoad.adapters.filter(
      (adapter) => typeof adapter.createHandler === 'function'
    );
    const channel = new PlaywrightEvalChannel(page);
    const metadataCatalog = new AppMetadataCatalog({
      page,
      options: { adapterPath: adapterLoad.path },
      onLoaded: fsmAttachMetadata
        ? (manifest) => attachAppMetadata(testInfo, manifest)
        : null,
    });
    const booking = new FsmBookingPage(channel);
    const form = new FsmForm(channel);
    const controls = new FsmControls(page, channel);
    const dialog = new FsmDialog(page, channel);
    const dialogRouter = new DialogRouter({
      page,
      device,
      dialog,
    });
    const native = new FsmNativeControls(device, page);
    const field = new FsmField({ controls, native, form, customerAdapters });
    const controlRouter = new FormControlRouter({
      page,
      controls,
      native,
      form,
      device,
      presentation,
      customerAdapters,
    });
    const datasetRouter = new DatasetControlRouter({
      page,
      device,
      presentation,
      metadataCatalog,
      form,
      customerAdapters,
    });
    const sitemap = new SitemapDispatcher({ page, metadataCatalog });
    const listRouter = new ListViewRouter({
      page,
      device,
      presentation,
      sitemap,
    });
    const recordNavigator = createRecordNavigator({
      page,
      form,
      list: listRouter,
      sitemap,
    });
    const commandRouter = new CommandBarRouter({
      page,
      controls,
      device,
      presentation,
    });
    let fsm;
    const chromeRouter = new AppChromeRouter({
      page,
      controls,
      device,
      presentation,
      sitemap,
      reacquire: async () => {
        await fsm?.reacquire?.();
        return fsm?.page || null;
      },
    });
    const syncRouter = new SyncRouter({
      page,
      controls,
      device,
      presentation,
    });
    const networkController = new NetworkController({
      android: new AndroidNetworkAdapter({ device }),
      webview: new WebViewNetworkAdapter({ page }),
    });
    fsmCleanup.add('network restore', async () => {
      const restored = await networkController.restore();
      if (!restored.ok) {
        throw new Error(`Network restoration failed: ${JSON.stringify(restored)}`);
      }
    });
    fsmCleanup.add('network measurement stop', async () => {
      if (networkController.active) await networkController.stop();
    });
    const notificationController = new NotificationController({
      android: new AndroidPushNotificationAdapter({ device }),
    });
    const appLifecycle = new AppLifecycleController({ device });
    const formComponentRouter = new FormComponentRouter({
      page,
      device,
      presentation,
      formRouter: controlRouter,
      listRouter,
      chromeRouter,
    });
    const relatedRouter = new RelatedRouter({
      page,
      listRouter,
      chromeRouter,
    });
    const bookingLifecycle = new BookingLifecycleHandler({
      page,
      form,
      controls,
      statuses: fixtureConfig.statuses,
      reacquire: async () => {
        await fsm?.reacquire?.({ timeoutMs: 60_000, delayBeforeMs: 1_000 });
        return fsm?.page || null;
      },
    });
    const workOrder = new WorkOrderExecutionHandler({
      page,
      form,
      controls,
      chrome: chromeRouter,
      device,
    });
    const bookings = new BookingJourneyHandler({
      page,
      form,
      list: listRouter,
      chrome: chromeRouter,
      fixture: fixtureConfig,
      notifications: notificationController,
      dialogs: dialogRouter,
      lifecycle: bookingLifecycle,
      workOrder,
      uiPolicy: uiPolicyMonitor,
    });

    // FSM reloads the WebView SPA on some network transitions (offline->online),
    // which closes the current CDP page target. Auto-dismiss any JS dialog, and
    // expose reacquire() to re-bind to the fresh page after a reload.
    const handleDialogs = (p) => p.on('dialog', (dlg) => dlg.dismiss().catch(() => {}));
    handleDialogs(page);
    context.on('page', handleDialogs);

    fsm = new FsmTestkit({
      device,
      browser,
      context,
      metadataCatalog,
      presentation,
      page,
      channel,
      booking,
      form,
      controls,
      dialog,
      dialogRouter,
      native,
      field,
      controlRouter,
      datasetRouter,
      listRouter,
      recordNavigator,
      commandRouter,
      chromeRouter,
      syncRouter,
      networkController,
      appLifecycle,
      notificationController,
      formComponentRouter,
      relatedRouter,
      bookingLifecycle,
      bookings,
      workOrder,
    });
    fsm.lifecycleEvents = lifecycle.events;
    fsm.consoleRecorder = consoleRecorder;
    fsm.cleanupDirtyFormBeforeNavigation = (options = {}) =>
      cleanupDirtyFormBeforeNavigation(fsm.page, {
        nativeDialogAdapter: fsm.dialogRouter.native,
        ...options,
      });
    fsm.expectAndDiscardUnsavedChanges = (options = {}) =>
      expectAndDiscardUnsavedChanges(
        fsm.page,
        fsm.dialogRouter.native,
        options,
      );
    fsm.expectNoBlockingDialog = async (label = 'unexpected blocking dialog') => {
      const info = await fsm.dialog.read();
      if (info.present && info.blocking !== false) {
        await testInfo.attach(`${label.replace(/[^A-Za-z0-9_-]+/g, '-')}-dialog`, {
          body: JSON.stringify(info, null, 2),
          contentType: 'application/json',
        });
        throw new Error(`${label}: ${info.kind || 'dialog'} ${info.title || ''} ${info.message || ''}`.trim());
      }
      return info;
    };
    fsm.reacquire = async ({
      timeoutMs = 60_000,
      pollMs = 500,
      delayBeforeMs = 0,
      forceReconnect = false,
    } = {}) => {
      if (delayBeforeMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayBeforeMs));
      }
      const started = Date.now();
      let live = null;
      let liveBrowser = fsm.browser;
      let liveContext = fsm.context;
      let lastError = null;

      while (Date.now() - started < timeoutMs) {
        if (!forceReconnect) {
          try {
            const pages = liveBrowser?.contexts?.().flatMap((candidate) => candidate.pages()) || [];
            live =
              pages.find((candidate) => !candidate.isClosed() && /nga\/main\.htm/.test(candidate.url())) ||
              pages.find((candidate) => !candidate.isClosed()) ||
              null;
          } catch (error) {
            lastError = String(error?.message || error);
          }
        }
        if (live) break;

        try {
          const connected = await connectFsm(device);
          liveBrowser = connected.browser;
          liveContext = connected.context;
          live = connected.page;
          connectedBrowsers.add(liveBrowser);
          handleDialogs(live);
          consoleRecorder?.attachPage(live);
          liveContext.on('page', handleDialogs);
          if (fsmTraceEnabled) {
            await liveContext.tracing.start({
              screenshots: true,
              snapshots: Boolean(fsmTraceSnapshots),
              title: `${testInfo.title} (reacquired)`,
            }).catch(() => {});
            tracedContexts.push(liveContext);
          }
          break;
        } catch (error) {
          lastError = String(error?.message || error);
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }

      if (!live) {
        throw new Error(
          `FSM WebView was not reacquired after ${Date.now() - started}ms.` +
          (lastError ? ` Last error: ${lastError}` : '')
        );
      }

      consoleRecorder?.attachPage(live);
      if (live && live !== fsm.page) {
        let nextPresentation = null;
        let presentationError = null;
        const presentationStarted = Date.now();
        while (!nextPresentation && Date.now() - presentationStarted < 15_000) {
          try {
            nextPresentation = await readPresentationContext({ page: live, device });
          } catch (error) {
            presentationError = String(error?.message || error);
            if (live.isClosed()) break;
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }
        if (!nextPresentation) {
          throw new Error(
            `FSM WebView presentation context did not stabilize.` +
            (presentationError ? ` Last error: ${presentationError}` : '')
          );
        }
        const nextChannel = new PlaywrightEvalChannel(live);
        const nextForm = new FsmForm(nextChannel);
        const nextControls = new FsmControls(live, nextChannel);
        const nextDialog = new FsmDialog(live, nextChannel);
        const nextNative = new FsmNativeControls(device, live);
        const nextSitemap = new SitemapDispatcher({ page: live, metadataCatalog });
        const nextCommandRouter = new CommandBarRouter({
          page: live,
          controls: nextControls,
          device,
          presentation: nextPresentation,
        });
        const nextChromeRouter = new AppChromeRouter({
          page: live,
          controls: nextControls,
          device,
          presentation: nextPresentation,
          sitemap: nextSitemap,
          reacquire: async () => {
            await fsm.reacquire();
            return fsm.page;
          },
        });
        const nextSyncRouter = new SyncRouter({
          page: live,
          controls: nextControls,
          device,
          presentation: nextPresentation,
        });
        await networkController.rebindPage(live);
        const nextControlRouter = new FormControlRouter({
          page: live,
          controls: nextControls,
          native: nextNative,
          form: nextForm,
          device,
          presentation: nextPresentation,
          customerAdapters,
        });
        const nextListRouter = new ListViewRouter({
          page: live,
          device,
          presentation: nextPresentation,
          sitemap: nextSitemap,
        });
        fsm.bindRuntime({
          browser: liveBrowser,
          context: liveContext,
          page: live,
          presentation: nextPresentation,
          channel: nextChannel,
          booking: new FsmBookingPage(nextChannel),
          form: nextForm,
          controls: nextControls,
          dialog: new FsmDialog(live, nextChannel),
          dialogRouter: dialogRouter.bindPage(live, { dialog: nextDialog }),
          native: nextNative,
          field: new FsmField({
            controls: nextControls,
            native: nextNative,
            form: nextForm,
            customerAdapters,
          }),
          controlRouter: nextControlRouter,
          datasetRouter: datasetRouter.bindPage(live, {
            presentation: nextPresentation,
            form: nextForm,
          }),
          listRouter: nextListRouter,
          commandRouter: nextCommandRouter,
          chromeRouter: nextChromeRouter,
          syncRouter: nextSyncRouter,
          networkController,
          appLifecycle,
          notificationController,
          formComponentRouter: formComponentRouter.bindPage(live, {
            presentation: nextPresentation,
            customerAdapters,
            formRouter: nextControlRouter,
            listRouter: nextListRouter,
            chromeRouter: nextChromeRouter,
          }),
          relatedRouter: relatedRouter.bindPage(live, {
            listRouter: nextListRouter,
            chromeRouter: nextChromeRouter,
          }),
          bookingLifecycle: bookingLifecycle.bindRuntime({
            page: live,
            form: nextForm,
            controls: nextControls,
          }),
          bookings: bookings.bindRuntime({
            page: live,
            form: nextForm,
            list: nextListRouter,
            chrome: nextChromeRouter,
          }),
          workOrder: workOrder.bindRuntime({
            page: live,
            form: nextForm,
            controls: nextControls,
            chrome: nextChromeRouter,
            device,
          }),
          uiPolicy: uiPolicyMonitor.bindPage(live),
        });
      }
      return fsm.page;
    };
    appLifecycle.bindReacquire(() => fsm.reacquire());
    uiPolicyMonitor.bindReacquire(async () => {
      await fsm.reacquire({ delayBeforeMs: 1_000 });
      return fsm.page;
    });
    notificationController.bindReacquire(async () => {
      await fsm.reacquire({ delayBeforeMs: 2_000 });
      return fsm.page;
    });

    await use(fsm);

    // Persist recorder data before anything that can hang on a stalled page, so a
    // timed-out test still leaves its console evidence on disk.
    const flushRecordersToDisk = async () => {
      await consoleRecorder?.writeJsonl(runPath(testInfo, 'webview-console.jsonl')).catch(() => {});
    };
    await flushRecordersToDisk();

    const withTimeout = (promise, ms, fallback) => Promise.race([
      promise,
      new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
    ]);
    const closeoutCleanup = fsm.page && !fsm.page.isClosed()
      ? await withTimeout(
          fsm.cleanupDirtyFormBeforeNavigation().catch((error) => ({
            ok: false,
            error: String(error?.message || error),
          })),
          30_000,
          { ok: false, error: 'closeout cleanup timed out after 30s (page unresponsive)' },
        )
      : { ok: true, skipped: 'no-live-page' };
    await testInfo.attach('fsm-closeout-cleanup', {
      body: JSON.stringify(closeoutCleanup, null, 2),
      contentType: 'application/json',
    }).catch(() => {});
    const closeoutError = closeoutCleanup.ok
      ? null
      : new Error(`FSM closeout left a blocking dirty-form dialog: ${JSON.stringify(closeoutCleanup)}`);

    const uiPolicySummary = await uiPolicyMonitor.stop();
    await testInfo.attach('fsm-ui-policy-events', {
      body: JSON.stringify(uiPolicySummary, null, 2),
      contentType: 'application/json',
    }).catch(() => {});
    let uiPolicyError = closeoutError;
    try {
      uiPolicyMonitor.assertSatisfied();
    } catch (error) {
      uiPolicyError ||= error;
    }

    const reproduction = readPlaywrightReproduction(testInfo);
    await testInfo.attach('reproduction-steps.json', {
      body: JSON.stringify(reproduction, null, 2),
      contentType: 'application/json',
    }).catch(() => {});
    const failed =
      Boolean(uiPolicyError) ||
      (testInfo.status && testInfo.status !== testInfo.expectedStatus);
    const alreadyPersisted = testInfo.attachments.some((attachment) =>
      attachment.name === 'persistent-system-error-record.json'
    );
    let systemErrorRecord = null;
    if (failed && !alreadyPersisted) {
      const failure = testInfo.errors?.[0] || uiPolicyError || new Error(
        `Test ended with status ${testInfo.status}; expected ${testInfo.expectedStatus}.`
      );
      systemErrorRecord = await persistSystemError({
        stepTitle: reproduction.activeStep?.title || testInfo.title,
        category: 'test-failure',
        error: failure,
        reproduction,
        page: fsm.page,
        device,
        testInfo,
      }).catch((error) => ({
        error: String(error?.message || error),
      }));
      await testInfo.attach('persistent-system-error-record.json', {
        body: JSON.stringify(systemErrorRecord, null, 2),
        contentType: 'application/json',
      }).catch(() => {});
    }
    if (networkController.active) {
      await networkController.stop();
    }
    let consoleEvidence = null;
    if (consoleRecorder) {
      consoleEvidence = await consoleRecorder.snapshot().catch(() => null);
      const consolePath = runPath(testInfo, 'webview-console.jsonl');
      await consoleRecorder.writeJsonl(consolePath);
      await testInfo.attach('webview-console', {
        path: consolePath,
        contentType: 'application/x-ndjson',
      });
    }
    const resourceAfter = safeDeviceResourceSnapshot(device);
    const resourceDiff = resourceBefore && resourceAfter
      ? safeDeviceResourceDiff(resourceBefore, resourceAfter, { appPkg: device.pkg })
      : null;
    for (const [name, value] of [
      ['device-resource-before.json', resourceBefore],
      ['device-resource-after.json', resourceAfter],
      ['device-resource-diff.json', resourceDiff],
    ]) {
      if (!value) continue;
      const resourcePath = runPath(testInfo, name);
      writeFileSync(resourcePath, JSON.stringify(value, null, 2), 'utf8');
      await testInfo.attach(name, {
        path: resourcePath,
        contentType: 'application/json',
      }).catch(() => {});
    }
    try {
      const evidenceModel = buildFsmEvidenceModel({
        reproduction,
        lifecycleEvents: lifecycle.events,
        uiPolicy: uiPolicySummary,
        closeoutCleanup,
        console: consoleEvidence,
        networkMeasurements: networkController.measurements,
        device: {
          presentation,
          before: resourceBefore,
          after: resourceAfter,
          diff: resourceDiff,
        },
        systemError: systemErrorRecord,
        attachments: [...testInfo.attachments],
      });
      const evidencePaths = writeFsmEvidenceArtifacts({
        model: evidenceModel,
        factsPath: runPath(testInfo, 'fsm-test-facts.json'),
        summaryPath: runPath(testInfo, 'fsm-test-summary.json'),
        htmlPath: runPath(testInfo, 'fsm-test-insights.html'),
      });
      await Promise.all([
        testInfo.attach('fsm-test-facts', {
          path: evidencePaths.factsPath,
          contentType: 'application/json',
        }),
        testInfo.attach('fsm-test-summary', {
          path: evidencePaths.summaryPath,
          contentType: 'application/json',
        }),
        testInfo.attach('fsm-test-insights', {
          path: evidencePaths.htmlPath,
          contentType: 'text/html',
        }),
      ]).catch(() => {});
    } catch (error) {
      await testInfo.attach('fsm-evidence-generation-error', {
        body: JSON.stringify({ error: String(error?.message || error) }, null, 2),
        contentType: 'application/json',
      }).catch(() => {});
    }

    // The dependency fixture restores resources even if setup or evidence capture fails.
    if (fsmTraceEnabled) {
      for (const [index, tracedContext] of tracedContexts.entries()) {
        try {
          const name = index === 0 ? 'fsm-trace' : `fsm-trace-reacquired-${index}`;
          const tracePath = runPath(testInfo, `${name}.zip`);
          await withTeardownTimeout(
            tracedContext.tracing.stop({ path: tracePath }),
            60_000,
            `${name} stop`,
          );
          await testInfo.attach(name, { path: tracePath, contentType: 'application/zip' });
        } catch { /* tracing may be unsupported on some WebView builds */ }
      }
    }
    if (uiPolicyError) throw uiPolicyError;
  },
});

export { expect };

function withTeardownTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

function safeDeviceResourceSnapshot(device) {
  try {
    return snapshotDeviceContext(device);
  } catch {
    return null;
  }
}

function safeDeviceResourceDiff(before, after, options) {
  try {
    return diffDeviceContext(before, after, options);
  } catch {
    return null;
  }
}
