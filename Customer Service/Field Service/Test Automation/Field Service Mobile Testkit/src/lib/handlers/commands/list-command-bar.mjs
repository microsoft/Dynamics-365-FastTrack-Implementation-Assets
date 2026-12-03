import { CommandSurfaceHandler } from './command-surface.mjs';

export class ListCommandBarHandler extends CommandSurfaceHandler {
  constructor(context) {
    super(context);
    this.route = 'list-command-bar';
  }
}
