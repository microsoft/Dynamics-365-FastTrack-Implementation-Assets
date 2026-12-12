import {
  FieldControlHandler,
  defineFieldControlAdapter,
} from '@field-service-mobile/playwright-testkit/adapter-sdk';

class StarRatingHandler extends FieldControlHandler {
  async read() {
    const slider = this.root.getByRole('slider');
    await slider.waitFor({ state: 'visible' });
    const [rawValue, rawMax] = await Promise.all([
      slider.getAttribute('data-value'),
      slider.getAttribute('aria-valuemax'),
    ]);
    return {
      ok: true,
      field: this.field,
      route: this.route,
      value: rawValue === '' || rawValue == null ? null : Number(rawValue),
      maxRating: Number(rawMax),
    };
  }

  async selectRating(value) {
    const rating = Number(value);
    const before = await this.read();
    if (!Number.isInteger(rating) || rating < 1 || rating > before.maxRating) {
      throw new Error(`Rating must be an integer from 1 to ${before.maxRating}`);
    }

    await this.root.getByTestId(`star-${rating}`).click();
    await this.page.waitForFunction(
      ({ field, expected }) => (
        document
          .querySelector(`[data-id="${field}-FieldSectionItemContainer"] [role="slider"]`)
          ?.getAttribute('data-value') === String(expected)
      ),
      { field: this.field, expected: rating },
    );
    return this.read();
  }

  async setValue(value) {
    return value == null ? this.clear() : this.selectRating(value);
  }

  async clear() {
    const before = await this.read();
    if (before.value == null) return before;

    await this.root.getByTestId(`star-${before.value}`).click();
    await this.page.waitForFunction(
      (field) => (
        document
          .querySelector(`[data-id="${field}-FieldSectionItemContainer"] [role="slider"]`)
          ?.getAttribute('data-value') === ''
      ),
      this.field,
    );
    return this.read();
  }
}

export default defineFieldControlAdapter({
  id: 'sample.star-rating',
  match: {
    namespace: 'jdp_Sample',
    constructor: 'StarRating',
  },
  createHandler(context) {
    return new StarRatingHandler(context);
  },
});
