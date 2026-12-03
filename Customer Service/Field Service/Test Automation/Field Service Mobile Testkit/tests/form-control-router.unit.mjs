import assert from 'node:assert/strict';
import {
  BooleanControlHandler,
  ChoiceControlHandler,
  DateTimeControlHandler,
  DurationControlHandler,
  formatDurationMinutes,
  DrawerLookupControlHandler,
  FsmNativeControls,
  FormControlRouter,
  LookupControlHandler,
  MemoControlHandler,
  MoneyControlHandler,
  MultiSelectControlHandler,
  NumberControlHandler,
  StandardLookupControlHandler,
  TextControlHandler,
} from '../src/lib/index.mjs';
import { nativeTimeModelMatches } from '../src/lib/core/fsm-native-controls.mjs';

assert.equal(nativeTimeModelMatches('2026-08-28T10:00:00.000Z', 10, 0), true);
assert.equal(nativeTimeModelMatches('2026-08-28T10:00:00.000Z', 11, 0), false);

class FancyTextHandler extends TextControlHandler {
  setFancyText(value) {
    return this.set(value);
  }
}

const cases = [
  ['string', TextControlHandler, 'text-control'],
  ['memo', MemoControlHandler, 'memo-control'],
  ['integer', NumberControlHandler, 'number-control'],
  ['double', NumberControlHandler, 'number-control'],
  ['decimal', NumberControlHandler, 'number-control'],
  ['money', MoneyControlHandler, 'money-control'],
  ['boolean', BooleanControlHandler, 'boolean-control'],
  ['datetime', DateTimeControlHandler, 'datetime-control'],
  ['optionset', ChoiceControlHandler, 'choice-control'],
  ['multioptionset', MultiSelectControlHandler, 'multiselect-control'],
];

for (const [type, Handler, route] of cases) {
  const router = createRouter({ type });
  const routed = await router.forField('sample');
  assert.equal(routed.ok, true, `${type} routes`);
  assert.equal(routed.route, route, `${type} route`);
  assert.equal(routed.handler instanceof Handler, true, `${type} handler`);
  assert.equal(typeof routed.handler.setValue, 'function', `${type} portable setValue`);
}

const durationRouter = createRouter({ type: 'integer', duration: true });
const durationRouted = await durationRouter.forField('sample');
assert.equal(durationRouted.ok, true);
assert.equal(durationRouted.route, 'duration-control');
assert.equal(durationRouted.handler instanceof DurationControlHandler, true);
assert.equal(durationRouted.source, 'client-api-and-rendered-control');
assert.equal(formatDurationMinutes(30), '30 minutes');
assert.equal(formatDurationMinutes(60), '1 hour');
assert.equal(formatDurationMinutes(90), '1 hour 30 minutes');

const requestedLocalDateTime = new Date(2026, 7, 28, 9, 30, 0, 0);
let requestedNativeTime = null;
let datetimeDetectionCount = 0;
const dateTimeHandler = new DateTimeControlHandler({
  field: 'sample',
  route: 'datetime-control',
  native: {
    detectMode: async () => ({
      present: true,
      hasDate: true,
      hasTime: ++datetimeDetectionCount > 1,
    }),
    setDate: async () => ({ ok: true }),
    setTime: async (_field, hour, minute) => {
      requestedNativeTime = { hour, minute };
      return { ok: true };
    },
  },
  form: {
    getAttribute: async () => ({ ok: true, name: 'sample', value: requestedLocalDateTime.toISOString() }),
  },
  controls: {},
});
const dateTimeResult = await dateTimeHandler.set(requestedLocalDateTime);
assert.equal(dateTimeResult.ok, true);
assert.deepEqual(requestedNativeTime, { hour: 9, minute: 30 });
assert.equal(datetimeDetectionCount, 2);

let numberValue = null;
let nativeNumberCalls = 0;
const numberHandler = new NumberControlHandler({
  field: 'sample',
  route: 'number-control',
  controls: {
    typeText: async () => ({ ok: true }),
  },
  native: {
    setNativeText: async (_field, value) => {
      nativeNumberCalls += 1;
      numberValue = Number(value);
      return { ok: true, model: numberValue };
    },
  },
  form: {
    getAttribute: async () => ({ ok: true, name: 'sample', value: numberValue }),
  },
});
const numberResult = await numberHandler.set(0.01);
assert.equal(numberResult.ok, true);
assert.equal(numberResult.value, 0.01);
assert.equal(nativeNumberCalls, 1);

const nativeCommands = [];
let nativeEvaluateCalls = 0;
const nativeControls = new FsmNativeControls({
  shell(command) {
    nativeCommands.push(command);
    return command === 'dumpsys input_method' ? 'mInputShown=true' : '';
  },
}, {
  evaluate: async () => (++nativeEvaluateCalls === 1 ? { cx: 10, cy: 20 } : null),
  mouse: { click: async () => {} },
  waitForTimeout: async () => {},
});
const clearedNativeNumber = await nativeControls.setNativeText('sample', '');
assert.equal(clearedNativeNumber.ok, true);
assert.equal(nativeCommands.some((command) => command.startsWith('input text ')), false);
assert.equal(nativeCommands.includes('input keyevent KEYCODE_BACK'), true);

for (const [family, Handler, route] of [
  ['standard', StandardLookupControlHandler, 'standard-lookup-control'],
  ['LookupControl', LookupControlHandler, 'lookup-control'],
  ['DrawerLookupControl', DrawerLookupControlHandler, 'drawer-lookup-control'],
]) {
  const router = createRouter({ type: 'lookup', family });
  const routed = await router.forField('sample');
  assert.equal(routed.ok, true, `${family} routes`);
  assert.equal(routed.route, route, `${family} route`);
  assert.equal(routed.handler instanceof Handler, true, `${family} handler`);
  assert.equal(typeof routed.handler.setValue, 'function', `${family} portable setValue`);
}

const customRouter = createRouter({
  type: 'string',
  customerAdapters: [{
    id: 'contoso.fancy-text',
    match: {
      implementation: 'Contoso.Controls.FancyTextInput',
      platform: 'ios',
      formFactor: 'phone',
      renderedVariant: 'native-picker',
    },
    createHandler: (context) => new FancyTextHandler(context),
  }],
});
const customRouted = await customRouter.forField('sample', {
  control: {
    implementation: 'Contoso.Controls.FancyTextInput',
    renderedVariant: 'native-picker',
  },
});
assert.equal(customRouted.ok, true);
assert.equal(customRouted.handler instanceof FancyTextHandler, true);
assert.equal(customRouted.registration.id, 'contoso.fancy-text');
assert.equal(customRouted.registration.source, 'customer');
assert.equal(customRouted.evidence.presentation.platform, 'ios');
assert.equal(customRouted.evidence.presentation.formFactor, 'phone');
assert.match(customRouted.handler.root.selector, /sample-FieldSectionItemContainer/);

const missingCustom = await createRouter({ type: 'string' }).forField('sample', {
  control: {
    implementation: 'Contoso.Controls.UnregisteredInput',
    namespace: 'Contoso.Controls',
    constructor: 'UnregisteredInput',
    routeDetails: {
      custom: {
        namespace: 'Contoso.Controls',
        constructor: 'UnregisteredInput',
      },
    },
  },
});
assert.equal(missingCustom.ok, false);
assert.equal(missingCustom.reason, 'handler-not-registered');

console.log('form-control-router unit checks passed');

function createRouter({
  type,
  family = 'standard',
  duration = false,
  customerAdapters = [],
  presentation = {
    platform: 'ios',
    formFactor: 'phone',
    orientation: 'portrait',
    inputMode: 'touch',
  },
}) {
  const page = {
    locator: (selector) => ({
      selector,
      first() {
        return this;
      },
      count: async () => duration ? 1 : 0,
    }),
  };
  const form = {
    getAttribute: async (field) => ({ ok: true, name: field, type, value: null }),
  };
  const controls = {
    page,
    detectLookupControlType: async () => ({ ok: true, family }),
  };
  return new FormControlRouter({
    page,
    form,
    controls,
    native: {},
    device: { platform: presentation.platform },
    presentation,
    customerAdapters,
  });
}
