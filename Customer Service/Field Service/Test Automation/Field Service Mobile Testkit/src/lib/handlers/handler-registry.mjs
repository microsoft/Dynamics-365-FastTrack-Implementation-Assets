export class HandlerRegistry {
  constructor(registrations = []) {
    this.registrations = [];
    for (const registration of registrations) this.register(registration);
  }

  register(registration) {
    if (!registration?.id) throw new Error('Handler registration requires id');
    if (!registration.match) throw new Error(`Handler registration "${registration.id}" requires match`);
    if (typeof registration.createHandler !== 'function') {
      throw new Error(`Handler registration "${registration.id}" requires createHandler`);
    }
    if (this.registrations.some((item) => item.id === registration.id)) {
      throw new Error(`Handler registration "${registration.id}" already exists`);
    }
    this.registrations.push({
      priority: 0,
      source: 'built-in',
      ...registration,
    });
    return this;
  }

  registerMany(registrations = []) {
    for (const registration of registrations) this.register(registration);
    return this;
  }

  resolve(descriptor, context) {
    const matches = this.registrations
      .filter((registration) => registrationMatches(descriptor, registration.match))
      .sort((left, right) => right.priority - left.priority);

    if (!matches.length) {
      return {
        ok: false,
        reason: 'handler-not-registered',
        descriptor,
      };
    }

    const highestPriority = matches[0].priority;
    const highest = matches.filter((registration) => registration.priority === highestPriority);
    if (highest.length > 1) {
      return {
        ok: false,
        reason: 'ambiguous-handler-registration',
        descriptor,
        registrations: highest.map(({ id, source, priority }) => ({ id, source, priority })),
      };
    }

    const registration = highest[0];
    return {
      ok: true,
      descriptor,
      registration: {
        id: registration.id,
        source: registration.source,
        priority: registration.priority,
      },
      handler: registration.createHandler(context, descriptor),
    };
  }
}

export function registrationMatches(descriptor, match) {
  if (typeof match === 'function') return Boolean(match(descriptor));
  if (typeof match === 'string' || match instanceof RegExp) {
    return valueMatches(descriptor.route, match) ||
      valueMatches(descriptor.implementation, match);
  }
  return Object.entries(match).every(([key, expected]) =>
    valueMatches(descriptorValue(descriptor, key), expected));
}

function descriptorValue(descriptor, key) {
  if (key === 'namespace') return descriptor.namespace ?? descriptor.routeDetails?.custom?.namespace;
  if (key === 'constructor') return descriptor.constructor ?? descriptor.routeDetails?.custom?.constructor;
  if (key === 'implementation') return descriptor.implementation ?? descriptor.configuredImplementation;
  return descriptor[key];
}

function valueMatches(actual, expected) {
  if (expected == null) return true;
  if (Array.isArray(expected)) return expected.some((item) => valueMatches(actual, item));
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  return String(actual ?? '').toLowerCase() === String(expected).toLowerCase();
}
