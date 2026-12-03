import {
  openFirstGridRow,
  readGridInventory,
} from './powerapps-grid-control.mjs';
import { readListSurface } from './list-surface.mjs';

export class PowerAppsGridHandler {
  constructor({ page, table, router, scope = null }) {
    this.page = page;
    this.table = table;
    this.router = router;
    this.scope = scope;
    this.route = 'powerapps-grid-control';
    this.grid = gridDefinition(scope, table);
  }

  async inventory() {
    const surface = await readListSurface(this.page, {
      table: this.table,
      scope: this.scope,
    });
    const grids = await readGridInventory(this.page, this.grid ? [this.grid] : []);
    return { ...surface, grids };
  }

  openRow({ timeoutMs = 30_000 } = {}) {
    if (!this.grid) {
      return Promise.resolve({
        ok: false,
        reason: 'powerapps-grid-identity-unavailable',
        scope: this.scope,
      });
    }
    return openFirstGridRow(this.page, this.grid, timeoutMs);
  }

  showAs(renderer, options = {}) {
    return this.router.switchRenderer(renderer, options);
  }
}

function gridDefinition(scope, table) {
  const dataSetRoot = scope?.dataId?.startsWith('dataSetRoot_')
    ? scope.dataId
    : null;
  if (!dataSetRoot) return null;
  const controlName = dataSetRoot.slice('dataSetRoot_'.length);
  return {
    key: String(table || controlName).toLowerCase(),
    label: controlName,
    controlName,
    dataSetRoot,
    kind: 'standard-subgrid',
  };
}
