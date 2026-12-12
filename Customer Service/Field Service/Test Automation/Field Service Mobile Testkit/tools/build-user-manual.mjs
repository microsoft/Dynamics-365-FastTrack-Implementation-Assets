import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Marked } from 'marked';
import { createReferenceCoverage, createSourceCatalog, filesUnder, readChapters, readTopicIndex, walkAst } from './manual-catalog.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const text = (value) => escapeHtml(value);
const descriptionText = (value) => text(value.replace(/\bFSM\b/g, 'Dynamics 365 Field Service Mobile'));
const code = (value) => '<code>' + text(value) + '</code>';
const link = (id, label) => '<a href="#' + text(id) + '">' + text(label) + '</a>';
const sourceLink = (source, line) => '<a href="../' + source.split('\\').map(encodeURIComponent).join('/')
  + '">' + code(source) + '</a>' + (line ? ':' + line : '');
const table = (headings, rows) => '<div class="table-scroll"><table class="troubleshoot"><thead><tr>'
  + headings.map((heading) => '<th scope="col">' + text(heading) + '</th>').join('')
  + '</tr></thead><tbody>' + rows.map((row) => '<tr>' + row.map((cell) => '<td>' + cell + '</td>').join('') + '</tr>').join('')
  + '</tbody></table></div>';

export function renderMarkdown(markdown, prefix = 'example') {
  const renderer = new Marked({
    gfm: true,
    renderer: {
      html(token) { return escapeHtml(token.text); },
      image() { throw new Error('Manual images must be reviewed and embedded, not remotely loaded'); },
      link({ href, title, tokens }) {
        const cleaned = href.replace(/[\u0000-\u0020]/g, '');
        if (/^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(cleaned) && !/^https?:\/\//i.test(cleaned)) {
          throw new Error('Unsafe manual link: ' + href);
        }
        const term = href.startsWith('#term-') ? ' class="term" data-term="' + escapeHtml(href.slice(1)) + '"' : '';
        return '<a href="' + escapeHtml(href) + '"' + term + (title ? ' title="' + escapeHtml(title) + '"' : '')
          + (/^https?:/i.test(href) ? ' rel="noopener noreferrer" target="_blank"' : '') + '>'
          + this.parser.parseInline(tokens) + '</a>';
      },
    },
  });
  let number = 0;
  return renderer.parse(markdown)
    .replace(/<table>[\s\S]*?<\/table>/g, (html) => '<div class="table-scroll">' + html.replace('<table>', '<table class="troubleshoot">') + '</div>')
    .replace(/<pre><code(?: class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/g, (_, language, body) => {
      const id = prefix + '-code-' + ++number;
      return '<div class="code-block"><div class="code-toolbar"><span>' + (language || 'Text')
        + '</span><button type="button" data-copy="' + id + '" aria-label="Copy example" hidden>Copy</button>'
        + '</div><pre><code id="' + id + '">' + body + '</code></pre></div>';
    });
}

export function validateChapters(topics, chapters, repository) {
  const seen = new Set();
  const expected = new Set(topics.map((topic) => topic.id));
  const errors = [];
  for (const chapter of chapters) {
    if (seen.has(chapter.id)) errors.push('Duplicate chapter: ' + chapter.id);
    seen.add(chapter.id);
    if (!expected.has(chapter.id)) errors.push('Unapproved chapter: ' + chapter.id);
    if (chapter.body.length < 100 || /\b(?:TODO|TBD|coming soon)\b/i.test(chapter.body)) errors.push('Incomplete chapter: ' + chapter.id);
    if (!chapter.sources.length) errors.push('Missing sources: ' + chapter.id);
    for (const source of chapter.sources) {
      const absolute = resolve(repository, ...source.split(/[\\/]/));
      if (relative(repository, absolute).startsWith('..') || !existsSync(absolute)) errors.push(chapter.id + ': missing/unsafe source ' + source);
    }
  }
  for (const topic of topics) if (!seen.has(topic.id)) errors.push('Missing chapter: ' + topic.id);
  if (errors.length) throw new Error(errors.join('\n'));
}

function sections(body) {
  const result = [{ title: 'Overview', lines: [] }];
  let fence = '';
  for (const line of body.split('\n')) {
    const marker = line.match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !line.slice(marker[1].length).trim()) fence = '';
    }
    const heading = !fence && line.match(/^### (.+)$/);
    if (heading) result.push({ title: heading[1].replace(/`/g, ''), lines: [] });
    else result.at(-1).lines.push(line);
  }
  return result.filter((section) => section.lines.join('\n').trim());
}

function fixtureOptions(module) {
  const result = [];
  walkAst(module.ast, (node) => {
    if (node.type !== 'Property' || node.value.type !== 'ArrayExpression') return;
    const [value, metadata] = node.value.elements;
    if (!metadata?.properties?.some((property) => property.key?.name === 'option' && property.value.value === true)) return;
    result.push({ name: node.key.name || node.key.value, default: module.text.slice(value.start, value.end), line: node.loc.start.line });
  });
  return result;
}

function fixtureKeys(object, prefix = '') {
  return Object.entries(object).filter(([key]) => !key.startsWith('_')).flatMap(([key, value]) => {
    const name = prefix + key;
    if (value && typeof value === 'object' && !Array.isArray(value)) return fixtureKeys(value, name + '.');
    const sample = JSON.stringify(value).replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, '<replace-with-approved-test-id>');
    return [{ name, sample }];
  });
}

function commandCategory(name, expansion) {
  if (name.startsWith('profile:') || /bench-profile|m9/.test(name)) return 'Experimental; outside supported first-run path';
  if (name === 'test:report') return 'Local report server/browser';
  if (name.startsWith('docs:') || name.startsWith('check:') || name === 'release:check:no-device') return 'No-device build/check; local output';
  if (name === 'evidence:bundle') return 'Copies evidence; attempts device fingerprint';
  if (name === 'runs') return 'Local run management; subcommands can delete';
  if (name.startsWith('pcf:')) return 'Writes adapter scaffold/registration';
  if (name.startsWith('seed:')) return 'Live Dataverse writes; explicit approval/data required';
  if (name.startsWith('demo:')) return 'Advanced/legacy demo; inspect effects and dependencies';
  if (/playwright test|npm run preflight|npm run release:check|run-upsync|debug-booking/.test(expansion)) return 'Connected device/app; scenario may mutate data/network';
  return 'Review owning tool contract before execution';
}

function appendSection(id, title, content) {
  return '<section id="' + id + '" data-topic data-kind="Generated reference"><h2 tabindex="-1" data-outline>'
    + text(title) + '</h2>' + content + '</section>\n';
}

function apiCatalog(records, chapters, coverage) {
  const references = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const ownersByName = new Map(coverage.exports.map((record) => [record.name, record.topics]));
  return '<div class="api-list">' + records.map((record) => {
    const ownerLinks = ownersByName.get(record.name).map((id) => link(id, references.get(id).title)).join(' / ');
    const base = record.signature.match(/ extends (\w+)$/)?.[1];
    return '<details class="api-entry" id="api-' + text(record.name) + '" data-topic data-kind="API" data-search-title="' + text(record.name)
      + '"><summary><code>' + text(record.name) + '</code><span class="api-kind">' + text(record.kind) + '</span></summary>'
      + '<p>' + text(record.entryPoints.join(' / ')) + ' &middot; ' + sourceLink(record.source, record.line) + '</p>'
      + '<pre class="api-signature"><code>' + text(record.signature) + '</code></pre>'
      + (record.description ? '<p class="jsdoc">' + descriptionText(record.description) + '</p>' : '')
      + (ownerLinks ? '<p><strong>Contracts:</strong> ' + ownerLinks + '</p>' : '<p>See source and the relevant subsystem contract for semantics; no undeclared type guarantee is inferred.</p>')
      + (base ? '<p>Inherited members: ' + (records.some((item) => item.name === base) ? link('api-' + base, base) : code(base) + ' (source base class)')
        + '. Members below are declared on this class.</p>' : '')
      + (record.fields.length ? '<p>Declared fields: ' + record.fields.map((field) => code((field.static ? 'static ' : '') + field.name)).join(', ') + '.</p>' : '')
      + (record.members.length ? table(['Declared member', 'Source'], record.members.map((member) => [
        '<div id="api-' + text(record.name) + '-member-' + slug((member.static ? 'static-' : '') + member.kind + '-' + member.name)
          + '" tabindex="-1" data-topic data-kind="API member" data-search-title="'
          + text(record.name + '.' + member.name) + '">' + code(member.signature)
          + (member.internalConvention ? '<p>Internal by underscore convention; not a stable extension hook.</p>' : '')
          + (member.description ? '<p class="jsdoc">' + descriptionText(member.description) + '</p>' : '') + '</div>',
        sourceLink(record.source, member.line),
      ])) : '') + '</details>';
  }).join('\n') + '</div>';
}

export function validateHtml(html) {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  const seen = new Set();
  const errors = [];
  for (const id of ids) {
    if (seen.has(id)) errors.push('Duplicate HTML ID: ' + id);
    seen.add(id);
  }
  for (const match of html.matchAll(/\bhref="#([^"]+)"/g)) if (!seen.has(match[1])) errors.push('Broken manual link: #' + match[1]);
  if (/<(?:script|link|img|iframe)\b[^>]*(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html)) errors.push('External runtime asset');
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
}

export function buildManual(repository = root) {
  const read = (file) => readFileSync(join(repository, ...file.split(/[\\/]/)), 'utf8');
  const topics = readTopicIndex(read('docs\\user-manual-index.md'));
  const chapters = filesUnder(join(repository, 'docs', 'manual'), ['.md'])
    .flatMap((file) => readChapters(readFileSync(file, 'utf8'), relative(repository, file)));
  validateChapters(topics, chapters, repository);
  const byId = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const source = createSourceCatalog(repository);
  const pkg = JSON.parse(read('package.json'));
  const merged = new Map();
  for (const [entry, location] of Object.entries(pkg.exports)) {
    for (const record of source.records(location, entry === '.' ? pkg.name : pkg.name + entry.slice(1))) {
      const key = record.name;
      const existing = merged.get(key);
      if (existing && (existing.source !== record.source || existing.line !== record.line)) throw new Error('Ambiguous API name: ' + key);
      if (existing) existing.entryPoints.push(record.entryPoint);
      else {
        const { entryPoint, ...rest } = record;
        merged.set(key, { ...rest, entryPoints: [entryPoint] });
      }
    }
  }
  const exports = [...merged.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const coverage = createReferenceCoverage({
    topics,
    chapters,
    exports,
    modules: filesUnder(join(repository, 'src', 'lib')).map((file) => ({
      source: source.repoPath(file),
      reExportOnly: !file.endsWith('.py') && source.load(file).ast.body.every((statement) => statement.type === 'ExportAllDeclaration'
        || (statement.type === 'ExportNamedDeclaration' && !statement.declaration)),
    })),
  });
  const modules = ['src', 'tests', 'tools'].flatMap((directory) => filesUnder(join(repository, directory)));
  modules.push(join(repository, 'playwright.config.mjs'));
  const environment = source.environment(modules);
  const configuration = fixtureKeys(JSON.parse(read('config\\fixture.example.json')));
  const options = fixtureOptions(source.load(join(repository, 'tests', 'fixtures.mjs')));
  const scripts = Object.entries(pkg.scripts).map(([name, expansion]) => ({ name, expansion, effects: commandCategory(name, expansion) }));
  const tools = filesUnder(join(repository, 'tools')).map((file) => ({
    source: source.repoPath(file),
    flags: file.endsWith('.mjs') || file.endsWith('.js') ? source.flags(file) : [],
    scripts: scripts.filter((script) => script.expansion.replaceAll('/', '\\').includes(source.repoPath(file))).map((script) => script.name),
  }));
  const additions = {
    'index-capabilities': appendSection('catalog-topic-coverage', 'Topic coverage',
      table(['Part / group', 'Topic', 'Scope'], topics.map((topic) => [text(topic.group), link(topic.id, topic.title), text(topic.scope)])))
      + appendSection('catalog-source-coverage', 'Library source ownership',
        '<p>Every library module and exported declaration must have an owning developer-reference topic. Re-export-only modules use the entry-point contract. Ownership and current signatures are checked automatically; this is not execution or device certification.</p>'
        + table(['Module', 'Kind', 'Owning contracts'], coverage.modules.map((module) => [
          sourceLink(module.source), text(module.reExportOnly ? 'Re-export only' : 'Implementation'),
          module.topics.map((id) => link(id, byId.get(id).title)).join(' / '),
        ]))),
    'index-api': appendSection('catalog-exported-symbols', 'Exported symbols',
      '<p>' + exports.length + ' unique named exports; ' + exports.reduce((count, item) => count + item.members.length, 0)
      + ' declared class methods/accessors. Source declarations are not device certification.</p>' + apiCatalog(exports, chapters, coverage)),
    'index-commands': appendSection('catalog-npm-scripts', 'All npm scripts',
      table(['Script', 'Expansion', 'Effects / status'], scripts.map((script) => [
        '<span id="cmd-' + slug(script.name) + '">' + code('npm run ' + script.name) + '</span>',
        '<pre class="command-expansion"><code>' + text(script.expansion) + '</code></pre>', text(script.effects),
      ]))) + appendSection('catalog-tools', 'Tool source inventory',
      '<p>Includes helper modules as well as CLIs. An unlisted npm mapping does not establish a callable entry point. Flags are observed literals, not a parser schema.</p>'
      + table(['Tool/module', 'npm mapping', 'Observed flag literals'], tools.map((tool) => [
        sourceLink(tool.source), tool.scripts.map((name) => link('cmd-' + slug(name), name)).join(', ') || 'No direct npm mapping; inspect source before invoking',
        tool.flags.map(code).join(' '),
      ]))),
    'index-config': appendSection('catalog-fixture-keys', 'Public fixture-template keys',
      table(['Key', 'Example only'], configuration.map((item) => [code(item.name), code(item.sample)])))
      + appendSection('catalog-fixture-options', 'Declared fixture options',
        table(['Option', 'Default expression', 'Source'], options.map((item) => [code(item.name), code(item.default), sourceLink('tests\\fixtures.mjs', item.line)])))
      + appendSection('catalog-environment', 'Observed environment consumers',
        '<p>Static names, dynamic-key call sites, and literal defaults from source only. No live environment values are read. Uses through an <code>env</code> parameter may be injected configuration or child-process writes. Comments, dynamic data flow, and configuration meaning require the owning contract.</p>'
        + table(['Variable/key', 'Consumer', 'Adjacent fallback / note'], environment.map((item) => [code(item.name), sourceLink(item.source, item.line), code(item.fallback)]))),
    'index-controls': appendSection('catalog-handler-exports', 'Exported handler declarations',
      table(['Handler', 'Source', 'Declared members'], exports.filter((record) => record.kind === 'class' && record.source.includes('\\handlers\\')).map((record) => [
        link('api-' + record.name, record.name), sourceLink(record.source, record.line), text(record.members.map((member) => member.name).join(', ')),
      ]))),
  };
  const groups = new Map();
  for (const topic of topics) {
    const key = topic.part + ':' + topic.group;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(topic);
  }
  const navigation = '<div class="nav-shortcuts" aria-label="Handbook parts">'
    + link('overview', 'Guide') + link('ref-architecture', 'Reference') + link('index-api', 'Indexes') + '</div>'
    + [['guide', 'Guide'], ['reference', 'Reference'], ['indexes', 'Indexes']].map(([part, label]) => {
      const contents = [...groups.values()].filter((group) => group[0].part === part).map((group) => {
        const heading = group[0].group;
        const list = '<ul class="chapter-list">' + group.map((topic) => '<li><a href="#' + topic.id + '" data-chapter-link="' + topic.id
          + '">' + text(topic.title) + '</a></li>').join('') + '</ul>';
        return part === 'reference' ? '<details class="nav-group"><summary>' + text(heading) + '</summary>' + list + '</details>'
          : part === 'indexes' ? list : '<p class="nav-eyebrow">' + text(heading) + '</p>' + list;
      }).join('\n');
      return '<details class="nav-part" data-nav-part="' + part + '"' + (part === 'guide' ? ' open' : '')
        + '><summary>' + label + '</summary><div class="nav-part-content">' + contents + '</div></details>';
    }).join('\n');
  const pages = topics.map((topic) => {
    const chapter = byId.get(topic.id);
    const used = new Map();
    const body = sections(chapter.body).map((section) => {
      const glossaryId = section.title === 'Dynamics 365 Field Service Mobile' ? 'fsm'
        : section.title === 'fsm' ? 'fsm-2' : slug(section.title);
      const base = topic.id === 'glossary' && section.title !== 'Overview' ? 'term-' + glossaryId : topic.id + '-' + slug(section.title);
      const occurrence = (used.get(base) || 0) + 1;
      used.set(base, occurrence);
      const id = base + (occurrence > 1 ? '-' + occurrence : '');
      return '<section id="' + id + '" data-topic data-kind="' + (topic.id === 'glossary' ? 'Glossary' : text(section.title))
        + '"' + (topic.id === 'glossary' && section.title !== 'Overview' ? ' data-term-definition' : '')
        + '><h2 tabindex="-1" data-outline>' + text(section.title) + '</h2>\n'
        + renderMarkdown(section.lines.join('\n'), id) + '</section>\n';
    }).join('');
    return '<section class="chapter" id="' + topic.id + '" data-chapter data-title="' + text(topic.title) + '" data-part="' + topic.part + '">'
      + '<div class="breadcrumb">' + link('overview', 'Handbook') + ' <span aria-hidden="true">/</span> ' + text(topic.group) + '</div>'
      + '<p class="eyebrow">' + text(topic.part === 'reference' ? 'Developer reference' : topic.part === 'guide' ? 'User guide' : 'Shared reference') + '</p>'
      + '<h1 tabindex="-1">' + text(topic.title) + '</h1><p class="lede">' + text(topic.scope) + '</p>'
      + '<div class="metadata"><span class="badge blue">Beta</span><span>' + text(pkg.version) + '</span></div>'
      + body + (additions[topic.id] || '') + '<p class="source-note"><strong>Sources:</strong> '
      + chapter.sources.map((file) => sourceLink(file)).join(', ') + '. '
      + '<a href="manual/' + encodeURIComponent(chapter.filename.split(/[\\/]/).at(-1)) + '">Canonical Markdown</a>'
      + '</p></section>\n';
  }).join('\n');
  let html = read('tools\\manual-template.html').replaceAll('{{VERSION}}', text(pkg.version));
  const replace = (pattern, replacement) => {
    const matches = [...html.matchAll(new RegExp(pattern.source, 'g'))];
    if (matches.length !== 1) throw new Error('Manual template boundary changed: ' + pattern);
    html = html.replace(pattern, () => replacement);
  };
  replace(/      <nav id="chapter-navigation">[\s\S]*?      <\/nav>/,
    '      <nav id="chapter-navigation" aria-label="Handbook contents">' + navigation + '</nav>');
  replace(/      <p class="print-only">[\s\S]*?(?=      <nav class="pager")/,
    '<p class="print-only">Dynamics 365 Field Service Mobile Playwright Testkit / ' + text(pkg.version) + '</p>\n' + pages);
  const scriptStart = html.lastIndexOf('  <script>');
  const scriptEnd = html.indexOf('</script>', scriptStart);
  if (scriptStart < 0 || scriptEnd < 0) throw new Error('Missing handbook runtime boundary');
  html = html.slice(0, scriptStart) + '  <script>\n' + read('tools\\manual-client.mjs') + '\n  </script>' + html.slice(scriptEnd + 9);
  html = html.replaceAll('prototype chapters', 'chapters')
    .replace('</style>', `
    .nav-part { margin: 12px 0; border: 0; border-bottom: 1px solid var(--cp-border); background: var(--cp-bg-elevated); border-radius: 0; }
    .nav-part > summary { position: sticky; top: 36px; z-index: 1; padding: 12px 4px; font-size: .95rem; font-weight: 700; background: var(--cp-bg-elevated); }
    .nav-part-content { padding: 0 0 12px 8px; }
    .nav-group { margin: 8px 0; border: 0; background: var(--cp-bg-elevated); }
    .nav-shortcuts { display: flex; gap: 12px; position: sticky; top: 0; z-index: 1; padding: 8px 4px; background: var(--cp-bg-elevated); border-bottom: 1px solid var(--cp-border); font-size: .8rem; }
    .nav-group > summary { padding: 8px 4px; font-size: .82rem; color: var(--cp-text-muted); }
    .nav-group .chapter-list { margin-top: 4px; }
    .api-entry { margin: 8px 0; padding: 12px; border: 1px solid var(--cp-border); border-radius: .625rem; }
    .api-entry > summary { padding: 4px; overflow-wrap: anywhere; }
    .api-kind { margin-left: 12px; font-size: .8rem; color: var(--cp-text-muted); }
    .api-signature { background: var(--cp-surface-soft); padding: 12px; white-space: pre-wrap; }
    [data-kind="API member"], .api-entry { scroll-margin-top: 112px; }
    .jsdoc { white-space: pre-wrap; }
    .command-expansion { white-space: pre-wrap; min-width: 20rem; max-width: 38rem; }
    main { min-width: 0; overflow-wrap: anywhere; }
    .table-scroll { max-width: 100%; }
    .troubleshoot code { overflow-wrap: anywhere; }
    .outline ol { max-height: 65vh; overflow-y: auto; }
    @media print { .api-entry { break-inside: auto; } }
  </style>`);
  validateHtml(html);
  const catalog = { schemaVersion: 1, package: pkg.name, version: pkg.version, status: 'Beta',
    topics: topics.map((topic) => ({ ...topic, markdown: byId.get(topic.id).filename.replaceAll('\\', '/'), sources: byId.get(topic.id).sources })),
    exports, scripts, tools, configuration, fixtureOptions: options, environment, coverage };
  return { html, catalog: JSON.stringify(catalog, null, 2) + '\n', counts: {
    topics: topics.length, exports: exports.length, methods: exports.reduce((sum, record) => sum + record.members.length, 0),
    scripts: scripts.length, environment: new Set(environment.map((item) => item.name)).size,
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--check')) throw new Error('Usage: node tools\\build-user-manual.mjs [--check]');
  const result = buildManual();
  for (const [file, content] of [['user-manual.html', result.html], ['manual-catalog.json', result.catalog]]) {
    const destination = join(root, 'docs', file);
    if (args.includes('--check')) {
      if (!existsSync(destination) || readFileSync(destination, 'utf8').replaceAll('\r\n', '\n') !== content.replaceAll('\r\n', '\n')) {
        throw new Error('Generated manual is stale: docs\\' + file + '. Run npm run docs:build.');
      }
    } else writeFileSync(destination, content, 'utf8');
  }
  console.log((args.includes('--check') ? 'Verified' : 'Built') + ' user manual: ' + JSON.stringify(result.counts));
}
