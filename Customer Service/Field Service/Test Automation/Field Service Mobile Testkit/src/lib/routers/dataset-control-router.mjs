import { createDatasetControlRoot } from '../adapters/dataset-control-sdk.mjs';
import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createDatasetHandlerRegistry } from '../handlers/dataset/registry.mjs';

export class DatasetControlRouter {
  constructor({
    page,
    device,
    presentation,
    metadataCatalog,
    form,
    handlerRegistry,
    customerAdapters = [],
  }) {
    if (!page) throw new Error('DatasetControlRouter requires page.');
    if (!metadataCatalog) throw new Error('DatasetControlRouter requires metadataCatalog.');
    if (!form) throw new Error('DatasetControlRouter requires form.');
    this.page = page;
    this.device = device;
    this.presentation = presentation || {};
    this.metadataCatalog = metadataCatalog;
    this.form = form;
    this.handlerRegistry = handlerRegistry || createDatasetHandlerRegistry(customerAdapters);
  }

  bindPage(page, {
    presentation = this.presentation,
    form = this.form,
  } = {}) {
    this.page = page;
    this.presentation = presentation || {};
    this.form = form;
    return this;
  }

  async forControl(controlName, options = {}) {
    const context = options.context || await this.form.context();
    if (!context?.ok) {
      return routerFailure('form-context-unavailable', {
        controlName,
        source: 'client-api',
        evidence: { context },
      });
    }
    await this.metadataCatalog.load();
    let control = this.metadataCatalog.getDatasetControl(context.entity, controlName, {
      formId: context.formId,
    });
    if (!control) {
      const nestedMatches = this.metadataCatalog.findDatasetControls(controlName, {
        table: options.table,
      });
      if (nestedMatches.length > 1) {
        return routerFailure('dataset-control-ambiguous', {
          controlName,
          source: 'app-metadata',
          evidence: {
            entity: context.entity,
            formId: context.formId,
            matches: nestedMatches.map(datasetSummary),
          },
        });
      }
      control = nestedMatches[0] || null;
    }
    if (!control) {
      return routerFailure('dataset-control-unavailable', {
        controlName,
        source: 'app-metadata',
        evidence: {
          entity: context.entity,
          formId: context.formId,
          available: this.metadataCatalog.getDatasetControls(context.entity, {
            formId: context.formId,
          }).map(datasetSummary),
        },
      });
    }

    const descriptor = {
      ...control,
      name: control.controlName,
      implementation: control.configuredImplementation,
      namespace: control.routeDetails?.custom?.namespace,
      constructor: control.routeDetails?.custom?.constructor,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
      formFactor: this.presentation.formFactor ?? null,
      orientation: this.presentation.orientation ?? null,
      inputMode: this.presentation.inputMode ?? null,
    };
    const resolved = this.handlerRegistry.resolve(descriptor, {
      page: this.page,
      root: createDatasetControlRoot(this.page, control.controlName),
      control,
      route: control.route,
      device: this.device,
      presentation: this.presentation,
      router: this,
    });
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        controlName: control.controlName,
        route: control.route,
        source: 'app-metadata',
        evidence: {
          control: datasetSummary(control),
          resolution: resolved,
        },
      });
    }
    return routerSuccess({
      controlName: control.controlName,
      route: control.route,
      source: 'app-metadata',
      registration: resolved.registration,
      evidence: {
        control: datasetSummary(control),
        presentation: this.presentation,
        registration: resolved.registration,
      },
      handler: resolved.handler,
    });
  }
}

function datasetSummary(control) {
  return {
    controlName: control.controlName,
    label: control.label,
    configuredImplementation: control.configuredImplementation,
    route: control.route,
    namespace: control.routeDetails?.custom?.namespace || null,
    constructor: control.routeDetails?.custom?.constructor || null,
  };
}
