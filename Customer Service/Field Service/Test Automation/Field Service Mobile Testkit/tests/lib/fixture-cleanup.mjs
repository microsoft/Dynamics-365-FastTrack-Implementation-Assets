export class FixtureCleanup {
  constructor() {
    this.actions = [];
  }

  add(label, action) {
    this.actions.push({ label, action });
  }

  async run() {
    const errors = [];
    for (const { label, action } of this.actions.splice(0).reverse()) {
      try {
        await action();
      } catch (cause) {
        errors.push(new Error(`${label}: ${cause?.message || cause}`, { cause }));
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, `FSM fixture cleanup failed: ${errors.map((error) => error.message).join('; ')}`);
    }
  }
}
