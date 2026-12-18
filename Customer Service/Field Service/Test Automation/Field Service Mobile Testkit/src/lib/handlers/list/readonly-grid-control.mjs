import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { openFirstGridRow, readGridInventory } from './powerapps-grid-control.mjs';
import { readListSurface } from './list-surface.mjs';

export class ReadOnlyGridHandler {
  constructor({ page, table, router }) {
    this.page = page;
    this.table = table;
    this.router = router;
    this.route = 'readonly-grid-control';
  }

  inventory() {
    return readListSurface(this.page, { table: this.table });
  }

  async rows({ timeoutMs = 15_000 } = {}) {
    const started = Date.now();
    let surface = null;
    while (Date.now() - started < timeoutMs) {
      surface = await this.inventory();
      if (!surface.ok) return actionFailure('readonly-grid-unavailable', { surface });
      if (surface.rows.length) {
        return actionSuccess({
          rows: surface.rows,
          count: surface.rows.length,
          surface,
          elapsedMs: Date.now() - started,
        });
      }
      await this.page.waitForTimeout(500);
    }
    return actionFailure('readonly-grid-rows-not-ready', {
      rows: [],
      count: 0,
      surface,
      elapsedMs: Date.now() - started,
    });
  }

  async openRow(match = null, options = {}) {
    if (match) {
      const clicked = await this.page.evaluate((needle) => {
        const visible = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 2 && rect.height > 2 && rect.right > 0 && rect.bottom > 0 &&
            rect.left < window.innerWidth && rect.top < window.innerHeight;
        };
        const rows = [...document.querySelectorAll('[data-id^="entity_control-ListItem_"]')]
          .filter(visible);
        const row = rows.find((element) =>
          `${element.getAttribute('aria-label') || ''} ${element.innerText || ''}`
            .toLowerCase().includes(String(needle).toLowerCase()));
        const target = row?.querySelector('[data-id^="entity_control-ListItemContent_"]') || row;
        if (!target) return { ok: false, reason: 'matching-row-unavailable', count: rows.length };
        target.click();
        return { ok: true, text: String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim() };
      }, match);
      return clicked.ok ? actionSuccess(clicked) : clicked;
    }
    const inventory = await readGridInventory(this.page, []);
    const grid = inventory.grids.find((candidate) => candidate.helperRoute === 'readonly-grid-helper');
    if (!grid) return actionFailure('readonly-grid-unavailable', { inventory });
    const gridDef = {
      key: `${this.table || 'table'}-readonly-grid`,
      label: this.table,
      controlName: this.table,
      dataSetRoot: grid.dataId || 'entity_control_container',
      kind: 'sitemap-list',
    };
    return openFirstGridRow(this.page, gridDef, options);
  }

  showAs(renderer, options = {}) {
    return this.router.switchRenderer(renderer, options);
  }
}
