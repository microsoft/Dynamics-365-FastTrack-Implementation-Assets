// address-input-control.mjs — safe probe for Microsoft.AddressInputUCI controls.

export const ADDRESS_INPUT_CONTROL = {
  implementation: 'Microsoft.AddressInputUCI',
  defaultFields: ['msdyn_address1', 'address1_line1'],
  defaultQuery: '1 Microsoft Way, Redmond, WA',
};

export async function readAddressInputControlState(page, fieldName = 'msdyn_address1') {
  return page.evaluate((field) => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    root?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    const rect = root?.getBoundingClientRect?.();
    const attr = window.Xrm?.Page?.getAttribute?.(field);
    const controls = [];
    try {
      attr?.controls?.forEach?.((c) => controls.push({
        name: c.getName?.() || null,
        type: c.getControlType?.() || null,
        label: c.getLabel?.() || null,
        visible: c.getVisible?.() ?? true,
        disabled: c.getDisabled?.() ?? false,
      }));
    } catch {}
    const elements = root ? [...root.querySelectorAll('input,textarea,button,[role="button"],[role="textbox"],[aria-label],[data-id]')].filter(visible) : [];
    const inputs = elements
      .filter((e) => /^(INPUT|TEXTAREA)$/i.test(e.tagName) || e.getAttribute('role') === 'textbox')
      .map((e) => ({
        tag: e.tagName,
        dataId: e.getAttribute('data-id') || null,
        aria: e.getAttribute('aria-label') || null,
        placeholder: e.getAttribute('placeholder') || null,
        value: 'value' in e ? e.value : norm(e.textContent),
        text: norm(e.textContent).slice(0, 160),
      }));
    const buttons = elements
      .filter((e) => e.tagName === 'BUTTON' || e.getAttribute('role') === 'button')
      .map((e) => ({
        dataId: e.getAttribute('data-id') || null,
        aria: e.getAttribute('aria-label') || null,
        text: norm(e.textContent).slice(0, 160),
      }));
    const dataIds = [...new Set(elements.map((e) => e.getAttribute('data-id')).filter(Boolean))].slice(0, 80);
    const lpIds = [...new Set(elements.map((e) => e.getAttribute('data-lp-id')).filter(Boolean))].slice(0, 40);
    return {
      ok: !!root,
      field,
      rendered: !!rect && rect.width > 2 && rect.height > 2,
      rect: rect ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) } : null,
      text: norm(root?.innerText || root?.textContent).slice(0, 1000),
      attr: attr ? {
        type: attr.getAttributeType?.() || null,
        value: attr.getValue?.() ?? null,
        required: attr.getRequiredLevel?.() || null,
      } : null,
      controls,
      inputs,
      buttons,
      dataIds,
      lpIds,
      activeDataId: document.activeElement?.getAttribute?.('data-id') || null,
    };
  }, fieldName).catch((e) => ({ ok: false, field: fieldName, error: String(e?.message || e) }));
}

export async function tapAddressInputControl({ page, controls }, fieldName = 'msdyn_address1') {
  const target = await page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    if (!root) return { ok: false, reason: 'address-root-not-found', field };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });
    const editable = [...root.querySelectorAll('input,textarea,[role="textbox"],button,[role="button"]')].find(visible);
    const box = (editable || root).getBoundingClientRect();
    return {
      ok: true,
      field,
      targetDataId: (editable || root).getAttribute('data-id') || null,
      targetAria: (editable || root).getAttribute('aria-label') || null,
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
    };
  }, fieldName);
  if (!target.ok) return target;
  await controls._touch(target.x, target.y);
  await page.waitForTimeout(800);
  const after = await readAddressInputControlState(page, fieldName);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(250);
  return { ok: after.ok, target, after };
}

export async function probeAddressInputControl({ page, controls }, fieldName = 'msdyn_address1') {
  const before = await readAddressInputControlState(page, fieldName);
  if (!before.ok) return { ok: false, field: fieldName, reason: before.reason || 'address-control-not-rendered', before };
  const tap = await tapAddressInputControl({ page, controls }, fieldName);
  const final = await readAddressInputControlState(page, fieldName);
  return {
    ok: Boolean(before.ok && tap.ok && final.ok),
    field: fieldName,
    before,
    tap,
    final,
    capabilities: {
      hasAttribute: Boolean(before.attr),
      hasClientControl: (before.controls || []).length > 0,
      hasRenderedText: Boolean(before.text),
      hasInputs: (before.inputs || []).length > 0,
      hasButtons: (before.buttons || []).length > 0,
    },
  };
}

export async function selectAddressInputSuggestion({ page, controls }, fieldName = 'msdyn_address1', query = ADDRESS_INPUT_CONTROL.defaultQuery, {
  restoreAfterSelection = true,
} = {}) {
  const before = await readAddressInputControlState(page, fieldName);
  if (!before.ok) return { ok: false, field: fieldName, reason: 'address-control-not-rendered', before };

  const baseline = await captureAddressAttributes(page);
  const opened = await openAddressInputEditor({ page, controls }, fieldName);
  if (!opened.ok) return { ok: false, field: fieldName, query, reason: 'address-editor-not-opened', before, opened, baseline };

  const typed = await typeAddressInputQuery(page, fieldName, query);
  if (!typed.ok) return { ok: false, field: fieldName, query, reason: 'address-query-not-typed', before, opened, typed, baseline };

  const suggestions = await readAddressInputSuggestions(page, query);
  if (!suggestions.items?.length) {
    return { ok: false, field: fieldName, query, reason: 'address-suggestions-not-found', before, opened, typed, suggestions, baseline };
  }

  const selected = await tapAddressSuggestion({ page, controls }, suggestions.items[0]);
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
  const after = await readAddressInputControlState(page, fieldName);
  const attrAfter = await page.evaluate((field) => window.Xrm?.Page?.getAttribute?.(field)?.getValue?.() ?? null, fieldName).catch(() => null);
  const restore = restoreAfterSelection
    ? await restoreAddressAttributes(page, baseline)
    : { ok: true, skipped: 'restore-disabled' };

  return {
    ok: Boolean(selected.ok && after.ok && (valueChanged(before.attr?.value, attrAfter) || attrAfter || after.inputs?.some((i) => i.value))),
    field: fieldName,
    query,
    before,
    opened,
    typed,
    suggestions,
    selected,
    after,
    attrAfter,
    restore,
    baseline,
  };
}

export async function exerciseAddressInputPencilDialog({ page, controls }, fieldName = 'msdyn_address1', {
  afterFillScreenshotPath = null,
  restoreAfterDone: restoreAfterDoneEnabled = true,
  runDismissProbes = true,
  values = {},
} = {}) {
  const before = await readAddressInputControlState(page, fieldName);
  if (!before.ok) return { ok: false, field: fieldName, reason: 'address-control-not-rendered', before };

  const baseline = await captureAddressAttributes(page);
  try {
    const opened = await openAddressInputPencilDialog({ page, controls }, fieldName);
    if (!opened.ok) {
      const openFailureScreenshot = afterFillScreenshotPath
        ? await page.screenshot({ path: afterFillScreenshotPath, fullPage: false }).then(() => ({ ok: true, path: afterFillScreenshotPath })).catch((e) => ({ ok: false, error: String(e?.message || e) }))
        : { ok: true, skipped: 'no-screenshot-path' };
      return { ok: false, field: fieldName, reason: 'address-pencil-dialog-not-opened', before, opened, openFailureScreenshot, baseline };
    }

    const fields = await readAddressPencilDialogFields(page, { includeCommands: true });
    if (!fields.ok) return { ok: false, field: fieldName, reason: 'address-pencil-fields-not-found', before, opened, fields, baseline };

    const filled = await fillAllAddressPencilFields(page, fields.inputs, values);
    const afterFill = await readAddressPencilDialogFields(page, { includeCommands: true });
    const afterFillScreenshot = afterFillScreenshotPath
      ? await page.screenshot({ path: afterFillScreenshotPath, fullPage: false }).then(() => ({ ok: true, path: afterFillScreenshotPath })).catch((e) => ({ ok: false, error: String(e?.message || e) }))
      : { ok: true, skipped: 'no-screenshot-path' };
    const commandCoverage = summarizeAddressPencilCommands(mergeAddressPencilCommands(fields.commands, afterFill.commands));
    const done = await clickAddressPencilCommand(page, 'done');
    await page.waitForTimeout(1000);
    const afterDone = await readAddressInputControlState(page, fieldName);
    const writtenValue = filled.filled?.find((item) => item.input.kind === 'street1')?.value || filled.filled?.[0]?.value || null;
    const writeValidation = validateAddressInputWriteback(afterDone, writtenValue);
    const restoreAfterDone = restoreAfterDoneEnabled
      ? await restoreAddressAttributes(page, baseline)
      : { ok: true, skipped: 'restore-disabled' };

    const reopenedForDiscard = runDismissProbes
      ? await openAddressInputPencilDialog({ page, controls }, fieldName)
      : { ok: true, skipped: 'dismiss-probes-disabled' };
    const discardProbe = runDismissProbes
      ? (reopenedForDiscard.ok
        ? await probeAddressPencilDismissCommand(page, 'discard')
        : { ok: false, reason: 'reopen-for-discard-failed', reopenedForDiscard })
      : { ok: true, skipped: 'dismiss-probes-disabled' };
    const restoreAfterDiscard = runDismissProbes
      ? await restoreAddressAttributes(page, baseline)
      : { ok: true, skipped: 'dismiss-probes-disabled' };

    const reopenedForClose = runDismissProbes
      ? await openAddressInputPencilDialog({ page, controls }, fieldName)
      : { ok: true, skipped: 'dismiss-probes-disabled' };
    const closeProbe = runDismissProbes
      ? (reopenedForClose.ok
        ? await probeAddressPencilDismissCommand(page, 'close')
        : { ok: false, reason: 'reopen-for-close-failed', reopenedForClose })
      : { ok: true, skipped: 'dismiss-probes-disabled' };
    const restoreAfterClose = runDismissProbes
      ? await restoreAddressAttributes(page, baseline)
      : { ok: true, skipped: 'dismiss-probes-disabled' };

    return {
      ok: Boolean(
        filled.ok &&
        afterFill.ok &&
        commandCoverage.done &&
        commandCoverage.discard &&
        commandCoverage.close &&
        done.ok &&
        writeValidation.ok &&
        discardProbe.ok &&
        closeProbe.ok
      ),
      field: fieldName,
      before,
      opened,
      fields,
      filled,
      afterFill,
      afterFillScreenshot,
      commandCoverage,
      done,
      afterDone,
      writeValidation,
      restoreAfterDone,
      discardProbe,
      restoreAfterDiscard,
      closeProbe,
      restoreAfterClose,
      baseline,
    };
  } finally {
    await ensureAddressPencilClosed(page).catch(() => {});
    if (restoreAfterDoneEnabled) await restoreAddressAttributes(page, baseline).catch(() => {});
  }
}

async function openAddressInputEditor({ page, controls }, fieldName) {
  const target = await page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    if (!root) return { ok: false, reason: 'address-root-not-found', field };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });
    const candidates = [...root.querySelectorAll('textarea,input,[role="textbox"],[role="combobox"],button,[role="button"]')].filter(visible);
    const edit =
      candidates.find((e) => /^(TEXTAREA|INPUT)$/i.test(e.tagName) && /address/i.test(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('placeholder') || ''}`)) ||
      candidates.find((e) => /textbox|combobox/i.test(e.getAttribute('role') || '') && /address/i.test(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('placeholder') || ''}`)) ||
      candidates[0] ||
      root;
    const r = edit.getBoundingClientRect();
    return {
      ok: true,
      field,
      dataId: edit.getAttribute('data-id') || null,
      aria: edit.getAttribute('aria-label') || null,
      tag: edit.tagName,
      x: Math.round(r.x + r.width / 2),
      y: Math.round(r.y + r.height / 2),
    };
  }, fieldName);
  if (!target.ok) return target;
  await controls._touch(target.x, target.y);
  await page.waitForTimeout(1000);
  const editor = await readAddressEditorState(page, fieldName);
  return { ok: editor.ok, target, editor };
}

async function typeAddressInputQuery(page, fieldName, query) {
  const filled = await fillVisibleAddressInput(page, fieldName, query);
  if (filled.ok) {
    await page.waitForTimeout(2500);
    const editor = await readAddressEditorState(page, fieldName);
    return { ok: true, query, target: filled.target, route: filled.route, editor };
  }

  const target = await page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const containers = [
      ...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="listbox"],[data-id*="Address"],[data-id*="address"]'),
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`),
      document.body,
    ].filter(Boolean);
    const editables = [];
    for (const container of containers) {
      editables.push(...[...container.querySelectorAll('textarea,input,[contenteditable="true"],[role="textbox"],[role="combobox"],[role="searchbox"]')].filter(visible));
    }
    const ranked = [...new Set(editables)].sort((a, b) => score(b) - score(a));
    const el = ranked[0];
    if (!el) return { ok: false, reason: 'address-editor-input-not-found' };
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.focus?.();
    if ('select' in el) el.select();
    return {
      ok: true,
      dataId: el.getAttribute('data-id') || null,
      aria: el.getAttribute('aria-label') || null,
      placeholder: el.getAttribute('placeholder') || null,
      tag: el.tagName,
      text: norm(el.textContent).slice(0, 120),
    };

    function score(e) {
      const hay = `${e.getAttribute('data-id') || ''} ${e.getAttribute('aria-label') || ''} ${e.getAttribute('placeholder') || ''} ${e.getAttribute('role') || ''}`;
      return Number(/address/i.test(hay)) * 10 + Number(/search|textbox|combobox/i.test(hay)) * 4 + Number(e.closest('[role="dialog"],[role="alertdialog"]')) * 3;
    }
  }, fieldName);
  if (!target.ok) return target;

  await page.evaluate(() => {
    const active = document.activeElement;
    window.getSelection?.()?.removeAllRanges?.();
    if (!active) return;
    if ('value' in active) {
      active.value = '';
      active.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
      active.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (active.isContentEditable) {
      active.textContent = '';
      active.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
    }
  }).catch(() => {});
  await page.keyboard.type(String(query), { delay: 35 });
  await page.waitForTimeout(2500);
  const editor = await readAddressEditorState(page, fieldName);
  return { ok: true, query, target, editor };
}

async function fillVisibleAddressInput(page, fieldName, query) {
  const handle = await page.evaluateHandle((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    const inputs = [...(root || document).querySelectorAll('textarea,input,[role="textbox"],[role="combobox"],[role="searchbox"]')]
      .filter(visible)
      .filter((e) => /address/i.test(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('placeholder') || ''} ${e.getAttribute('data-id') || ''}`));
    return inputs[0] || null;
  }, fieldName);
  const element = handle.asElement();
  if (!element) return { ok: false, reason: 'visible-address-input-not-found' };
  const target = await element.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return {
      dataId: e.getAttribute('data-id') || null,
      aria: e.getAttribute('aria-label') || null,
      placeholder: e.getAttribute('placeholder') || null,
      tag: e.tagName,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    };
  });
  try {
    await element.fill(String(query), { timeout: 3000 });
    return { ok: true, route: 'playwright-fill-visible-address-input', target };
  } catch {
    await element.focus().catch(() => {});
    await element.evaluate((el, text) => {
      el.focus?.();
      if ('value' in el) {
        el.value = '';
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
        el.value = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, String(query)).catch(() => {});
    const value = await element.evaluate((e) => ('value' in e ? e.value : e.textContent || '')).catch(() => '');
    return { ok: value === String(query), route: 'dom-fill-visible-address-input', target, value };
  }
}

async function openAddressInputPencilDialog({ page, controls }, fieldName) {
  const target = await page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    if (!root) return { ok: false, reason: 'address-root-not-found', field };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });
    const candidates = [...root.querySelectorAll('button,[role="button"],svg,[data-icon-name],i,[aria-label]')]
      .map((e) => e.closest('button,[role="button"]') || e)
      .filter((e, i, arr) => arr.indexOf(e) === i)
      .filter(visible);
    const pencil =
      candidates.find((e) => /edit address|edit|pencil/i.test(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('title') || ''} ${e.getAttribute('data-id') || ''} ${e.textContent || ''}`)) ||
      candidates.find((e) => {
        const r = e.getBoundingClientRect();
        return r.left > root.getBoundingClientRect().left + root.getBoundingClientRect().width * 0.55;
      });
    if (!pencil) return { ok: false, reason: 'address-pencil-target-not-found', candidates: candidates.map(summary).slice(0, 20) };
    const r = pencil.getBoundingClientRect();
    return { ok: true, field, target: summary(pencil), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };

    function summary(e) {
      const r = e.getBoundingClientRect();
      return {
        dataId: e.getAttribute('data-id') || null,
        aria: e.getAttribute('aria-label') || null,
        title: e.getAttribute('title') || null,
        text: (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        tag: e.tagName,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      };
    }
  }, fieldName);
  if (!target.ok) return target;
  await controls._touch(target.x, target.y);
  let fields = await waitForAddressPencilDialogFields(page, 6000);
  let fallback = { ok: true, skipped: 'touch-opened-editor' };
  const editorVisible = await isAddressPencilEditorVisible(page);
  if (!fields.ok && !editorVisible.ok) {
    fallback = await clickAddressPencilDom(page, fieldName);
    fields = await waitForAddressPencilDialogFields(page, 6000);
  }
  return { ok: fields.ok, target, fallback, fields };
}

async function waitForAddressPencilDialogFields(page, timeoutMs = 6000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await readAddressPencilDialogFields(page);
    if (last.ok) return last;
    await page.waitForTimeout(400);
  }
  return last || { ok: false, reason: 'address-pencil-fields-timeout' };
}

async function isAddressPencilEditorVisible(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const hit = [...document.querySelectorAll('button,[role="button"],[aria-label]')]
      .filter(visible)
      .find((e) => /close edit address dialog|^done$|^discard$/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
    return { ok: Boolean(hit), label: hit ? norm(`${hit.getAttribute('aria-label') || ''} ${hit.textContent || ''}`) : null };
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

async function clickAddressPencilDom(page, fieldName) {
  return page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) ||
      document.querySelector(`[data-id="${field}"]`) ||
      [...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`)].find(visible) ||
      null;
    if (!root) return { ok: false, reason: 'address-root-not-found' };
    const button = [...root.querySelectorAll('button,[role="button"],[aria-label]')]
      .filter(visible)
      .find((e) => /edit address|edit|pencil/i.test(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('title') || ''} ${e.textContent || ''}`));
    if (!button) return { ok: false, reason: 'edit-address-button-not-found' };
    button.scrollIntoView({ block: 'center', inline: 'nearest' });
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
    button.click();
    return { ok: true, clicked: button.getAttribute('aria-label') || button.getAttribute('title') || button.textContent || 'edit' };
  }, fieldName).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

async function readAddressPencilDialogFields(page, { includeCommands = false } = {}) {
  const snapshots = [];
  for (let sweep = 0; sweep < 8; sweep++) {
    snapshots.push(await readVisibleAddressPencilDialogFields(page));
    const scrolled = await scrollAddressEditorSurface(page);
    if (!scrolled.ok || scrolled.atEnd) break;
    await page.waitForTimeout(250);
  }
  const inputs = applyFixedAddressPencilOrder(dedupeAddressInputs(snapshots.flatMap((s) => s.inputs || []))
    .filter((input) => !input.excluded && isAddressPencilInput(input)));
  const dialog = snapshots.find((s) => s.dialog)?.dialog || null;
  const commands = includeCommands ? await readAddressPencilCommands(page) : null;
  return { ok: inputs.length >= 2, dialog, inputs, commands, snapshots };
}

async function readVisibleAddressPencilDialogFields(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const dialog = findEditorRoot();
    const root = dialog || document.body;
    const textLabels = [...root.querySelectorAll('label,span,div,p,h1,h2,h3,h4,strong')]
      .filter(visible)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return {
          text: norm(e.textContent).slice(0, 120),
          rect: { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        };
      })
      .filter((t) => /street|city|state|province|zip|postal|country|region|address/i.test(t.text) && t.text.length < 80);
    const inputs = [...root.querySelectorAll('input,textarea,[role="textbox"],[role="combobox"],[contenteditable="true"]')]
      .filter(visible)
      .map((e, index) => {
        const r = e.getBoundingClientRect();
        const dataId = e.getAttribute('data-id') || '';
        const aria = e.getAttribute('aria-label') || '';
        const placeholder = e.getAttribute('placeholder') || '';
        const nearby = norm([
          nearestLabelText(r),
          e.closest('[data-id$="FieldSectionItemContainer"]')?.textContent,
          e.closest('label')?.textContent,
          e.parentElement?.textContent,
          e.previousElementSibling?.textContent,
        ].filter(Boolean).join(' ')).slice(0, 180);
        const label = norm(`${aria} ${placeholder} ${nearby} ${dataId}`);
        return {
          index,
          dataId: dataId || null,
          aria: aria || null,
          placeholder: placeholder || null,
          label,
          tag: e.tagName,
          role: e.getAttribute('role') || null,
          value: 'value' in e ? e.value : norm(e.textContent),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          scoreStreet1: score(label, 1),
          scoreStreet2: score(label, 2),
          kind: classifyInput(label, index),
          excluded: /service territory|lookup|customer asset|price list|currency|owner/i.test(label),
        };
      });
    return {
      ok: inputs.length >= 2,
      dialog: dialog ? {
        dataId: dialog.getAttribute('data-id') || null,
        aria: dialog.getAttribute('aria-label') || null,
        text: norm(dialog.textContent).slice(0, 500),
      } : null,
      inputs,
    };

    function score(label, line) {
      const l = label.toLowerCase();
      if (line === 1) return Number(/street\s*1|address\s*(1|line\s*1)|line\s*1|street$/.test(l)) * 20 + Number(/street|address/.test(l)) * 5;
      return Number(/street\s*2|address\s*(2|line\s*2)|line\s*2/.test(l)) * 20 + Number(/street|address/.test(l)) * 3 - Number(/street\s*1|line\s*1/.test(l)) * 10;
    }

    function classifyInput(label, index) {
      const l = String(label || '').toLowerCase();
      if (/street\s*1|address\s*(1|line\s*1)|line\s*1/.test(l)) return 'street1';
      if (/street\s*2|address\s*(2|line\s*2)|line\s*2/.test(l)) return 'street2';
      if (/street\s*3|address\s*(3|line\s*3)|line\s*3/.test(l)) return 'street3';
      if (/city/.test(l)) return 'city';
      if (/state|province/.test(l)) return 'state';
      if (/postal|zip/.test(l)) return 'postalCode';
      if (/country/.test(l)) return 'country';
      if (/latitude/.test(l)) return 'latitude';
      if (/longitude/.test(l)) return 'longitude';
      if (/address/.test(l) && index === 0) return 'addressSearch';
      return 'unknown';
    }

    function nearestLabelText(inputRect) {
      const ranked = textLabels
        .filter((t) => t.rect.bottom <= inputRect.top + 4)
        .filter((t) => inputRect.top - t.rect.bottom < 90)
        .filter((t) => Math.min(inputRect.right, t.rect.right) - Math.max(inputRect.left, t.rect.x) > Math.min(inputRect.width, t.rect.width) * 0.25)
        .sort((a, b) => (inputRect.top - a.rect.bottom) - (inputRect.top - b.rect.bottom));
      return ranked[0]?.text || '';
    }
    function findEditorRoot() {
      const command = [...document.querySelectorAll('button,[role="button"],[aria-label]')]
        .filter(visible)
        .find((e) => /close edit address dialog|^done$|^discard$/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      if (command) {
        let node = command.parentElement;
        let best = null;
        while (node && node !== document.body) {
          const r = node.getBoundingClientRect();
          if (r.width > window.innerWidth * 0.65 && r.height > window.innerHeight * 0.45) best = node;
          node = node.parentElement;
        }
        if (best) return best;
      }
      return [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(visible)[0] || null;
    }
  }).catch((e) => ({ ok: false, error: String(e?.message || e), inputs: [] }));
}

async function scrollAddressEditorSurface(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const command = [...document.querySelectorAll('button,[role="button"],[aria-label]')]
      .filter(visible)
      .find((e) => /close edit address dialog|^done$|^discard$/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
    const editorRoot =
      command?.closest?.('[role="dialog"],[role="alertdialog"]') ||
      command?.closest?.('div')?.parentElement ||
      null;
    if (!editorRoot) return { ok: false, reason: 'address-editor-scroll-root-not-found', atEnd: true };
    const candidates = [editorRoot, ...editorRoot.querySelectorAll('main,section,div')].filter(Boolean);
    const hosts = candidates
      .filter((e) => {
        const style = getComputedStyle(e);
        return /(auto|scroll)/i.test(`${style.overflowY} ${style.overflow}`) && e.scrollHeight > e.clientHeight + 20;
      })
      .sort((a, b) => Number(/address/i.test(b.getAttribute?.('data-id') || '')) - Number(/address/i.test(a.getAttribute?.('data-id') || '')) || (b.clientHeight - a.clientHeight));
    const host = hosts[0];
    if (!host) return { ok: false, reason: 'address-editor-has-no-scroll-host', atEnd: true };
    const before = host.scrollTop;
    const max = Math.max(0, host.scrollHeight - host.clientHeight);
    host.scrollTop = Math.min(max, before + Math.max(220, Math.floor(host.clientHeight * 0.7)));
    host.dispatchEvent(new Event('scroll', { bubbles: true }));
    return { ok: true, before, after: host.scrollTop, max, atEnd: host.scrollTop >= max - 4 };
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

function dedupeAddressInputs(inputs) {
  const seen = new Set();
  const out = [];
  for (const input of inputs) {
    const key = input.dataId || `${input.aria || ''}|${input.placeholder || ''}|${input.label || ''}|${input.rect?.x || 0}|${input.rect?.y || 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(input);
  }
  return out;
}

function applyFixedAddressPencilOrder(inputs) {
  const fixedOrder = ['street1', 'street2', 'street3', 'city', 'state', 'country', 'postalCode'];
  let fixedIndex = 0;
  return inputs.map((input) => {
    if (input.kind && input.kind !== 'unknown' && input.kind !== 'addressSearch') return input;
    const kind = fixedOrder[fixedIndex] || 'unknown';
    fixedIndex += 1;
    return { ...input, kind, fixedOrderIndex: fixedIndex - 1 };
  });
}

function isAddressPencilInput(input) {
  if (!input || input.excluded) return false;
  const label = `${input.label || ''} ${input.aria || ''} ${input.placeholder || ''}`.toLowerCase();
  if (/search timeline|service territory|lookup/i.test(label)) return false;
  if (!input.dataId && (/^---$/.test(String(input.placeholder || '')) || /e\.g\.\s*94105|sw1a/i.test(String(input.placeholder || '')))) return true;
  return /address|street|city|state|province|postal|zip|country|county|latitude|longitude|line\s*\d/.test(label) ||
    input.kind !== 'unknown';
}

function classifyAddressPencilInput(label, index) {
  const l = String(label || '').toLowerCase();
  if (/street\s*1|address\s*(1|line\s*1)|line\s*1/.test(l)) return 'street1';
  if (/street\s*2|address\s*(2|line\s*2)|line\s*2/.test(l)) return 'street2';
  if (/street\s*3|address\s*(3|line\s*3)|line\s*3/.test(l)) return 'street3';
  if (/city/.test(l)) return 'city';
  if (/state|province/.test(l)) return 'state';
  if (/postal|zip/.test(l)) return 'postalCode';
  if (/country/.test(l)) return 'country';
  if (/latitude/.test(l)) return 'latitude';
  if (/longitude/.test(l)) return 'longitude';
  if (/address/.test(l) && index === 0) return 'addressSearch';
  return 'unknown';
}

async function fillAllAddressPencilFields(page, inputs, values = {}) {
  const filled = [];
  for (const [ordinal, input] of inputs.entries()) {
    const target = { ...input, ordinal };
    const value = values[input.kind] ?? defaultAddressPencilValue(input.kind, filled.length);
    const result = await fillAddressDialogInput(page, target, value);
    filled.push({ input: target, value, result });
  }
  return {
    ok: filled.length > 0 && filled.every((item) => item.result.ok),
    count: filled.length,
    filled,
  };
}

function defaultAddressPencilValue(kind, index) {
  const defaults = {
    addressSearch: '1 Microsoft Way',
    street1: '1 Microsoft Way',
    street2: 'Suite Test',
    street3: 'Building 92',
    city: 'Redmond',
    state: 'WA',
    postalCode: '98052',
    country: 'United States',
    latitude: '47.642',
    longitude: '-122.136',
  };
  const ordered = ['1 Microsoft Way', 'Suite Test', 'Building 92', 'Redmond', 'WA', '98052', 'United States'];
  return defaults[kind] || ordered[index] || `Address test ${index + 1}`;
}

async function fillAddressDialogInput(page, target, value) {
  if (!target) return { ok: false, reason: 'street-input-not-found' };
  const result = await page.evaluate(({ index, target, text }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root = findEditorRoot() || document;
    const inputs = [...root.querySelectorAll('[role="dialog"] input,[role="dialog"] textarea,[role="dialog"] [role="textbox"],[role="alertdialog"] input,[role="alertdialog"] textarea,[role="alertdialog"] [role="textbox"],input,textarea,[role="textbox"]')]
      .filter(visible);
    const labels = readLabels();
    const el =
      inputs.find((input, currentIndex) => classifyCurrentInput(input, currentIndex) === target.kind) ||
      inputs.find((input) => {
        const r = input.getBoundingClientRect();
        return Math.abs(Math.round(r.x) - target.rect.x) <= 4 && Math.abs(Math.round(r.y) - target.rect.y) <= 4;
      }) ||
      inputs.find((input) => targetMatches(input, target)) ||
      inputs[target.ordinal] ||
      inputs[index] ||
      null;
    if (!el) return { ok: false, reason: 'input-index-not-found', index, count: inputs.length };
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.focus?.();
    if ('value' in el) {
      el.value = '';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
      el.value = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, index, value: el.value, dataId: el.getAttribute('data-id') || null, aria: el.getAttribute('aria-label') || null };
    }
    el.textContent = text;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return { ok: true, index, value: el.textContent, dataId: el.getAttribute('data-id') || null, aria: el.getAttribute('aria-label') || null };
    function targetMatches(el, wanted) {
      return Boolean(
        (wanted.dataId && el.getAttribute('data-id') === wanted.dataId) ||
        (wanted.aria && el.getAttribute('aria-label') === wanted.aria)
      );
    }
    function readLabels() {
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const root = findEditorRoot() || document;
      return [...root.querySelectorAll('label,span,div,p,h1,h2,h3,h4,strong')]
        .filter(visible)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return {
            text: norm(e.textContent).slice(0, 120),
            rect: { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          };
        })
        .filter((t) => /street|city|state|province|zip|postal|country|region|address/i.test(t.text) && t.text.length < 80);
    }
    function classifyCurrentInput(input, currentIndex) {
      const r = input.getBoundingClientRect();
      const label = nearestLabelText(r);
      const l = `${input.getAttribute('aria-label') || ''} ${input.getAttribute('placeholder') || ''} ${label}`.toLowerCase();
      if (/street\s*1|address\s*(1|line\s*1)|line\s*1/.test(l)) return 'street1';
      if (/street\s*2|address\s*(2|line\s*2)|line\s*2/.test(l)) return 'street2';
      if (/street\s*3|address\s*(3|line\s*3)|line\s*3/.test(l)) return 'street3';
      if (/city/.test(l)) return 'city';
      if (/state|province/.test(l)) return 'state';
      if (/postal|zip/.test(l)) return 'postalCode';
      if (/country|region/.test(l)) return 'country';
      return currentIndex === target.ordinal ? target.kind : 'unknown';
    }
    function nearestLabelText(inputRect) {
      const ranked = labels
        .filter((t) => t.rect.bottom <= inputRect.top + 4)
        .filter((t) => inputRect.top - t.rect.bottom < 90)
        .filter((t) => Math.min(inputRect.right, t.rect.right) - Math.max(inputRect.left, t.rect.x) > Math.min(inputRect.width, t.rect.width) * 0.25)
        .sort((a, b) => (inputRect.top - a.rect.bottom) - (inputRect.top - b.rect.bottom));
      return ranked[0]?.text || '';
    }
    function findEditorRoot() {
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const command = [...document.querySelectorAll('button,[role="button"],[aria-label]')]
        .filter(visible)
        .find((e) => /close edit address dialog|^done$|^discard$/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      if (!command) return null;
      let node = command.parentElement;
      let best = null;
      while (node && node !== document.body) {
        const r = node.getBoundingClientRect();
        if (r.width > window.innerWidth * 0.65 && r.height > window.innerHeight * 0.45) best = node;
        node = node.parentElement;
      }
      return best;
    }
  }, { index: target.index, target, text: String(value) }).catch((e) => ({ ok: false, error: String(e?.message || e), target }));
  return { ...result, target, requestedValue: value };
}

async function readAddressPencilCommands(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const root = findEditorRoot() || document;
    const buttons = [...root.querySelectorAll('button,[role="button"],[aria-label]')]
      .filter(visible)
      .map((e) => {
        const r = e.getBoundingClientRect();
        const label = norm(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('title') || ''} ${e.textContent || ''} ${e.getAttribute('data-id') || ''}`);
        return {
          label,
          kind: classify(label, r),
          dataId: e.getAttribute('data-id') || null,
          aria: e.getAttribute('aria-label') || null,
          text: norm(e.textContent).slice(0, 80),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        };
      })
      .filter((b) => b.kind !== 'other');
    return { ok: buttons.length > 0, buttons };

    function classify(label, rect) {
      if (/^done$|done|apply|save|checkmark|accept/i.test(label)) return 'done';
      if (/discard|cancel changes|revert/i.test(label)) return 'discard';
      if (/close|dismiss|cancel|^x$|back/i.test(label) || (rect.top < 120 && rect.left > window.innerWidth * 0.65)) return 'close';
      return 'other';
    }
    function findEditorRoot() {
      const command = [...document.querySelectorAll('button,[role="button"],[aria-label]')]
        .filter(visible)
        .find((e) => /close edit address dialog|^done$|^discard$/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      if (!command) return null;
      let node = command.parentElement;
      let best = null;
      while (node && node !== document.body) {
        const r = node.getBoundingClientRect();
        if (r.width > window.innerWidth * 0.65 && r.height > window.innerHeight * 0.45) best = node;
        node = node.parentElement;
      }
      return best;
    }
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

function summarizeAddressPencilCommands(commands) {
  const kinds = new Set((commands?.buttons || []).map((b) => b.kind));
  return {
    done: kinds.has('done'),
    discard: kinds.has('discard'),
    close: kinds.has('close'),
    buttons: commands?.buttons || [],
  };
}

function mergeAddressPencilCommands(...sets) {
  const buttons = [];
  for (const set of sets) {
    if (Array.isArray(set?.buttons)) buttons.push(...set.buttons);
  }
  return { ok: buttons.length > 0, buttons };
}

async function clickAddressPencilCommand(page, kind) {
  let clicked = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    clicked = await clickVisibleAddressPencilCommand(page, kind);
    if (clicked.ok) return clicked;
    await scrollAddressEditorSurface(page);
    await page.waitForTimeout(250);
  }
  return clicked || { ok: false, kind, reason: 'command-not-found-after-retries' };
}

async function clickVisibleAddressPencilCommand(page, kind) {
  const clicked = await page.evaluate((wanted) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const root = findEditorRoot() || document;
    const candidates = [...root.querySelectorAll('button,[role="button"],[aria-label]')]
      .filter(visible)
      .map((e) => {
        const r = e.getBoundingClientRect();
        const label = norm(`${e.getAttribute('aria-label') || ''} ${e.getAttribute('title') || ''} ${e.textContent || ''} ${e.getAttribute('data-id') || ''}`);
        return { e, label, kind: classify(label, r), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
      })
      .filter((c) => c.kind === wanted)
      .sort((a, b) => {
        if (wanted === 'close') return scoreClose(b) - scoreClose(a);
        return a.rect.y - b.rect.y || b.rect.x - a.rect.x;
      });
    const hit = candidates[0];
    if (!hit) return { ok: false, reason: 'command-not-found', kind: wanted };
    hit.e.click();
    return { ok: true, kind: wanted, clicked: hit.label, rect: hit.rect };

    function classify(label, rect) {
      if (/^done$/i.test(label) || /\bdone\b/i.test(label)) return 'done';
      if (/discard|cancel changes|revert/i.test(label)) return 'discard';
      if (/close|dismiss|cancel|^x$|back/i.test(label) || (rect.top < 120 && rect.left > window.innerWidth * 0.65)) return 'close';
      return 'other';
    }
    function scoreClose(c) {
      return Number(/close edit address/i.test(c.label)) * 100 + Number(/close|dismiss|^x$/i.test(c.label)) * 40 - Number(/search|create new record|back|more commands/i.test(c.label)) * 50 + c.rect.x / 1000;
    }
    function findEditorRoot() {
      const command = [...document.querySelectorAll('button,[role="button"],[aria-label]')]
        .filter(visible)
        .find((e) => /close edit address dialog|^done$|^discard$/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      if (!command) return null;
      let node = command.parentElement;
      let best = null;
      while (node && node !== document.body) {
        const r = node.getBoundingClientRect();
        if (r.width > window.innerWidth * 0.65 && r.height > window.innerHeight * 0.45) best = node;
        node = node.parentElement;
      }
      return best;
    }
  }, kind).catch((e) => ({ ok: false, kind, error: String(e?.message || e) }));
  await page.waitForTimeout(800);
  return clicked;
}

async function probeAddressPencilDismissCommand(page, kind) {
  const before = await readAddressPencilDialogFields(page, { includeCommands: true });
  const clicked = await clickAddressPencilCommand(page, kind);
  return { ok: Boolean(before.ok && clicked.ok), kind, before, clicked };
}

async function ensureAddressPencilClosed(page) {
  const close = await clickAddressPencilCommand(page, 'close').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  const discard = close.ok ? { ok: true, skipped: 'closed' } : await clickAddressPencilCommand(page, 'discard').catch((e) => ({ ok: false, error: String(e?.message || e) }));
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
  return { ok: close.ok || discard.ok, close, discard };
}

async function readAddressEditorState(page, fieldName) {
  return page.evaluate((field) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const roots = [
      ...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="listbox"],[data-id*="Address"],[data-id*="address"]'),
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`),
    ].filter(Boolean);
    const editables = [...new Set(roots.flatMap((root) => [...root.querySelectorAll('textarea,input,[contenteditable="true"],[role="textbox"],[role="combobox"],[role="searchbox"]')]))]
      .filter(visible)
      .map((e) => ({
        dataId: e.getAttribute('data-id') || null,
        aria: e.getAttribute('aria-label') || null,
        placeholder: e.getAttribute('placeholder') || null,
        role: e.getAttribute('role') || null,
        tag: e.tagName,
        value: 'value' in e ? e.value : norm(e.textContent),
      }));
    return { ok: editables.length > 0, field, editables };
  }, fieldName).catch((e) => ({ ok: false, field: fieldName, error: String(e?.message || e) }));
}

async function readAddressInputSuggestions(page, query) {
  return page.evaluate((needle) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const tokens = norm(needle).split(/[\s,]+/).filter((t) => t.length > 2).slice(0, 4);
    const candidates = [...document.querySelectorAll('[role="option"],[role="menuitem"],li,button,[role="button"],[data-id*="suggest" i],[aria-label*="address" i]')]
      .filter(visible)
      .map((e) => {
        const r = e.getBoundingClientRect();
        const text = norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`);
        const tokenHits = tokens.filter((t) => text.toLowerCase().includes(t.toLowerCase())).length;
        const looksAddress = /\b\d{1,6}\b.*\b(st|street|ave|avenue|way|road|rd|drive|dr|lane|ln|blvd|boulevard)\b/i.test(text);
        return {
          text,
          role: e.getAttribute('role') || null,
          dataId: e.getAttribute('data-id') || null,
          aria: e.getAttribute('aria-label') || null,
          x: Math.round(r.x + r.width / 2),
          y: Math.round(r.y + r.height / 2),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          score: tokenHits * 10 + Number(looksAddress) * 8 + Number(/option|menuitem/i.test(e.getAttribute('role') || '')) * 4,
        };
      })
      .filter((c) => c.text && c.score > 0 && !/^edit address$/i.test(c.text))
      .sort((a, b) => b.score - a.score || a.rect.y - b.rect.y);
    return { ok: candidates.length > 0, query: needle, items: candidates.slice(0, 10) };
  }, query).catch((e) => ({ ok: false, query, error: String(e?.message || e), items: [] }));
}

async function tapAddressSuggestion({ controls }, suggestion) {
  if (!suggestion?.x || !suggestion?.y) return { ok: false, reason: 'suggestion-has-no-coordinates', suggestion };
  await controls._touch(suggestion.x, suggestion.y);
  return { ok: true, selectedText: suggestion.text, target: suggestion };
}

async function captureAddressAttributes(page) {
  return page.evaluate(() => {
    const P = window.Xrm?.Page;
    const names = [];
    try {
      P?.data?.entity?.attributes?.forEach?.((a) => {
        const name = a.getName?.();
        if (name && /(address|latitude|longitude|postal|city|state|country|county)/i.test(name)) names.push(name);
      });
    } catch {}
    const values = {};
    for (const name of names) {
      try {
        const attr = P.getAttribute(name);
        values[name] = { type: attr?.getAttributeType?.() || null, value: attr?.getValue?.() ?? null };
      } catch {}
    }
    return { ok: true, names, values };
  }).catch((e) => ({ ok: false, error: String(e?.message || e), names: [], values: {} }));
}

async function restoreAddressAttributes(page, snapshot) {
  if (!snapshot?.values) return { ok: false, reason: 'no-baseline-snapshot' };
  return page.evaluate((baseline) => {
    const P = window.Xrm?.Page;
    const results = {};
    for (const [name, entry] of Object.entries(baseline.values || {})) {
      try {
        const attr = P?.getAttribute?.(name);
        if (!attr) {
          results[name] = { ok: false, reason: 'attribute-not-found' };
          continue;
        }
        attr.setValue(entry.value ?? null);
        attr.fireOnChange?.();
        results[name] = { ok: true, value: attr.getValue?.() ?? null };
      } catch (e) {
        results[name] = { ok: false, error: String(e?.message || e) };
      }
    }
    return { ok: Object.values(results).every((r) => r.ok), dirty: P?.data?.entity?.getIsDirty?.() ?? null, results };
  }, snapshot).catch((e) => ({ ok: false, error: String(e?.message || e) }));
}

function valueChanged(before, after) {
  return JSON.stringify(before ?? null) !== JSON.stringify(after ?? null);
}

function validateAddressInputWriteback(state, expected) {
  if (!expected) return { ok: false, reason: 'no-expected-written-value' };
  const hay = `${state?.attr?.value ?? ''} ${state?.text ?? ''} ${(state?.inputs || []).map((i) => i.value).join(' ')}`;
  return { ok: hay.toLowerCase().includes(String(expected).toLowerCase()), expected, observed: hay.slice(0, 500) };
}
