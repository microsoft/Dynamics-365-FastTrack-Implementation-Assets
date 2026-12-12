import { access, readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const srcRoot = join(root, 'src');
const publicEntry = join(srcRoot, 'lib', 'index.mjs');
const requiredFrameworkPaths = [
  'src/lib/core/fsm-testkit.mjs',
  'src/lib/core/dynamic-app-model.mjs',
  'src/lib/core/result.mjs',
  'src/lib/core/text.mjs',
  'src/lib/core/cdp-eval-channel.mjs',
  'src/lib/core/playwright-eval-channel.mjs',
  'src/lib/core/fsm-controls.mjs',
  'src/lib/routers/form-control-router.mjs',
  'src/lib/routers/list-view-router.mjs',
  'src/lib/routers/command-bar-router.mjs',
  'src/lib/routers/app-chrome-router.mjs',
  'src/lib/routers/sync-router.mjs',
  'src/lib/routers/control-routing.mjs',
  'src/lib/handlers/form/field-control-handler.mjs',
  'src/lib/handlers/form/registry.mjs',
  'src/lib/handlers/handler-registry.mjs',
  'src/lib/handlers/form/text-control.mjs',
  'src/lib/handlers/form/drawer-lookup-control.mjs',
  'src/lib/handlers/list/powerapps-grid-control.mjs',
  'src/lib/handlers/list/agenda-control.mjs',
  'src/lib/handlers/list/readonly-grid-control.mjs',
  'src/lib/handlers/list/booking-calendar-control.mjs',
  'src/lib/handlers/commands/command-surface.mjs',
  'src/lib/handlers/commands/list-command-bar.mjs',
  'src/lib/handlers/commands/form-command-bar.mjs',
  'src/lib/handlers/commands/selected-command-bar.mjs',
  'src/lib/handlers/chrome/chrome-surface.mjs',
  'src/lib/handlers/chrome/app-header.mjs',
  'src/lib/handlers/chrome/global-search.mjs',
  'src/lib/handlers/chrome/quick-create.mjs',
  'src/lib/handlers/chrome/navigation-drawer.mjs',
  'src/lib/handlers/sync/connectivity-status.mjs',
  'src/lib/handlers/sync/sync-status.mjs',
  'src/lib/handlers/sync/sync-status-handler.mjs',
  'src/lib/handlers/sync/offline-status-handler.mjs',
  'src/lib/adapters/network/android-network-adapter.mjs',
  'src/lib/adapters/network/webview-network-adapter.mjs',
  'src/lib/adapters/notifications/android-push-notification-adapter.mjs',
  'src/lib/adapters/dialogs/android-dialog-adapter.mjs',
  'src/lib/adapters/dialogs/webview-dialog-adapter.mjs',
  'src/lib/telemetry/network-controller.mjs',
  'src/lib/notifications/notification-controller.mjs',
  'src/lib/routers/dialog-router.mjs',
  'src/lib/routers/form-component-router.mjs',
  'src/lib/routers/related-router.mjs',
  'src/lib/handlers/dialogs/dialog-surface-handler.mjs',
  'src/lib/handlers/form-components/form-component-surface.mjs',
  'src/lib/handlers/form-components/form-component-handler.mjs',
  'src/lib/handlers/related/related-surface.mjs',
  'src/lib/handlers/field-service/address-input-control.mjs',
  'src/lib/handlers/field-service/product-view-control.mjs',
  'src/lib/adapters/registry.mjs',
  'src/lib/discovery/mobile-control-catalog.mjs',
  'src/lib/discovery/app-metadata-catalog.mjs',
  'src/lib/handlers/list/index.mjs',
  'src/lib/handlers/chrome/index.mjs',
  'src/lib/handlers/commands/index.mjs',
  'src/lib/handlers/sync/index.mjs',
  'src/lib/handlers/dialogs/index.mjs',
  'src/lib/handlers/field-service/index.mjs',
  'src/lib/device/index.mjs',
  'src/lib/device/device-adapter.mjs',
  'src/lib/device/device-adapter-factory.mjs',
  'src/lib/device/android-device-adapter.mjs',
  'src/lib/core/presentation-context.mjs',
  'src/lib/telemetry/index.mjs',
  'src/lib/evidence/index.mjs',
  'src/lib/dataverse/oracle.mjs',
  'src/lib/dataverse/print-token.py',
  'src/lib/core/record-navigation.mjs',
  'src/lib/journeys/inspection-workflow.mjs',
  'src/lib/evidence/reporting.mjs',
  'src/lib/discovery/command-surface.mjs',
  'src/lib/handlers/form/oob-field-coverage.mjs',
];

const libRootEntries = await readdir(join(srcRoot, 'lib'), { withFileTypes: true });
const rootFiles = libRootEntries
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .sort();
if (rootFiles.length !== 1 || rootFiles[0] !== 'index.mjs') {
  throw new Error(`src/lib root must contain only index.mjs; found: ${rootFiles.join(', ') || '(none)'}`);
}

const missingPaths = [];
for (const path of requiredFrameworkPaths) {
  try {
    await access(join(root, path));
  } catch {
    missingPaths.push(path);
  }
}
if (missingPaths.length) {
  throw new Error(`Missing framework structure paths:\n${missingPaths.join('\n')}`);
}

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  }));
  return nested.flat();
}

const sourceFiles = (await filesUnder(srcRoot))
  .filter((path) => ['.mjs', '.js'].includes(extname(path)));

const invalidImports = [];
for (const path of sourceFiles) {
  const content = await readFile(path, 'utf8');
  if (/from\s+['"][^'"]*tests[\\/]lib|import\(['"][^'"]*tests[\\/]lib/i.test(content)) {
    invalidImports.push(relative(root, path));
  }
}

if (invalidImports.length) {
  throw new Error(`src must not import tests/lib:\n${invalidImports.join('\n')}`);
}

const publicApi = await import(pathToFileURL(publicEntry));
const requiredExports = [
  'CdpEvalChannel',
  'PlaywrightEvalChannel',
  'FormControlRouter',
  'ListViewRouter',
  'CommandBarRouter',
  'ListCommandBarHandler',
  'FormCommandBarHandler',
  'SelectedCommandBarHandler',
  'AppChromeRouter',
  'AppHeaderHandler',
  'GlobalSearchHandler',
  'QuickCreateHandler',
  'NavigationDrawerHandler',
  'SyncRouter',
  'SyncStatusHandler',
  'OfflineStatusHandler',
  'AndroidNetworkAdapter',
  'WebViewNetworkAdapter',
  'NetworkController',
  'AndroidPushNotificationAdapter',
  'NotificationController',
  'AndroidDialogAdapter',
  'WebViewDialogAdapter',
  'DialogRouter',
  'FormComponentRouter',
  'RelatedRouter',
  'AgendaControlHandler',
  'ReadOnlyGridHandler',
  'BookingCalendarControlHandler',
  'FieldControlHandler',
  'TextControlHandler',
  'MemoControlHandler',
  'NumberControlHandler',
  'MoneyControlHandler',
  'BooleanControlHandler',
  'DateTimeControlHandler',
  'ChoiceControlHandler',
  'MultiSelectControlHandler',
  'StandardLookupControlHandler',
  'LookupControlHandler',
  'DrawerLookupControlHandler',
  'RecordNavigator',
  'createRecordNavigator',
  'openRecordById',
  'findRenderedLookupTarget',
  'probeLookupByDetectedControlType',
  'getToken',
  'readBooking',
  'deleteDataverseRecord',
  'applyCondition',
  'restore',
  'openInspectionTask',
  'answerInspection',
  'captureDeviceScreenshot',
  'attachJson',
  'readCommandInventory',
  'exerciseOobFieldControlsOnOpenForm',
];
const missingExports = requiredExports.filter((name) => !(name in publicApi));
if (missingExports.length) {
  throw new Error(`Missing public framework exports: ${missingExports.join(', ')}`);
}

console.log(`library boundaries ok (${Object.keys(publicApi).length} public exports, ${requiredFrameworkPaths.length} structure paths)`);
