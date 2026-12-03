import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import {
  AgendaControlHandler,
  BookingCalendarControlHandler,
  gridCommandMatches,
  ListViewRouter,
  PowerAppsGridHandler,
  ReadOnlyGridHandler,
} from '../src/lib/index.mjs';

for (const [route, Handler] of [
  ['agenda-control', AgendaControlHandler],
  ['readonly-grid-control', ReadOnlyGridHandler],
  ['booking-calendar-control', BookingCalendarControlHandler],
  ['powerapps-grid-control', PowerAppsGridHandler],
]) {
  const router = new ListViewRouter({
    page: {},
    presentation: { platform: 'android', formFactor: 'phone' },
    surfaceReader: async (_page, options) => ({
      ok: true,
      route,
      family: route,
      mode: route === 'agenda-control' ? 'agenda' : null,
      table: options.table,
    }),
  });
  const result = await router.route({ table: 'bookableresourcebooking' });
  assert.equal(result.ok, true, `${route} routes`);
  assert.equal(result.route, route);
  assert.equal(result.table, 'bookableresourcebooking');
  assert.equal(result.handler instanceof Handler, true);
}

const sitemap = {
  openTable: async (table) => ({ ok: true, table, targetType: 'table' }),
};
const sitemapRouter = new ListViewRouter({
  page: {},
  sitemap,
  surfaceReader: async () => ({
    ok: true,
    route: 'agenda-control',
    family: 'Microsoft.Dynamics.FieldService.Agenda',
    mode: 'agenda',
  }),
});
const sitemapResult = await sitemapRouter.openSitemapTable('bookableresourcebooking');
assert.equal(sitemapResult.ok, true);
assert.equal(sitemapResult.source, 'sitemap');
assert.equal(sitemapResult.evidence.sitemap.targetType, 'table');

let scopedOptions = null;
const scopedRouter = new ListViewRouter({
  page: {},
  surfaceReader: async (_page, options) => {
    scopedOptions = options;
    return {
      ok: true,
      route: 'powerapps-grid-control',
      family: 'Microsoft.PowerApps.PowerAppsOneGrid',
    };
  },
});
const scope = { dataId: 'dataSetRoot_FsWorkOrderIncidentsGrid', lpId: null };
const scoped = await scopedRouter.route({ scope });
assert.equal(scoped.ok, true);
assert.deepEqual(scopedOptions.scope, scope);
assert.deepEqual(scoped.evidence.scope, scope);
assert.deepEqual(scoped.handler.scope, scope);
assert.equal(scoped.handler.grid.controlName, 'FsWorkOrderIncidentsGrid');

assert.equal(gridCommandMatches({ text: 'Actualiser' }, 'Refresh'), true);
assert.equal(gridCommandMatches({ text: 'Créer Work Order Incident' }, 'New Work Order Incident'), true);
assert.equal(gridCommandMatches({ text: 'Search' }, 'Refresh'), false);

function agendaPage({ legacy = false } = {}) {
  let clicked = null;
  const scrollPositions = [];
  const scroller = {
    parentElement: null,
    clientWidth: 400,
    clientHeight: 300,
    scrollHeight: 1200,
    position: 0,
    get scrollTop() { return this.position; },
    set scrollTop(value) {
      this.position = value;
      scrollPositions.push(value);
    },
    contains: (element) => element.parentElement === scroller,
  };
  const element = (attributes, text, { hidden = false, parent = null } = {}) => ({
    getAttribute: (name) => attributes[name] ?? null,
    getBoundingClientRect: () => ({
      x: 0, y: hidden ? 1000 : 20, width: 350, height: 80,
      left: 0, top: hidden ? 1000 : 20, right: 350, bottom: hidden ? 1080 : 100,
    }),
    innerText: text,
    textContent: text,
    parentElement: parent,
    click() { clicked = text; },
  });
  const row = (text, options) => element({
    role: 'button',
    'aria-label': legacy ? `Status: Scheduled ${text}` : `${text}, Scheduled from 09:00 to 10:30`,
    ...(legacy ? {} : {
      'data-testid': text,
      class: 'AgendaCell__agendaItemContent_123',
    }),
  }, text, { parent: scroller, ...options });
  const nodes = [
    element({ role: 'button', 'aria-label': 'View Picker Agenda Currently selected' }, 'Agenda'),
    element({ role: 'button', 'aria-label': 'Today Thursday 12' }, 'Today'),
    row('Maintenance'),
    row('Compressor replacement'),
    row('Hidden booking', { hidden: true }),
  ];
  const document = {
    title: 'Bookings',
    body: {},
    querySelectorAll: (selector) => nodes.filter((node) =>
      selector.split(',').some((part) => {
        const attributes = [...part.matchAll(/\[([\w-]+)(?:([*^$]?=)"([^"]*)")?\]/g)];
        return attributes.length > 0 && attributes.every(([, name, operator, value]) => {
          const actual = node.getAttribute(name);
          if (actual === null) return false;
          if (!operator) return true;
          if (operator === '^=') return actual.startsWith(value);
          if (operator === '*=') return actual.includes(value);
          if (operator === '$=') return actual.endsWith(value);
          return actual === value;
        });
      })
    ),
  };
  return {
    scrollPositions,
    get clicked() { return clicked; },
    async evaluate(callback, argument) {
      return structuredClone(await runInNewContext(`(${callback})`, {
        document,
        window: {
          innerWidth: 400,
          innerHeight: 800,
          Xrm: { Page: { data: { entity: {
            getEntityName: () => clicked ? 'bookableresourcebooking' : null,
            getId: () => clicked ? '00000000-0000-0000-0000-000000000001' : null,
          } } } },
        },
        getComputedStyle: () => ({ overflowY: 'auto' }),
      })(argument));
    },
    async waitForTimeout() {},
  };
}

for (const legacy of [false, true]) {
  const page = agendaPage({ legacy });
  const agenda = new AgendaControlHandler({ page, table: 'bookableresourcebooking' });
  const inventory = await agenda.inventory();
  assert.equal(inventory.ok, true);
  assert.equal(inventory.rows.length, 2, 'Only visible booking rows are inventoried');
  const rows = await agenda.rows();
  assert.equal(rows.ok, true);
  assert.equal(rows.count, 2);
  assert.ok(page.scrollPositions.some((position) => position > 0), 'Booking scroller is exercised');
  assert.equal(page.scrollPositions.at(-1), 0, 'Booking scroller returns to the start');
  const opened = await agenda.openRow('compressor');
  assert.equal(opened.ok, true);
  assert.equal(page.clicked, 'Compressor replacement', 'The matching rendered booking is clicked');
}

console.log('list-view-router unit checks passed');
