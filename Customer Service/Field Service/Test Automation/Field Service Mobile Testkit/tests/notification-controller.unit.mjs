import assert from 'node:assert/strict';
import {
  AndroidPushNotificationAdapter,
  bookingIdentityTokens,
  NotificationController,
  notificationMatches,
  parseNotificationRecords,
  parsePushPayloadLog,
} from '../src/lib/index.mjs';

const dumpsys = `
  NotificationRecord(0x0: pkg=com.microsoft.crm.crmphone.fieldServices user=UserHandle{0} id=0 tag=aggregate importance=4 key=summary-key: Notification(channel=booking_updates shortcut=null contentView=null flags=NO_CLEAR|GROUP_SUMMARY|AUTOGROUP_SUMMARY))
      flags=NO_CLEAR|GROUP_SUMMARY|AUTOGROUP_SUMMARY
      key=summary-key
      notification=
            contentIntent=PendingIntent{summary}
            when=1786351069396/1786351069396
            extras={
            }
  NotificationRecord(0x1: pkg=com.microsoft.crm.crmphone.fieldServices user=UserHandle{0} id=1 tag=null importance=4 key=service-key: Notification(channel=location shortcut=null contentView=null flags=NO_CLEAR|FOREGROUND_SERVICE))
      flags=NO_CLEAR|FOREGROUND_SERVICE
      originalFlags=FOREGROUND_SERVICE
      key=service-key
      notification=
            contentIntent=PendingIntent{service}
            when=1786352069396/1786352069396
            extras={
                android.title=String (Field Service Mobile is running)
                android.text=String (Tap for more information or to stop the app.)
            }
  NotificationRecord(0x2: pkg=com.microsoft.crm.crmphone.fieldServices user=UserHandle{0} id=42 tag=dispatch importance=4 key=push-key: Notification(channel=booking_updates shortcut=null contentView=null flags=AUTO_CANCEL))
      flags=AUTO_CANCEL
      key=push-key
      notification=
            contentIntent=PendingIntent{push}
            when=1786353069396/1786353069396
            extras={
                android.title=String (New booking WO-1042)
                android.text=String (Contoso service visit)
                android.bigText=String (Booking BRB-9001 was assigned to you)
            }
  NotificationRecord(0x3: pkg=com.example.other user=UserHandle{0} id=7 tag=null importance=3 key=other-key: Notification(channel=general))
`;

const parsed = parseNotificationRecords(dumpsys, {
  packageName: 'com.microsoft.crm.crmphone.fieldServices',
});
assert.equal(parsed.length, 3);
assert.equal(parsed[0].groupSummary, true);
assert.equal(parsed[1].service, true);
assert.equal(parsed[2].channel, 'booking_updates');
assert.equal(parsed[2].postedAtMs, 1786353069396);
assert.equal(parsed[2].title, 'New booking WO-1042');
assert.equal(parsed[2].hasContentIntent, true);
assert.equal(notificationMatches(parsed[2], /BRB-9001/), true);
assert.equal(notificationMatches(parsed[2], { channel: 'booking', text: 'Contoso' }), true);
assert.equal(notificationMatches(parsed[2], 'not present'), false);

const pushPayloads = parsePushPayloadLog(`
1786640536.100 10321 10422 I RNPushNotification: {"uri":"ms-apps-fs://org_app?tenantId=t&forceOfflineDataSync=true&etn=bookableresourcebooking&id=11111111-2222-4333-8444-000000000004&restartApp=true"}
`);
assert.equal(pushPayloads.length, 1);
assert.equal(pushPayloads[0].observedAtMs, 1786640536100);
assert.equal(pushPayloads[0].bookingId, '11111111-2222-4333-8444-000000000004');

for (const separator of ['\\u0026', '&amp;']) {
  const [payload] = parsePushPayloadLog(`1 ms-apps-fs://org_app?key=value${separator}id=11111111-2222-4333-8444-000000000004`);
  assert.equal(payload.bookingId, '11111111-2222-4333-8444-000000000004');
}
const [singleDecoded] = parsePushPayloadLog('1 ms-apps-fs://org_app?key=value\\u0026amp;id=11111111-2222-4333-8444-000000000004');
assert.equal(singleDecoded.uri, 'ms-apps-fs://org_app?key=value&amp;id=11111111-2222-4333-8444-000000000004');
assert.equal(singleDecoded.bookingId, null, 'Decoding must not create a second query parameter from nested escapes');

const shellCommands = [];
const device = {
  pkg: 'com.microsoft.crm.crmphone.fieldServices',
  shell(command) {
    shellCommands.push(command);
    if (command === 'dumpsys notification --noredact') return dumpsys;
    if (command.includes("logcat -d -v epoch")) {
      return `1786640536.100 I RNPushNotification: {"uri":"ms-apps-fs://org_app?etn=bookableresourcebooking&id=11111111-2222-4333-8444-000000000004"}`;
    }
    if (command === 'uiautomator dump /dev/tty 2>/dev/null') {
      return `UI hierchary dumped to: /dev/tty
        <hierarchy>
          <node text="" content-desc="" resource-id="com.android.systemui:id/expandableNotificationRow" clickable="false" bounds="[20,180][1000,330]" />
          <node text="New booking WO-1042" content-desc="" resource-id="android:id/title" clickable="false" bounds="[20,200][800,260]" />
          <node text="Contoso service visit" content-desc="" resource-id="android:id/text" clickable="false" bounds="[20,235][800,275]" />
          <node text="Booking BRB-9001 was assigned to you" content-desc="" resource-id="android:id/big_text" clickable="false" bounds="[20,270][800,315]" />
        </hierarchy>`;
    }
    return '';
  },
};
const android = new AndroidPushNotificationAdapter({ device });
const inventory = await android.inventory();
assert.equal(inventory.length, 1);
assert.equal(inventory[0].key, 'push-key');
assert.equal((await android.inventory({ includeService: true })).length, 2);
assert.equal((await android.inventory({
  includeService: true,
  includeGroupSummaries: true,
})).length, 3);
const waited = await android.waitFor({ text: 'BRB-9001' }, { timeoutMs: 50, pollMs: 5 });
assert.equal(waited.key, 'push-key');
const payload = await android.waitForPayload({
  bookingId: '11111111-2222-4333-8444-000000000004',
}, {
  afterMs: 1786640536000,
  timeoutMs: 50,
  pollMs: 5,
});
assert.equal(payload.bookingId, '11111111-2222-4333-8444-000000000004');
const opened = await android.open(waited);
assert.equal(opened.ok, true);
assert.equal(opened.presentation, 'shade');
assert.equal(opened.preTapDwellMs, 0);
assert.equal(shellCommands.includes('input keyevent KEYCODE_MEDIA_PAUSE'), true);
assert.equal(shellCommands.includes('cmd statusbar expand-notifications'), true);
assert.equal(shellCommands.includes('input tap 510 255'), true);

let groupExpanded = false;
const groupedCommands = [];
const groupedAdapter = new AndroidPushNotificationAdapter({
  device: {
    pkg: 'com.microsoft.crm.crmphone.fieldServices',
    shell(command) {
      groupedCommands.push(command);
      if (command === 'dumpsys notification --noredact') return dumpsys;
      if (command === 'uiautomator dump /dev/tty 2>/dev/null') {
        return groupExpanded
          ? `UI hierchary dumped to: /dev/tty
            <hierarchy>
              <node text="" content-desc="" resource-id="com.android.systemui:id/expandableNotificationRow" clickable="false" bounds="[20,180][1000,330]" />
              <node text="New booking WO-1042" content-desc="" resource-id="android:id/title" clickable="false" bounds="[20,200][800,260]" />
              <node text="Contoso service visit" content-desc="" resource-id="android:id/text" clickable="false" bounds="[20,235][800,275]" />
              <node text="Booking BRB-9001 was assigned to you" content-desc="" resource-id="android:id/big_text" clickable="false" bounds="[20,270][800,315]" />
            </hierarchy>`
          : `UI hierchary dumped to: /dev/tty
            <hierarchy>
              <node text="" content-desc="" resource-id="com.android.systemui:id/expandableNotificationRow" clickable="false" bounds="[20,180][1000,330]" />
              <node text="New booking WO-1042" content-desc="" resource-id="android:id/title" clickable="false" bounds="[20,200][800,250]" />
              <node text="2 notifications" content-desc="" resource-id="android:id/text" clickable="false" bounds="[20,245][500,285]" />
              <node text="" content-desc="Expand" resource-id="com.android.systemui:id/expand_button" clickable="true" bounds="[900,210][980,290]" />
            </hierarchy>`;
      }
      if (command === 'input tap 940 250') groupExpanded = true;
      return '';
    },
  },
});
const groupedOpened = await groupedAdapter.open(parsed[2], {
  tapOnly: true,
  timeoutMs: 2_000,
});
assert.equal(groupedOpened.ok, true);
assert.equal(groupExpanded, true);
assert.equal(groupedCommands.includes('input tap 510 255'), true);

let shadeExpansions = 0;
const refreshedShadeAdapter = new AndroidPushNotificationAdapter({
  device: {
    pkg: 'com.microsoft.crm.crmphone.fieldServices',
    shell(command) {
      if (command === 'cmd statusbar expand-notifications') {
        shadeExpansions += 1;
        return '';
      }
      if (command === 'uiautomator dump /dev/tty 2>/dev/null') {
        if (shadeExpansions < 2) return '<hierarchy></hierarchy>';
        return `<hierarchy>
          <node text="" content-desc="" resource-id="com.android.systemui:id/expandableNotificationRow" clickable="false" bounds="[20,180][1000,330]" />
          <node text="New booking WO-1042" content-desc="" resource-id="android:id/title" clickable="false" bounds="[20,200][800,260]" />
          <node text="Contoso service visit" content-desc="" resource-id="android:id/text" clickable="false" bounds="[20,235][800,275]" />
          <node text="Booking BRB-9001 was assigned to you" content-desc="" resource-id="android:id/big_text" clickable="false" bounds="[20,270][800,315]" />
        </hierarchy>`;
      }
      return '';
    },
  },
});
const refreshedShadeOpen = await refreshedShadeAdapter.open(parsed[2], {
  tapOnly: true,
  timeoutMs: 4_000,
});
assert.equal(refreshedShadeOpen.ok, true);
assert.equal(shadeExpansions, 2);

const staleFileCommands = [];
const staleFileAdapter = new AndroidPushNotificationAdapter({
  device: {
    pkg: 'com.microsoft.crm.crmphone.fieldServices',
    shell(command) {
      staleFileCommands.push(command);
      if (command === 'dumpsys notification --noredact') return dumpsys;
      if (command === 'uiautomator dump /dev/tty 2>/dev/null') return '';
      if (command === 'uiautomator dump /sdcard/fsm-notifications.xml') {
        throw new Error('fresh hierarchy unavailable');
      }
      if (command === 'cat /sdcard/fsm-notifications.xml') {
        throw new Error('stale hierarchy must not be read');
      }
      return '';
    },
  },
});
await assert.rejects(
  () => staleFileAdapter.open(parsed[2], { timeoutMs: 50 }),
  /fresh hierarchy unavailable/,
);
assert.equal(staleFileCommands.includes('rm -f /sdcard/fsm-notifications.xml'), true);
assert.equal(staleFileCommands.includes('cat /sdcard/fsm-notifications.xml'), false);

let reacquired = 0;
const controller = new NotificationController({
  android,
  reacquire: async () => {
    reacquired++;
    return { id: 'page-2' };
  },
});
const bookingNotification = await controller.waitForBooking({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'BRB-9001',
  workOrder: { number: 'WO-1042' },
}, { timeoutMs: 50, pollMs: 5 });
assert.equal(typeof bookingNotification.openBooking, 'function');
assert.equal(
  (await controller.waitForPush({ bookingId: 'BRB-9001', timeoutMs: 50, pollMs: 5 })).key,
  'push-key',
);
const controllerOpened = await bookingNotification.openBooking();
assert.equal(controllerOpened.page.id, 'page-2');
assert.equal(reacquired, 1);
assert.deepEqual(
  bookingIdentityTokens({ bookingId: '{aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa}', name: 'BRB-9001' }),
  ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BRB-9001'],
);

await assert.rejects(
  () => android.waitFor('missing', { timeoutMs: 10, pollMs: 2 }),
  (error) => error.code === 'NOTIFICATION_WAIT_TIMEOUT' && error.observed.length === 1,
);

const reusedKeyDumpsys = (when, text) => `
  NotificationRecord(0x4: pkg=com.microsoft.crm.crmphone.fieldServices user=UserHandle{0} id=42 tag=dispatch importance=4 key=reused-key: Notification(channel=booking_updates flags=AUTO_CANCEL))
      key=reused-key
      notification=
            contentIntent=PendingIntent{push}
            when=${when}
            extras={
                android.title=String (Field Service Mobile)
                android.text=String (${text})
            }
`;
let inventoryReads = 0;
const reusedKeyAdapter = new AndroidPushNotificationAdapter({
  device: {
    pkg: 'com.microsoft.crm.crmphone.fieldServices',
    shell(command) {
      if (command !== 'dumpsys notification --noredact') return '';
      inventoryReads++;
      return inventoryReads === 1
        ? reusedKeyDumpsys('0/1786354069396', 'Old dispatch')
        : reusedKeyDumpsys('1786355069396/1786355069396', "You've been booked on a work order.");
    },
  },
});
const reused = await reusedKeyAdapter.waitFor(/booked on a work order/i, {
  includeExisting: false,
  afterMs: 1786355000000,
  timeoutMs: 50,
  pollMs: 2,
});
assert.equal(reused.key, 'reused-key');
assert.equal(reused.postedAtMs, 1786355069396);

const zeroWhen = parseNotificationRecords(reusedKeyDumpsys(
  '0/1786354069396',
  "You've been booked on a work order.",
), { packageName: 'com.microsoft.crm.crmphone.fieldServices' });
assert.equal(zeroWhen[0].postedAtMs, 1786354069396);

console.log('notification-controller unit checks passed');
