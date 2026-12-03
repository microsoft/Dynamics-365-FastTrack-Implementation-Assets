import { DynamicAppModel } from './dynamic-app-model.mjs';
import { AppMetadataCatalog } from '../discovery/app-metadata-catalog.mjs';

export class FsmTestkit {
  constructor({ device, browser, context, metadataCatalog, ...runtime }) {
    this.device = device;
    this.browser = browser;
    this.context = context;
    this.routers = {};
    this.metadata = metadataCatalog || new AppMetadataCatalog({ page: runtime.page });
    this.model = new DynamicAppModel({ testkit: this, catalog: this.metadata });
    this.tables = this.model.tables;
    this.discovery = {
      metadata: this.metadata,
      load: (options = {}) => this.loadMetadata(options),
    };
    this.bindRuntime(runtime);
  }

  bindRuntime(runtime) {
    Object.assign(this, runtime);
    if (runtime.page) this.metadata.bindPage(runtime.page);
    if (runtime.controlRouter) this.registerRouter('form', runtime.controlRouter);
    if (runtime.formComponentRouter) {
      this.registerRouter('formComponents', runtime.formComponentRouter);
      this.formComponents = createRouterByIdProxy(runtime.formComponentRouter);
    }
    if (runtime.datasetRouter) {
      this.registerRouter('datasets', runtime.datasetRouter);
      this.datasets = createDatasetRouterProxy(runtime.datasetRouter);
    }
    if (runtime.listRouter) {
      this.registerRouter('list', runtime.listRouter);
      this.list = runtime.listRouter;
    }

    function createRouterByIdProxy(router) {
      return new Proxy(router, {
        get(target, property, receiver) {
          if (typeof property === 'symbol') return Reflect.get(target, property, receiver);
          if (property === 'then') return undefined;
          if (property in target) {
            const value = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
          }
          return target.byId(property);
        },
      });
    }

    function createDatasetRouterProxy(router) {
      return new Proxy(router, {
        get(target, property, receiver) {
          if (typeof property === 'symbol') return Reflect.get(target, property, receiver);
          if (property === 'then') return undefined;
          if (property in target) {
            const value = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
          }
          return createLazyDataset(target, property);
        },
      });
    }

    function createLazyDataset(router, id) {
      const controlName = String(id || '').trim();
      return new Proxy(Object.create(null), {
        get(_target, property) {
          if (typeof property === 'symbol') return undefined;
          if (property === 'then') {
            return (resolve, reject) => router.forControl(controlName)
              .then((result) => {
                if (!result.ok) {
                  throw new Error(`Dataset control "${controlName}" could not be routed: ${result.reason}`);
                }
                return result.handler;
              })
              .then(resolve, reject);
          }
          return async (...args) => {
            const result = await router.forControl(controlName);
            if (!result.ok) {
              throw new Error(`Dataset control "${controlName}" could not be routed: ${result.reason}`);
            }
            const member = result.handler[property];
            if (typeof member !== 'function') {
              throw new Error(`Dataset control "${controlName}" does not support ${String(property)}().`);
            }
            return member.apply(result.handler, args);
          };
        },
      });
    }
    if (runtime.commandRouter) {
      this.registerRouter('commands', runtime.commandRouter);
      this.commands = runtime.commandRouter;
    }
    if (runtime.chromeRouter) {
      this.registerRouter('chrome', runtime.chromeRouter);
      this.chrome = runtime.chromeRouter;
    }
    if (runtime.syncRouter) {
      this.registerRouter('sync', runtime.syncRouter);
      this.sync = runtime.syncRouter;
    }
    if (runtime.networkController) {
      this.network = runtime.networkController;
    }
    if (runtime.appLifecycle) {
      this.app = runtime.appLifecycle;
    }
    if (runtime.notificationController) {
      this.notifications = runtime.notificationController;
    }
    if (runtime.bookingLifecycle) {
      this.bookingLifecycle = runtime.bookingLifecycle;
    }
    if (runtime.bookings) {
      this.bookings = runtime.bookings;
    }
    if (runtime.workOrder) {
      this.workOrder = runtime.workOrder;
    }
    if (runtime.dialogRouter) {
      this.registerRouter('dialogs', runtime.dialogRouter);
      this.dialogs = runtime.dialogRouter;
    }
    if (runtime.relatedRouter) {
      this.registerRouter('related', runtime.relatedRouter);
      this.related = runtime.relatedRouter;
    }
    if (runtime.recordNavigator) {
      this.registerRecordNavigator(runtime.recordNavigator);
    }
    if (this.recordNavigator?.bindRuntime) {
      this.recordNavigator.bindRuntime({
        page: runtime.page || this.page,
        form: runtime.form || this.form,
        list: runtime.listRouter || this.list || null,
        sitemap: runtime.listRouter?.sitemap || runtime.sitemap || this.list?.sitemap || null,
      });
    }
    return this;
  }

  table(logicalName) {
    return this.model.table(logicalName);
  }

  loadMetadata(options = {}) {
    return this.metadata.load(options);
  }

  registerRecordNavigator(navigator) {
    if (!navigator || typeof navigator.open !== 'function') {
      throw new Error('Record navigator requires open({ table, id })');
    }
    this.recordNavigator = navigator;
    return navigator;
  }

  registerRouter(name, router) {
    if (!name || typeof name !== 'string') {
      throw new Error('Router name must be a non-empty string');
    }
    if (!router || typeof router !== 'object') {
      throw new Error(`Router "${name}" must be an object`);
    }
    this.routers[name] = router;
    return router;
  }

  getRouter(name) {
    const router = this.routers[name];
    if (!router) throw new Error(`Router "${name}" is not registered`);
    return router;
  }
}
