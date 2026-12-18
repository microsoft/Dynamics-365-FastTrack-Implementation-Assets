import { actionFailure } from '../../core/result.mjs';
import { CommandSurfaceHandler } from './command-surface.mjs';

export class FormCommandBarHandler extends CommandSurfaceHandler {
  constructor(context) {
    super(context);
    this.route = 'form-command-bar';
  }

  async save(options = {}) {
    return this.execute(/quickCreateSave|Save(?! & Close)/i, {
      openOverflow: false,
      ...options,
    });
  }

  async discard(options = {}) {
    const result = await this.execute(/quickCreateDiscard|Discard/i, {
      openOverflow: false,
      ...options,
    });
    return result.ok ? result : actionFailure(result.reason, result);
  }
}
