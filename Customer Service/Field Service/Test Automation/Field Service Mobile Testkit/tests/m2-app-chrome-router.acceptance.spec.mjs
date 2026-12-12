import { test, expect } from './fixtures.mjs';

const BOOKING = 'bookableresourcebooking';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('routes the core Field Service Mobile app chrome', async ({ fsm }, testInfo) => {
  const outcome = {};
  const list = await fsm.list.openSitemapTable(BOOKING);
  expect(list.ok, diagnostic(list)).toBeTruthy();

  await test.step('route and inventory app header', async () => {
    const routed = await fsm.chrome.route({ surface: 'header' });
    expect(routed.ok, diagnostic(routed)).toBeTruthy();
    const rooted = await routed.handler.returnToRoot();
    expect(rooted.ok, diagnostic(rooted)).toBeTruthy();
    const inventory = rooted.inventory;
    outcome.header = {
      route: routed.route,
      title: inventory.title,
      controls: inventory.elements.map((element) => element.dataId || element.aria).filter(Boolean),
    };
    expect(inventory.elements.some((element) => element.dataId === 'navbutton')).toBeTruthy();
    expect(inventory.elements.some((element) => element.dataId === 'searchLauncher')).toBeTruthy();
    expect(inventory.elements.some((element) => element.dataId === 'quickCreateLauncher')).toBeTruthy();
  });

  await test.step('route sitemap metadata and visible navigation drawer', async () => {
    const sitemap = await fsm.chrome.route({ surface: 'sitemap' });
    expect(sitemap.ok, diagnostic(sitemap)).toBeTruthy();
    const metadata = await sitemap.handler.inventory();
    expect(metadata.ok, diagnostic(metadata)).toBeTruthy();
    expect(metadata.areas.some((area) => /field service/i.test(`${area.id} ${area.title}`))).toBeTruthy();

    const navigation = await fsm.chrome.route({ surface: 'navigation' });
    expect(navigation.ok, diagnostic(navigation)).toBeTruthy();
    const opened = await navigation.handler.open();
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    outcome.navigation = {
      area: opened.inventory.area,
      destinations: opened.inventory.destinations
        .map((destination) => destination.aria || destination.text)
        .filter(Boolean)
        .slice(0, 30),
    };
    for (const destination of ['Recent', 'Pinned', 'Settings', 'Apps']) {
      expect(hasDestination(opened.inventory, destination), `${destination} is exposed`).toBeTruthy();
    }
    expect(/field service/i.test(opened.inventory.area || '')).toBeTruthy();
    expect((await navigation.handler.close()).ok).toBeTruthy();
  });

  await test.step('route global categorized search and return', async () => {
    const routed = await fsm.chrome.route({ surface: 'search' });
    expect(routed.ok, diagnostic(routed)).toBeTruthy();
    const opened = await routed.handler.open();
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    expect(opened.inventory.input.dataId).toBe('categorized-search-text-input');
    expect(opened.inventory.submit.dataId).toBe('categorized-search-submit-button');
    outcome.search = {
      input: opened.inventory.input.dataId,
      submit: opened.inventory.submit.dataId,
      filterCount: opened.inventory.filters.length,
    };
    expect((await routed.handler.close()).ok).toBeTruthy();
    const returned = await fsm.list.route({ table: BOOKING });
    expect(returned.ok, diagnostic(returned)).toBeTruthy();
  });

  await test.step('route app-level quick create and dismiss', async () => {
    const routed = await fsm.chrome.route({ surface: 'create' });
    expect(routed.ok, diagnostic(routed)).toBeTruthy();
    const opened = await routed.handler.open();
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    outcome.create = {
      optionCount: opened.inventory.options.length,
      options: opened.inventory.options
        .map((option) => option.aria || option.text)
        .filter(Boolean)
        .slice(0, 20),
    };
    expect(opened.inventory.options.length).toBeGreaterThan(0);
    expect((await routed.handler.close()).ok).toBeTruthy();
  });

  await test.step('open booking and long-hold Back to app home', async () => {
    const current = await fsm.list.openSitemapTable(BOOKING);
    expect(current.ok, diagnostic(current)).toBeTruthy();
    const opened = await current.handler.openRow();
    expect(opened.ok, diagnostic(opened)).toBeTruthy();

    const header = await fsm.chrome.route({ surface: 'header' });
    expect(header.ok, diagnostic(header)).toBeTruthy();
    const backed = await header.handler.backHome();
    expect(backed.ok, diagnostic(backed)).toBeTruthy();
    expect(backed.after.formRoot).toBeFalsy();
    expect(backed.after.elements.some((element) => element.dataId === 'navbutton')).toBeTruthy();
    outcome.back = { route: header.route, attempts: backed.attempts?.length || 0 };
  });

  await testInfo.attach('app-chrome-router', {
    body: JSON.stringify(outcome, null, 2),
    contentType: 'application/json',
  });
});

function hasDestination(inventory, label) {
  return inventory.destinations.some((destination) =>
    new RegExp(`^${label}$`, 'i').test(destination.aria || destination.text || '')
  );
}

function diagnostic(result) {
  return JSON.stringify({
    ok: result?.ok,
    reason: result?.reason,
    route: result?.route,
    family: result?.family,
    source: result?.source,
    surface: result?.surface,
  });
}
