import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { humanThinkMs, waitForHumanThinkTime } from '../../core/human-interaction.mjs';
import { readListSurface } from '../list/list-surface.mjs';

export class SitemapDispatcher {
  constructor({ page, metadataCatalog, thinkMs = humanThinkMs() }) {
    this.page = page;
    this.metadataCatalog = metadataCatalog;
    this.thinkMs = thinkMs;
  }

  bindPage(page) {
    this.page = page;
    return this;
  }

  async inventory() {
    const manifest = await this.metadataCatalog.load();
    const xml =
      manifest?.sitemap?.sitemap?.sitemapxml ||
      manifest?.sitemap?.appmodule?.sitemapxml ||
      null;
    if (!xml) return actionFailure('sitemap-xml-unavailable');
    return this.page.evaluate((sitemapXml) => {
      const documentXml = new DOMParser().parseFromString(sitemapXml, 'text/xml');
      const labelFor = (element) => {
        const title = element.querySelector('Titles > Title, Title');
        return title?.getAttribute('Title') ||
          element.getAttribute('Title') ||
          element.getAttribute('Id') ||
          null;
      };
      const areas = [...documentXml.querySelectorAll('Area')].map((area) => ({
        id: area.getAttribute('Id'),
        title: labelFor(area),
        groups: [...area.querySelectorAll(':scope > Group, :scope > Groups > Group')].map((group) => ({
          id: group.getAttribute('Id'),
          title: labelFor(group),
          subareas: [...group.querySelectorAll(':scope > SubArea, :scope > SubAreas > SubArea')].map((subarea) => ({
            id: subarea.getAttribute('Id'),
            title: labelFor(subarea),
            entity: subarea.getAttribute('Entity')?.toLowerCase() || null,
            url: subarea.getAttribute('Url') || null,
            webResource: subarea.getAttribute('Url')?.startsWith('$webresource:')
              ? subarea.getAttribute('Url').slice('$webresource:'.length)
              : null,
          })),
        })),
      }));
      return { ok: true, areas };
    }, xml);
  }

  async openTable(table, {
    area = null,
    timeoutMs = 30_000,
  } = {}) {
    const logicalName = String(table || '').trim().toLowerCase();
    const inventory = await this.inventory();
    if (!inventory.ok) return inventory;
    const match = findTableSubarea(inventory.areas, logicalName, area);
    if (!match) {
      return actionFailure('sitemap-table-target-unavailable', {
        table: logicalName,
        area,
        inventory,
      });
    }

    const opened = await ensureSitemapOpen(this.page, match.subarea.id, this.thinkMs);
    if (!opened.ok) return opened;
    const selectedArea = await selectArea(this.page, match.area.title, this.thinkMs);
    if (!selectedArea.ok) return selectedArea;
    const subarea = this.page.locator(`[data-id="sitemap-entity-${cssEscape(match.subarea.id)}"]`);
    try {
      await subarea.waitFor({ state: 'visible', timeout: 5_000 });
    } catch {
      return actionFailure('sitemap-subarea-not-visible', { match, selectedArea });
    }
    const beforeTitle = await this.page.title().catch(() => '');
    await waitForHumanThinkTime(this.page, this.thinkMs);
    await subarea.click({ force: true });

    const started = Date.now();
    let surface = null;
    while (Date.now() - started < timeoutMs) {
      surface = await readListSurface(this.page, { table: logicalName }).catch(() => null);
      const destinationChanged = surface?.title !== beforeTitle;
      const alreadyOnTarget = titleMatchesTable(beforeTitle, logicalName);
      if (surface?.ok && (destinationChanged || alreadyOnTarget)) {
        return actionSuccess({
          table: logicalName,
          targetType: 'table',
          area: match.area,
          group: match.group,
          subarea: match.subarea,
          selectedArea,
          surface,
          elapsedMs: Date.now() - started,
        });
      }
      await this.page.waitForTimeout(500);
    }
    return actionFailure('sitemap-table-open-timeout', {
      table: logicalName,
      match,
      selectedArea,
      surface,
    });
  }
}

function titleMatchesTable(pageTitle, table) {
  const title = String(pageTitle || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const logicalName = String(table || '').trim().toLowerCase();
  const unprefixed = logicalName.includes('_') ? logicalName.slice(logicalName.indexOf('_') + 1) : logicalName;
  const normalized = unprefixed.replace(/[^a-z0-9]/g, '');
  const variants = [
    normalized,
    normalized.endsWith('y') ? `${normalized.slice(0, -1)}ies` : `${normalized}s`,
  ];
  return variants.some((variant) => variant && title.includes(variant));
}

function findTableSubarea(areas, table, area) {
  for (const areaEntry of areas || []) {
    if (area && !matches(areaEntry, area)) continue;
    for (const group of areaEntry.groups || []) {
      for (const subarea of group.subareas || []) {
        if (subarea.entity === table) {
          return { area: areaEntry, group, subarea };
        }
      }
    }
  }
  return null;
}

async function ensureSitemapOpen(page, subareaId, thinkMs) {
  const target = page.locator(`[data-id="sitemap-entity-${cssEscape(subareaId)}"]`);
  if (await isVisibleInViewport(target)) return actionSuccess({ alreadyOpen: true });
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(300);
  if (await isVisibleInViewport(target)) return actionSuccess({ alreadyOpen: true, escapedOverlay: true });

  for (let toggle = 0; toggle < 3; toggle++) {
    const clicked = await page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const nav = [...document.querySelectorAll('[data-id="navbutton"][aria-label="Site Map"]')]
        .find(visible);
      if (!nav) return { ok: false, reason: 'sitemap-button-unavailable' };
      const r = nav.getBoundingClientRect();
      return {
        ok: true,
        x: Math.round(r.x + r.width / 2),
        y: Math.round(r.y + r.height / 2),
      };
    });
    if (!clicked.ok) return actionFailure(clicked.reason);
    await waitForHumanThinkTime(page, thinkMs);
    await page.mouse.click(clicked.x, clicked.y);
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await isVisibleInViewport(target)) {
        return actionSuccess({
          alreadyOpen: false,
          toggles: toggle + 1,
          attempts: attempt + 1,
        });
      }
      await page.waitForTimeout(100);
    }
    const nav = page.locator('[data-id="navbutton"][aria-label="Site Map"]:visible').last();
    const domClicked = await nav.click({ force: true, timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (domClicked) {
      for (let attempt = 0; attempt < 30; attempt++) {
        if (await isVisibleInViewport(target)) {
          return actionSuccess({
            alreadyOpen: false,
            route: 'dom-click-fallback',
            toggles: toggle + 1,
            attempts: attempt + 1,
          });
        }
        await page.waitForTimeout(100);
      }
    }
  }
  return actionFailure('sitemap-drawer-not-open');
}

async function selectArea(page, areaTitle, thinkMs) {
  const switcher = page.locator('[data-id="sitemap-areaSwitcher-expand-btn"]');
  if (!await switcher.count()) return actionFailure('sitemap-area-switcher-unavailable', { areaTitle });
  const current = String(await switcher.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  if (matches({ id: current, title: current }, areaTitle)) {
    return actionSuccess({ area: areaTitle, changed: false, current });
  }
  await waitForHumanThinkTime(page, thinkMs);
  await switcher.click({ force: true });
  const candidate = page.getByRole('menuitem', { name: new RegExp(escapeRegex(areaTitle), 'i') }).last()
    .or(page.getByRole('button', { name: new RegExp(escapeRegex(areaTitle), 'i') }).last());
  try {
    await candidate.waitFor({ state: 'visible', timeout: 5_000 });
  } catch {
    return actionFailure('sitemap-area-option-unavailable', { areaTitle, current });
  }
  await waitForHumanThinkTime(page, thinkMs);
  await candidate.click({ force: true });
  await page.waitForTimeout(500);
  return actionSuccess({ area: areaTitle, changed: true, current });
}

async function isVisibleInViewport(locator) {
  if (!await locator.count()) return false;
  return locator.first().evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2 &&
      rect.right > 0 && rect.bottom > 0 &&
      rect.left < window.innerWidth && rect.top < window.innerHeight;
  }).catch(() => false);
}

function matches(entry, value) {
  const expected = String(value || '').trim().toLowerCase();
  return [entry?.id, entry?.title]
    .filter(Boolean)
    .some((candidate) => String(candidate).trim().toLowerCase() === expected ||
      String(candidate).trim().toLowerCase().includes(expected));
}

function cssEscape(value) {
  return String(value || '').replace(/(["\\])/g, '\\$1');
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
