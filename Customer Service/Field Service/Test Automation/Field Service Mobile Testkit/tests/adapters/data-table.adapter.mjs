import {
  DatasetControlHandler,
  defineDatasetControlAdapter,
} from '@field-service-mobile/playwright-testkit/adapter-sdk';

class DataTableHandler extends DatasetControlHandler {
  row(recordId) {
    return this.root.locator(`.pcf-data-row[data-record-id="${String(recordId)}"]`);
  }

  async readRows() {
    await this.root.locator('.pcf-datatable-container').waitFor({ state: 'visible' });
    return this.root.locator('.pcf-data-row').evaluateAll((rows) => rows.map((row) => ({
      id: row.getAttribute('data-record-id'),
      selected: Boolean(
        row.querySelector('input[type="checkbox"]:checked,input[type="radio"]:checked')
      ),
      cells: [...row.querySelectorAll('.pcf-data-cell')]
        .map((cell) => cell.textContent?.trim() || ''),
    })));
  }

  async selectRow(recordId) {
    const input = this.row(recordId).locator('input[type="checkbox"],input[type="radio"]');
    await input.check();
    return { ok: await input.isChecked(), recordId };
  }

  async clearSelection() {
    const selected = this.root.locator('.pcf-data-row input[type="checkbox"]:checked');
    const cleared = await selected.evaluateAll((inputs) => {
      for (const input of inputs) input.click();
      return inputs.length;
    });
    return { ok: true, cleared };
  }

  async filter(columnIndex, value) {
    const input = this.root.locator('.pcf-filter-input').nth(Number(columnIndex));
    await input.fill(String(value ?? ''));
    await this.page.waitForTimeout(400);
    return this.readRows();
  }

  async sort(columnLabel) {
    await this.root.locator('.pcf-column-header')
      .filter({ hasText: String(columnLabel) })
      .click();
    return this.readRows();
  }

  async nextPage() {
    const next = this.root.locator('.pcf-pagination-btn[title="Next page"]');
    if (!await next.isVisible().catch(() => false) || await next.isDisabled()) {
      return { ok: false, reason: 'next-page-unavailable', rows: await this.readRows() };
    }
    await next.click();
    return { ok: true, rows: await this.readRows() };
  }

  async openRow(recordId) {
    await this.row(recordId).click();
    return { ok: true, recordId };
  }
}

export default defineDatasetControlAdapter({
  id: 'jdp-lsp.data-table',
  match: {
    namespace: 'jdp_lsp',
    constructor: 'DataTable',
  },
  createHandler(context) {
    return new DataTableHandler(context);
  },
});
