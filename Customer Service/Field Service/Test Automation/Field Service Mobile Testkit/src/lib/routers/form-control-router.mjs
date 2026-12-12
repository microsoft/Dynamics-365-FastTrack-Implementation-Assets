import { createFormHandlerRegistry } from '../handlers/form/registry.mjs';
import { routerFailure, routerSuccess } from '../core/result.mjs';
import { createFieldControlRoot } from '../adapters/field-control-sdk.mjs';

export class FormControlRouter {
  constructor({
    page,
    form,
    controls,
    native,
    device,
    presentation,
    handlerRegistry,
    customerAdapters = [],
  }) {
    this.page = page;
    this.form = form;
    this.controls = controls;
    this.native = native;
    this.device = device;
    this.presentation = presentation || {};
    this.handlerRegistry = handlerRegistry || createFormHandlerRegistry(customerAdapters);
  }

  async forField(field, options = {}) {
    const attribute = await this.form.getAttribute(field);
    if (!attribute.ok && options.formComponent) {
      const detection = await this.controls.detectFormComponentLookupControlType({ field, ...options.formComponent });
      if (!detection.ok) {
        return routerFailure('form-component-control-unavailable', {
          field,
          source: 'form-component-metadata',
          evidence: { attribute, detection },
          attribute,
          detection,
        });
      }
      return this.resolveHandler({
        field,
        attribute,
        attributeType: 'lookup',
        family: detection.family,
        route: lookupRoute(detection.family),
        detection,
        source: 'form-component-metadata',
        options,
      }, {
        page: this.page,
        form: this.form,
        controls: this.controls,
        native: this.native,
        field,
        attributeType: 'lookup',
        route: lookupRoute(detection.family),
        detectionOptions: options.formComponent,
      });
    }
    if (!attribute.ok) {
      return routerFailure('attribute-unavailable', {
        field,
        attribute,
        source: 'client-api',
        evidence: { attribute },
      });
    }
    const attributeType = String(attribute.type || '').toLowerCase();
    const common = {
      page: this.page,
      form: this.form,
      controls: this.controls,
      native: this.native,
      field,
      attributeType,
    };

    if (attributeType === 'lookup') {
      const detection = options.formComponent
        ? await this.controls.detectFormComponentLookupControlType({ field, ...options.formComponent })
        : await this.controls.detectLookupControlType(field);
      const family = detection?.family || 'standard';
      return this.resolveHandler({
        field,
        attribute,
        attributeType,
        family,
        route: lookupRoute(family),
        detection,
        source: 'client-api-and-form-metadata',
        options,
      }, {
        ...common,
        route: lookupRoute(family),
        detectionOptions: options.formComponent,
      });
    }

    const route = await this.routeForRenderedField(field, attributeType);
    return this.resolveHandler({
      field,
      attribute,
      attributeType,
      route,
      source: route === 'duration-control' ? 'client-api-and-rendered-control' : 'client-api',
      options,
    }, {
      ...common,
      route,
    });
  }

  async routeForRenderedField(field, attributeType) {
    const route = routeForAttributeType(attributeType);
    if (route !== 'number-control' || typeof this.page?.locator !== 'function') return route;
    const duration = await this.page.locator(
      `[data-id="${field}.fieldControl-duration-combobox-text"]`
    ).count().catch(() => 0);
    return duration > 0 ? 'duration-control' : route;
  }

  resolveHandler(descriptor, context) {
    const controlDescriptor = {
      ...descriptor.options?.control,
      field: descriptor.field,
      attributeType: descriptor.attributeType,
      family: descriptor.family ?? null,
      route: descriptor.route,
      platform: this.presentation.platform ?? this.device?.platform ?? null,
      formFactor: this.presentation.formFactor ?? null,
      orientation: this.presentation.orientation ?? null,
      inputMode: this.presentation.inputMode ?? null,
      viewport: this.presentation.viewport ?? null,
      renderedVariant: descriptor.options?.control?.renderedVariant ?? null,
      implementation:
        descriptor.options?.control?.implementation ??
        descriptor.options?.configuredImplementation ??
        descriptor.detection?.configuredImplementation ??
        null,
    };
    const resolved = this.handlerRegistry.resolve(controlDescriptor, {
      ...context,
      device: this.device,
      presentation: this.presentation,
      root: createFieldControlRoot(this.page, descriptor.field),
      control: controlDescriptor,
    });
    const evidence = {
      attribute: descriptor.attribute,
      detection: descriptor.detection,
      control: descriptor.options?.control,
      presentation: this.presentation,
      registration: resolved.registration,
    };
    if (!resolved.ok) {
      return routerFailure(resolved.reason, {
        field: descriptor.field,
        attributeType: descriptor.attributeType,
        family: descriptor.family ?? null,
        route: descriptor.route,
        source: descriptor.source,
        evidence: { ...evidence, resolution: resolved },
        attribute: descriptor.attribute,
        detection: descriptor.detection,
      });
    }
    if (
      customControlIdentity(controlDescriptor) &&
      resolved.registration.id.startsWith('builtin.form.')
    ) {
      return routerFailure('handler-not-registered', {
        field: descriptor.field,
        attributeType: descriptor.attributeType,
        route: descriptor.route,
        source: descriptor.source,
        evidence: {
          ...evidence,
          resolution: {
            ok: false,
            reason: 'handler-not-registered',
            descriptor: controlDescriptor,
          },
        },
        attribute: descriptor.attribute,
        detection: descriptor.detection,
      });
    }
    return routerSuccess({
      field: descriptor.field,
      attributeType: descriptor.attributeType,
      family: descriptor.family ?? null,
      route: descriptor.route,
      source: descriptor.source,
      evidence,
      detection: descriptor.detection,
      registration: resolved.registration,
      handler: resolved.handler,
    });
  }

}

function customControlIdentity(descriptor) {
  const custom = descriptor.routeDetails?.custom;
  return Boolean(
    (descriptor.namespace && descriptor.constructor) ||
    (custom?.namespace && custom?.constructor)
  );
}

export function routeForAttributeType(attributeType) {
  const type = String(attributeType || '').toLowerCase();
  if (type === 'string') return 'text-control';
  if (type === 'memo') return 'memo-control';
  if (['integer', 'double', 'decimal'].includes(type)) return 'number-control';
  if (type === 'money') return 'money-control';
  if (type === 'boolean') return 'boolean-control';
  if (type === 'datetime') return 'datetime-control';
  if (type === 'optionset' || type === 'choice') return 'choice-control';
  if (['multioptionset', 'multiselectoptionset', 'choices'].includes(type)) return 'multiselect-control';
  if (type === 'lookup') return 'standard-lookup-control';
  return 'unsupported-control';
}

function lookupRoute(family) {
  if (family === 'DrawerLookupControl') return 'drawer-lookup-control';
  if (family === 'LookupControl') return 'lookup-control';
  return 'standard-lookup-control';
}
