import { actionFailure, actionSuccess } from '../../core/result.mjs';

export const CHROME_SURFACES = ['header', 'sitemap', 'search', 'create', 'navigation'];

export async function readAppChrome(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      if (element.closest('[aria-hidden="true"]')) return false;
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      if (!(rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) {
        return false;
      }
      const hit = document.elementFromPoint(x, y);
      return hit === element || element.contains(hit);
    };
    const brief = (element) => {
      const rect = element.getBoundingClientRect();
      return {
        dataId: element.getAttribute('data-id'),
        aria: element.getAttribute('aria-label'),
        role: element.getAttribute('role') || element.tagName.toLowerCase(),
        title: element.getAttribute('title'),
        text: String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          cx: Math.round(rect.x + rect.width / 2),
          cy: Math.round(rect.y + rect.height / 2),
        },
      };
    };
    const elements = [...document.querySelectorAll(
      '[data-id="topBar"] [role="button"],[data-id="topBar"] [aria-label],[data-id="navbutton"],' +
      '[data-id="offlineButton"],[data-id="searchLauncher"],[data-id="quickCreateLauncher"],' +
      '[role="button"][aria-label="Back"]'
    )].filter(visible).map(brief);
    const unique = elements.filter((entry, index) =>
      elements.findIndex((candidate) =>
        candidate.dataId === entry.dataId &&
        candidate.aria === entry.aria &&
        candidate.rect.cx === entry.rect.cx &&
        candidate.rect.cy === entry.rect.cy
      ) === index
    );
    const formRoot = [...document.querySelectorAll('[data-id="editFormRoot"]')].some(visible);
    const searchRoot = [...document.querySelectorAll('[data-id="SearchRoot"]')].some(visible);
    const sitemapDrawer = [...document.querySelectorAll('[aria-label="Navigate Dynamics 365"]')].some(visible);
    return {
      ok: unique.length > 0,
      reason: unique.length ? null : 'app-chrome-unavailable',
      title: document.title,
      formRoot,
      searchRoot,
      sitemapDrawer,
      elements: unique,
    };
  });
}

export async function tapVisibleChrome(page, controls, match) {
  const target = await page.evaluate((serialized) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      return rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
    };
    const pattern = new RegExp(serialized.source, serialized.flags);
    const candidates = [...document.querySelectorAll('button,[role="button"],[role="menuitem"],[aria-label],[data-id]')]
      .filter(visible)
      .filter((candidate) => [
        candidate.getAttribute('data-id'),
        candidate.getAttribute('aria-label'),
        candidate.getAttribute('title'),
        candidate.innerText || candidate.textContent,
      ].filter(Boolean).some((value) => {
        pattern.lastIndex = 0;
        return pattern.test(String(value).trim());
      }));
    const element = candidates.find((candidate) => {
        const rect = candidate.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
        );
        return hit === candidate || candidate.contains(hit);
      }) || candidates[0];
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      dataId: element.getAttribute('data-id'),
      aria: element.getAttribute('aria-label'),
      text: String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
    };
  }, serializePattern(match));
  if (!target) return actionFailure('chrome-target-unavailable', { match: String(match) });
  if (controls?.tapCoordinates) {
    await controls.tapCoordinates(target.x, target.y);
  } else {
    await page.mouse.click(target.x, target.y);
  }
  await page.waitForTimeout(500);
  return actionSuccess({ target });
}

function serializePattern(match) {
  if (match instanceof RegExp) return { source: match.source, flags: match.flags };
  return {
    source: String(match || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    flags: 'i',
  };
}
