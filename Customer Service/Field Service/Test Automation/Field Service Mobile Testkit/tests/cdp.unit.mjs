import assert from 'node:assert/strict';
import {
  findFsmWebViewSocketSuffix,
  forwardFsmWebView,
} from '../src/lib/index.mjs';

function device({ sockets, pids }) {
  return {
    pkg: 'com.microsoft.crm.crmphone.fieldServices',
    shell(command) {
      if (command === 'cat /proc/net/unix') return sockets;
      if (command.startsWith('pidof ')) return pids;
      throw new Error(`Unexpected shell command: ${command}`);
    },
  };
}

assert.equal(findFsmWebViewSocketSuffix(device({
  sockets: [
    '@webview_devtools_remote_19697',
    '@webview_devtools_remote_975',
  ].join('\n'),
  pids: '975',
})), '975');

assert.equal(findFsmWebViewSocketSuffix(device({
  sockets: '@webview_devtools_remote_1234',
  pids: '',
})), '1234');

assert.throws(() => findFsmWebViewSocketSuffix(device({
  sockets: [
    '@webview_devtools_remote_1234',
    '@webview_devtools_remote_5678',
  ].join('\n'),
  pids: '9999',
})), /Could not identify the active FSM WebView socket/);

function forwardingDevice() {
  const calls = [];
  return {
    calls,
    pkg: 'com.microsoft.crm.crmphone.fieldServices',
    shell(command) {
      if (command === 'cat /proc/net/unix') return '@webview_devtools_remote_975';
      if (command.startsWith('pidof ')) return '975';
      throw new Error(`Unexpected shell command: ${command}`);
    },
    adbCmd(args) {
      calls.push(args);
    },
  };
}

const defaultForward = forwardingDevice();
forwardFsmWebView(defaultForward, 9222);
assert.deepEqual(defaultForward.calls, [
  ['forward', '--remove-all'],
  ['forward', 'tcp:9222', 'localabstract:webview_devtools_remote_975'],
]);

const preservedForward = forwardingDevice();
forwardFsmWebView(preservedForward, 9223, { preserveExisting: true });
assert.deepEqual(preservedForward.calls, [
  ['forward', 'tcp:9223', 'localabstract:webview_devtools_remote_975'],
]);

console.log('cdp unit checks passed');
