import { FieldControlHandler } from './field-control-handler.mjs';

export class DrawerLookupControlHandler extends FieldControlHandler {
  constructor(options) {
    super(options);
    this.detectionOptions = options.detectionOptions || {};
  }

  detect() {
    return Object.keys(this.detectionOptions).length
      ? this.controls.detectFormComponentLookupControlType({ field: this.field, ...this.detectionOptions })
      : this.controls.detectLookupControlType(this.field);
  }

  open(options = {}) { return this.controls.openDrawerLookup(this.field, options); }
  inspect(options = {}) { return this.controls.inspectDrawerLookupSurface(this.field, options); }
  probeFeatures(options = {}) { return this.controls.probeDrawerLookupFeatures(this.field, options); }
  select(resultMatch, options = {}) { return this.controls.selectDrawerLookupResult(this.field, resultMatch, options); }
  selectDeep(options = {}) { return this.controls.selectDeepDrawerLookupResult(this.field, options); }
  createAndSelect(options = {}) { return this.controls.createAndSelectDrawerLookupRecord(this.field, options); }
  close() { return this.controls.closeDrawerLookupSurface(); }
}
