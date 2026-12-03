import { normalizeLogicalName } from '../discovery/app-metadata-catalog.mjs';

export class DynamicAppModel {
  constructor({ testkit, catalog }) {
    this.testkit = testkit;
    this.catalog = catalog;
    this.tables = createLogicalNameProxy((logicalName) => this.table(logicalName));
  }

  table(logicalName) {
    return new DynamicTable({
      testkit: this.testkit,
      catalog: this.catalog,
      logicalName,
    });
  }
}

export class DynamicTable {
  constructor({ testkit, catalog, logicalName }) {
    this.testkit = testkit;
    this.catalog = catalog;
    this.logicalName = normalizeLogicalName(logicalName);
  }

  metadata() {
    return this.catalog.table(this.logicalName);
  }

  async current() {
    const context = await this.testkit.form.context();
    if (!context.ok || normalizeLogicalName(context.entity) !== this.logicalName) {
      throw new Error(`Current page is not a ${this.logicalName} record form`);
    }
    return new DynamicRecord({
      testkit: this.testkit,
      table: this,
      id: context.id,
    });
  }

  async open({ id } = {}) {
    await this.metadata();
    const normalizedId = normalizeId(id);
    const current = await this.testkit.form.context();
    if (
      current.ok &&
      normalizeLogicalName(current.entity) === this.logicalName &&
      (!normalizedId || normalizeId(current.id) === normalizedId)
    ) {
      return new DynamicRecord({
        testkit: this.testkit,
        table: this,
        id: normalizeId(current.id),
      });
    }

    const navigator = this.testkit.recordNavigator;
    if (!navigator?.open) {
      throw new Error(
        `No visible UI navigation route is registered for ${this.logicalName}. ` +
        'Register a record navigator or open the record through an implemented list/related-surface router.'
      );
    }
    const navigation = await navigator.open({ table: this.logicalName, id: normalizedId });
    if (navigation?.ok === false) {
      throw new Error(`Could not open ${this.logicalName}: ${navigation.reason || 'navigation failed'}`);
    }
    const context = await this.testkit.form.context();
    if (
      !context.ok ||
      normalizeLogicalName(context.entity) !== this.logicalName ||
      (normalizedId && normalizeId(context.id) !== normalizedId)
    ) {
      throw new Error(`Navigation did not open the requested ${this.logicalName} record`);
    }
    return new DynamicRecord({
      testkit: this.testkit,
      table: this,
      id: normalizeId(context.id),
    });
  }
}

export class DynamicRecord {
  constructor({ testkit, table, id }) {
    this.testkit = testkit;
    this.table = table;
    this.id = normalizeId(id);
    this.logicalName = table.logicalName;
    this.fields = createLogicalNameProxy((logicalName) => createLazyField(this, logicalName));
    this.formComponents = createByIdProxy((id) => createRecordFormComponent(this, id));
    this.datasets = createByIdProxy((id) => createLazyDataset(this, id));
  }

  async field(logicalName) {
    const context = await this.assertCurrent();
    await this.table.metadata();
    const metadata = this.table.catalog.getField(this.logicalName, logicalName, {
      formId: context.formId,
    });
    if (!metadata) {
      throw new Error(`Field "${logicalName}" is not present in the ${this.logicalName} app metadata`);
    }

    const control = selectControl(metadata.controls, context.formId);
    const routed = await this.testkit.getRouter('form').forField(metadata.logicalName, {
      control: control ? {
        implementation: control.configuredImplementation,
        configuredImplementation: control.configuredImplementation,
        routeDetails: control.routeDetails,
        namespace: control.routeDetails?.custom?.namespace,
        constructor: control.routeDetails?.custom?.constructor,
      } : undefined,
    });
    if (!routed.ok) {
      const custom = control?.routeDetails?.custom;
      if (routed.reason === 'handler-not-registered' && custom?.namespace && custom?.constructor) {
        const implementation = `${custom.namespace}.${custom.constructor}`;
        throw new Error(
          `Field ${this.logicalName}.${metadata.logicalName} uses:\n` +
          `  ${implementation}\n\n` +
          'No test handler is registered.\n\n' +
          `Create a customer adapter for ${implementation} and register it in ` +
          'config/control-adapters.local.mjs.'
        );
      }
      throw new Error(
        `Field "${metadata.logicalName}" could not be routed: ${routed.reason || 'unknown routing failure'}`
      );
    }
    routed.handler.metadata = metadata;
    routed.handler.routing = routed;
    routed.handler.record = this;
    return routed.handler;
  }

  async dataset(controlName) {
    const context = await this.assertCurrent();
    await this.table.metadata();
    const routed = await this.testkit.getRouter('datasets').forControl(controlName, { context });
    if (!routed.ok) {
      const available = routed.evidence?.available || [];
      if (routed.reason === 'handler-not-registered') {
        const control = routed.evidence?.control;
        const implementation = control?.configuredImplementation || controlName;
        throw new Error(
          `Dataset control ${this.logicalName}.${controlName} uses:\n` +
          `  ${implementation}\n\n` +
          'No test handler is registered.\n\n' +
          `Create a customer dataset adapter for ${implementation} and register it in ` +
          'config/control-adapters.local.mjs.'
        );
      }
      throw new Error(
        `Dataset control "${controlName}" could not be routed: ${routed.reason || 'unknown routing failure'}` +
        (available.length
          ? `\n\nAvailable dataset controls:\n  ${available.map((item) => item.controlName).join('\n  ')}`
          : '')
      );
    }
    routed.handler.metadata = routed.evidence?.control || null;
    routed.handler.routing = routed;
    routed.handler.record = this;
    return routed.handler;
  }

  async save() {
    await this.assertCurrent();
    const result = await this.testkit.controls.save();
    if (result?.ok === false) {
      throw new Error(`Could not save ${this.logicalName}: ${result.reason || 'save command failed'}`);
    }
    return result;
  }

  async assertCurrent() {
    const context = await this.testkit.form.context();
    if (!context.ok || normalizeLogicalName(context.entity) !== this.logicalName) {
      throw new Error(`Current form is not the expected ${this.logicalName} record`);
    }
    if (this.id && normalizeId(context.id) !== this.id) {
      throw new Error(`Current ${this.logicalName} record does not match ${this.id}`);
    }
    return context;
  }
}

export function createLogicalNameProxy(resolve) {
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (typeof property === 'symbol') return undefined;
      if (property === 'then') return undefined;
      return resolve(property);
    },
  });
}

export function createByIdProxy(resolve) {
  const target = {
    byId: (id) => resolve(id),
  };
  return new Proxy(target, {
    get(value, property, receiver) {
      if (typeof property === 'symbol') return Reflect.get(value, property, receiver);
      if (property === 'then') return undefined;
      if (property in value) return Reflect.get(value, property, receiver);
      return resolve(property);
    },
  });
}

function createLazyField(record, logicalName) {
  const name = normalizeLogicalName(logicalName);
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (property === 'logicalName') return name;
      if (property === 'then') {
        return (resolve, reject) => record.field(name).then(resolve, reject);
      }

      if (typeof property === 'symbol') return undefined;
      return async (...args) => {
        const handler = await record.field(name);
        const member = handler[property];
        if (typeof member !== 'function') {
          const methods = handlerMethods(handler);
          throw new Error(
            `${handler.constructor.name} does not support "${String(property)}".\n\n` +
            `Available methods:\n  ${methods.join('\n  ')}`
          );
        }
        return member.apply(handler, args);
      };
    },
  });
}

function createLazyDataset(record, controlName) {
  const name = String(controlName || '').trim();
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (property === 'controlName') return name;
      if (property === 'then') {
        return (resolve, reject) => record.dataset(name).then(resolve, reject);
      }
      if (typeof property === 'symbol') return undefined;
      return async (...args) => {
        const handler = await record.dataset(name);
        const member = handler[property];
        if (typeof member !== 'function') {
          const methods = handlerMethods(handler);
          throw new Error(
            `${handler.constructor.name} does not support "${String(property)}".\n\n` +
            `Available methods:\n  ${methods.join('\n  ')}`
          );
        }
        return member.apply(handler, args);
      };
    },
  });
}

function handlerMethods(handler) {
  const methods = new Set();
  let prototype = handler;
  while (prototype && prototype !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (
        name !== 'constructor' &&
        !name.startsWith('_') &&
        typeof handler[name] === 'function'
      ) {
        methods.add(name);
      }
    }
    prototype = Object.getPrototypeOf(prototype);
  }
  return [...methods].sort();
}

function createRecordFormComponent(record, id) {
  const componentId = String(id || '').trim();
  if (!componentId) throw new Error('formComponents.byId requires an ID.');
  return {
    id: componentId,
    fields: new Proxy(Object.create(null), {
      get(_target, property) {
        if (typeof property === 'symbol' || property === 'then') return undefined;
        return createRecordFormComponentField(record, componentId, property);
      },
    }),
    async field(logicalName) {
      await record.assertCurrent();
      return record.testkit.getRouter('formComponents').byId(componentId).field(logicalName);
    },
  };
}

function createRecordFormComponentField(record, componentId, logicalName) {
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (typeof property === 'symbol') return undefined;
      if (property === 'then') {
        return async (resolve, reject) => {
          try {
            await record.assertCurrent();
            const handler = await record.testkit.getRouter('formComponents')
              .byId(componentId)
              .field(logicalName);
            resolve(handler);
          } catch (error) {
            reject(error);
          }
        };
      }
      return async (...args) => {
        await record.assertCurrent();
        const field = record.testkit.getRouter('formComponents')
          .byId(componentId)
          .fields[logicalName];
        return field[property](...args);
      };
    },
  });
}

function selectControl(controls, formId) {
  if (!controls?.length) return null;
  const normalizedFormId = normalizeId(formId);
  return controls.find((control) => control.formId === normalizedFormId) || controls[0];
}

function normalizeId(value) {
  return value == null ? null : String(value).replace(/[{}]/g, '').toLowerCase();
}
