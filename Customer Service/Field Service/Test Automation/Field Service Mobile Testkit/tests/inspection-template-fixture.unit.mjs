import assert from 'node:assert/strict';
import {
  DEFAULT_INSPECTION_TEMPLATE_NAME,
  STRUCTURED_INSPECTION_TEMPLATE_NAME,
  BEHAVIOR_INSPECTION_TEMPLATE_NAME,
  LOCALIZED_INSPECTION_TEMPLATE_NAME,
  buildBasicMobileInspectionDefinition,
  buildStructuredInspectionDefinition,
  buildInspectionBehaviorDefinition,
  buildLocalizedInspectionDefinition,
  decodeInspectionDefinition,
  encodeInspectionDefinition,
} from '../src/lib/journeys/inspection-template-fixture.mjs';

const definition = buildBasicMobileInspectionDefinition();
assert.equal(definition.title, DEFAULT_INSPECTION_TEMPLATE_NAME);
assert.deepEqual(
  definition.pages[0].elements.map(({ type, name }) => ({ type, name })),
  [
    { type: 'radiogroup', name: 'fsm_safe_to_operate' },
    { type: 'text', name: 'fsm_observation' },
    { type: 'text', name: 'fsm_meter_reading' },
    { type: 'dropdown', name: 'fsm_outcome' },
  ],
);
assert.deepEqual(decodeInspectionDefinition(encodeInspectionDefinition(definition)), definition);

const structured = buildStructuredInspectionDefinition();
assert.equal(structured.title, STRUCTURED_INSPECTION_TEMPLATE_NAME);
assert.deepEqual(
  structured.pages[0].elements.map(({ type, name }) => ({ type, name })),
  [
    { type: 'text', name: 'fsm_single_line' },
    { type: 'text', name: 'fsm_multiline' },
    { type: 'checkbox', name: 'fsm_checkbox' },
    { type: 'radiogroup', name: 'fsm_radio' },
    { type: 'dropdown', name: 'fsm_dropdown' },
    { type: 'text', name: 'fsm_number' },
    { type: 'text', name: 'fsm_date_time' },
    { type: 'text', name: 'fsm_date' },
    { type: 'text', name: 'fsm_time' },
    { type: 'text', name: 'fsm_barcode' },
    { type: 'text', name: 'fsm_account_lookup' },
    { type: 'file', name: 'fsm_file' },
    { type: 'matrixdynamic', name: 'fsm_matrix' },
  ],
);
assert.deepEqual(decodeInspectionDefinition(encodeInspectionDefinition(structured)), structured);

const behavior = buildInspectionBehaviorDefinition();
assert.equal(behavior.title, BEHAVIOR_INSPECTION_TEMPLATE_NAME);
assert.equal(behavior.questionTitleLocation, 'left');
assert.equal(behavior.showQuestionNumbers, 'off');
assert.equal(behavior.pages.length, 3);
assert.equal(behavior.pages[1].visibleIf, "{fsm_page_gate} = 'Yes'");
assert.equal(behavior.pages[0].elements[2].visibleIf, "{fsm_question_gate} = 'Yes'");
assert.equal(behavior.pages[0].elements[3].requiredIf, "{fsm_question_gate} = 'Yes'");
assert.equal(behavior.pages[0].elements[5].visibleIf, '{fsm_operator_text_source} empty');
assert.equal(behavior.pages[0].elements[6].visibleIf, '{fsm_operator_text_source} notempty');
assert.equal(behavior.pages[0].elements[7].visibleIf, "{fsm_operator_text_source} = 'alpha'");
assert.equal(behavior.pages[0].elements[8].visibleIf, "{fsm_operator_text_source} != 'alpha'");
assert.equal(behavior.pages[0].elements[9].visibleIf, "{fsm_operator_text_source} contains 'alp'");
assert.equal(behavior.pages[0].elements[10].visibleIf, "{fsm_operator_text_source} notcontains 'alp'");
assert.equal(behavior.pages[0].elements[12].visibleIf, '{fsm_comparison_source} > 10');
assert.equal(behavior.pages[0].elements[13].visibleIf, '{fsm_comparison_source} < 10');
assert.equal(behavior.pages[0].elements[14].visibleIf, '{fsm_comparison_source} >= 10');
assert.equal(behavior.pages[0].elements[15].visibleIf, '{fsm_comparison_source} <= 10');
assert.deepEqual(behavior.triggers, [{
  type: 'skip',
  expression: "{fsm_skip_gate} = 'Skip to final'",
  gotoName: 'fsm_final_target',
}]);
assert.deepEqual(decodeInspectionDefinition(encodeInspectionDefinition(behavior)), behavior);

const localized = buildLocalizedInspectionDefinition();
assert.equal(localized.title.default, LOCALIZED_INSPECTION_TEMPLATE_NAME);
assert.equal(localized.title['1036'], 'Kit de test FSM - Inspection localisée');
assert.equal(localized.pages[0].title['1036'], 'Contrôles de localisation');
assert.equal(localized.pages[0].elements[0].choices[0].value, 'yes');
assert.equal(localized.pages[0].elements[0].choices[0].text['1036'], 'Oui');
assert.equal(localized.pages[0].elements[1].visibleIf, "{fsm_locale_gate} = 'yes'");
assert.equal(
  localized.pages[0].elements[2].validators[0].text['1036'],
  'La mesure doit être inférieure à 100',
);
assert.deepEqual(localized.pages[0].elements[4].title, { default: 'Fallback question' });
assert.deepEqual(localized.triggers, [{
  type: 'skip',
  expression: "{fsm_locale_navigation} = 'skip'",
  gotoName: 'fsm_localized_final_target',
}]);
assert.deepEqual(decodeInspectionDefinition(encodeInspectionDefinition(localized)), localized);

console.log('inspection-template-fixture unit tests passed');
