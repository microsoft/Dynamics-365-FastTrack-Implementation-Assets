import assert from 'node:assert/strict';
import { pickAndroidDocument } from '../src/lib/index.mjs';

const packageName = 'com.microsoft.crm.crmphone.fieldServices';
const shellCalls = [];
const device = {
  pkg: packageName,
  shell(command) {
    shellCalls.push(command);
    if (command.startsWith('uiautomator dump')) {
      return [
        '<hierarchy>',
        '<node text="m3-file-note.txt"',
        ' resource-id="com.google.android.documentsui:id/name"',
        ' class="android.widget.TextView"',
        ' clickable="false"',
        ' bounds="[100,200][500,280]"/>',
        '</hierarchy>',
      ].join('');
    }
    return '';
  },
  readInteractiveState() {
    return { focus: `${packageName}/com.microsoft.msapps.MainActivity` };
  },
};

const result = await pickAndroidDocument(device, 'm3-file-note.txt', 1_000);
assert.equal(result.ok, true);
assert.equal(result.target.resourceId, 'com.google.android.documentsui:id/name');
assert(shellCalls.includes('input tap 300 240'));

const describedDevice = {
  ...device,
  shell(command) {
    if (command.startsWith('uiautomator dump')) {
      return [
        '<hierarchy>',
        '<node text=""',
        ' content-desc="m3-file-note.txt"',
        ' resource-id="com.google.android.documentsui:id/item_root"',
        ' class="android.widget.LinearLayout"',
        ' clickable="true"',
        ' bounds="[100,200][500,280]"/>',
        '</hierarchy>',
      ].join('');
    }
    return '';
  },
};
const describedResult = await pickAndroidDocument(
  describedDevice,
  'm3-file-note.txt',
  1_000,
);
assert.equal(describedResult.ok, true);
assert.equal(describedResult.target.description, 'm3-file-note.txt');

const containerShellCalls = [];
const containerDevice = {
  ...device,
  shell(command) {
    containerShellCalls.push(command);
    if (command.startsWith('uiautomator dump')) {
      return [
        '<hierarchy>',
        '<node text="" resource-id="com.google.android.documentsui:id/item_root"',
        ' class="android.widget.LinearLayout" clickable="true"',
        ' bounds="[40,160][900,320]">',
        '<node text="m3-file-note.txt"',
        ' resource-id="com.google.android.documentsui:id/name"',
        ' class="android.widget.TextView" clickable="false"',
        ' bounds="[100,200][500,280]"/>',
        '</node>',
        '</hierarchy>',
      ].join('');
    }
    return '';
  },
};
const containerResult = await pickAndroidDocument(
  containerDevice,
  'm3-file-note.txt',
  1_000,
);
assert.equal(containerResult.ok, true);
assert.equal(containerResult.tapTarget.resourceId, 'com.google.android.documentsui:id/item_root');
assert(containerShellCalls.includes('input tap 470 240'));

const previewShellCalls = [];
let previewOpen = true;
let previewFileSelected = false;
const previewDevice = {
  ...device,
  shell(command) {
    previewShellCalls.push(command);
    if (command === 'input keyevent KEYCODE_BACK') {
      previewOpen = false;
      return '';
    }
    if (command === 'input tap 470 240') {
      previewFileSelected = true;
      return '';
    }
    if (command.startsWith('uiautomator dump')) {
      if (previewOpen) {
        return [
          '<hierarchy>',
          '<node text="Unable to preview file."',
          ' resource-id="com.google.android.apps.docs:id/snackbar_text"',
          ' class="android.widget.TextView" clickable="false"',
          ' bounds="[60,2100][630,2260]"/>',
          '</hierarchy>',
        ].join('');
      }
      return [
        '<hierarchy>',
        '<node text="" resource-id="com.google.android.documentsui:id/item_root"',
        ' class="android.widget.LinearLayout" clickable="true"',
        ' bounds="[40,160][900,320]">',
        '<node text="m3-file-note.txt"',
        ' resource-id="com.google.android.documentsui:id/name"',
        ' class="android.widget.TextView" clickable="false"',
        ' bounds="[100,200][500,280]"/>',
        '</node>',
        '</hierarchy>',
      ].join('');
    }
    return '';
  },
  readInteractiveState() {
    if (previewOpen) {
      return {
        focus: 'com.google.android.apps.docs/com.google.android.apps.viewer.ProjectorActivity',
      };
    }
    return {
      focus: previewFileSelected
        ? `${packageName}/com.microsoft.msapps.MainActivity`
        : 'com.google.android.documentsui/com.android.documentsui.picker.PickActivity',
    };
  },
};
const previewResult = await pickAndroidDocument(
  previewDevice,
  'm3-file-note.txt',
  2_000,
);
assert.equal(previewResult.ok, true);
assert(previewShellCalls.includes('input keyevent KEYCODE_BACK'));
assert(previewShellCalls.includes('input tap 470 240'));

const previewActionShellCalls = [];
const previewActionDevice = {
  ...device,
  shell(command) {
    previewActionShellCalls.push(command);
    if (command.startsWith('uiautomator dump')) {
      return [
        '<hierarchy>',
        '<node text=""',
        ' content-desc="Preview the file m3-file-note.txt"',
        ' resource-id="com.google.android.documentsui:id/preview_icon"',
        ' class="android.widget.FrameLayout" clickable="true"',
        ' bounds="[390,800][528,938]"/>',
        '<node text="m3-file-note.txt"',
        ' resource-id="android:id/title"',
        ' class="android.widget.TextView" clickable="false"',
        ' bounds="[214,940][493,1020]"/>',
        '</hierarchy>',
      ].join('');
    }
    return '';
  },
};
const previewActionResult = await pickAndroidDocument(
  previewActionDevice,
  'm3-file-note.txt',
  1_000,
);
assert.equal(previewActionResult.ok, true);
assert(previewActionShellCalls.includes('input tap 354 980'));
assert(!previewActionShellCalls.includes('input tap 459 869'));

console.log('android document picker unit checks passed');
