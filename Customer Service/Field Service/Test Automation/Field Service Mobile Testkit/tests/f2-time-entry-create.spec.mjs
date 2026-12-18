// f2-time-entry-create.spec.mjs — Field Service Mobile Time Entry creation.

import { test, expect } from './fixtures.mjs';
import {
  dataverseRequest,
  discardCreateForm,
  readFixtureConfig,
  readGridInventory,
  saveCreateForm,
} from '../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

const ENTITY = 'msdyn_timeentry';
const ENTITY_SET = 'msdyn_timeentries';
let fixture;

test.setTimeout(300_000);

test('creates a Time Entry through the mobile Quick Create form', async ({ fsm, fsmStep, fsmModal }, testInfo) => {
  const { page, form } = fsm;
  const description = `FSM Time Entry ${new Date().toISOString()}`;
  let createdId = null;

  try {
    const startupRecovery = await recoverStaleTimeEntryUi(fsm);
    await attachJson(testInfo, 'time-entry-startup-recovery', startupRecovery);
    expect(startupRecovery.ok, `stale Time Entry UI is cleared: ${JSON.stringify(startupRecovery)}`).toBeTruthy();

    await fsmStep('open Time Entries from the sitemap', async () => {
      await fsm.cleanupDirtyFormBeforeNavigation();
      const routed = await fsm.list.openSitemapTable(ENTITY);
      await attachJson(testInfo, 'time-entry-list-route', routed);
      expect(routed.ok, `Time Entries sitemap route opens: ${JSON.stringify(routed)}`).toBeTruthy();
      expect(
        ['powerapps-grid-control', 'readonly-grid-control'].includes(routed.route),
        `Time Entries uses a supported list route: ${JSON.stringify(routed)}`
      ).toBeTruthy();
    });

    await fsmStep('inventory the Time Entries surface', async () => {
      const inventory = await readGridInventory(page);
      await attachJson(testInfo, 'time-entry-grid-inventory', inventory);
      const surface = inventory.grids.find((item) =>
        item.domIdentity?.parentEntity === ENTITY ||
        item.dataId === 'entity_control_container'
      );
      expect(surface, `Time Entries rendered surface is inventoried: ${JSON.stringify(inventory)}`).toBeTruthy();
    });

    await fsmModal('create the Time Entry in Quick Create', {
      route: 'dialog-record-picker',
      routes: ['dialog-native-date-picker', 'dialog-native-time-picker'],
    }, async ({ step }) => {
      await step('open Time Entry from global quick create', async () => {
        const routed = await fsm.chrome.route({ surface: 'create' });
        expect(routed.ok, `quick create route is available: ${JSON.stringify(routed)}`).toBeTruthy();
        const opened = await routed.handler.open();
        await attachJson(testInfo, 'time-entry-quick-create-open', opened);
        expect(opened.ok, `quick create opens: ${JSON.stringify(opened)}`).toBeTruthy();
        const selected = await selectQuickCreateTimeEntry(page);
        await attachJson(testInfo, 'time-entry-quick-create-selection', selected);
        expect(selected.ok, `Time Entry quick create option is selected: ${JSON.stringify(selected)}`).toBeTruthy();
      });

      await step('validate the Time Entry create form contract', async () => {
        const context = await waitForCreateContext(form, ENTITY);
        const state = await readCreateFormState(page);
        await attachJson(testInfo, 'time-entry-create-form', { context, state });
        expect(context.ok, `Time Entry create form opens: ${JSON.stringify(context)}`).toBeTruthy();
        expect(state.ok, `Time Entry create form renders: ${JSON.stringify(state)}`).toBeTruthy();
        for (const field of ['msdyn_start', 'msdyn_end', 'msdyn_duration', 'msdyn_type', 'msdyn_bookableresource']) {
          expect(
            state.fields.some((item) => item.field === field),
            `Time Entry create form renders required field ${field}: ${JSON.stringify(state.fields)}`
          ).toBeTruthy();
        }
      });

      await step('fill the Time Entry through routed field handlers', async () => {
        const start = new Date(Date.now() + 15 * 60_000);
        start.setSeconds(0, 0);
        const end = new Date(start.getTime() + 60 * 60_000);
        const results = {
          start: await fsm.field.set('msdyn_start', start),
          end: await fsm.field.set('msdyn_end', end),
          duration: await fsm.field.set('msdyn_duration', 60),
          description: await fsm.field.set('msdyn_description', description),
        };
        await attachJson(testInfo, 'time-entry-field-results', results);
        for (const [field, result] of Object.entries(results)) {
          expect(result.ok, `${field} is set through its routed handler: ${JSON.stringify(result)}`).toBeTruthy();
        }
        const state = await readCreateFormState(page);
        await attachJson(testInfo, 'time-entry-filled-form', state);
        expect(results.start.value).toBeTruthy();
        expect(results.end.value).toBeTruthy();
        expect(Number(results.duration.value)).toBe(60);
        expect(results.description.value).toBe(description);
      });

      await step('save the Time Entry through the visible Quick Create command', async () => {
        const saved = await saveCreateForm(page);
        await attachJson(testInfo, 'time-entry-save', saved);
        expect(saved.ok, `Time Entry saves: ${JSON.stringify(saved)}`).toBeTruthy();
        createdId = saved.form?.id || null;
        expect(createdId, `saved Time Entry identity is available: ${JSON.stringify(saved)}`).toBeTruthy();
      });
    });

    await fsmStep('verify the Time Entry in Dataverse', async () => {
      const record = await readTimeEntry(createdId);
      await attachJson(testInfo, 'time-entry-server-record', record);
      expect(record.msdyn_timeentryid).toBe(createdId);
      expect(record.msdyn_description).toBe(description);
      expect(Number(record.msdyn_duration)).toBe(60);
      expect(record.msdyn_start).toBeTruthy();
      expect(record.msdyn_end).toBeTruthy();
      expect(Number.isFinite(Number(record.msdyn_type))).toBeTruthy();
      expect(record._msdyn_bookableresource_value).toBeTruthy();
    });
  } finally {
    if (createdId) {
      const cleanup = await deleteTimeEntry(createdId).catch((error) => ({
        ok: false,
        id: createdId,
        error: String(error?.message || error),
      }));
      await attachJson(testInfo, 'time-entry-cleanup', cleanup);
      expect(cleanup.ok, `created Time Entry is removed: ${JSON.stringify(cleanup)}`).toBeTruthy();
    } else {
      const cleanup = await recoverStaleTimeEntryUi(fsm).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
      await attachJson(testInfo, 'time-entry-ui-cleanup', cleanup);
    }
  }
});

async function selectQuickCreateTimeEntry(page) {
  const pattern = /time entr(?:y|ies)|entrée(?:s)? de temps/i;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    for (const role of ['menuitem', 'option', 'button']) {
      const target = page.getByRole(role, { name: pattern }).last();
      if (await target.count()) {
        const label = await target.getAttribute('aria-label').catch(() => null);
        await target.click({ timeout: 10_000 });
        await page.waitForTimeout(2_000);
        return { ok: true, label, role, scrollAttempts: attempt };
      }
    }
    const scrolled = await scrollQuickCreateOptions(page);
    if (!scrolled.ok) break;
    await page.waitForTimeout(250);
  }
  return page.evaluate(() => {
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    return {
      ok: false,
      reason: 'time-entry-quick-create-option-unavailable',
      available: [...document.querySelectorAll('[role="menuitem"],[role="option"],[role="dialog"] [role="button"]')]
        .map((element) => norm(element.getAttribute('aria-label') || element.innerText || element.textContent))
        .filter(Boolean),
    };
  });
}

async function scrollQuickCreateOptions(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const optionSelector = '[role="menuitem"],[role="option"],[role="dialog"] [role="button"]';
    const scores = new Map();
    for (const option of [...document.querySelectorAll(optionSelector)].filter(visible)) {
      for (let parent = option.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (parent.scrollHeight <= parent.clientHeight + 4) continue;
        const count = parent.querySelectorAll(optionSelector).length;
        if (count >= 5) scores.set(parent, Math.max(scores.get(parent) || 0, count));
      }
    }
    const target = [...scores.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].clientHeight - right[0].clientHeight)[0]?.[0];
    if (!target) return { ok: false, reason: 'quick-create-scroll-container-unavailable' };
    const before = target.scrollTop;
    target.scrollTop = Math.min(target.scrollHeight, before + Math.max(120, target.clientHeight * 0.8));
    target.dispatchEvent(new Event('scroll', { bubbles: true }));
    return {
      ok: target.scrollTop > before,
      before,
      after: target.scrollTop,
      clientHeight: target.clientHeight,
      scrollHeight: target.scrollHeight,
    };
  });
}

async function readCreateFormState(page) {
  return page.evaluate(() => {
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const root = [...document.querySelectorAll(
      '[data-id="editFormRoot"],[data-id*="quickCreate" i],[role="dialog"]'
    )].find(visible) || null;
    const entity = window.Xrm?.Page?.data?.entity;
    const fields = [...document.querySelectorAll('[data-id$="-FieldSectionItemContainer"]')]
      .filter(visible)
      .map((element) => {
        const field = (element.getAttribute('data-id') || '').replace(/-FieldSectionItemContainer$/, '');
        const attribute = window.Xrm?.Page?.getAttribute?.(field);
        return {
          field,
          text: norm(element.innerText || element.textContent).slice(0, 300),
          required: attribute?.getRequiredLevel?.() || null,
          value: attribute?.getValue?.() ?? null,
          inputs: [...element.querySelectorAll('input,textarea,[role="combobox"],[role="textbox"],button,[role="button"]')]
            .filter(visible)
            .map((input) => ({
              dataId: input.getAttribute('data-id'),
              aria: input.getAttribute('aria-label'),
              role: input.getAttribute('role'),
              type: input.getAttribute('type'),
              value: 'value' in input ? input.value : null,
              text: norm(input.textContent).slice(0, 120),
            })),
        };
      });
    return {
      ok: entity?.getEntityName?.() === 'msdyn_timeentry' && fields.length > 0,
      root: root
        ? {
            dataId: root.getAttribute('data-id'),
            role: root.getAttribute('role'),
          }
        : null,
      title: document.title,
      entity: entity?.getEntityName?.() || null,
      id: String(entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase() || null,
      dirty: entity?.getIsDirty?.() ?? null,
      fields,
    };
  });
}

async function recoverStaleTimeEntryUi(fsm) {
  const actions = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const routed = await fsm.dialogs.route().catch(() => null);
    if (routed?.route === 'dialog-unsaved-changes') {
      const discard = fsm.page.locator(
        '[role="button"][aria-label="Discard"]:visible, button[aria-label="Discard"]:visible'
      ).last();
      await discard.focus();
      await fsm.page.keyboard.press('Enter');
      actions.push({ route: routed.route, action: 'discard' });
      await fsm.page.waitForTimeout(700);
      continue;
    }
    if (['dialog-native-date-picker', 'dialog-native-time-picker'].includes(routed?.route)) {
      actions.push({ route: routed.route, action: await routed.handler.act('cancel') });
      await fsm.page.waitForTimeout(500);
      continue;
    }
    if (routed?.ok && routed.route !== 'dialog-record-picker') {
      return { ok: false, reason: 'unexpected-dialog-preserved', route: routed.route, actions };
    }

    const stale = await fsm.page.evaluate((entityName) => {
      const entity = window.Xrm?.Page?.data?.entity;
      if (!entity) return false;
      return entity.getEntityName?.() === entityName && !(entity.getId?.() || '').replace(/[{}]/g, '');
    }, ENTITY).catch(() => false);
    if (!stale) return { ok: true, actions };

    actions.push({ action: 'discard-create-form', result: await discardCreateForm(fsm.page) });
    await fsm.page.waitForTimeout(700);
  }
  return { ok: false, reason: 'stale-time-entry-ui-remains', actions };
}

async function readTimeEntry(id) {
  return dataverseRequest(
    {
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (time-entry-acceptance)',
    },
    `/${ENTITY_SET}(${id})?` +
      '$select=msdyn_timeentryid,msdyn_description,msdyn_start,msdyn_end,msdyn_duration,msdyn_type,_msdyn_bookableresource_value',
  );
}

async function deleteTimeEntry(id) {
  await dataverseRequest(
    {
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (time-entry-cleanup)',
    },
    `/${ENTITY_SET}(${id})`,
    { method: 'DELETE' },
  );
  try {
    const remaining = await readTimeEntry(id);
    return { ok: false, id, reason: 'record-still-exists', remaining };
  } catch (error) {
    const message = String(error?.message || error);
    if (/\(404 Not Found\)/i.test(message)) return { ok: true, id, absent: true };
    throw error;
  }
}

async function waitForCreateContext(form, entity, timeoutMs = 30_000) {
  const started = Date.now();
  let context = null;
  while (Date.now() - started < timeoutMs) {
    context = await form.context().catch(() => null);
    if (context?.ok && context.entity === entity && !context.id) {
      return { ...context, create: true };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { ok: false, reason: 'create-form-context-timeout', expected: entity, context };
}

async function attachJson(testInfo, name, value) {
  await testInfo.attach(name, {
    body: JSON.stringify(value, null, 2),
    contentType: 'application/json',
  });
}
