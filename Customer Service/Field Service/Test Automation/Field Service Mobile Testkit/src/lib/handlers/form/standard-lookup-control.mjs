import { FieldControlHandler } from './field-control-handler.mjs';

export class StandardLookupControlHandler extends FieldControlHandler {
  setValue(value, options = {}) {
    if (value == null) return this.clear(options);
    const searchText = typeof value === 'string' ? value : value.name;
    if (!searchText) throw new Error('Lookup setValue requires a search string or { name }');
    return this.search(searchText, options);
  }

  inspect() { return this.controls.inspectLookup(this.field); }
  detect() { return this.controls.detectLookupControlType(this.field); }
  open() { return this.controls.openLookupPopup(this.field); }
  search(searchText, options = {}) { return this.controls.setLookupBySearch(this.field, searchText, options); }
  clear(options = {}) { return this.controls.clearLookupValue(this.field, options); }
  openNewRecord() { return this.controls.openLookupNewRecord(this.field); }
  changeView(viewMatch = null, options = {}) { return this.controls.changeLookupView(this.field, viewMatch, options); }
  probeClickThrough() { return this.controls.probeLookupClickThrough(this.field); }
  close() { return this.controls.closeLookupPopups(); }
}
