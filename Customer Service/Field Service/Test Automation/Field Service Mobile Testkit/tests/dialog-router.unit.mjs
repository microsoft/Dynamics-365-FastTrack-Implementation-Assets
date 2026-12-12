import assert from 'node:assert/strict';
import {
  AndroidDialogAdapter,
  classifyAndroidDialog,
  DialogRouter,
  DialogSurfaceHandler,
  ProgressDialogHandler,
  ScriptErrorDialogHandler,
} from '../src/lib/index.mjs';

const confirmInfo = {
  present: true,
  platform: 'webview',
  route: 'dialog-confirm',
  kind: 'confirm',
  blocking: true,
  title: 'Continue?',
  message: 'Continue with the safe action?',
  buttons: [
    { text: 'Yes', dataId: 'confirmButton', aria: '' },
    { text: 'No', dataId: 'cancelButton', aria: '' },
  ],
};
const webview = {
  bind() {},
  read: async () => confirmInfo,
  act: async (action) => ({ ok: true, action, before: confirmInfo, after: { present: false } }),
  close: async () => ({ ok: true }),
};
const native = { read: async () => ({ present: false }) };
const router = new DialogRouter({
  page: {},
  device: {},
  dialog: {},
  webviewAdapter: webview,
  nativeAdapter: native,
});
const confirm = await router.route();
assert.equal(confirm.ok, true);
assert.equal(confirm.route, 'dialog-confirm');
assert.equal(confirm.handler instanceof DialogSurfaceHandler, true);
assert.deepEqual((await confirm.handler.capabilities()).actions.sort(), ['cancel', 'confirm']);
assert.equal((await confirm.handler.act('confirm')).ok, true);

for (const [route, Handler] of [
  ['dialog-script-error', ScriptErrorDialogHandler],
  ['dialog-progress', ProgressDialogHandler],
]) {
  const routed = await new DialogRouter({
    page: {},
    device: {},
    dialog: {},
    webviewAdapter: {
      bind() {},
      read: async () => ({ ...confirmInfo, route, kind: route === 'dialog-progress' ? 'progress' : 'error' }),
    },
    nativeAdapter: native,
  }).route();
  assert.equal(routed.handler instanceof Handler, true);
}

const nativeXml = `
<hierarchy>
  <node text="" resource-id="android:id/datePicker" class="android.widget.DatePicker" package="android" clickable="false" visible-to-user="true" bounds="[0,100][1080,1600]" />
  <node text="CANCEL" resource-id="android:id/button2" class="android.widget.Button" package="android" clickable="true" visible-to-user="true" bounds="[600,1500][800,1600]" />
  <node text="SET" resource-id="android:id/button1" class="android.widget.Button" package="android" clickable="true" visible-to-user="true" bounds="[800,1500][1000,1600]" />
</hierarchy>`;
const classified = classifyAndroidDialog((await import('../src/lib/index.mjs')).parseUiAutomatorNodes(nativeXml));
assert.equal(classified.present, true);
assert.equal(classified.kind, 'native-date-picker');
assert.deepEqual(classified.buttons.map((button) => button.label), ['CANCEL', 'SET']);

const nativeConfirm = classifyAndroidDialog((await import('../src/lib/index.mjs')).parseUiAutomatorNodes(`
<hierarchy>
  <node text="Continue?" resource-id="dialogTitle_12" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,200][800,260]" />
  <node text="Yes" resource-id="confirmButton_12" class="android.widget.Button" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[20,300][800,360]" />
  <node text="No" resource-id="cancelButton_12" class="android.widget.Button" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[20,380][800,440]" />
</hierarchy>`));
assert.equal(nativeConfirm.kind, 'confirm');

const bookingStatusPicker = classifyAndroidDialog((await import('../src/lib/index.mjs')).parseUiAutomatorNodes(`
<hierarchy>
  <node text="" resource-id="modalDialogView_7" class="android.app.AlertDialog" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[0,100][1080,1600]">
    <node text="Edit booking status" resource-id="dialogTitleText_7" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,200][800,260]" />
    <node text="Traveling" resource-id="bookingStatusTraveling_7" class="android.widget.Button" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[20,300][800,360]" />
  </node>
</hierarchy>`));
assert.equal(bookingStatusPicker.kind, 'booking-status-picker');

const appPageWithDialogNamedControl = classifyAndroidDialog(
  (await import('../src/lib/index.mjs')).parseUiAutomatorNodes(`
    <hierarchy>
      <node text="Field Service Mobile" resource-id="appTitle" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,20][800,100]" />
      <node text="Bookings" resource-id="dialogTitleNavigationTarget" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[20,120][800,200]" />
    </hierarchy>
  `),
);
assert.equal(appPageWithDialogNamedControl.present, false);

const fullScreenAppExposedAsAlertDialog = classifyAndroidDialog(
  (await import('../src/lib/index.mjs')).parseUiAutomatorNodes(`
    <hierarchy>
      <node text="" resource-id="" class="android.app.AlertDialog" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[0,0][1080,2424]">
        <node text="Field Service Mobile" resource-id="appTitle" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,20][800,100]" />
        <node text="Agenda" resource-id="agendaPage" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,120][800,200]" />
        <node text="Close" resource-id="appClose" class="android.widget.Button" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[20,220][800,300]" />
      </node>
    </hierarchy>
  `),
);
assert.equal(fullScreenAppExposedAsAlertDialog.present, false);

const nativeLoadingSurface = classifyAndroidDialog(
  (await import('../src/lib/index.mjs')).parseUiAutomatorNodes(`
    <hierarchy>
      <node text="" resource-id="modalDialogView_loading" class="android.app.AlertDialog" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[0,0][1080,2424]">
        <node text="" content-desc="browser webview" resource-id="" class="android.webkit.WebView" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[0,0][1080,2424]" />
        <node text="Field Service Mobile" resource-id="dialogTitle_loading" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,20][800,100]" />
        <node text="Loading ..." resource-id="dialogMessage_loading" class="android.widget.TextView" package="com.microsoft.crm.crmphone.fieldServices" clickable="false" visible-to-user="true" bounds="[20,120][800,200]" />
        <node text="Cancel" resource-id="cancelButton_loading" class="android.widget.Button" package="com.microsoft.crm.crmphone.fieldServices" clickable="true" visible-to-user="true" bounds="[20,220][800,300]" />
      </node>
    </hierarchy>
  `),
);
assert.equal(nativeLoadingSurface.present, true);
assert.equal(nativeLoadingSurface.kind, 'progress');
assert.deepEqual(nativeLoadingSurface.buttons, []);

const commands = [];
let nativeOpen = true;
const android = new AndroidDialogAdapter({
  device: {
    shell(command) {
      commands.push(command);
      if (command === 'uiautomator dump /dev/tty 2>/dev/null') {
        return nativeOpen ? nativeXml : '<hierarchy></hierarchy>';
      }
      if (command.startsWith('input tap ')) nativeOpen = false;
      return '';
    },
  },
});
const cancelled = await android.act('cancel');
assert.equal(cancelled.ok, true);
assert.equal(commands.includes('input tap 700 1550'), true);

const unknownCommands = [];
const unknownAdapter = new AndroidDialogAdapter({
  device: {
    shell(command) {
      unknownCommands.push(command);
      return `
        <hierarchy>
          <node text="" resource-id="modalDialogView_1" class="android.app.AlertDialog" package="com.example" clickable="false" visible-to-user="true" bounds="[0,100][1080,1600]">
            <node text="Destructive only" resource-id="dialogTitleText_1" class="android.widget.TextView" package="com.example" clickable="false" visible-to-user="true" bounds="[20,200][800,260]" />
            <node text="Delete" resource-id="deleteButton_1" class="android.widget.Button" package="com.example" clickable="true" visible-to-user="true" bounds="[20,300][800,360]" />
          </node>
        </hierarchy>`;
    },
  },
});
const unknownClosed = await unknownAdapter.close();
assert.equal(unknownClosed.ok, false);
assert.equal(unknownClosed.reason, 'safe-close-action-unavailable');
assert.equal(unknownCommands.some((command) => command.includes('KEYCODE_BACK')), false);

const unavailable = await new DialogRouter({
  page: {},
  device: {},
  dialog: {},
  webviewAdapter: { bind() {}, read: async () => ({ present: false }) },
  nativeAdapter: { read: async () => ({ present: false }) },
}).route();
assert.equal(unavailable.ok, false);
assert.equal(unavailable.reason, 'dialog-unavailable');

console.log('dialog-router unit checks passed');
