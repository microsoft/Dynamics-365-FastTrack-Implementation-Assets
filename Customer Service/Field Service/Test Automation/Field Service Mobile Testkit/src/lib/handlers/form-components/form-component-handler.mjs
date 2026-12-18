import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { surfaceSummary } from './form-component-surface.mjs';

export class FormComponentChildHandler {
  constructor({ page, router, surface, inventory }) {
    this.page = page;
    this.router = router;
    this.surface = surface;
    this.inventory = inventory;
    this.route = surface.route;
  }

  async read() {
    const inventory = await this.router.inventory();
    const current = inventory.surfaces.find((surface) => surface.id === this.surface.id) || null;
    return current
      ? actionSuccess({ surface: current, form: inventory.form, title: inventory.title })
      : actionFailure('form-component-surface-no-longer-visible', {
        expected: surfaceSummary(this.surface),
        available: inventory.surfaces.map(surfaceSummary),
      });
  }

  async capabilities() {
    return actionSuccess({
      route: this.route,
      surface: surfaceSummary(this.surface),
      actions: [],
      readOnly: true,
    });
  }

  close(options = {}) {
    return this.router.returnToParent({
      parent: this.inventory.form,
      ...options,
    });
  }
}

export class FormComponentHandler extends FormComponentChildHandler {
  async capabilities() {
    return actionSuccess({
      route: this.route,
      surface: surfaceSummary(this.surface),
      actions: ['field'],
      readOnly: false,
    });
  }

  async field(logicalName, options = {}) {
    if (!this.router.formRouter) {
      return actionFailure('form-control-router-unavailable', {
        field: logicalName,
      });
    }
    const routed = await this.router.formRouter.forField(logicalName, {
      ...options,
      formComponent: {
        formComponentName: this.surface.name,
        parentFormId: this.inventory.form?.formId,
        ...options.formComponent,
      },
    });
    if (
      routed.ok ||
      routed.detection?.reason !== 'form-component-not-found' ||
      !options.formComponent?.quickFormNameMatch
    ) {
      return routed;
    }
    const fallback = await this.router.formRouter.forField(logicalName, {
      ...options,
      formComponent: {
        parentFormId: this.inventory.form?.formId,
        ...options.formComponent,
        formComponentName: null,
      },
    });
    if (!fallback.ok) return fallback;
    return {
      ...fallback,
      evidence: {
        ...fallback.evidence,
        formComponentResolution: {
          strategy: 'runtime-name-to-quick-form',
          runtimeName: this.surface.name,
          quickFormNameMatch: options.formComponent.quickFormNameMatch,
        },
      },
    };
  }
}

export class FormComponentListHandler extends FormComponentChildHandler {
  async capabilities() {
    return actionSuccess({
      route: this.route,
      surface: surfaceSummary(this.surface),
      actions: ['inventory', 'route-list'],
      readOnly: false,
    });
  }

  routeList(options = {}) {
    if (!this.router.listRouter) {
      return Promise.resolve(actionFailure('list-view-router-unavailable'));
    }
    return this.router.listRouter.route({
      source: 'form-component',
      scope: this.surface.dom,
      ...options,
    });
  }
}
