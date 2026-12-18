import { AgendaControlHandler } from './agenda-control.mjs';
import { readListSurface } from './list-surface.mjs';

export class BookingCalendarControlHandler {
  constructor({ page, table, router }) {
    this.page = page;
    this.table = table;
    this.router = router;
    this.route = 'booking-calendar-control';
  }

  inventory() {
    return readListSurface(this.page, {
      table: this.table,
      requestedRenderer: 'booking-calendar-control',
    });
  }

  agenda() {
    return new AgendaControlHandler({
      page: this.page,
      table: this.table,
      router: this.router,
    });
  }

  showAs(renderer, options = {}) {
    return this.router.switchRenderer(renderer, options);
  }
}
