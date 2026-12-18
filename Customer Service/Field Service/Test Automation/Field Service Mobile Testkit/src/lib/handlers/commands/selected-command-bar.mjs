import { CommandSurfaceHandler } from './command-surface.mjs';

export class SelectedCommandBarHandler extends CommandSurfaceHandler {
  constructor(context) {
    super(context);
    this.route = 'selected-command-bar';
  }
}
