import {
  dataverseRequest,
  getDataverseAccessToken,
} from '../discovery/offline-profile.mjs';

export const DEFAULT_INSPECTION_TEMPLATE_NAME = 'FSM Testkit - Basic Mobile Inspection';
export const STRUCTURED_INSPECTION_TEMPLATE_NAME = 'FSM Testkit - Inspection Field Types';
export const BEHAVIOR_INSPECTION_TEMPLATE_NAME = 'FSM Testkit - Inspection Pages and Logic';
export const LOCALIZED_INSPECTION_TEMPLATE_NAME = 'FSM Testkit - Localized Inspection';
export const INSPECTION_STATE = Object.freeze({
  DRAFT: 192350000,
  PUBLISHED: 192350001,
});
export const INSPECTION_VERSION_STATE = Object.freeze({
  PUBLISHED: 1,
});

export function buildBasicMobileInspectionDefinition({
  title = DEFAULT_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic Field Service Mobile inspection for offline test automation.',
} = {}) {
  return {
    title,
    description,
    pages: [{
      name: 'Page1',
      title: 'Equipment check',
      elements: [
        {
          type: 'radiogroup',
          name: 'fsm_safe_to_operate',
          title: 'Is the equipment safe to operate?',
          isRequired: true,
          choices: ['Yes', 'No'],
        },
        {
          type: 'text',
          name: 'fsm_observation',
          title: 'Technician observation',
          isRequired: true,
          placeHolder: 'Enter a short observation',
        },
        {
          type: 'text',
          name: 'fsm_meter_reading',
          title: 'Meter reading',
          isRequired: true,
          inputType: 'number',
          wholeNumber: true,
        },
        {
          type: 'dropdown',
          name: 'fsm_outcome',
          title: 'Inspection outcome',
          isRequired: true,
          choices: ['Pass', 'Follow-up required', 'Fail'],
        },
      ],
    }],
    showQuestionNumbers: 'off',
    defaultLocale: '1033',
    IsRequiredToAnswer: true,
    SchemaError: [],
    InternalVersion: 1,
  };
}

export function buildStructuredInspectionDefinition({
  title = STRUCTURED_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic Field Service Inspection field-type matrix for mobile automation.',
} = {}) {
  return {
    title,
    description,
    pages: [{
      name: 'Page1',
      title: 'Structured question types',
      elements: [
        {
          type: 'text',
          name: 'fsm_single_line',
          title: 'Single line text',
          isRequired: false,
        },
        {
          type: 'text',
          name: 'fsm_multiline',
          title: 'Multiline text',
          isRequired: false,
          inputType: 'multiline',
        },
        {
          type: 'checkbox',
          name: 'fsm_checkbox',
          title: 'Checkbox choices',
          isRequired: false,
          choices: ['Visual', 'Mechanical', 'Electrical'],
          hasOther: true,
          hasSelectAll: true,
          hasNone: true,
        },
        {
          type: 'radiogroup',
          name: 'fsm_radio',
          title: 'Radio group',
          isRequired: false,
          choices: ['Pass', 'Monitor', 'Fail'],
          hasOther: true,
        },
        {
          type: 'dropdown',
          name: 'fsm_dropdown',
          title: 'Dropdown',
          isRequired: false,
          choices: ['Low', 'Medium', 'High'],
          hasOther: true,
        },
        {
          type: 'text',
          name: 'fsm_number',
          title: 'Number',
          isRequired: true,
          inputType: 'number',
          wholeNumber: true,
          validators: [{
            type: 'expression',
            text: 'The number should be less than 100',
            expression: '{fsm_number} == null or {fsm_number} < 100',
            class: 'range-validation',
            code: 3,
            boundary: [100],
          }],
        },
        {
          type: 'text',
          name: 'fsm_date_time',
          title: 'Date and time',
          isRequired: false,
          inputType: 'date',
          max: '2999-12-31',
          datetype: 'datetime',
        },
        {
          type: 'text',
          name: 'fsm_date',
          title: 'Date only',
          isRequired: false,
          inputType: 'date',
          max: '2999-12-31',
          datetype: 'date',
        },
        {
          type: 'text',
          name: 'fsm_time',
          title: 'Time only',
          isRequired: false,
          inputType: 'date',
          max: '2999-12-31',
          datetype: 'time',
        },
        {
          type: 'text',
          name: 'fsm_barcode',
          title: 'Barcode',
          isRequired: false,
          inputType: 'barcode',
        },
        {
          type: 'text',
          name: 'fsm_account_lookup',
          title: 'Account lookup',
          isRequired: false,
          inputType: 'entitylookup',
          placeHolder: 'Select account',
          entity: JSON.stringify({
            logicalName: 'account',
            entityName: 'accounts',
            primaryAttribute: 'accountid',
          }),
          attribute: JSON.stringify({
            logicalName: 'name',
            type: 'String',
          }),
          note: 'All mandatory fields are set.',
        },
        {
          type: 'file',
          name: 'fsm_file',
          title: 'File or image',
          isRequired: false,
          allowMultiple: true,
          storeDataAsText: false,
          maxSize: 3145728,
        },
        {
          type: 'matrixdynamic',
          name: 'fsm_matrix',
          title: 'Dynamic matrix',
          isRequired: false,
          columns: [
            { name: 'item', title: 'Item', cellType: 'text', width: '25.00%' },
            {
              name: 'status',
              title: 'Status',
              cellType: 'dropdown',
              choices: ['OK', 'Attention', 'Failed'],
              width: '25.00%',
            },
            { name: 'checked_on', title: 'Checked on', cellType: 'date', width: '25.00%' },
            { name: 'reading', title: 'Reading', cellType: 'number', width: '25.00%' },
          ],
          rowCount: 1,
          minRowCount: 1,
        },
      ],
    }],
    myShowQuestionNumbers: true,
    defaultLocale: '1033',
    IsRequiredToAnswer: true,
    SchemaError: [],
    InternalVersion: 1,
  };
}

export function buildInspectionBehaviorDefinition({
  title = BEHAVIOR_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic Field Service Inspection pages, layout, and logic fixture.',
  density = 'compact',
  showQuestionNumbers = false,
} = {}) {
  const definition = {
    title,
    description,
    pages: [
      {
        name: 'start_page',
        title: 'Start page',
        elements: [
          {
            type: 'radiogroup',
            name: 'fsm_page_gate',
            title: 'Show conditional page?',
            isRequired: true,
            choices: ['Yes', 'No'],
          },
          {
            type: 'radiogroup',
            name: 'fsm_question_gate',
            title: 'Show follow-up question?',
            isRequired: true,
            choices: ['Yes', 'No'],
          },
          {
            type: 'text',
            name: 'fsm_shown_follow_up',
            title: 'Conditionally shown follow-up',
            visibleIf: "{fsm_question_gate} = 'Yes'",
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_required_follow_up',
            title: 'Conditionally required follow-up',
            requiredIf: "{fsm_question_gate} = 'Yes'",
          },
          {
            type: 'text',
            name: 'fsm_operator_text_source',
            title: 'Operator text source',
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_empty',
            title: 'Visible while source is empty',
            visibleIf: '{fsm_operator_text_source} empty',
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_not_empty',
            title: 'Visible while source is not empty',
            visibleIf: '{fsm_operator_text_source} notempty',
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_equal',
            title: 'Visible when source equals alpha',
            visibleIf: "{fsm_operator_text_source} = 'alpha'",
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_not_equal',
            title: 'Visible when source is not alpha',
            visibleIf: "{fsm_operator_text_source} != 'alpha'",
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_contains',
            title: 'Visible when source contains alp',
            visibleIf: "{fsm_operator_text_source} contains 'alp'",
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_not_contains',
            title: 'Visible when source does not contain alp',
            visibleIf: "{fsm_operator_text_source} notcontains 'alp'",
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_comparison_source',
            title: 'Comparison number',
            inputType: 'number',
            wholeNumber: true,
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_greater',
            title: 'Visible when number is greater than ten',
            visibleIf: '{fsm_comparison_source} > 10',
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_less',
            title: 'Visible when number is less than ten',
            visibleIf: '{fsm_comparison_source} < 10',
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_greater_or_equal',
            title: 'Visible when number is ten or above',
            visibleIf: '{fsm_comparison_source} >= 10',
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_when_less_or_equal',
            title: 'Visible when number is ten or below',
            visibleIf: '{fsm_comparison_source} <= 10',
            isRequired: false,
          },
          {
            type: 'dropdown',
            name: 'fsm_skip_gate',
            title: 'Navigation choice',
            isRequired: false,
            choices: ['Continue normally', 'Skip to final'],
          },
          {
            type: 'text',
            name: 'fsm_skipped_question',
            title: 'Question before final target',
            isRequired: false,
          },
        ],
      },
      {
        name: 'conditional_page',
        title: 'Conditional page',
        visibleIf: "{fsm_page_gate} = 'Yes'",
        elements: [{
          type: 'text',
          name: 'fsm_conditional_page_detail',
          title: 'Conditional page detail',
          isRequired: false,
        }],
      },
      {
        name: 'final_page',
        title: 'Final page',
        elements: [{
          type: 'text',
          name: 'fsm_final_target',
          title: 'Final target question',
          isRequired: false,
        }],
      },
    ],
    triggers: [{
      type: 'skip',
      expression: "{fsm_skip_gate} = 'Skip to final'",
      gotoName: 'fsm_final_target',
    }],
    defaultLocale: '1033',
    IsRequiredToAnswer: true,
    SchemaError: [],
    InternalVersion: 1,
  };
  if (density === 'compact') definition.questionTitleLocation = 'left';
  if (showQuestionNumbers) definition.myShowQuestionNumbers = true;
  else definition.showQuestionNumbers = 'off';
  return definition;
}

export function buildLocalizedInspectionDefinition({
  title = LOCALIZED_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic bilingual Field Service Inspection localization fixture.',
} = {}) {
  return {
    title: localized(title, 'Kit de test FSM - Inspection localisée'),
    description: localized(
      description,
      'Inspection bilingue déterministe pour les tests de localisation Field Service.',
    ),
    pages: [
      {
        name: 'localization_page',
        title: localized('Localization checks', 'Contrôles de localisation'),
        elements: [
          {
            type: 'radiogroup',
            name: 'fsm_locale_gate',
            title: localized(
              'Show the translated follow-up question?',
              'Afficher la question de suivi traduite ?',
            ),
            isRequired: true,
            choices: [
              { value: 'yes', text: localized('Yes', 'Oui') },
              { value: 'no', text: localized('No', 'Non') },
            ],
          },
          {
            type: 'text',
            name: 'fsm_localized_follow_up',
            title: localized('Translated follow-up', 'Suivi traduit'),
            visibleIf: "{fsm_locale_gate} = 'yes'",
            isRequired: false,
          },
          {
            type: 'text',
            name: 'fsm_localized_number',
            title: localized('Reading below one hundred', 'Mesure inférieure à cent'),
            inputType: 'number',
            wholeNumber: true,
            isRequired: false,
            validators: [{
              type: 'expression',
              text: localized(
                'The reading must be below 100',
                'La mesure doit être inférieure à 100',
              ),
              expression: '{fsm_localized_number} == null or {fsm_localized_number} < 100',
              class: 'range-validation',
              code: 3,
              boundary: [100],
            }],
          },
          {
            type: 'dropdown',
            name: 'fsm_locale_navigation',
            title: localized('Navigation choice', 'Choix de navigation'),
            isRequired: false,
            choices: [
              { value: 'continue', text: localized('Continue normally', 'Continuer normalement') },
              { value: 'skip', text: localized('Skip to final page', 'Passer à la page finale') },
            ],
          },
          {
            type: 'text',
            name: 'fsm_missing_translation',
            title: { default: 'Fallback question' },
            isRequired: false,
          },
        ],
      },
      {
        name: 'localized_final_page',
        title: localized('Localized final page', 'Page finale localisée'),
        elements: [{
          type: 'text',
          name: 'fsm_localized_final_target',
          title: localized('Localized final target', 'Cible finale localisée'),
          isRequired: false,
        }],
      },
    ],
    triggers: [{
      type: 'skip',
      expression: "{fsm_locale_navigation} = 'skip'",
      gotoName: 'fsm_localized_final_target',
    }],
    defaultLocale: '1033',
    IsRequiredToAnswer: true,
    SchemaError: [],
    InternalVersion: 1,
  };
}

export function encodeInspectionDefinition(definition) {
  const encodedJson = encodeURIComponent(JSON.stringify(definition));
  return Buffer.from(encodedJson, 'utf8').toString('base64');
}

export function decodeInspectionDefinition(value) {
  const encodedJson = Buffer.from(String(value), 'base64').toString('utf8');
  return JSON.parse(decodeURIComponent(encodedJson));
}

export async function ensureBasicMobileInspectionTemplate({
  orgUrl,
  tenantId,
  name = DEFAULT_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic Field Service Mobile inspection for offline test automation.',
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-template)',
  request = dataverseRequest,
} = {}) {
  return ensureInspectionTemplate({
    orgUrl,
    tenantId,
    name,
    description,
    definition: buildBasicMobileInspectionDefinition({ title: name, description }),
    token,
    auth,
    userAgent,
    request,
  });
}

export async function ensureStructuredInspectionTemplate({
  orgUrl,
  tenantId,
  name = STRUCTURED_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic Field Service Inspection field-type matrix for mobile automation.',
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-types-template)',
  request = dataverseRequest,
} = {}) {
  return ensureInspectionTemplate({
    orgUrl,
    tenantId,
    name,
    description,
    definition: buildStructuredInspectionDefinition({ title: name, description }),
    token,
    auth,
    userAgent,
    request,
  });
}

export async function ensureInspectionBehaviorTemplate({
  orgUrl,
  tenantId,
  name = BEHAVIOR_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic Field Service Inspection pages, layout, and logic fixture.',
  density = 'compact',
  showQuestionNumbers = false,
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-behavior-template)',
  request = dataverseRequest,
} = {}) {
  return ensureInspectionTemplate({
    orgUrl,
    tenantId,
    name,
    description,
    definition: buildInspectionBehaviorDefinition({
      title: name,
      description,
      density,
      showQuestionNumbers,
    }),
    token,
    auth,
    userAgent,
    request,
  });
}

export async function ensureLocalizedInspectionTemplate({
  orgUrl,
  tenantId,
  name = LOCALIZED_INSPECTION_TEMPLATE_NAME,
  description = 'Deterministic bilingual Field Service Inspection localization fixture.',
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4.5-inspection-localization-template)',
  request = dataverseRequest,
} = {}) {
  return ensureInspectionTemplate({
    orgUrl,
    tenantId,
    name,
    description,
    definition: buildLocalizedInspectionDefinition({ title: name, description }),
    token,
    auth,
    userAgent,
    request,
  });
}

export async function ensureInspectionTemplate({
  orgUrl,
  tenantId,
  name,
  description,
  definition,
  token,
  auth,
  userAgent,
  request = dataverseRequest,
} = {}) {
  if (!orgUrl) throw new Error('ensureInspectionTemplate requires orgUrl.');
  if (!name) throw new Error('ensureInspectionTemplate requires name.');
  if (!definition?.pages?.length) throw new Error('ensureInspectionTemplate requires a definition.');
  const client = {
    orgUrl,
    tenantId,
    auth,
    token: token || getDataverseAccessToken({ orgUrl, tenantId, auth }),
    userAgent,
  };
  const surveyDefinition = encodeInspectionDefinition(definition);
  const escapedName = name.replace(/'/g, "''");
  const query =
    '/msdyn_inspections?' +
    '$select=msdyn_inspectionid,msdyn_name,msdyn_description,msdyn_state,' +
    'msdyn_version,msdyn_surveydefinition,msdyn_publishedon,statecode,statuscode&' +
    `$filter=msdyn_name eq '${escapedName}'&$orderby=createdon desc&$top=2`;
  const matches = await request(client, query);
  let row = matches?.value?.[0] || null;
  let created = false;

  if (!row) {
    row = await request(
      client,
      '/msdyn_inspections?$select=msdyn_inspectionid,msdyn_name,msdyn_state,msdyn_version',
      {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          msdyn_name: name,
          msdyn_description: description,
          msdyn_state: INSPECTION_STATE.DRAFT,
          msdyn_surveydefinition: surveyDefinition,
          msdyn_version: '1.0',
        },
      },
    );
    created = true;
  }

  const id = cleanGuid(row?.msdyn_inspectionid);
  if (!id) {
    throw new Error(`Inspection template creation returned no identity: ${JSON.stringify(row)}`);
  }

  const alreadyCurrent =
    row.msdyn_state === INSPECTION_STATE.PUBLISHED &&
    row.msdyn_description === description &&
    row.msdyn_surveydefinition === surveyDefinition;
  if (!alreadyCurrent) {
    await request(client, `/msdyn_inspections(${id})`, {
      method: 'PATCH',
      body: {
        msdyn_name: name,
        msdyn_description: description,
        msdyn_state: INSPECTION_STATE.PUBLISHED,
        msdyn_surveydefinition: surveyDefinition,
        msdyn_version: '1.0',
        msdyn_publishedon: new Date().toISOString(),
      },
    });
  }

  const verified = await request(
    client,
    `/msdyn_inspections(${id})?` +
      '$select=msdyn_inspectionid,msdyn_name,msdyn_description,msdyn_state,' +
      'msdyn_version,msdyn_surveydefinition,msdyn_publishedon,statecode,statuscode',
  );
  if (verified?.msdyn_state !== INSPECTION_STATE.PUBLISHED) {
    throw new Error(`Inspection template ${id} is not published after upsert.`);
  }
  const decoded = decodeInspectionDefinition(verified.msdyn_surveydefinition);
  const expectedQuestionCount = definition.pages.reduce(
    (count, page) => count + (page.elements?.length || 0),
    0,
  );
  const actualQuestionCount = decoded?.pages?.reduce(
    (count, page) => count + (page.elements?.length || 0),
    0,
  );
  if (
    readLocalizedText(decoded?.title, decoded?.defaultLocale) !== name ||
    actualQuestionCount !== expectedQuestionCount
  ) {
    throw new Error(`Inspection template ${id} definition did not round-trip correctly.`);
  }
  const version = await ensureInspectionVersion(client, {
    templateId: id,
    name,
    description,
    surveyDefinition,
    request,
  });

  return {
    ok: true,
    created,
    updated: !alreadyCurrent,
    template: {
      id,
      name: verified.msdyn_name,
      description: verified.msdyn_description,
      state: verified.msdyn_state,
      version: verified.msdyn_version,
      publishedOn: verified.msdyn_publishedon,
      questionCount: actualQuestionCount,
      questionNames: decoded.pages.flatMap((page) => page.elements || []).map((element) => element.name),
    },
    version,
  };
}

async function ensureInspectionVersion(client, {
  templateId,
  name,
  description,
  surveyDefinition,
  request,
}) {
  const query =
    '/msdyn_inspectiondefinitions?' +
    '$select=msdyn_inspectiondefinitionid,msdyn_name,msdyn_description,msdyn_state,' +
    'msdyn_version,msdyn_jsoncontent,msdyn_isdefault,msdyn_isprocessed,' +
    'msdyn_isrequiredtoanswer,msdyn_effectivedate,_msdyn_parentinspectionid_value&' +
    `$filter=_msdyn_parentinspectionid_value eq ${templateId} and msdyn_version eq '1.0'&` +
    '$orderby=createdon desc&$top=1';
  const matches = await request(client, query);
  let row = matches?.value?.[0] || null;
  let created = false;
  const effectiveDate = new Date().toISOString();

  if (!row) {
    row = await request(
      client,
      '/msdyn_inspectiondefinitions?' +
        '$select=msdyn_inspectiondefinitionid,msdyn_name,msdyn_state,msdyn_version,' +
        'msdyn_isdefault,msdyn_isprocessed,msdyn_isrequiredtoanswer',
      {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          msdyn_name: name,
          msdyn_description: description,
          msdyn_state: INSPECTION_VERSION_STATE.PUBLISHED,
          msdyn_version: '1.0',
          msdyn_jsoncontent: surveyDefinition,
          msdyn_isdefault: true,
          msdyn_isprocessed: true,
          msdyn_isrequiredtoanswer: true,
          msdyn_effectivedate: effectiveDate,
          'msdyn_ParentInspectionId@odata.bind': `/msdyn_inspections(${templateId})`,
        },
      },
    );
    created = true;
  }

  const id = cleanGuid(row?.msdyn_inspectiondefinitionid);
  if (!id) {
    throw new Error(`Inspection Version creation returned no identity: ${JSON.stringify(row)}`);
  }
  const alreadyCurrent =
    row.msdyn_state === INSPECTION_VERSION_STATE.PUBLISHED &&
    row.msdyn_jsoncontent === surveyDefinition &&
    row.msdyn_isdefault === true &&
    row.msdyn_isprocessed === true &&
    row.msdyn_isrequiredtoanswer === true;
  if (!alreadyCurrent) {
    await request(client, `/msdyn_inspectiondefinitions(${id})`, {
      method: 'PATCH',
      body: {
        msdyn_name: name,
        msdyn_description: description,
        msdyn_state: INSPECTION_VERSION_STATE.PUBLISHED,
        msdyn_version: '1.0',
        msdyn_jsoncontent: surveyDefinition,
        msdyn_isdefault: true,
        msdyn_isprocessed: true,
        msdyn_isrequiredtoanswer: true,
        msdyn_effectivedate: row.msdyn_effectivedate || effectiveDate,
      },
    });
  }

  const verified = await request(
    client,
    `/msdyn_inspectiondefinitions(${id})?` +
      '$select=msdyn_inspectiondefinitionid,msdyn_name,msdyn_description,msdyn_state,' +
      'msdyn_version,msdyn_jsoncontent,msdyn_isdefault,msdyn_isprocessed,' +
      'msdyn_isrequiredtoanswer,msdyn_effectivedate,_msdyn_parentinspectionid_value',
  );
  if (
    verified?.msdyn_state !== INSPECTION_VERSION_STATE.PUBLISHED ||
    cleanGuid(verified?._msdyn_parentinspectionid_value) !== templateId ||
    verified?.msdyn_jsoncontent !== surveyDefinition
  ) {
    throw new Error(`Inspection Version ${id} did not verify after upsert.`);
  }

  return {
    id,
    name: verified.msdyn_name,
    state: verified.msdyn_state,
    version: verified.msdyn_version,
    effectiveDate: verified.msdyn_effectivedate,
    isDefault: verified.msdyn_isdefault,
    isProcessed: verified.msdyn_isprocessed,
    isRequiredToAnswer: verified.msdyn_isrequiredtoanswer,
    created,
    updated: !alreadyCurrent,
  };
}

function localized(defaultValue, frenchValue) {
  return {
    default: defaultValue,
    1036: frenchValue,
  };
}

function readLocalizedText(value, defaultLocale) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return null;
  return value.default ?? value[String(defaultLocale || '')] ?? null;
}

function cleanGuid(value) {
  return String(value || '').replace(/[{}]/g, '').toLowerCase();
}
