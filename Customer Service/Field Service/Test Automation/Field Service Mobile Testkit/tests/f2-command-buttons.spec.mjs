import { test, expect } from './fixtures.mjs';
import { readCommandInventory, renderCommandInventoryMarkdown } from '../src/lib/discovery/command-surface.mjs';

const BOOKING = 'bookableresourcebooking';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('routes and exercises list and form command surfaces', async ({ fsm }, testInfo) => {
  const inventories = [];

  const listRoute = await fsm.list.openSitemapTable(BOOKING);
  expect(listRoute.ok, JSON.stringify(listRoute)).toBeTruthy();

  await test.step('route Booking list commands', async () => {
    const routed = await fsm.commands.route({ context: 'list' });
    expect(routed.ok, JSON.stringify(routed)).toBeTruthy();
    expect(routed.route).toBe('list-command-bar');

    const inventory = await routed.handler.inventory();
    expect(inventory.commands.length).toBeGreaterThan(0);
    expect(hasCommand(inventory, /Search/i)).toBeTruthy();
    expect(hasCommand(inventory, /Create New Record|New/i)).toBeTruthy();
    inventories.push(await readCommandInventory(fsm.page, 'list'));

    const overflow = await routed.handler.openOverflow();
    if (overflow.ok) {
      expect(overflow.inventory.commands.some((command) => command.role === 'menuitem')).toBeTruthy();
      await routed.handler.dismissMenu();
    }
  });

  await test.step('route Booking form commands', async () => {
    const opened = await listRoute.handler.openRow();
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();

    const routed = await fsm.commands.route({ context: 'form' });
    expect(routed.ok, JSON.stringify(routed)).toBeTruthy();
    expect(routed.route).toBe('form-command-bar');

    const inventory = await routed.handler.inventory();
    expect(inventory.commands.length).toBeGreaterThan(0);
    inventories.push(await readCommandInventory(fsm.page, 'form'));

    const overflow = await routed.handler.openOverflow();
    expect(overflow.ok, JSON.stringify(overflow)).toBeTruthy();
    expect(overflow.inventory.commands.some((command) => command.role === 'menuitem')).toBeTruthy();
    await routed.handler.dismissMenu();

    const returned = await fsm.list.returnToList({
      table: BOOKING,
      requestedRenderer: listRoute.evidence.surface.mode || listRoute.route,
    });
    expect(returned.ok, JSON.stringify(returned)).toBeTruthy();
  });

  await testInfo.attach('command-bar-routing', {
    body: renderCommandInventoryMarkdown(inventories),
    contentType: 'text/markdown',
  });
});

function hasCommand(inventory, pattern) {
  return inventory.commands.some((command) =>
    pattern.test([command.dataId, command.aria, command.title, command.text].filter(Boolean).join(' '))
  );
}
