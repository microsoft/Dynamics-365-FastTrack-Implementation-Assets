import assert from 'node:assert/strict';
import { AgendaControlHandler } from '../src/lib/index.mjs';

let clicked = false;
const row = {
  getBoundingClientRect: () => ({
    x: 1,
    y: 200,
    width: 375,
    height: 84,
    right: 376,
    bottom: 284,
    left: 1,
    top: 200,
  }),
  getAttribute: (name) => name === 'aria-label'
    ? 'Status: Contoso, booked\nTraveling\nfrom Friday, August 14, 2026 08:26 AM to Friday, August 14, 2026 09:26 AM'
    : null,
  innerText: '08:26 AM 1h Contoso Traveling',
  textContent: '08:26 AM 1h Contoso Traveling',
  click: () => { clicked = true; },
};
const priorDocument = globalThis.document;
const priorWindow = globalThis.window;
globalThis.document = {
  querySelectorAll: () => [row],
};
globalThis.window = {
  innerWidth: 400,
  innerHeight: 800,
  Xrm: {
    Page: {
      data: {
        entity: {
          getEntityName: () => 'bookableresourcebooking',
          getId: () => '{11111111-2222-4333-8444-000000000001}',
        },
      },
    },
  },
};

try {
  const handler = new AgendaControlHandler({
    page: {
      evaluate: async (callback, argument) => callback(argument),
      waitForTimeout: async () => {},
    },
    table: 'bookableresourcebooking',
    router: null,
  });
  handler.inventory = async () => ({ ok: true, rows: [] });

  const opened = await handler.openRow(
    'Status: Contoso, booked Traveling from Friday, August 14, 2026 08:26 AM to Friday, August 14, 2026 09:26 AM',
  );
  assert.equal(opened.ok, true);
  assert.equal(clicked, true);
  assert.equal(opened.context.id, '11111111-2222-4333-8444-000000000001');

  clicked = false;
  let rowReads = 0;
  globalThis.document.querySelectorAll = () => {
    rowReads += 1;
    return rowReads === 1 ? [] : [row];
  };
  const openedAfterTransientEmptyFrame = await handler.openRow(null, {
    timeoutMs: 1_000,
  });
  assert.equal(openedAfterTransientEmptyFrame.ok, true);
  assert.equal(clicked, true);
  assert.equal(rowReads, 2);
} finally {
  globalThis.document = priorDocument;
  globalThis.window = priorWindow;
}

console.log('agenda control unit checks passed');
