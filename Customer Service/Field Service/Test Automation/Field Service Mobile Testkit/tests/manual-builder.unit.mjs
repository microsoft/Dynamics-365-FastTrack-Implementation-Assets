import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { buildManual, renderMarkdown, validateChapters, validateHtml } from '../tools/build-user-manual.mjs';
import { createReferenceCoverage, createSourceCatalog, filesUnder, readChapters, readTopicIndex } from '../tools/manual-catalog.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const index = `## Part I: user guide
### Start here
| \`overview\` | Overview | Supported path |
## Part II: developer reference
### R01. API
| \`ref-api\` | API | Contract |
## Part III: indexes
| \`glossary\` | Glossary | Definitions |
## Source coverage and ownership
| \`not-a-topic\` | Source | Not a chapter |`;
assert.deepEqual(readTopicIndex(index).map(({ id, part }) => ({ id, part })), [
  { id: 'overview', part: 'guide' }, { id: 'ref-api', part: 'reference' }, { id: 'glossary', part: 'indexes' },
]);
assert.throws(() => readTopicIndex(index.replace('`glossary`', '`overview`')), /duplicate topic IDs/);

const markdown = [
  '## overview | Overview',
  'Source modules: `src\\lib\\index.mjs`',
  'A real chapter body.',
  '````markdown',
  '```javascript',
  '## fake | This is code, not a chapter',
  '```',
  '````',
  '## ref-api | `API`',
  'Source modules: `package.json`',
  '<a id="ref-api"></a>',
  'Contract prose.',
].join('\n');
const parsed = readChapters(markdown);
assert.deepEqual(parsed.map((chapter) => chapter.id), ['overview', 'ref-api']);
assert.deepEqual(parsed[0].sources, ['src\\lib\\index.mjs']);
assert.match(parsed[0].body, /## fake/);
assert.doesNotMatch(parsed[1].body, /<a id=/);
assert.throws(() => readChapters('## overview | Overview\n```js\nunfinished'), /Unclosed/);
assert.throws(() => validateChapters(readTopicIndex(index), parsed, root), /Missing chapter: glossary/);
assert.throws(() => validateChapters([{ id: 'overview' }], [parsed[0], parsed[0]], root), /Duplicate chapter/);

const html = renderMarkdown('<script>alert(1)</script>\n\n```js\nconst x = "<img onerror=alert(1)>";\n```\n\n[CDP](#term-cdp)');
assert.doesNotMatch(html, /<script\b|<img\b/i);
assert.match(html, /&lt;script&gt;/);
assert.match(html, /data-copy="example-code-1"/);
assert.match(html, /data-term="term-cdp"/);
const mixedCaseHtml = renderMarkdown('<SCRIPT>alert(1)</SCRIPT>\n\n<ImG src=x onerror=alert(1)>');
assert.doesNotMatch(mixedCaseHtml, /<script\b|<img\b/i);
assert.match(mixedCaseHtml, /&lt;SCRIPT&gt;/);
for (const href of ['javascript:alert(1)', 'data:text/html,test', '//untrusted.invalid/path']) {
  assert.throws(() => renderMarkdown('[unsafe](' + href + ')'), /Unsafe manual link/);
}
assert.throws(() => renderMarkdown('![remote](https://untrusted.invalid/image.png)'), /embedded/);
assert.throws(() => validateHtml('<p id="a"></p><p id="a"></p>'), /Duplicate HTML ID/);
assert.throws(() => validateHtml('<a href="#missing">Missing</a>'), /Broken manual link/);
assert.throws(() => validateHtml('<script src="https://untrusted.invalid/test.js"></script>'), /External runtime/);

const ownershipInput = {
  topics: [{ id: 'ref-exports', part: 'reference' }, { id: 'ref-dialogs', part: 'reference' }],
  chapters: [
    { id: 'ref-exports', sources: ['src\\lib\\index.mjs'] },
    { id: 'ref-dialogs', sources: ['src\\lib\\handlers\\dialogs'] },
  ],
  modules: [
    { source: 'src\\lib\\handlers\\dialogs\\index.mjs', reExportOnly: true },
    { source: 'src\\lib\\handlers\\dialogs\\registry.mjs', reExportOnly: false },
  ],
  exports: [{ name: 'createDialogHandlerRegistry', source: 'src\\lib\\handlers\\dialogs\\registry.mjs' }],
};
const ownership = createReferenceCoverage(ownershipInput);
assert.deepEqual(ownership.modules.map((module) => module.topics), [['ref-exports'], ['ref-dialogs']]);
assert.deepEqual(ownership.exports[0].topics, ['ref-dialogs']);
assert.throws(() => createReferenceCoverage({ ...ownershipInput, chapters: ownershipInput.chapters.slice(0, 1) }),
  /Missing handbook reference ownership:[\s\S]*module[\s\S]*export createDialogHandlerRegistry/);
assert.throws(() => createReferenceCoverage({
  ...ownershipInput, modules: [{ source: 'src\\lib\\handlers\\dialogs-other.mjs', reExportOnly: false }],
}), /module src\\lib\\handlers\\dialogs-other\.mjs/, 'Directory ownership must not match a neighboring filename');
assert.throws(() => createReferenceCoverage({ ...ownershipInput, topics: ownershipInput.topics.slice(1) }),
  /reference topic ref-exports/, 'Barrel ownership must point to a real reference topic');

const temporary = mkdtempSync(join(tmpdir(), 'fsm-manual-unit-'));
try {
  mkdirSync(join(temporary, 'src'));
  writeFileSync(join(temporary, 'src', 'implementation.mjs'), `
/** Example contract. */
export class Base {
  constructor({ timeout = 100 } = {}) {}
  get value() { return 1; }
  set value(next) {}
  static async run({ value = 2 } = {}) {}
  #hidden() {}
  _internal() {}
}
export const KEY = 'FSM_TEST_KEY';
export function operation({ signal, retries = 2 } = {}) {}
/** Assigned contract. */
export const defaultValue = 1;
`);
  writeFileSync(join(temporary, 'src', 'index.mjs'), `
export { Base as AliasedBase, operation } from './implementation.mjs';
export * from './implementation.mjs';
`);
  const consumer = join(temporary, 'src', 'consumer.mjs');
  writeFileSync(consumer, `
import { KEY } from './implementation.mjs';
const { DEVICE_SERIAL: serial } = process.env;
const environment = process.env;
const literal = process.env['APP_PKG'] ?? 'example.app';
const imported = process.env[KEY] || 'fallback';
const alias = environment.FSM_ALIAS;
function read(env = process.env) { return env.FSM_OPTION || 'default'; }
const flag = '--example';
`);
  const catalog = createSourceCatalog(temporary);
  const records = catalog.records('src\\index.mjs', 'example');
  const base = records.find((record) => record.name === 'AliasedBase');
  assert.equal(base.source, 'src\\implementation.mjs');
  assert.match(base.description, /Example contract/);
  assert.match(base.members.find((member) => member.name === 'constructor').signature, /timeout = 100/);
  assert.deepEqual(base.members.filter((member) => member.name === 'value').map((member) => member.kind), ['get', 'set']);
  assert.equal(base.members.find((member) => member.name === 'run').static, true);
  assert.equal(base.members.find((member) => member.name === '_internal').internalConvention, true);
  assert.equal(base.members.some((member) => member.name === 'hidden'), false);
  assert.match(records.find((record) => record.name === 'operation').signature, /retries = 2/);
  assert.equal(records.find((record) => record.name === 'defaultValue').description, 'Assigned contract.');
  const variables = catalog.environment([consumer]);
  assert.deepEqual(variables.map((item) => item.name).sort(), ['APP_PKG', 'DEVICE_SERIAL', 'FSM_ALIAS', 'FSM_OPTION', 'FSM_TEST_KEY']);
  assert.equal(variables.find((item) => item.name === 'FSM_TEST_KEY').fallback, "'fallback'");
  assert.deepEqual(catalog.flags(consumer), ['--example']);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const built = buildManual(root);
assert.equal(built.html, buildManual(root).html, 'Manual generation must be deterministic');
const generated = JSON.parse(built.catalog);
const scriptNames = new Set(generated.scripts.map((script) => script.name));
const expectedTopics = readTopicIndex(readFileSync(join(root, 'docs', 'user-manual-index.md'), 'utf8'));
assert.deepEqual(generated.topics.map((topic) => topic.id), expectedTopics.map((topic) => topic.id));
assert.equal((built.html.match(/ data-chapter data-title=/g) || []).length, expectedTopics.length);
for (const part of ['guide', 'reference', 'indexes']) {
  assert.match(built.html, new RegExp('<details class="nav-part" data-nav-part="' + part + '"[^>]*><summary>'));
}
assert.match(built.html, /data-nav-part="reference"><summary>Reference<\/summary><div class="nav-part-content"><details class="nav-group"><summary>R01\./);
assert.equal((built.html.match(/<details class="nav-group">/g) || []).length, 24);
assert.match(built.html, /id="term-fsm"[^>]*><h2[^>]*>Dynamics 365 Field Service Mobile<\/h2>/, 'Retain the product glossary fragment');
assert.match(built.html, /id="term-fsm-2"[^>]*><h2[^>]*>fsm<\/h2>/, 'Retain the fixture glossary fragment');
for (const description of built.html.matchAll(/<p class="jsdoc">([\s\S]*?)<\/p>/g)) {
  assert.doesNotMatch(description[1], /\bFSM\b/, 'Expand product naming in displayed source descriptions, not literal API signatures');
}
assert.deepEqual(generated.scripts.map((script) => script.name), Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts));
const sourceCatalog = createSourceCatalog(root);
assert.deepEqual(generated.coverage.modules.map((module) => module.source), filesUnder(join(root, 'src', 'lib')).map((file) => sourceCatalog.repoPath(file)));
assert.deepEqual(generated.coverage.exports.map((record) => record.name), generated.exports.map((record) => record.name));
createReferenceCoverage({
  topics: generated.topics,
  chapters: filesUnder(join(root, 'docs', 'manual'), ['.md']).flatMap((file) => readChapters(readFileSync(file, 'utf8'))),
  modules: generated.tools.map((tool) => ({ source: tool.source, reExportOnly: false })),
  exports: [],
});
for (const entry of ['src\\lib\\index.mjs', 'src\\lib\\adapters\\adapter-sdk.mjs']) {
  for (const record of sourceCatalog.records(entry, entry)) {
    const documented = generated.exports.find((item) => item.name === record.name);
    assert.ok(documented, 'Missing export: ' + record.name);
    assert.deepEqual(documented.members, record.members, 'Member drift: ' + record.name);
  }
}
const exampleDirectories = {
  'ref-exports': '',
  'ref-run-folders': '',
  'ref-pcf-field-sdk': 'tests\\adapters',
};
for (const file of ['user-guide.md', 'reference-ui.md', 'reference-runtime.md', 'reference-foundation.md', 'indexes-and-glossary.md']) {
  const source = readFileSync(join(root, 'docs', 'manual', file), 'utf8');
  const prose = source.replace(/```[^\r\n]*\r?\n[\s\S]*?```/g, '').replace(/`[^`\r\n]+`/g, '');
  assert.doesNotMatch(prose, /\b(?:FSM|alpha)\b/, file + ': use the full product name and task-oriented support wording outside literal examples');
  assert.doesNotMatch(prose, /^### Local HTML behavior$/m, 'Remove the retired overview section');
  for (const block of source.matchAll(/```[^\r\n]*\r?\n([\s\S]*?)```/g)) {
    assert.doesNotMatch(block[1], /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i,
      file + ': use explicit placeholders rather than environment/record identifiers in examples');
    for (const command of block[1].matchAll(/\bnpm run ([a-z0-9][a-z0-9:-]*)/g)) {
      assert.ok(scriptNames.has(command[1]), file + ': unknown example script ' + command[1]);
    }
  }
  for (const block of source.matchAll(/```json\r?\n([\s\S]*?)```/g)) {
    assert.doesNotThrow(() => JSON.parse(block[1]), file + ': invalid JSON example');
  }
  for (const chapter of readChapters(source)) {
    for (const block of chapter.body.matchAll(/```(?:javascript|js|mjs)\r?\n([\s\S]*?)```/g)) {
      const ast = parse(block[1], { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true });
      for (const node of ast.body.filter((statement) => statement.type === 'ImportDeclaration')) {
        if (node.source.value.startsWith('.')) {
          const directory = exampleDirectories[chapter.id] ?? 'tests';
          assert.ok(existsSync(resolve(root, directory, ...node.source.value.split('/'))),
            chapter.id + ': example import does not resolve from its documented location: ' + node.source.value);
        }
        if (!/(?:src\/lib\/index\.mjs|playwright-testkit(?:\/adapter-sdk)?)$/.test(node.source.value)) continue;
        const available = node.source.value.endsWith('/adapter-sdk')
          ? sourceCatalog.records('src\\lib\\adapters\\adapter-sdk.mjs', 'sdk') : generated.exports;
        for (const imported of node.specifiers.filter((specifier) => specifier.type === 'ImportSpecifier')) {
          assert.ok(available.some((item) => item.name === imported.imported.name), 'Unknown example import: ' + imported.imported.name);
        }
      }
    }
  }
}
for (const file of [
  'README.md', 'src\\README.md', 'tests\\README.md', 'docs\\README.md',
  'docs\\quickstart.md', 'docs\\release-notes.md', 'docs\\customer-configuration.md',
  'docs\\test-device-debugging-exception.md',
]) {
  const source = readFileSync(join(root, file), 'utf8');
  for (const match of source.matchAll(/\bnpm run ([a-z0-9][a-z0-9:-]*)/g)) {
    assert.ok(scriptNames.has(match[1]), file + ': unknown documented script ' + match[1]);
  }
  for (const match of source.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
    const [href, fragment] = match[1].split('#');
    if (!href || /^https?:/.test(href)) continue;
    const target = resolve(dirname(join(root, file)), ...decodeURIComponent(href).split('/'));
    assert.ok(existsSync(target), file + ': missing local documentation link ' + href);
    if (fragment && target === join(root, 'docs', 'user-manual.html')) {
      assert.ok(built.html.includes('id="' + fragment + '"'), file + ': missing handbook topic ' + fragment);
    }
  }
}
console.log('manual-builder.unit: parser, reference ownership, source contracts, escaping, example imports, onboarding links, and deterministic generation passed');
