export async function readRelatedSurface(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return Boolean(rect && rect.width > 2 && rect.height > 2 &&
        element.getAttribute('aria-hidden') !== 'true' &&
        !element.closest('[aria-hidden="true"]'));
    };
    const summary = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        dataId: element.getAttribute('data-id') || null,
        aria: normalize(element.getAttribute('aria-label')) || null,
        text: normalize(element.innerText || element.textContent) || null,
        selected: element.getAttribute('aria-selected') === 'true',
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      };
    };
    const form = (() => {
      try {
        const xrm = window.Xrm?.Page;
        return {
          entity: xrm?.data?.entity?.getEntityName?.() || null,
          id: String(xrm?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase() || null,
          formId: String(xrm?.ui?.formSelector?.getCurrentItem?.()?.getId?.() || '')
            .replace(/[{}]/g, '').toLowerCase() || null,
        };
      } catch {
        return { entity: null, id: null, formId: null };
      }
    })();
    const tabs = [...document.querySelectorAll('[role="tab"]')].filter(visible);
    const relatedTab = tabs.find((tab) =>
      /^related$/i.test(normalize(tab.getAttribute('aria-label') || tab.textContent)) &&
      /^tablist-tab_related/i.test(tab.getAttribute('data-id') || '')
    ) || null;
    const selectedTab = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || null;
    const choices = [...document.querySelectorAll('[role="menuitem"][data-id^="form-tab-relatedEntity-"]')]
      .filter(visible)
      .map((item) => {
        const dataId = item.getAttribute('data-id');
        const navigationId = dataId.slice('form-tab-relatedEntity-'.length);
        const labelNode = item.querySelector(`[data-id="label_relatedEntity_${CSS.escape(navigationId)}"]`);
        const aria = normalize(item.getAttribute('aria-label'));
        const label = normalize(labelNode?.textContent || item.innerText || item.textContent);
        const group = aria && label && aria.startsWith(label)
          ? normalize(aria.slice(label.length))
          : null;
        return {
          id: navigationId,
          dataId,
          label,
          group,
        };
      });
    const activeRelatedTab = tabs.find((tab) =>
      tab.getAttribute('aria-selected') === 'true' &&
      /^tablist-nav/i.test(tab.getAttribute('data-id') || '')
    ) || null;
    const dataset = [...document.querySelectorAll('[data-id^="dataSetRoot_"]')]
      .filter(visible)[0] || null;
    return {
      ok: Boolean(form.entity && form.id),
      title: document.title,
      form,
      relatedTab: summary(relatedTab),
      selectedTab: summary(selectedTab),
      activeRelatedTab: summary(activeRelatedTab),
      choices,
      scope: dataset ? {
        dataId: dataset.getAttribute('data-id'),
        lpId: dataset.getAttribute('data-lp-id') || null,
      } : null,
    };
  });
}

export async function openRelatedMenu(page, { timeoutMs = 5_000 } = {}) {
  const started = Date.now();
  do {
    const result = await page.evaluate(() => {
      const existing = document.querySelector('[role="menuitem"][data-id^="form-tab-relatedEntity-"]');
      if (existing) return { ok: true, alreadyOpen: true };
      const tab = [...document.querySelectorAll('[role="tab"]')].find((element) =>
        /^related$/i.test(String(element.getAttribute('aria-label') || element.textContent || '').trim()) &&
        /^tablist-tab_related/i.test(element.getAttribute('data-id') || '')
      );
      if (!tab) return { ok: false, reason: 'related-tab-unavailable' };
      tab.scrollIntoView({ block: 'nearest', inline: 'end' });
      tab.click();
      return { ok: true, alreadyOpen: false };
    });
    if (!result.ok) return result;
    await page.waitForTimeout?.(150);
    const inventory = await readRelatedSurface(page);
    if (inventory.choices.length) {
      return {
        ok: true,
        alreadyOpen: result.alreadyOpen,
        choices: inventory.choices,
        relatedTab: inventory.relatedTab,
      };
    }
  } while (Date.now() - started < timeoutMs);
  return { ok: false, reason: 'related-menu-timeout', elapsedMs: Date.now() - started };
}

export async function openRelatedChoice(page, choice, { timeoutMs = 15_000 } = {}) {
  const clicked = await page.evaluate((dataId) => {
    const item = document.querySelector(`[data-id="${CSS.escape(dataId)}"]`);
    if (!item) return { ok: false, reason: 'related-choice-unavailable', dataId };
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    item.click();
    return { ok: true };
  }, choice.dataId);
  if (!clicked.ok) return clicked;

  const started = Date.now();
  do {
    const surface = await readRelatedSurface(page);
    if (
      surface.activeRelatedTab?.dataId === `tablist-${choice.id}` &&
      surface.scope?.dataId
    ) {
      return {
        ok: true,
        elapsedMs: Date.now() - started,
        activeTab: surface.activeRelatedTab,
        scope: surface.scope,
        form: surface.form,
      };
    }
    await page.waitForTimeout?.(250);
  } while (Date.now() - started < timeoutMs);
  return { ok: false, reason: 'related-choice-open-timeout', choice, elapsedMs: Date.now() - started };
}

export function selectRelatedChoice(inventory, target) {
  const choices = inventory?.choices || [];
  const requested = typeof target === 'string'
    ? { label: normalize(target) }
    : {
      id: normalize(target?.id),
      label: normalize(target?.label),
    };
  if (!requested.id && !requested.label) {
    return { ok: false, reason: 'related-choice-target-required', available: choices };
  }
  const matches = choices.filter((choice) =>
    (!requested.id || normalize(choice.id) === requested.id) &&
    (!requested.label || normalize(choice.label) === requested.label)
  );
  if (matches.length === 1) return { ok: true, choice: matches[0] };
  return {
    ok: false,
    reason: matches.length ? 'ambiguous-related-choice' : 'related-choice-not-found',
    matches,
    available: choices,
  };
}

function normalize(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}
