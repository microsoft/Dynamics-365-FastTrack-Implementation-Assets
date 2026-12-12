import assert from 'node:assert/strict';
import {
  FORM_COMMAND_TARGETS,
  LIST_COMMAND_TARGETS,
  renderCommandInventoryMarkdown,
  targetCoverage,
} from '../src/lib/discovery/command-surface.mjs';

const commands = [
  { dataId: 'newButton', aria: 'Create new', title: 'New', text: 'New' },
  { dataId: 'refreshButton', aria: 'Refresh', title: 'Refresh', text: 'Refresh' },
  { dataId: 'remoteAssistButton', aria: 'Remote Assist', title: 'Remote Assist', text: 'Remote Assist' },
  { dataId: 'saveButton', aria: 'Save', title: 'Save', text: 'Save' },
];

const listCoverage = targetCoverage(commands, LIST_COMMAND_TARGETS);
assert.equal(listCoverage.find((item) => item.target === 'New')?.present, true);
assert.equal(listCoverage.find((item) => item.target === 'Show As')?.present, false);
assert.equal(listCoverage.find((item) => item.target === 'Remote Assist')?.present, true);

const formCoverage = targetCoverage(commands, FORM_COMMAND_TARGETS);
assert.equal(formCoverage.find((item) => item.target === 'Save')?.present, true);
assert.equal(formCoverage.find((item) => item.target === 'Save & Close')?.present, false);

const markdown = renderCommandInventoryMarkdown([{
  context: 'form',
  title: 'FSM Commands',
  commands,
  coverage: formCoverage,
}]);
assert.match(markdown, /# Field Service Mobile command surface inventory/);
assert.match(markdown, /Target \| Present \| Match/);
assert.match(markdown, /Remote Assist/);

const escaped = renderCommandInventoryMarkdown([{
  context: 'form',
  commands: [{ text: 'C:\\runs\\|name\r\nnext' }],
  coverage: [],
}]);
assert.ok(escaped.includes(String.raw`|  |  |  |  | C:\\runs\\\|name next |`));

console.log('command-surface unit checks passed');
