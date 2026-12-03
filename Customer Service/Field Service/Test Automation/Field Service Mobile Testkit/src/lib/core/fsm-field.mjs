// fsm-field.mjs — compatibility facade over the routed control handlers.
//
// FSM Mobile renders controls in two modes (settings toggle): STANDARD D365
// (DOM comboboxes/flyouts, driven via CDP) and NATIVE (OS pickers/keyboard,
// driven via adb/uiautomator). This router detects the mode per field and calls
// the right driver, so scenario authors write one call:
//
//   const field = new FsmField({ controls, native, form });
//   await field.set('starttime', new Date('2026-08-01T09:30:00Z')); // native date+time
//   await field.set('duration', '3 hours');                          // standard combobox
//   await field.set('msdyn_milestraveled', 37.5);                    // native number
//
// Routing:
//   native datetime  -> FsmNativeControls.setDate (+ setTime if a time is given)
//   native text/num  -> FsmNativeControls.setNativeText
//   standard         -> FsmControls.typeText

import { FormControlRouter } from '../routers/form-control-router.mjs';

export class FsmField {
  /**
   * @param {object} deps
   * @param {import('./fsm-controls.mjs').FsmControls} deps.controls
   * @param {import('./fsm-native-controls.mjs').FsmNativeControls} deps.native
   * @param {import('./fsm-form.mjs').FsmForm} deps.form
   */
  constructor({ controls, native, form, customerAdapters = [] }) {
    this.controls = controls;
    this.native = native;
    this.form = form;
    this.router = new FormControlRouter({
      page: controls.page,
      controls,
      native,
      form,
      customerAdapters,
    });
  }

  
  async set(field, value) {
    const routed = await this.router.forField(field);
    if (!routed.ok) return routed;
    if (typeof routed.handler.set !== 'function') {
      return { ok: false, field, route: routed.route, reason: 'handler-does-not-support-set' };
    }
    const result = await routed.handler.set(value);
    return { ...result, handler: routed.handler.constructor.name };
  }
}
