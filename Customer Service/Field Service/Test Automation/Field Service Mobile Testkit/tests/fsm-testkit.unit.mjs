import assert from 'node:assert/strict';
import { FsmTestkit } from '../src/lib/index.mjs';

const firstRouter = { id: 'first' };
const testkit = new FsmTestkit({
  device: { serial: 'device-1' },
  browser: { id: 'browser-1' },
  context: { id: 'context-1' },
  presentation: { platform: 'android', formFactor: 'phone' },
  page: { id: 'page-1' },
  controlRouter: firstRouter,
});

assert.equal(testkit.routers.form, firstRouter);
assert.equal(testkit.getRouter('form'), firstRouter);
assert.equal(testkit.page.id, 'page-1');
assert.equal(testkit.presentation.formFactor, 'phone');

const secondRouter = { id: 'second' };
const commandRouter = { id: 'commands' };
const chromeRouter = { id: 'chrome' };
const syncRouter = { id: 'sync' };
const networkController = { id: 'network' };
const notificationController = { id: 'notifications' };
const dialogRouter = { id: 'dialogs' };
const formComponentRouter = {
  id: 'form-components',
  byId: (id) => ({ id }),
};
const relatedRouter = { id: 'related' };
testkit.bindRuntime({
  page: { id: 'page-2' },
  presentation: { platform: 'android', formFactor: 'tablet' },
  controlRouter: secondRouter,
  commandRouter,
  chromeRouter,
  syncRouter,
  networkController,
  notificationController,
  dialogRouter,
  formComponentRouter,
  relatedRouter,
});

assert.equal(testkit.routers.form, secondRouter);
assert.equal(testkit.getRouter('form'), secondRouter);
assert.equal(testkit.getRouter('commands'), commandRouter);
assert.equal(testkit.commands, commandRouter);
assert.equal(testkit.getRouter('chrome'), chromeRouter);
assert.equal(testkit.chrome, chromeRouter);
assert.equal(testkit.getRouter('sync'), syncRouter);
assert.equal(testkit.sync, syncRouter);
assert.equal(testkit.network, networkController);
assert.equal(testkit.notifications, notificationController);
assert.equal(testkit.getRouter('dialogs'), dialogRouter);
assert.equal(testkit.dialogs, dialogRouter);
assert.equal(testkit.getRouter('formComponents'), formComponentRouter);
assert.equal(testkit.formComponents.byId('component-1').id, 'component-1');
assert.equal(testkit.formComponents['component-2'].id, 'component-2');
assert.equal(testkit.getRouter('related'), relatedRouter);
assert.equal(testkit.related, relatedRouter);
assert.equal(testkit.page.id, 'page-2');
assert.equal(testkit.presentation.formFactor, 'tablet');
assert.equal(testkit.device.serial, 'device-1');
assert.equal(testkit.browser.id, 'browser-1');
assert.throws(() => testkit.getRouter('missing'), /not registered/);

console.log('fsm-testkit unit checks passed');
