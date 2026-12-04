const fs = require('node:fs');
const path = require('node:path');
const {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} = require('docx');

const inputPath = path.resolve(process.argv[2]
  || 'artifacts/offline-profile-advisor/field-service-analysis.json');
const outputPath = path.resolve(process.argv[3]
  || 'artifacts/offline-profile-advisor/offline-profile-analysis.docx');
const report = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const fixturePath = process.argv[4] || process.env.FSM_FIXTURE_CONFIG
  || path.resolve('config', 'fixture.local.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const organizationLabel = fixture.report?.organizationLabel;
if (typeof organizationLabel !== 'string' || !organizationLabel.trim()
  || /<[^>]+>/.test(organizationLabel)) {
  throw new Error('Set report.organizationLabel in your local fixture configuration before generating the report.');
}

const contentWidth = 9746;
const blue = '0F6CBD';
const lightBlue = 'E8F3FB';
const paleBlue = 'F4F9FD';
const dark = '242424';
const muted = '616161';
const border = { style: BorderStyle.SINGLE, size: 1, color: 'D1D1D1' };
const borders = { top: border, bottom: border, left: border, right: border };

function para(text, options = {}) {
  return new Paragraph({
    alignment: options.alignment,
    spacing: { after: options.after ?? 120, before: options.before ?? 0 },
    children: [new TextRun({
      text: String(text ?? ''),
      bold: options.bold,
      color: options.color,
      size: options.size,
      italics: options.italics,
    })],
  });
}

function heading(text, level = HeadingLevel.HEADING_1) {
  return new Paragraph({
    heading: level,
    children: [new TextRun(text)],
  });
}

function bullet(text, reference = 'bullets') {
  return new Paragraph({
    numbering: { reference, level: 0 },
    spacing: { after: 80 },
    children: [new TextRun(String(text))],
  });
}

function cell(text, width, options = {}) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders,
    shading: options.fill ? { fill: options.fill, type: ShadingType.CLEAR } : undefined,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    verticalAlign: 'center',
    children: [new Paragraph({
      spacing: { after: 0 },
      children: [new TextRun({
        text: String(text ?? ''),
        bold: options.bold,
        color: options.color,
        size: options.size ?? 18,
      })],
    })],
  });
}

function table(headers, rows, widths) {
  return new Table({
    width: { size: contentWidth, type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((header, index) =>
          cell(header, widths[index], { fill: blue, bold: true, color: 'FFFFFF' })),
      }),
      ...rows.map((row, rowIndex) => new TableRow({
        children: row.map((value, index) =>
          cell(value, widths[index], { fill: rowIndex % 2 === 0 ? 'FFFFFF' : paleBlue })),
      })),
    ],
  });
}

function recommendationCounts() {
  const counts = new Map();
  for (const item of report.fetchXmlAnalysis?.tables || []) {
    for (const rec of item.recommendations || []) {
      const key = rec.id || rec.recommendation || 'other';
      const current = counts.get(key) || {
        id: key,
        priority: rec.priority || 'unspecified',
        applicability: rec.applicability || 'unspecified',
        count: 0,
        recommendation: rec.recommendation || '',
      };
      current.count += 1;
      counts.set(key, current);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

function findingCounts() {
  const counts = new Map();
  for (const finding of report.analysis?.findings || []) {
    const key = `${finding.severity}:${finding.id}`;
    const current = counts.get(key) || {
      severity: finding.severity,
      id: finding.id,
      title: finding.title,
      count: 0,
      recommendation: finding.recommendation,
    };
    current.count += 1;
    counts.set(key, current);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

function columnGroups() {
  const groups = new Map();
  for (const item of report.recommendations?.columnRecommendations || []) {
    const current = groups.get(item.table) || [];
    current.push(item);
    groups.set(item.table, current);
  }
  return [...groups.entries()]
    .map(([tableName, items]) => ({
      table: tableName,
      items: items.sort((a, b) => a.column.localeCompare(b.column)),
    }))
    .sort((a, b) => b.items.length - a.items.length || a.table.localeCompare(b.table));
}

function volumeText(volume) {
  if (!volume) return 'Not measured';
  if (volume.status === 'measured') return `${volume.recordCount ?? 'Unknown'} records`;
  return volume.reason || volume.status || 'Not measured';
}

function countStatuses(items) {
  return items.reduce((counts, item) => {
    counts[item.status] = (counts[item.status] || 0) + 1;
    return counts;
  }, {});
}

const app = report.appInventory || {};
const dependency = report.dependencyGraph?.summary || {};
const fetchSummary = report.fetchXmlAnalysis?.summary || {};
const recSummary = report.recommendations?.summary || {};
const analysisSummary = report.analysis?.summary || {};
const tableRecommendations = report.recommendations?.tableRecommendations || [];
const columnRecommendations = report.recommendations?.columnRecommendations || [];
const filterRecommendations = report.recommendations?.filterRecommendations || [];
const pcfSummary = report.dependencyGraph?.pcfControls || {};
const pcfImplementation = pcfSummary.implementationAnalysis || {};
const pcfStatuses = pcfImplementation.byStatus || {};
const tableStatuses = countStatuses(tableRecommendations);
const columnStatuses = countStatuses(columnRecommendations);
const columnsByTable = columnGroups();
const findings = findingCounts();
const fetchCounts = recommendationCounts();
const generated = report.generatedAt ? new Date(report.generatedAt).toLocaleString('en-GB') : 'Unknown';

const children = [
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 200 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: blue, space: 8 } },
    children: [new TextRun({
      text: 'Field Service Mobile Offline Profile Analysis',
      bold: true,
      size: 38,
      color: dark,
    })],
  }),
  para(`${organizationLabel} - read-only connected assessment`, {
    alignment: AlignmentType.CENTER,
    bold: true,
    color: blue,
    size: 24,
    after: 80,
  }),
  para(`Source report generated ${generated}`, {
    alignment: AlignmentType.CENTER,
    color: muted,
    size: 18,
    after: 360,
  }),

  heading('Executive summary'),
  para(
    `The selected managed profile contains ${report.inventory?.tableCount ?? 0} tables. `
    + `The selected Field Service Mobile app contains ${app.counts?.tables ?? 0} tables, `
    + `${app.counts?.forms ?? 0} forms, ${app.counts?.views ?? 0} views, `
    + `${app.counts?.appActions ?? 0} modern commands, and effective legacy ribbon metadata for `
    + `${app.counts?.legacyRibbonTables ?? 0} tables.`,
  ),
  para(
    `The assessment found ${analysisSummary.findingCount ?? 0} static findings and `
    + `${fetchSummary.recommendations ?? 0} FetchXML recommendations. It identified `
    + `${recSummary.tableRecommendations ?? 0} table candidates and `
    + `${recSummary.columnRecommendations ?? 0} column candidates for further evaluation.`,
  ),
  para(
    'No table or field is currently approved for removal. Recommendations rank the available evidence and '
    + 'separate item-specific blockers from broader runtime cautions, including command implementations, '
    + 'dynamic code, and PCF implementation-time Dataverse access. Any change must be made only in a duplicate '
    + 'profile and validated with measured sync evidence and the primary offline journey.',
    { bold: true, color: 'A4262C' },
  ),

  heading('Assessment scope and coverage'),
  table(
    ['Measure', 'Result'],
    [
      ['Profile tables', report.inventory?.tableCount ?? 0],
      ['Selected-app tables', app.counts?.tables ?? 0],
      ['Forms / views', `${app.counts?.forms ?? 0} / ${app.counts?.views ?? 0}`],
      ['PCF form instances / unique controls', `${pcfSummary.formInstances ?? 'See report'} / ${pcfSummary.uniqueControls?.length ?? 'See report'}`],
      ['PCF static / dynamic / unavailable placements', `${pcfStatuses['static-token-scan-completed'] ?? 0} / ${pcfStatuses['dynamic-unresolved'] ?? 0} / ${pcfStatuses['bundle-unavailable'] ?? 0}`],
      ['Dependency evidence references', dependency.evidenceCount ?? 0],
      ['Unresolved runtime signals', dependency.unresolvedCount ?? 0],
      ['FetchXML filters reviewed', fetchSummary.filtersReviewed ?? 0],
      ['Volume probes measured / errors', `${fetchSummary.volumeMeasurements?.measured ?? 0} / ${fetchSummary.volumeMeasurements?.errors ?? 0}`],
    ],
    [4200, 5546],
  ),
  para('Analysis sources included app membership, forms, views, workflows, JavaScript references, relationships, calculated and rollup dependencies, selected-app form PCFs, modern commands, effective legacy ribbons, offline filters, selected columns, and bounded row-count measurements.', { before: 180 }),
  para(
    `${pcfSummary.formInstances ?? 0} selected-app PCF placements across ${pcfSummary.uniqueControls?.length ?? 0} unique controls were assessed. `
    + `${pcfStatuses['static-token-scan-completed'] ?? 0} placements completed a static token scan without recognized dynamic access, `
    + `${pcfStatuses['dynamic-unresolved'] ?? 0} had readable bundles but retained dynamic-access uncertainty, and `
    + `${pcfStatuses['bundle-unavailable'] ?? 0} had no readable deployed bundle. `
    + 'These aggregate results intentionally avoid exposing control and resource names in the customer-neutral report.',
    { before: 120 },
  ),

  heading('Key static findings'),
  table(
    ['Finding', 'Severity', 'Affected tables', 'Recommended action'],
    findings.map((item) => [
      item.title || item.id,
      String(item.severity || '').toUpperCase(),
      item.count,
      item.recommendation || '',
    ]),
    [2300, 1100, 1300, 5046],
  ),

  heading('FetchXML analysis and recommendations'),
  para(
    `${fetchSummary.filtersReviewed ?? 0} configured filters were reviewed. `
    + `${fetchSummary.volumeMeasurements?.measured ?? 0} candidate populations returned numeric counts; `
    + `${fetchSummary.volumeMeasurements?.skipped ?? 0} were skipped or not measurable under the bounded safety rules. `
    + 'No SQL query option was recommended automatically.',
  ),
  table(
    ['Recommendation', 'Occurrences', 'Priority / applicability', 'Guidance'],
    fetchCounts.map((item) => [
      item.id,
      item.count,
      `${item.priority} / ${item.applicability}`,
      item.recommendation,
    ]),
    [2100, 1100, 1900, 4646],
  ),

  heading('FetchXML recommendations by table', HeadingLevel.HEADING_2),
  table(
    ['Table', 'Current shape', 'Recommendation and measurement state'],
    filterRecommendations.map((item) => [
      item.table,
      [
        `${item.currentSignals?.conditions ?? 0} conditions`,
        `${item.currentSignals?.links ?? 0} links`,
        `${item.currentSignals?.orFilters ?? 0} OR filters`,
        `${item.currentSignals?.partialStrings ?? 0} partial strings`,
        `${item.currentSignals?.timeBounds ?? 0} time bounds`,
      ].join('; '),
      [
        ...(item.recommendations || []).map((rec) => `${rec.id}: ${rec.recommendation}`),
        `Volume: ${volumeText(item.volume)}`,
      ].join(' '),
    ]),
    [1800, 2800, 5146],
  ),

  heading('Recommendation confidence model'),
  para(
    'The advisor does not claim 100% certainty. Low-confidence items have local unresolved dependencies and remain blocked. '
    + 'Medium-confidence review candidates have no item-specific unresolved dependency but retain global or protected-baseline '
    + 'cautions. High confidence requires resolved supported dependency surfaces and is still only permission to run a controlled '
    + 'duplicate-profile experiment, not approval to change the active profile.',
  ),
  table(
    ['Recommendation set', 'Blocked', 'Review candidates', 'Candidate experiments'],
    [
      ['Tables', tableStatuses.blocked || 0, tableStatuses['review-candidate'] || 0, tableStatuses['candidate-experiment'] || 0],
      ['Columns', columnStatuses.blocked || 0, columnStatuses['review-candidate'] || 0, columnStatuses['candidate-experiment'] || 0],
    ],
    [3300, 1900, 2300, 2246],
  ),

  heading('Table removal review candidates'),
  para(
    `${tableRecommendations.length} profile tables were outside selected-app membership and therefore became review candidates. `
    + 'This is one signal only. Item-specific unresolved dependencies block experimentation; global runtime uncertainty and '
    + 'protected Field Service baseline status remain explicit cautions.',
  ),
  table(
    ['Table', 'Confidence', 'Volume evidence', 'Status, blockers, and cautions'],
    tableRecommendations.map((item) => [
      item.table,
      `${item.confidence || 'Unknown'}${item.confidenceScore != null ? ` (${item.confidenceScore}/100)` : ''}`,
      volumeText(item.volume),
      [
        item.status,
        ...(item.blockers || []),
        ...(item.cautions || []),
      ].join('. '),
    ]),
    [1900, 1500, 1800, 4546],
  ),

  heading('Field exclusion review candidates'),
  para(
    `${recSummary.columnRecommendations ?? 0} columns were not referenced by the supported static evidence sources. `
    + 'They are classified as apparently unused, not safe to remove. The table below groups them for review; '
    + 'the complete logical-name list follows in the appendix.',
  ),
  table(
    ['Table', 'Blocked column candidates', 'Required validation'],
    columnsByTable.map((group) => [
      group.table,
      group.items.length,
      'Resolve dynamic, command, and PCF dependencies; then validate forms, views, lookups, scripts, offline writes, reconnect, and upsync in a duplicate profile.',
    ]),
    [2600, 1800, 5346],
  ),

  heading('Recommended next actions'),
  bullet('Do not edit the managed baseline profile directly. Create a supported duplicate or derived candidate profile.'),
  bullet('Prioritize FetchXML experiments where measured row exposure and device sync telemetry indicate a meaningful opportunity.'),
  bullet('Change one filter or projection at a time and compare matched initial, grid, delta, and single-record sync evidence.'),
  bullet('Treat apparently unused tables and fields as candidates only after runtime command, PCF, and dynamic-code dependencies are resolved.'),
  bullet('Run the complete primary offline technician journey, offline writes, reconnect, and upsync before any promote decision.'),
  bullet('Use SQL query options only with Microsoft technical support guidance and measured evidence.'),

  heading('Limitations'),
  ...(report.limitations || []).map((item) => bullet(item, 'limitations')),
  ...(recSummary.coverageBlockers || []).map((item) => bullet(item, 'limitations')),

  heading('Appendix A - complete field review candidate list'),
  para(
    'The names below are Dataverse logical names. Inclusion means static analysis did not find a supported reference; '
    + 'it does not mean the field is safe to exclude.',
    { italics: true, color: muted },
  ),
];

for (const group of columnsByTable) {
  children.push(heading(`${group.table} (${group.items.length})`, HeadingLevel.HEADING_2));
  const names = group.items.map((item) => item.column);
  const chunkSize = 35;
  for (let index = 0; index < names.length; index += chunkSize) {
    children.push(para(names.slice(index, index + chunkSize).join(', '), { size: 17 }));
  }
}

children.push(
  heading('Appendix B - report guidance'),
  ...(report.guidance || []).map((item) => bullet(item, 'guidance')),
);

const doc = new Document({
  creator: 'GitHub Copilot CLI',
  title: 'Field Service Mobile Offline Profile Analysis',
  description: 'Read-only offline profile, FetchXML, and selected-app dependency analysis.',
  styles: {
    default: {
      document: { run: { font: 'Arial', size: 21, color: dark } },
    },
    paragraphStyles: [
      {
        id: 'Heading1',
        name: 'Heading 1',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: 'Arial', size: 30, bold: true, color: blue },
        paragraph: { spacing: { before: 300, after: 140 }, outlineLevel: 0 },
      },
      {
        id: 'Heading2',
        name: 'Heading 2',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: 'Arial', size: 24, bold: true, color: dark },
        paragraph: { spacing: { before: 220, after: 100 }, outlineLevel: 1 },
      },
    ],
  },
  numbering: {
    config: [
      {
        reference: 'bullets',
        levels: [{
          level: 0,
          format: LevelFormat.BULLET,
          text: '-',
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 500, hanging: 250 } } },
        }],
      },
      {
        reference: 'limitations',
        levels: [{
          level: 0,
          format: LevelFormat.BULLET,
          text: '-',
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 500, hanging: 250 } } },
        }],
      },
      {
        reference: 'guidance',
        levels: [{
          level: 0,
          format: LevelFormat.BULLET,
          text: '-',
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 500, hanging: 250 } } },
        }],
      },
    ],
  },
  sections: [{
    properties: {
      page: {
        size: { width: 11906, height: 16838 },
        margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
      },
    },
    footers: {
      default: new Footer({
        children: [new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [
            new TextRun({ text: 'Read-only analysis | Page ', color: muted, size: 16 }),
            new TextRun({ children: [PageNumber.CURRENT], color: muted, size: 16 }),
          ],
        })],
      }),
    },
    children,
  }],
});

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
Packer.toBuffer(doc).then((buffer) => {
  fs.writeFileSync(outputPath, buffer);
  console.log(outputPath);
});
