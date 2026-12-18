import { HandlerRegistry } from '../handler-registry.mjs';
import {
  FormComponentHandler,
  FormComponentListHandler,
  FormComponentChildHandler,
} from './form-component-handler.mjs';
import { FORM_COMPONENT_ROUTES } from './form-component-surface.mjs';

export const BUILT_IN_FORM_COMPONENT_HANDLERS = [
  registration('form-component.component', FORM_COMPONENT_ROUTES.FORM_COMPONENT, FormComponentHandler),
  registration('form-component.standard-subgrid', FORM_COMPONENT_ROUTES.STANDARD_SUBGRID, FormComponentListHandler),
  registration('form-component.powerapps-grid', FORM_COMPONENT_ROUTES.POWERAPPS_GRID, FormComponentListHandler),
  registration('form-component.readonly-grid', FORM_COMPONENT_ROUTES.READONLY_GRID, FormComponentListHandler),
  registration('form-component.service-task-view', FORM_COMPONENT_ROUTES.SERVICE_TASK_VIEW, FormComponentChildHandler),
  registration('form-component.service-view', FORM_COMPONENT_ROUTES.SERVICE_VIEW, FormComponentChildHandler),
  registration('form-component.product-view', FORM_COMPONENT_ROUTES.PRODUCT_VIEW, FormComponentChildHandler),
  registration('form-component.quick-view', FORM_COMPONENT_ROUTES.QUICK_VIEW, FormComponentChildHandler),
  registration('form-component.iframe', FORM_COMPONENT_ROUTES.IFRAME, FormComponentChildHandler),
  registration('form-component.web-resource', FORM_COMPONENT_ROUTES.WEB_RESOURCE, FormComponentChildHandler),
  registration('form-component.custom', FORM_COMPONENT_ROUTES.CUSTOM, FormComponentChildHandler),
];

export function createFormComponentHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry([
    ...BUILT_IN_FORM_COMPONENT_HANDLERS,
    ...customerAdapters.map((adapter, index) => ({
      priority: 100,
      source: 'customer',
      id: adapter.id || `customer.form-component.${index}`,
      ...adapter,
    })),
  ]);
}

function registration(id, route, Handler) {
  return {
    id,
    match: { route },
    createHandler: (context) => new Handler(context),
  };
}
