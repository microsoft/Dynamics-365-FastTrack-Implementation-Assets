import assert from 'node:assert/strict';
import {
  candidateScore,
  confirmOfflineBooking,
  coverageKind,
  findOpenableBookingIds,
  matchesCoverageKey,
  oobCoreCovered,
  renderOobControlCoverageMarkdown,
  renderOobFieldCoverageMarkdown,
  safeOobArtifactName,
  summarizeOobControlTargets,
  summarizeOobFieldCoverage,
  textValueForField,
} from '../src/lib/handlers/form/oob-field-coverage.mjs';

const previousWindow = globalThis.window;
globalThis.window = {
  Xrm: {
    WebApi: {
      offline: {
        async retrieveMultipleRecords() {
          return {
            entities: [{
              bookableresourcebookingid: '{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}',
              name: 'Current offline booking',
              starttime: '2026-08-27T12:00:00Z',
            }],
          };
        },
        async retrieveRecord(_entity, id) {
          return {
            bookableresourcebookingid: id,
            name: 'Current offline booking',
            starttime: '2026-08-27T12:00:00Z',
          };
        },
      },
      async retrieveMultipleRecords() {
        throw new Error('default API must not be used');
      },
      online: {
        async retrieveMultipleRecords() {
          throw new Error('online API must not be used');
        },
      },
    },
  },
};
const page = {
  evaluate: async (fn, arg) => fn(arg),
};
const offlineCandidates = await findOpenableBookingIds(page);
assert.equal(offlineCandidates.source, 'offline');
assert.deepEqual(offlineCandidates.ids, ['aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee']);
assert.equal(offlineCandidates.records[0].name, 'Current offline booking');
const hydrated = await confirmOfflineBooking(page, offlineCandidates.ids[0]);
assert.equal(hydrated.ok, true);
assert.equal(hydrated.id, offlineCandidates.ids[0]);
globalThis.window = previousWindow;

assert.equal(matchesCoverageKey('string', 'text'), true);
assert.equal(matchesCoverageKey('memo', 'memo'), true);
assert.equal(matchesCoverageKey('integer', 'number'), true);
assert.equal(matchesCoverageKey('choices', 'multiselect'), true);
assert.equal(matchesCoverageKey('money', 'text'), false);

assert.equal(coverageKind('optionset'), 'choice');
assert.match(textValueForField('primaryemail'), /@example\.test$/);
assert.equal(textValueForField('businessphone'), '+1 555 010 1234');
assert.match(textValueForField('websiteurl'), /^https:\/\/example\.test\//);

const ranked = [
  { name: 'description', required: 'none' },
  { name: 'statuscode', required: 'none' },
].map((candidate) => candidateScore(candidate, { value: '' }, 'text'));
assert.ok(ranked[0] > ranked[1], 'friendly text fields should outrank system status fields');

const results = [{
  label: 'Account form',
  entity: 'account',
  coveredKeys: ['text', 'memo'],
  missingKeys: ['number'],
  exercised: [{
    key: 'text',
    field: 'name',
    type: 'string',
    route: 'text-control',
    beforeValue: 'Old',
    afterValue: 'New',
    restore: { ok: true },
  }],
  skipped: [{ key: 'money', field: 'revenue', reason: 'not-rendered' }],
}];
const summary = summarizeOobFieldCoverage(results);
assert.equal(summary.ok, false);
assert.deepEqual(summary.coveredKeys, ['text']);
assert.deepEqual(summary.missingKeys.includes('money'), true);
assert.deepEqual(summary.entities, ['account']);

const markdown = renderOobFieldCoverageMarkdown(results, summary);
assert.match(markdown, /# OOB field control interaction coverage/);
assert.match(markdown, /Account form/);
assert.match(markdown, /Skipped\/failed probes/);

const escapedCoverage = renderOobFieldCoverageMarkdown([{
  ...results[0],
  exercised: [{ ...results[0].exercised[0], beforeValue: 'C:\\runs\\|name\nnext' }],
}], summary);
assert.ok(escapedCoverage.includes(String.raw`C:\\runs\\\|name next`));

assert.equal(oobCoreCovered([{
  entity: 'sample',
  exercised: ['text', 'memo', 'number', 'boolean', 'datetime', 'optionset'].map((key) => ({
    key,
    field: key,
    type: key,
    route: `${key}-control`,
  })),
}]), true);

assert.equal(safeOobArtifactName('Work Order / Service'), 'work-order-service');

const targetSummary = summarizeOobControlTargets([
  {
    label: 'Account form',
    capabilities: {
      ok: true,
      entity: 'account',
      controls: [
        { type: 'string', route: 'text-control' },
        { type: 'money', route: 'money-control' },
      ],
    },
  },
  { label: 'Missing form', skipped: true, reason: 'not-rendered' },
]);
assert.deepEqual(targetSummary.entitiesCovered, ['account']);
assert.deepEqual(targetSummary.typesCovered, ['money', 'string']);
assert.deepEqual(targetSummary.routesCovered, ['money-control', 'text-control']);
assert.deepEqual(targetSummary.skippedTargets, [{ label: 'Missing form', reason: 'not-rendered' }]);
assert.match(
  renderOobControlCoverageMarkdown([
    { label: 'Missing form', skipped: true, reason: 'not-rendered' },
  ], {
    formsCaptured: 0,
    entitiesCovered: [],
    typesCovered: [],
    routesCovered: [],
    skippedTargets: [{ label: 'Missing form', reason: 'not-rendered' }],
  }),
  /Missing form: not-rendered/,
);

console.log('oob-field-coverage unit checks passed');
