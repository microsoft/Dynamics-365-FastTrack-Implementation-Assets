// Copy to config/control-adapters.local.mjs or set FSM_CONTROL_ADAPTERS to this file.
// Customer-specific adapters remain in the customer repository.

import {
  TextFieldHandler,
  defineFieldControlAdapter,
} from '@field-service-mobile/playwright-testkit/adapter-sdk';

class FancyTextHandler extends TextFieldHandler {
  async read() {
    const value = await this.root.getByRole('textbox').inputValue();
    return { ok: true, field: this.field, route: this.route, value };
  }

  async setFancyText(value) {
    const input = this.root.getByRole('textbox');
    await input.fill(String(value));
    await input.blur();
    const after = await this.read();
    return {
      ...after,
      ok: after.value === String(value),
    };
  }

  async setValue(value) {
    return this.setFancyText(value);
  }
}

export const controlAdapters = [
  defineFieldControlAdapter({
    id: 'contoso.fancy-text',
    match: {
      namespace: 'Contoso.Controls',
      constructor: 'FancyTextInput',
    },
    createHandler(context) {
      return new FancyTextHandler(context);
    },
  }),
];

export default controlAdapters;
