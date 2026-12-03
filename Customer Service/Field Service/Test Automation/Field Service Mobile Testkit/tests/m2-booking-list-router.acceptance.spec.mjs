import { test, expect } from './fixtures.mjs';

const BOOKING = 'bookableresourcebooking';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('Booking sitemap list routes Agenda, Read Only Grid, and Booking Calendar Control', async ({ fsm }, testInfo) => {
  const outcome = {};
  let originalRoute = null;

  await test.step('dispatch Field Service Bookings sitemap table', async () => {
    const routed = await fsm.list.openSitemapTable(BOOKING, { area: 'Field Service' });
    originalRoute = routed.route;
    outcome.sitemap = summarizeRoute(routed);
    await attach(testInfo, 'booking-sitemap-route', routeArtifact(routed));
    expect(routed.ok, JSON.stringify(routeArtifact(routed))).toBeTruthy();
    expect([
      'agenda-control',
      'readonly-grid-control',
      'booking-calendar-control',
    ]).toContain(routed.route);
  });

  await test.step('exercise Agenda handler', async () => {
    const current = await fsm.list.route({ table: BOOKING });
    if (current.route !== 'agenda-control') {
      const calendar = await fsm.list.switchRenderer('Booking Calendar Control', { table: BOOKING });
      expect(calendar.ok, JSON.stringify(routeArtifact(calendar))).toBeTruthy();
    }
    const agenda = await fsm.list.route({ table: BOOKING });
    expect(agenda.ok, JSON.stringify(summarizeRoute(agenda))).toBeTruthy();
    expect(agenda.handler.constructor.name).toBe('AgendaControlHandler');
    const inventory = await agenda.handler.inventory();
    const rows = await agenda.handler.rows();
    outcome.agenda = { route: summarizeRoute(agenda), inventory, rows };
    await attach(testInfo, 'booking-agenda-handler', outcome.agenda);
    expect(inventory.ok).toBeTruthy();
    expect(inventory.mode).toBe('agenda');
    expect(rows.count).toBeGreaterThan(0);

    const views = await agenda.handler.availableViews();
    outcome.agenda.views = views;
    expect(views.ok).toBeTruthy();
    expect(views.names).toEqual(expect.arrayContaining(['agenda', 'day', 'map']));

    const datePicker = await agenda.handler.openDatePicker();
    outcome.agenda.datePicker = datePicker;
    expect(datePicker.ok).toBeTruthy();
    expect(datePicker.selectedDate).toBeTruthy();
    const nextMonth = await agenda.handler.changeMonth('next');
    expect(nextMonth.ok).toBeTruthy();
    const previousMonth = await agenda.handler.changeMonth('previous');
    expect(previousMonth.ok).toBeTruthy();
    expect(previousMonth.after.month).toBe(datePicker.month);
    const alternateDate = datePicker.dates.find((date) =>
      !date.selected && date.aria.includes(`, ${datePicker.month.split(' ')[0]},`));
    expect(alternateDate, 'current month exposes an alternate selectable date').toBeTruthy();
    const selectedAlternate = await agenda.handler.selectDate(alternateDate.aria);
    expect(selectedAlternate.ok).toBeTruthy();
    const restoredDate = await agenda.handler.selectDate(datePicker.selectedDate);
    expect(restoredDate.ok).toBeTruthy();
    outcome.agenda.dateNavigation = {
      original: datePicker.selectedDate,
      alternate: alternateDate.aria,
      nextMonth: nextMonth.after.month,
      restoredMonth: previousMonth.after.month,
    };

    const dayView = await agenda.handler.selectView('Day');
    expect(dayView.ok).toBeTruthy();
    expect(dayView.surface.mode).toBe('day');
    const mapView = await agenda.handler.selectView('Map');
    expect(mapView.ok).toBeTruthy();
    expect(mapView.surface.mode).toBe('map');
    const restoredAgenda = await agenda.handler.selectView('Agenda');
    expect(restoredAgenda.ok).toBeTruthy();
    expect(restoredAgenda.surface.mode).toBe('agenda');
    outcome.agenda.viewNavigation = {
      day: dayView.surface.mode,
      map: mapView.surface.mode,
      restored: restoredAgenda.surface.mode,
    };

    const previous = await agenda.handler.previousDay();
    const next = await agenda.handler.nextDay();
    expect(previous.ok).toBeTruthy();
    expect(next.ok).toBeTruthy();
    const opened = await agenda.handler.openRow();
    outcome.agenda.opened = opened;
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    expect(opened.context.entity).toBe(BOOKING);
    const returned = await fsm.list.returnToList({ table: BOOKING });
    outcome.agenda.returned = summarizeRoute(returned);
    expect(returned.ok, JSON.stringify(returned)).toBeTruthy();
    const rerouted = await fsm.list.route({ table: BOOKING });
    expect(rerouted.route).toBe('agenda-control');
  });

  await test.step('switch to and exercise Read Only Grid handler', async () => {
    const readonly = await fsm.list.switchRenderer('Read Only Grid', { table: BOOKING });
    expect(readonly.ok, JSON.stringify(routeArtifact(readonly))).toBeTruthy();
    expect(readonly.handler.constructor.name).toBe('ReadOnlyGridHandler');
    const inventory = await readonly.handler.inventory();
    const rows = await readonly.handler.rows();
    outcome.readonly = { route: summarizeRoute(readonly), inventory, rows };
    await attach(testInfo, 'booking-readonly-grid-handler', outcome.readonly);
    expect(inventory.route).toBe('readonly-grid-control');
    expect(rows.count).toBeGreaterThan(0);
    const opened = await readonly.handler.openRow();
    outcome.readonly.opened = opened;
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    const returned = await fsm.list.returnToList({
      table: BOOKING,
      requestedRenderer: 'Read Only Grid',
    });
    outcome.readonly.returned = summarizeRoute(returned);
    expect(returned.ok, JSON.stringify(returned)).toBeTruthy();
    const rerouted = await fsm.list.route({ table: BOOKING });
    expect(rerouted.route).toBe('readonly-grid-control');
  });

  await test.step('switch to and exercise Booking Calendar Control handler', async () => {
    const calendar = await fsm.list.switchRenderer('Booking Calendar Control', { table: BOOKING });
    expect(calendar.ok, JSON.stringify(routeArtifact(calendar))).toBeTruthy();
    expect(calendar.handler.constructor.name).toBe('BookingCalendarControlHandler');
    const inventory = await calendar.handler.inventory();
    const agenda = calendar.handler.agenda();
    const rows = await agenda.rows();
    outcome.calendar = { route: summarizeRoute(calendar), inventory, rows };
    await attach(testInfo, 'booking-calendar-handler', outcome.calendar);
    expect(inventory.ok).toBeTruthy();
    expect(inventory.mode).toBe('agenda');
    expect(rows.count).toBeGreaterThan(0);
    const opened = await agenda.openRow();
    outcome.calendar.opened = opened;
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    expect(opened.context.entity).toBe(BOOKING);
    const returned = await fsm.list.returnToList({
      table: BOOKING,
      requestedRenderer: 'Booking Calendar Control',
    });
    outcome.calendar.returned = summarizeRoute(returned);
    expect(returned.ok, JSON.stringify(returned)).toBeTruthy();
    const rerouted = await fsm.list.route({
      table: BOOKING,
      requestedRenderer: 'Booking Calendar Control',
    });
    expect(rerouted.route).toBe('booking-calendar-control');
  });

  await test.step('restore original active renderer', async () => {
    if (originalRoute === 'readonly-grid-control') {
      const switched = await fsm.list.switchRenderer('Read Only Grid', { table: BOOKING });
      expect(switched.ok, JSON.stringify(summarizeRoute(switched))).toBeTruthy();
    } else {
      const switched = await fsm.list.switchRenderer('Booking Calendar Control', { table: BOOKING });
      expect(switched.ok, JSON.stringify(summarizeRoute(switched))).toBeTruthy();
    }
    const restored = await fsm.list.route({
      table: BOOKING,
      requestedRenderer: originalRoute === 'booking-calendar-control'
        ? 'Booking Calendar Control'
        : originalRoute === 'readonly-grid-control'
          ? 'Read Only Grid'
          : null,
    });
    outcome.restored = summarizeRoute(restored);
    await attach(testInfo, 'booking-list-restored-route', routeArtifact(restored));
    expect(restored.ok).toBeTruthy();
    expect(restored.route).toBe(originalRoute);
  });

  await attach(testInfo, 'booking-list-router-closeout', outcome);
});

function routeArtifact(result) {
  return {
    ...summarizeRoute(result),
    reason: result.reason,
    table: result.table,
    registration: result.registration,
    surface: result.evidence?.surface,
    sitemap: result.evidence?.sitemap ? {
      table: result.evidence.sitemap.table,
      targetType: result.evidence.sitemap.targetType,
      area: result.evidence.sitemap.area,
      group: result.evidence.sitemap.group,
      subarea: result.evidence.sitemap.subarea,
      elapsedMs: result.evidence.sitemap.elapsedMs,
    } : null,
    opened: result.evidence?.opened,
    switch: result.evidence?.switch,
    switched: result.evidence?.switched,
  };
}

function summarizeRoute(result) {
  return {
    ok: result.ok,
    route: result.route,
    family: result.family,
    mode: result.mode,
    source: result.source,
    handler: result.handler?.constructor?.name || null,
  };
}

async function attach(testInfo, name, value) {
  await testInfo.attach(name, {
    body: JSON.stringify(value, null, 2),
    contentType: 'application/json',
  });
}
