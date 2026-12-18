// playwright-mobile-overlays.mjs — reusable Playwright helpers for FSM mobile overlays.
//
// Customer Playwright scenarios can import these helpers directly from the
// testkit package instead of copying internal regression-suite cleanup code.

export async function readMobileFormDirtyState(page) {
  return page.evaluate(() => {
    try {
      const P = window.Xrm?.Page;
      const entity = P?.data?.entity;
      if (!entity) return { ok: false, reason: 'no-form' };
      return {
        ok: true,
        entity: entity.getEntityName?.() || null,
        id: (entity.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
        dirty: entity.getIsDirty?.() ?? null,
        title: document.title,
      };
    } catch (e) {
      return { ok: false, reason: 'dirty-state-failed', error: String(e?.message || e), title: document.title };
    }
  });
}

export async function cleanupDirtyFormBeforeNavigation(page, {
  maxActions = 6,
  nativeDialogAdapter = null,
} = {}) {
  const before = await readMobileFormDirtyState(page);
  if (!before.ok || !before.dirty) {
    const overlayCleanup = await dismissMobileNavigationOverlays(page, {
      maxActions,
      nativeDialogAdapter,
      includeDiscard: false,
      includeTopDiscard: false,
    });
    return { ok: overlayCleanup.gone !== false, dirty: false, before, overlayCleanup };
  }

  const discard = await clickVisibleDiscard(page, nativeDialogAdapter);
  const discardOutcome = discard.route === 'top-discard'
    ? await waitForDiscardOutcome(page)
    : null;
  const overlayCleanup = await dismissMobileNavigationOverlays(page, {
    maxActions,
    nativeDialogAdapter,
  });
  const after = await readMobileFormDirtyState(page);
  return {
    ok: !overlayCleanup.blockingError && (
      !after.ok ||
      after.dirty === false ||
      overlayCleanup.unsavedDialogDiscarded ||
      overlayCleanup.leavePromptAccepted
    ),
    dirty: true,
    before,
    discard,
    discardOutcome,
    overlayCleanup,
    after,
  };
}

export async function navigateWithDirtyFormDiscard(page, navigationAction, { maxActions = 6 } = {}) {
  if (typeof navigationAction !== 'function') {
    throw new TypeError('navigateWithDirtyFormDiscard requires a navigationAction function');
  }
  const before = await readMobileFormDirtyState(page);
  const navigation = await navigationAction();
  const cleanup = page?.isClosed?.()
    ? { ...emptyOverlayCleanup(), gone: true, pageReplaced: true }
    : await dismissMobileNavigationOverlays(page, {
        maxActions: before.dirty ? maxActions : Math.min(maxActions, 2),
      }).catch((error) => {
        if (page?.isClosed?.()) {
          return { ...emptyOverlayCleanup(), gone: true, pageReplaced: true };
        }
        throw error;
      });
  return {
    ok: !cleanup.blockingError && (
      !before.dirty ||
      cleanup.unsavedDialogDiscarded ||
      cleanup.leavePromptAccepted ||
      cleanup.gone
    ),
    before,
    navigation,
    cleanup,
  };
}

export async function expectAndDiscardUnsavedChanges(page, nativeDialogAdapter, {
  timeoutMs = 30_000,
  pollMs = 250,
  leavePromptTimeoutMs = 5_000,
} = {}) {
  if (!nativeDialogAdapter) {
    throw new Error('Expected unsaved-changes handling requires a native dialog adapter.');
  }

  const deadline = Date.now() + timeoutMs;
  let info = null;
  while (Date.now() < deadline) {
    info = await nativeDialogAdapter.read().catch(() => null);
    if (info?.present && info.kind === 'unsaved-changes') break;
    await wait(page, pollMs);
  }
  if (!info?.present || info.kind !== 'unsaved-changes') {
    throw new Error('Expected the native Unsaved changes dialog.');
  }

  const nativeDialog = await nativeDialogAdapter.act('confirm', {
    match: /^Discard changes$/i,
  });
  if (!nativeDialog.ok) {
    throw new Error(`Could not discard expected unsaved changes: ${JSON.stringify(nativeDialog)}`);
  }

  const leaveDeadline = Date.now() + leavePromptTimeoutMs;
  let leavePrompt = { ok: false, reason: 'leave-page-ok-unavailable' };
  while (Date.now() < leaveDeadline) {
    leavePrompt = await clickLeavePageOk(page);
    if (leavePrompt.ok) break;
    const nativeLeavePrompt = await nativeDialogAdapter.read().catch(() => null);
    if (
      nativeLeavePrompt?.present &&
      /leave this page\?/i.test(
        `${nativeLeavePrompt.title || ''} ${nativeLeavePrompt.message || ''}`,
      )
    ) {
      const nativeLeaveAction = await nativeDialogAdapter.act('confirm', {
        match: /^OK$/i,
      });
      if (nativeLeaveAction.ok) {
        leavePrompt = {
          ok: true,
          route: 'android-accessibility',
          action: nativeLeaveAction,
        };
        break;
      }
    }
    await wait(page, pollMs);
  }

  return {
    ok: true,
    nativeDialog,
    leavePrompt,
  };
}

export async function dismissMobileNavigationOverlays(page, {
  maxActions = 6,
  nativeDialogAdapter = null,
  includeDiscard = true,
  includeTopDiscard = true,
} = {}) {
  const result = emptyOverlayCleanup();
  let previousKey = null;
  let repeated = 0;

  for (let i = 0; i < maxActions; i++) {
    const target = await findOverlayTarget(page, { includeDiscard, includeTopDiscard });
    if (!target.kind) return { ...result, gone: true };
    if (target.kind === 'blocking-error') {
      return {
        ...result,
        gone: false,
        stopped: 'blocking-error',
        blockingError: target,
      };
    }

    const key = `${target.kind}:${target.x}:${target.y}`;
    repeated = key === previousKey ? repeated + 1 : 0;
    previousKey = key;
    if (repeated >= 2) {
      return { ...result, gone: false, stopped: 'repeated-target', target };
    }

    const dialogAcceptance = target.kind?.includes('discard')
      ? acceptNextJavaScriptDialog(page)
      : Promise.resolve({ handled: false });
    const clickedInDom = await clickOverlayTarget(page, target);
    if (!clickedInDom) {
      await touchScreenPoint(page, target.x, target.y);
    }
    const javascriptDialog = await dialogAcceptance;
    const nativeDialog = target.kind?.includes('discard') && !javascriptDialog.handled
      ? await confirmNativeUnsavedChanges(page, nativeDialogAdapter)
      : { handled: false };
    await page.waitForTimeout(target.kind.includes('discard') || target.kind === 'leave-ok' ? 1500 : 500);
    result.clicked.push(target.kind);
    result.targets.push(target);
    if (javascriptDialog.handled) {
      result.javascriptDialogs ||= [];
      result.javascriptDialogs.push(javascriptDialog);
    }
    if (nativeDialog.handled) {
      result.nativeDialogs ||= [];
      result.nativeDialogs.push(nativeDialog);
    }

    if (target.kind === 'top-discard') {
      const outcome = await waitForDiscardOutcome(page);
      result.discardOutcome = outcome;
      continue;
    }

    const gone = await overlayGone(page, target.kind);
    result.coachmarkDismissed ||= target.kind === 'coachmark' && gone;
    result.unsavedDialogDiscarded ||= target.kind === 'dialog-discard' && gone;
    result.leavePromptAccepted ||= target.kind === 'leave-ok' && gone;
    result.dataRefreshTriggered ||= target.kind === 'data-refresh' && gone;

    if (target.kind.includes('discard') || target.kind === 'leave-ok' || target.kind === 'data-refresh') continue;
    if (!gone) return { ...result, gone: false, target };
  }

  const remaining = await findOverlayTarget(page, { includeDiscard, includeTopDiscard });
  return { ...result, gone: !remaining.kind, stopped: remaining.kind ? 'max-actions' : null, remaining };
}

function emptyOverlayCleanup() {
  return {
    coachmarkDismissed: false,
    unsavedDialogDiscarded: false,
    leavePromptAccepted: false,
    dataRefreshTriggered: false,
    clicked: [],
    targets: [],
    gone: false,
  };
}

async function clickVisibleDiscard(page, nativeDialogAdapter = null) {
  const target = await findOverlayTarget(page);
  if (target.kind?.includes('discard')) {
    const dialogAcceptance = acceptNextJavaScriptDialog(page);
    const clickedInDom = await clickOverlayTarget(page, target);
    if (!clickedInDom) {
      await touchScreenPoint(page, target.x, target.y);
    }
    const javascriptDialog = await dialogAcceptance;
    const nativeDialog = javascriptDialog.handled
      ? { handled: false }
      : await confirmNativeUnsavedChanges(page, nativeDialogAdapter);
    await page.waitForTimeout(900);
    return {
      ok: true,
      route: target.kind,
      target,
      javascriptDialog,
      nativeDialog,
    };
  }
  return { ok: false, reason: 'discard-not-visible', target };
}

async function waitForDiscardOutcome(page, timeoutMs = 5_000) {
  const started = Date.now();
  const cleanSettleMs = 1_500;
  let state = null;
  let target = null;
  while (Date.now() - started < timeoutMs) {
    target = await findOverlayTarget(page);
    if (target.kind && target.kind !== 'top-discard') {
      return { ok: true, reason: 'overlay-ready', target, elapsedMs: Date.now() - started };
    }
    state = await readMobileFormDirtyState(page);
    if (
      Date.now() - started >= cleanSettleMs &&
      (!state.ok || state.dirty === false)
    ) {
      return { ok: true, reason: 'form-clean-or-closed', state, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(250);
  }
  return {
    ok: false,
    reason: 'discard-outcome-timeout',
    state,
    target,
    elapsedMs: Date.now() - started,
  };
}

async function findOverlayTarget(page, {
  includeDiscard = true,
  includeTopDiscard = true,
} = {}) {
  return page.evaluate(({
    includeDiscard: allowDiscard,
    includeTopDiscard: allowTopDiscard,
  }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

    const dataRefreshMessage = [...document.querySelectorAll('[data-id="global-notification-message"],div,span')]
      .filter(visible)
      .find((e) => /your data is up to date\.\s*please refresh to see updates/i.test(norm(e.innerText || e.textContent)));
    if (dataRefreshMessage) {
      const refreshButton = [...document.querySelectorAll('button,[role="button"]')]
        .filter(visible)
        .find((e) => /^refresh$/i.test(norm(e.getAttribute('aria-label') || e.innerText || e.textContent)));
      if (refreshButton) return targetFor('data-refresh', refreshButton);
    }

    const errorDialog = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')]
      .filter(visible)
      .find((e) => /operation cancelled|error saving changes/i.test(norm(e.innerText || e.textContent)));
    if (errorDialog) {
      const r = errorDialog.getBoundingClientRect();
      return {
        kind: 'blocking-error',
        text: norm(errorDialog.innerText || errorDialog.textContent),
        x: Math.round(r.left + r.width / 2),
        y: Math.round(r.top + r.height / 2),
        rect: {
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
        },
      };
    }

    const leaveDialog = [...document.querySelectorAll(
      '[role="dialog"],[role="alertdialog"],[id^="modalDialogRoot_"],[id^="DialogContainer__"]'
    )]
      .filter(visible)
      .find((e) => /leave this page\?/i.test(norm(
        e.getAttribute('aria-label') ||
        e.getAttribute('title') ||
        e.innerText ||
        e.textContent
      )));
    if (leaveDialog) {
      const okButton = [...leaveDialog.querySelectorAll('button,[role="button"]')]
        .filter(visible)
        .find((e) =>
          /^ok$/i.test(norm(e.getAttribute('aria-label') || e.innerText || e.textContent)) ||
          /^confirmButton_/i.test(e.id)
        );
      if (okButton) return targetFor('leave-ok', okButton);
    }

    if (allowDiscard) {
      const isDiscardButton = (e) => /^discard(?: changes)?$/i.test(norm(e.getAttribute('aria-label') || e.innerText || e.textContent));
      const discardButtons = [...document.querySelectorAll('button,[role="button"]')]
        .filter(visible)
        .filter(isDiscardButton);
      const dialogDiscard =
        discardButtons.find((e) => e.closest('[role="dialog"],[role="alertdialog"]')) ||
        discardButtons.find((e) => e.getBoundingClientRect().top > window.innerHeight * 0.25);
      if (dialogDiscard) return targetFor('dialog-discard', dialogDiscard);
      const topDiscard = allowTopDiscard
        ? discardButtons.find((e) => e.getBoundingClientRect().top < window.innerHeight * 0.25)
        : null;
      if (topDiscard) return targetFor('top-discard', topDiscard);
      if (discardButtons[0]) return targetFor('dialog-discard', discardButtons[0]);
    }

    const coachmark = [...document.querySelectorAll('div,span,[role="tooltip"],[role="dialog"]')]
      .filter(visible)
      .find((e) => /press and hold the back button to go home\.?\s*tap to dismiss this message/i.test(norm(e.innerText || e.textContent)));
    if (coachmark) return targetFor('coachmark', coachmark);
    return { kind: null };

    function targetFor(kind, el) {
      const r = el.getBoundingClientRect();
      return {
        kind,
        id: el.id || null,
        x: Math.round(r.left + r.width / 2),
        y: Math.round(r.top + r.height / 2),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      };
    }
  }, { includeDiscard, includeTopDiscard });
}

async function clickOverlayTarget(page, target) {
  return page.evaluate(({ kind, id }) => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return !!rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    let button = id ? document.getElementById(id) : null;
    if (!button || !visible(button)) {
      const buttons = [...document.querySelectorAll('button,[role="button"]')]
        .filter(visible);
      if (kind === 'leave-ok') {
        button = buttons.find((element) =>
          /^ok$/i.test(norm(element.getAttribute('aria-label') || element.textContent)) &&
          element.closest('[role="dialog"],[role="alertdialog"],[id^="modalDialogRoot_"],[id^="DialogContainer__"]')
        );
      } else if (kind === 'dialog-discard') {
        button = buttons.find((element) =>
          /^discard(?: changes)?$/i.test(
            norm(element.getAttribute('aria-label') || element.textContent),
          ) &&
          (
            element.closest('[role="dialog"],[role="alertdialog"]') ||
            element.getBoundingClientRect().top > window.innerHeight * 0.25
          )
        );
      } else if (kind === 'top-discard') {
        button = buttons.find((element) =>
          /^discard(?: changes)?$/i.test(
            norm(element.getAttribute('aria-label') || element.textContent),
          ) &&
          element.getBoundingClientRect().top < window.innerHeight * 0.25
        );
      }
    }
    if (!button) return false;
    button.click();
    return true;
  }, target).catch(() => false);
}

async function acceptNextJavaScriptDialog(page, timeoutMs = 750) {
  let listener;
  const handled = new Promise((resolve) => {
    listener = async (dialog) => {
      const detail = {
        handled: true,
        type: dialog.type(),
        message: dialog.message(),
      };
      await dialog.accept();
      resolve(detail);
    };
    page.once('dialog', listener);
  });
  const timeout = new Promise((resolve) => {
    setTimeout(() => resolve({ handled: false }), timeoutMs);
  });
  const result = await Promise.race([handled, timeout]);
  if (!result.handled && listener) page.off('dialog', listener);
  return result;
}

async function confirmNativeUnsavedChanges(page, nativeDialogAdapter) {
  if (!nativeDialogAdapter) return { handled: false };
  const info = await nativeDialogAdapter.read().catch(() => null);
  if (!info?.present || info.kind !== 'unsaved-changes') {
    return { handled: false, info };
  }
  const result = await nativeDialogAdapter.act('confirm', {
    match: /^Discard changes$/i,
  });
  if (!result.ok) return { handled: false, result };
  await page.waitForTimeout(500);
  const leavePrompt = await clickLeavePageOk(page);
  return { handled: true, result, leavePrompt };
}

async function clickLeavePageOk(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return !!rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const dialog = [...document.querySelectorAll(
      '[role="dialog"],[role="alertdialog"],[id^="modalDialogRoot_"],[id^="DialogContainer__"]'
    )]
      .filter(visible)
      .find((element) => /leave this page\?/i.test(norm(
        element.getAttribute('aria-label') ||
        element.getAttribute('title') ||
        element.innerText ||
        element.textContent
      )));
    const button = dialog && [...dialog.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .find((element) => /^ok$/i.test(norm(
        element.getAttribute('aria-label') || element.innerText || element.textContent
      )));
    if (!button) return { ok: false, reason: 'leave-page-ok-unavailable' };
    button.click();
    return { ok: true, id: button.id || null };
  }).catch((error) => ({
    ok: false,
    reason: 'leave-page-ok-click-failed',
    error: String(error?.message || error),
  }));
}

async function wait(page, timeoutMs) {
  try {
    await page.waitForTimeout(timeoutMs);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  }
}

async function overlayGone(page, kind) {
  return page.evaluate((overlayKind) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    if (overlayKind === 'dialog-discard') {
      return ![...document.querySelectorAll('button,[role="button"]')]
        .filter(visible)
        .some((e) => /^discard(?: changes)?$/i.test(norm(e.getAttribute('aria-label') || e.innerText || e.textContent)) && (e.closest('[role="dialog"],[role="alertdialog"]') || e.getBoundingClientRect().top > window.innerHeight * 0.25));
    }
    if (overlayKind === 'coachmark') {
      return ![...document.querySelectorAll('div,span,[role="tooltip"],[role="dialog"]')]
        .filter(visible)
        .some((e) => /press and hold the back button to go home\.?\s*tap to dismiss this message/i.test(norm(e.innerText || e.textContent)));
    }
    if (overlayKind === 'data-refresh') {
      return ![...document.querySelectorAll('[data-id="global-notification-message"],div,span')]
        .filter(visible)
        .some((e) => /your data is up to date\.\s*please refresh to see updates/i.test(norm(e.innerText || e.textContent)));
    }
    if (overlayKind === 'leave-ok') {
      return ![...document.querySelectorAll(
        '[role="dialog"],[role="alertdialog"],[id^="modalDialogRoot_"],[id^="DialogContainer__"]'
      )]
        .filter(visible)
        .some((e) => /leave this page\?/i.test(norm(
          e.getAttribute('aria-label') ||
          e.getAttribute('title') ||
          e.innerText ||
          e.textContent
        )));
    }
    return true;
  }, kind);
}

async function touchScreenPoint(page, x, y) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach().catch(() => {});
  }
}
