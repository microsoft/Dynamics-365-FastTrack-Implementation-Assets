import assert from 'node:assert/strict';
import { encodeInspectionDefinition } from '../src/lib/journeys/inspection-template-fixture.mjs';
import { summarizeInspectionSurveyState } from '../src/lib/handlers/field-service/inspection-survey-control.mjs';
import {
  collectInspectionAnswerValues,
  matchesInspectionAnswers,
  normalizeId,
  parseInspectionResponseRecord,
  waitForInspectionResponse,
} from '../src/lib/handlers/field-service/index.mjs';

assert.equal(normalizeId(' {11111111-1111-4111-8111-111111111111} '), '11111111-1111-4111-8111-111111111111');

const compactState = summarizeInspectionSurveyState({
  pageTitle: '  Start page  ',
  questions: [
    {
      title: 'Visible while source is empty',
      focused: false,
      questionNumber: '1',
      titleRect: { y: 100 },
      inputRect: { y: 112 },
    },
    {
      title: 'Conditionally required follow-up',
      focused: true,
      questionNumber: null,
      titleRect: { y: 200 },
      inputRect: { y: 232 },
    },
  ],
  navigation: [{ kind: 'next', label: 'Next' }],
});
assert.equal(compactState.ok, true);
assert.equal(compactState.pageTitle, 'Start page');
assert.equal(compactState.currentQuestion, 'Conditionally required follow-up');
assert.equal(compactState.questionNumbersVisible, true);
assert.equal(compactState.density, 'compact');
assert.deepEqual(compactState.navigation, [{ kind: 'next', label: 'Next' }]);

const comfortableState = summarizeInspectionSurveyState({
  pageTitle: 'Final page',
  questions: [{
    title: 'Visible when source equals alpha',
    focused: false,
    questionNumber: null,
    titleRect: { y: 100 },
    inputRect: { y: 140 },
  }],
});
assert.equal(comfortableState.density, 'comfortable');
assert.equal(comfortableState.currentQuestion, 'Visible when source equals alpha');

assert.deepEqual(
  collectInspectionAnswerValues({
    root: {
      fsm_alpha: 'A',
      nested: [{ fsm_beta: 'B' }, { notCaptured: true, deeper: { fsm_gamma: [1, 2] } }],
    },
  }),
  {
    fsm_alpha: 'A',
    fsm_beta: 'B',
    fsm_gamma: [1, 2],
  },
);

const responseDefinition = {
  fsm_single_line: 'Baseline',
  nested: {
    fsm_nested: 'Nested',
    list: [{ fsm_matrix: [{ row: 1 }] }],
  },
};
const encodedResponse = encodeInspectionDefinition(responseDefinition);
const parsed = parseInspectionResponseRecord({
  task: { id: 'task-1' },
  responseId: 'response-1',
  row: { msdyn_responsejsoncontent: encodedResponse },
});
assert.equal(parsed.decodeError, null);
assert.deepEqual(parsed.answers, {
  fsm_single_line: 'Baseline',
  fsm_nested: 'Nested',
  fsm_matrix: [{ row: 1 }],
});
assert.equal(matchesInspectionAnswers(parsed.answers, {
  fsm_single_line: 'Baseline',
  fsm_matrix: [{ row: 1 }],
}), true);
assert.equal(matchesInspectionAnswers(parsed.answers, {
  fsm_single_line: 'Mismatch',
}), false);

const taskId = '{11111111-1111-4111-8111-111111111111}';
const responseId = '{22222222-2222-4222-8222-222222222222}';
const requests = [];
const request = async (_client, path) => {
  requests.push(path);
  if (path.startsWith('/msdyn_workorderservicetasks(')) {
    return { _msdyn_inspectionresponseid_value: responseId };
  }
  if (path.startsWith(`/msdyn_inspectionresponses(${normalizeId(responseId)})`)) {
    return { msdyn_responsejsoncontent: encodedResponse };
  }
  throw new Error(`Unexpected request: ${path}`);
};
const waited = await waitForInspectionResponse({
  fixture: {
    org: {
      url: 'https://contoso.crm.dynamics.com',
      tenantId: 'tenant',
    },
  },
  serviceTaskId: taskId,
  expected: {
    fsm_single_line: 'Baseline',
    fsm_nested: 'Nested',
  },
  timeoutMs: 1_000,
  request,
});
assert.equal(waited.ok, true);
assert.equal(waited.responseId, normalizeId(responseId));
assert.deepEqual(waited.answers, {
  fsm_single_line: 'Baseline',
  fsm_nested: 'Nested',
  fsm_matrix: [{ row: 1 }],
});
assert.equal(requests.length, 2);
assert.ok(requests[0].startsWith('/msdyn_workorderservicetasks('));
assert.ok(requests[1].startsWith(`/msdyn_inspectionresponses(${normalizeId(responseId)})`));

console.log('inspection workflow unit tests passed');
