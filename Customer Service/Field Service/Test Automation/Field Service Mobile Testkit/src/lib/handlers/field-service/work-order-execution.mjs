import { basename } from 'node:path';
import { existsSync } from 'node:fs';
import { actionFailure, actionSuccess } from '../../core/result.mjs';
import {
  BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS,
  createCurrentSpecialistFormRecord,
  openSpecialistNewCommand,
  refreshSpecialistControl,
  scrollSpecialistControlIntoView,
  waitForSpecialistControl,
  waitForSpecialistControlRowText,
} from './field-service-specialist-controls.mjs';
import {
  readServiceTaskViewControlState,
  toggleServiceTaskCompletionByCircle,
} from './service-task-view-control.mjs';

export class WorkOrderExecutionHandler {
  constructor({ page, form, controls, chrome, device }) {
    this.bindRuntime({ page, form, controls, chrome, device });
    this.serviceTasks = {
      complete: (options = {}) => this.completeServiceTasks(options),
    };
    this.products = {
      add: (options = {}) => this.addProduct(options),
    };
    this.notes = {
      addText: (text, options = {}) => this.addTextNote(text, options),
      addFile: (options = {}) => this.addFileNote(options),
    };
  }

  bindRuntime({
    page = this.page,
    form = this.form,
    controls = this.controls,
    chrome = this.chrome,
    device = this.device,
  } = {}) {
    this.page = page;
    this.form = form;
    this.controls = controls;
    this.chrome = chrome;
    this.device = device;
    return this;
  }

  async completeServiceTasks({ count = 2, tasks = [], timeoutMs = 45_000 } = {}) {
    const service = await this.form.openTab('Service');
    if (!service.ok) return actionFailure('booking-service-tab-unavailable', { service });
    const completed = [];
    for (let index = 0; index < count; index++) {
      const state = await readServiceTaskViewControlState(this.page);
      if (!state.ok) return actionFailure('service-task-control-unavailable', { state, completed });
      const requested = tasks[index];
      const requestedCandidate = requested
        ? state.rows.find((row) => rowMatches(row, requested) && row.completionTarget?.interactable)
        : null;
      const candidate = requestedCandidate ||
        state.rows.find((row) => row.completionTarget?.interactable && row.completed !== true);
      if (!candidate) {
        return actionFailure('incomplete-service-task-unavailable', {
          requested,
          completed,
          rows: state.rows,
        });
      }
      const matchedRequested = Boolean(requestedCandidate);
      const result = await toggleServiceTaskCompletionByCircle(this.page, {
        taskName: matchedRequested ? requested.name : candidate.text,
        recordId: matchedRequested ? requested.id : null,
        timeoutMs,
      });
      if (!result.ok) {
        return actionFailure('service-task-completion-failed', {
          requested,
          candidate,
          result,
          completed,
        });
      }
      completed.push({
        id: matchedRequested ? requested.id : null,
        name: matchedRequested ? requested.name : candidate.text,
        requested: requested || null,
        matchedRequested,
        before: result.before,
        after: result.after,
      });
    }
    return actionSuccess({ completed, count: completed.length });
  }

  async addProduct({ workOrderId = null, timeoutMs = 45_000 } = {}) {
    const service = await this.form.openTab('fstab_service');
    if (!service.ok) return actionFailure('booking-service-tab-unavailable', { service });
    const control = BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.productView;
    const scrolled = await scrollSpecialistControlIntoView(this.page, control);
    const ready = await waitForSpecialistControl(this.page, control, {
      timeoutMs: Math.min(timeoutMs, 20_000),
    });
    if (!ready.ok) {
      return actionFailure('work-order-product-control-unavailable', {
        service,
        scrolled,
        ready,
      });
    }
    const opened = await openSpecialistNewCommand(this.page, control, timeoutMs);
    if (!opened.ok) {
      return actionFailure('work-order-product-new-command-failed', {
        service,
        scrolled,
        ready,
        opened,
      });
    }
    const created = await createCurrentSpecialistFormRecord(this.page, control, { workOrderId });
    if (!created.ok) return actionFailure('work-order-product-create-failed', { opened, created });
    if (/webapi/i.test(created.route || '')) {
      return actionFailure('work-order-product-visible-create-not-confirmed', { opened, created });
    }

    const recovered = await this.#returnToBookingService();
    if (!recovered.ok) return actionFailure('booking-service-return-failed', { opened, created, recovered });
    await refreshSpecialistControl(this.page, control).catch(() => {});
    const visible = await waitForSpecialistControlRowText(
      this.page,
      control,
      created.displayName || created.name,
      timeoutMs,
    );
    return visible.ok
      ? actionSuccess({ opened, created, recovered, visible })
      : actionFailure('created-work-order-product-not-visible', { opened, created, recovered, visible });
  }

  async addTextNote(text, { timeoutMs = 30_000 } = {}) {
    if (!String(text || '').trim()) return actionFailure('note-text-required');
    const ready = await this.#openNoteComposer({ expectedEvidence: text });
    if (!ready.ok) return ready;
    const filled = await fillNoteComposer(this.page, text);
    if (!filled.ok) return actionFailure('note-composer-input-unavailable', { ready, filled });
    const saved = await saveNoteComposer(this.page, timeoutMs);
    if (!saved.ok) return actionFailure('text-note-save-failed', { text, ready, filled, saved });
    const visible = await waitForNewNoteEvidence(
      this.page,
      text,
      ready.evidenceBefore?.count || 0,
      timeoutMs,
    );
    return visible.ok
      ? actionSuccess({ text, ready, filled, saved, visible })
      : actionFailure('text-note-not-visible', { text, ready, filled, saved, visible });
  }

  async addFileNote({ path, text = '', timeoutMs = 45_000 } = {}) {
    if (!path || !existsSync(path)) return actionFailure('note-file-unavailable', { path });
    const filename = basename(path);
    const remotePath = `/sdcard/Download/${filename}`;
    this.device.adbCmd(['push', path, remotePath]);
    const ready = await this.#openNoteComposer({
      expectedEvidence: filename,
      allowEditorError: true,
    });
    if (!ready.ok) return ready;
    if (text) {
      const filled = await fillNoteComposer(this.page, text);
      if (!filled.ok) return actionFailure('note-composer-input-unavailable', { ready, filled });
    }
    await this.page.keyboard.press('Escape').catch(() => {});
    await this.page.waitForTimeout(500);
    const attachmentSelector =
      '[data-id="notescontrol-attachment_action"],' +
      '[data-id="notescontrol-create_module_placeholderadditional_actionsattachment_action"]';
    await this.page.locator(attachmentSelector).first().scrollIntoViewIfNeeded().catch(() => {});
    const attachment = await waitForVisibleCentre(
      this.page,
      attachmentSelector,
      10_000,
    );
    if (!attachment) return actionFailure('note-attachment-action-unavailable', { ready });
    await this.controls.tapCoordinates(attachment.x, attachment.y);
    const picked = await pickAndroidDocument(this.device, filename, timeoutMs);
    if (!picked.ok) return actionFailure('android-file-picker-failed', { ready, picked, filename });
    const saved = await saveNoteComposer(this.page, timeoutMs);
    if (!saved.ok) {
      return actionFailure('file-note-save-failed', { path, remotePath, filename, ready, picked, saved });
    }
    const visible = await waitForNewNoteEvidence(
      this.page,
      filename,
      ready.evidenceBefore?.count || 0,
      timeoutMs,
    );
    return visible.ok
      ? actionSuccess({ path, remotePath, filename, ready, picked, saved, visible })
      : actionFailure('file-note-not-visible', {
          path,
          remotePath,
          filename,
          ready,
          picked,
          saved,
          visible,
        });
  }

  async #openNoteComposer({
    expectedEvidence = null,
    allowEditorError = false,
  } = {}) {
    const notes = await this.form.openTab('fstab_Timeline');
    if (!notes.ok) return actionFailure('booking-timeline-tab-unavailable', { notes });
    const evidenceBefore = expectedEvidence
      ? await readNoteEvidenceMatches(this.page, expectedEvidence)
      : null;
    const composer = await openTimelineNoteComposer(this.page, this.controls, 15_000);
    if (!composer.ok) {
      const surface = await readNotesSurface(this.page, notes.name);
      return actionFailure('note-composer-unavailable', { notes, composer, surface });
    }
    if (composer.editorError && !allowEditorError) {
      const offlineTitleAvailable = await this.page.locator([
        'input[aria-label="Create a Note title"]:visible',
        'input[id^="create_note_"][id*="_title"]:visible',
        'input[placeholder="Title"]:visible',
      ].join(',')).first().count();
      if (offlineTitleAvailable) {
        return actionSuccess({
          notes,
          composer,
          evidenceBefore,
          editorFallback: 'offline-title',
        });
      }
      const surface = await readNotesSurface(this.page, notes.name);
      return actionFailure('note-editor-control-error', {
        notes,
        composer,
        surface,
      });
    }
    return actionSuccess({ notes, composer, evidenceBefore });
  }

  async #returnToBookingService() {
    let context = await this.form.context();
    if (context.ok && context.entity === 'bookableresourcebooking') {
      const service = await this.form.openTab('Service');
      return service.ok ? actionSuccess({ backs: 0, service }) : service;
    }
    for (let backs = 1; backs <= 3; backs++) {
      const routed = await this.chrome.route({ surface: 'header' });
      let back;
      if (routed.ok) {
        back = await routed.handler.back();
      } else {
        try {
          this.device.shell('input keyevent 4');
          back = actionSuccess({ route: 'android-back-fallback' });
        } catch (error) {
          back = actionFailure('android-back-fallback-failed', {
            error: String(error?.message || error),
          });
        }
      }
      if (!back.ok) return actionFailure('header-back-failed', { routed, back, backs });
      await this.page.waitForTimeout(750);
      context = await this.form.context();
      if (context.ok && context.entity === 'bookableresourcebooking') {
        const service = await this.form.openTab('fstab_service');
        return service.ok
          ? actionSuccess({ backs, routed, back, service })
          : actionFailure('booking-service-tab-unavailable', { backs, service });
      }
    }
    return actionFailure('booking-form-return-timeout', { context });
  }
}

function rowMatches(row, task) {
  const hay = `${row.text || ''} ${row.aria || ''}`.toLowerCase();
  return Boolean(task?.name && hay.includes(String(task.name).toLowerCase()));
}

async function fillNoteComposer(page, text, { timeoutMs = 10_000 } = {}) {
  const richTextInput = page.locator([
    '[data-id^="notescontrol-create_module"] textarea:visible',
    '[data-id^="notescontrol-create_module"] [contenteditable="true"]:visible',
    'textarea[aria-label*="note" i]:visible',
    '[contenteditable="true"][aria-label*="note" i]:visible',
  ].join(',')).first();
  const titleInput = page.locator([
    'input[aria-label="Create a Note title"]:visible',
    'input[id^="create_note_"][id*="_title"]:visible',
    'input[placeholder="Title"]:visible',
  ].join(',')).first();
  const started = Date.now();
  let input = null;
  let route = null;
  while (Date.now() - started < timeoutMs) {
    if (await richTextInput.count()) {
      input = richTextInput;
      route = 'rich-text';
      break;
    }
    if (await titleInput.count()) {
      input = titleInput;
      route = 'offline-title';
      break;
    }
    await page.waitForTimeout(250);
  }
  if (!input) return actionFailure('note-input-not-found', {
    elapsedMs: Date.now() - started,
  });
  const tag = await input.evaluate((element) => element.tagName.toLowerCase());
  if (tag === 'textarea' || tag === 'input') await input.fill(String(text));
  else {
    await input.click();
    await page.keyboard.insertText(String(text));
  }
  return actionSuccess({
    route,
    textLength: String(text).length,
    elapsedMs: Date.now() - started,
  });
}

async function saveNoteComposer(page, timeoutMs) {
  const button = page.locator([
    '[data-id^="notescontrol-create_module"][data-id*="save" i]:visible',
    'button[aria-label="Add note" i]:visible',
    'button[aria-label="Save" i]:visible',
    'button:has-text("Add note"):visible',
  ].join(',')).first();
  if (!await button.count()) return actionFailure('note-save-command-unavailable');
  await button.click();
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const placeholder = await visibleCentre(
      page,
      '[data-id="notescontrol-create_module_placeholder"],' +
        '[data-id^="notescontrol-create_module"][data-id*="placeholder"]',
    );
    if (placeholder) return actionSuccess({ elapsedMs: Date.now() - started });
    await page.waitForTimeout(300);
  }

  return actionFailure('note-save-settle-timeout', { elapsedMs: Date.now() - started });
}

async function waitForNewNoteEvidence(page, expected, baselineCount, timeoutMs) {
  const started = Date.now();
  let matches = null;
  while (Date.now() - started < timeoutMs) {
    matches = await readNoteEvidenceMatches(page, expected);
    if (matches.count > baselineCount) {
      return actionSuccess({
        expected,
        baselineCount,
        count: matches.count,
        elapsedMs: Date.now() - started,
        matches: matches.matches,
      });
    }
    await page.waitForTimeout(300);
  }
  return actionFailure('new-note-evidence-timeout', {
    expected,
    baselineCount,
    elapsedMs: Date.now() - started,
    matches,
  });
}

async function readNoteEvidenceMatches(page, expected) {
  return page.evaluate((needle) => {
    const normalizedNeedle = String(needle || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const roots = [...document.querySelectorAll(
      '[data-id*="notescontrol" i],[data-id*="timeline" i],[aria-label*="timeline" i]',
    )].filter(visible);
    const scope = roots.length ? roots : [document.body];
    const candidates = new Set();
    for (const root of scope) {
      if (root !== document.body) candidates.add(root);
      for (const element of root.querySelectorAll('[data-id],a,button,[role],span,div')) {
        if (visible(element)) candidates.add(element);
      }
    }
    const matches = [...candidates].map((element) => {
      const text = normalize(element.innerText || element.textContent);
      const aria = normalize(element.getAttribute('aria-label'));
      const title = normalize(element.getAttribute('title'));
      const haystack = `${text} ${aria} ${title}`.toLowerCase();
      if (!normalizedNeedle || !haystack.includes(normalizedNeedle)) return null;
      return {
        tag: element.tagName.toLowerCase(),
        dataId: element.getAttribute('data-id'),
        text: text.slice(0, 500),
        aria: aria || null,
        title: title || null,
      };
    }).filter(Boolean);
    return { count: matches.length, matches: matches.slice(0, 10) };
  }, expected);
}

async function openTimelineNoteComposer(page, controls, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const state = await page.evaluate(() => {
      const visible = (element) => {
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const save = document.querySelector('[data-id="notescontrol-undefinedsave_button"]');
      const editorError = document.querySelector(
        '[data-id="notescontrol.RichTextEditorControl_Container_container_error"]',
      );
      const enter = [...document.querySelectorAll('button,[role="button"]')]
        .find((element) => element.getAttribute('aria-label') === 'Enter a note...');
      const noteMenu = document.querySelector(
        '[data-id="notescontrol-createNewRecord_flyoutMenuItem_notes"]',
      );
      const add = document.querySelector('[data-id="notescontrol-action_bar_add_command"]');
      const target = [enter, noteMenu, add].find(visible);
      const box = target?.getBoundingClientRect();
      return {
        open: visible(save),
        editorError: visible(editorError)
          ? String(editorError.innerText || editorError.textContent || '').trim()
          : null,
        action: target ? {
          x: Math.round(box.left + box.width / 2),
          y: Math.round(box.top + box.height / 2),
          dataId: target.getAttribute('data-id'),
          aria: target.getAttribute('aria-label'),
        } : null,
      };
    });
    if (state.open) {
      return actionSuccess({
        editorError: state.editorError,
        elapsedMs: Date.now() - started,
      });
    }
    if (state.action) {
      await controls.tapCoordinates(state.action.x, state.action.y);
      await page.waitForTimeout(500);
      continue;
    }
    await page.waitForTimeout(300);
  }
  return actionFailure('timeline-note-composer-timeout', {
    elapsedMs: Date.now() - started,
  });
}

async function readNotesSurface(page, tabName) {
  return page.evaluate((name) => {
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const panel = document.querySelector(`[data-id="tabpanel-${CSS.escape(name)}"]`);
    const candidates = [...document.querySelectorAll(
      '[data-id*="note" i],[data-id*="timeline" i],[aria-label*="note" i],[aria-label*="timeline" i]',
    )];
    return {
      tabName: name,
      panel: panel ? {
        dataId: panel.getAttribute('data-id'),
        text: normalize(panel.innerText || panel.textContent).slice(0, 1000),
        scrollTop: panel.scrollTop,
        scrollHeight: panel.scrollHeight,
        clientHeight: panel.clientHeight,
      } : null,
      candidates: candidates.slice(0, 80).map((element) => ({
        tag: element.tagName.toLowerCase(),
        dataId: element.getAttribute('data-id'),
        aria: element.getAttribute('aria-label'),
        text: normalize(element.innerText || element.textContent).slice(0, 300),
      })),
    };
  }, tabName);
}

export async function pickAndroidDocument(device, filename, timeoutMs) {
  const started = Date.now();
  let lastNodes = [];
  let downloadsRequestedAt = null;
  let searchRequested = false;
  const filenameStem = filename.replace(/\.[^.]+$/, '');
  while (Date.now() - started < timeoutMs) {
    lastNodes = dumpAndroidNodes(device);
    const focus = device.readInteractiveState().focus;
    const target = bestAndroidFilenameNode(lastNodes, filename, filenameStem);
    if (isAndroidDocumentPreview(lastNodes, focus)) {
      device.shell('input keyevent KEYCODE_BACK');
      await delay(750);
      continue;
    }
    if (!target) {
      const inDownloads = lastNodes.some((node) =>
        /breadcrumb_text$/.test(node.resourceId) &&
        /^downloads?$/i.test(node.text || node.description)
      );
      const searchInput = lastNodes.find((node) =>
        /search_src_text$/.test(node.resourceId)
      );
      if (searchInput?.bounds && !searchRequested) {
        const query = filenameStem.replace(/[^a-zA-Z0-9._-]/g, '');
        if (query) {
          device.shell(`input tap ${searchInput.bounds.cx} ${searchInput.bounds.cy}`);
          device.shell(`input text "${query}"`);
          searchRequested = true;
          await delay(1_000);
          continue;
        }
      }
      if (inDownloads && !searchRequested) {
        const search = lastNodes.find((node) =>
          /^search$/i.test(node.text || node.description)
        );
        if (search?.bounds) {
          device.shell(`input tap ${search.bounds.cx} ${search.bounds.cy}`);
          await delay(500);
          continue;
        }
      }
      if (!inDownloads && !downloadsRequestedAt) {
        const showRoots = lastNodes.find((node) =>
          /^show roots$/i.test(node.text || node.description)
        );
        if (showRoots?.bounds) {
          device.shell(`input tap ${showRoots.bounds.cx} ${showRoots.bounds.cy}`);
          await delay(500);
          continue;
        }
      }
      const downloads = lastNodes.find((node) =>
        node.resourceId === 'android:id/title' &&
        /^(downloads?|download)$/i.test(node.text || node.description)
      );
      if (downloads?.bounds && !inDownloads) {
        device.shell(`input tap ${downloads.bounds.cx} ${downloads.bounds.cy}`);
        downloadsRequestedAt = Date.now();
        await delay(500);
        continue;
      }
      if (
        downloadsRequestedAt &&
        !inDownloads &&
        Date.now() - downloadsRequestedAt > 3_000
      ) {
        downloadsRequestedAt = null;
      }
    }
    if (target?.bounds) {
      const tapTarget = smallestClickableContainer(lastNodes, target) || target;
      device.shell(`input tap ${tapTarget.bounds.cx} ${tapTarget.bounds.cy}`);
      const remainingMs = Math.max(0, timeoutMs - (Date.now() - started));
      const returned = await waitForAndroidFocus(
        device,
        device.pkg,
        Math.min(15_000, remainingMs),
      );
      if (returned.ok) {
        return actionSuccess({ filename, target, tapTarget, returned });
      }
    }
    await delay(500);
  }
  return actionFailure('file-not-found-in-picker', {
    filename,
    visible: lastNodes
      .filter((node) => node.text || node.description)
      .slice(0, 60),
  });
}

function isAndroidDocumentPreview(nodes, focus) {
  return /com\.google\.android\.apps\.viewer\.ProjectorActivity/i.test(focus) ||
    nodes.some((node) =>
      /^(?:add to drive|open with)$/i.test(node.text || node.description) ||
      /unable to preview file/i.test(node.text || node.description)
    );
}

function smallestClickableContainer(nodes, target) {
  if (!target?.bounds) return null;
  return nodes
    .filter((node) =>
      node.clickable &&
      node.bounds &&
      node.bounds.x1 <= target.bounds.x1 &&
      node.bounds.y1 <= target.bounds.y1 &&
      node.bounds.x2 >= target.bounds.x2 &&
      node.bounds.y2 >= target.bounds.y2
    )
    .sort((left, right) => boundsArea(left.bounds) - boundsArea(right.bounds))[0] || null;
}

function boundsArea(bounds) {
  return Math.max(0, bounds.x2 - bounds.x1) * Math.max(0, bounds.y2 - bounds.y1);
}

function androidNodeMatchesFilename(node, filename, filenameStem) {
  return androidFilenameMatchScore(node, filename, filenameStem) > 0;
}

function bestAndroidFilenameNode(nodes, filename, filenameStem) {
  return nodes
    .filter((node) => node.bounds)
    .map((node) => ({
      node,
      score: androidFilenameMatchScore(node, filename, filenameStem),
    }))
    .filter((candidate) => candidate.score > 0)
    .sort((left, right) => right.score - left.score)[0]?.node || null;
}

function androidFilenameMatchScore(node, filename, filenameStem) {
  const labels = [node.text, node.description]
    .map((value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean);
  const expected = filename.toLowerCase();
  const stem = filenameStem.toLowerCase();
  const distinctivePrefix = stem.slice(0, Math.min(stem.length, 32));
  return labels.reduce((score, label) => {
    if (/^preview the file\b/i.test(label)) return score;
    if (label === expected) return Math.max(score, 4);
    if (label === stem) return Math.max(score, 3);
    if (label.includes(expected)) return Math.max(score, 2);
    if (distinctivePrefix.length >= 16 && label.includes(distinctivePrefix)) {
      return Math.max(score, 1);
    }
    return score;
  }, 0);
}

async function waitForAndroidFocus(device, packageName, timeoutMs) {
  const started = Date.now();
  let focus = '';
  while (Date.now() - started < timeoutMs) {
    focus = device.readInteractiveState().focus;
    if (focus.includes(packageName)) return actionSuccess({ focus });
    await delay(250);
  }
  return actionFailure('android-focus-not-restored', { focus, packageName });
}

function dumpAndroidNodes(device) {
  let xml = device.shell('uiautomator dump /dev/tty 2>/dev/null');
  if (!xml.includes('<hierarchy')) {
    device.shell('rm -f /sdcard/fsm-note-picker.xml');
    device.shell('uiautomator dump /sdcard/fsm-note-picker.xml');
    xml = device.shell('cat /sdcard/fsm-note-picker.xml');
  }
  return [...String(xml).matchAll(/<node\b([^>]*)\/?>/g)].map((match) => {
    const attrs = {};
    for (const attribute of match[1].matchAll(/([\w:-]+)="([^"]*)"/g)) {
      attrs[attribute[1]] = decodeXml(attribute[2]);
    }
    return {
      text: attrs.text || '',
      description: attrs['content-desc'] || '',
      resourceId: attrs['resource-id'] || '',
      className: attrs.class || '',
      clickable: attrs.clickable === 'true',
      bounds: parseBounds(attrs.bounds),
    };
  });
}

function parseBounds(value) {
  const match = String(value || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  const [x1, y1, x2, y2] = match.slice(1).map(Number);
  return {
    x1,
    y1,
    x2,
    y2,
    cx: Math.round((x1 + x2) / 2),
    cy: Math.round((y1 + y2) / 2),
  };
}

function decodeXml(value) {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function waitForVisibleCentre(page, selector, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const centre = await visibleCentre(page, selector);
    if (centre) return centre;
    await page.waitForTimeout(250);
  }
  return null;
}

async function visibleCentre(page, selector) {
  return page.evaluate((query) => {
    const candidates = [...document.querySelectorAll(query)];
    for (const element of candidates) {
      const rect = element.getBoundingClientRect();
      if (
        rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight
      ) {
        return {
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + rect.height / 2),
          dataId: element.getAttribute('data-id'),
        };
      }
    }
    return null;
  }, selector);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
