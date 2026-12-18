import { actionSuccess } from '../../core/result.mjs';
import {
  readSyncStatus,
  renderSyncStatusMarkdown,
  waitForSyncReady,
} from './sync-status.mjs';

export class SyncStatusHandler {
  constructor({ page, device }) {
    this.page = page;
    this.device = device;
    this.route = 'sync-status';
  }

  read() {
    return readSyncStatus({ page: this.page, device: this.device });
  }

  waitForReady(options = {}) {
    return waitForSyncReady({
      page: this.page,
      device: this.device,
      ...options,
    });
  }

  async checkpoint(label = 'sync-checkpoint') {
    const status = await this.read();
    return actionSuccess({
      label,
      status,
      markdown: renderSyncStatusMarkdown(status),
    });
  }
}
