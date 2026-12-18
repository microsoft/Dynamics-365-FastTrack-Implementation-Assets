import { readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { parse } from 'acorn';

export function readTopicIndex(text) {
  const topics = [];
  let part = '';
  let group = '';
  for (const line of text.split(/\r?\n/)) {
    if (line === '## Source coverage and ownership') break;
    if (line.startsWith('## Part ')) {
      part = line.includes('Part I:') ? 'guide' : line.includes('Part II:') ? 'reference' : 'indexes';
      group = part === 'indexes' ? 'Indexes and glossary' : '';
    }
    if (line.startsWith('### ')) group = line.slice(4);
    const row = line.match(/^\| `([a-z][a-z0-9-]+)` \| (.+?) \| (.+) \|$/);
    if (part && row) topics.push({ id: row[1], title: row[2].replace(/`/g, ''), scope: row[3], part, group });
  }
  const ids = new Set(topics.map((topic) => topic.id));
  if (!topics.length || ids.size !== topics.length) throw new Error('Manual index is empty or has duplicate topic IDs');
  return topics;
}

export function readChapters(text, filename = 'Markdown') {
  const chapters = [];
  let chapter;
  let fence = '';
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !line.slice(marker[1].length).trim()) fence = '';
    }
    const heading = !fence && line.match(/^## ([a-z][a-z0-9-]+) \| (.+)$/);
    if (heading) {
      chapter = { id: heading[1], title: heading[2], lines: [], filename };
      chapters.push(chapter);
    } else if (chapter && !/^<a id="[^"]+"><\/a>$/.test(line)) chapter.lines.push(line);
  }
  if (fence) throw new Error(`Unclosed code fence in ${filename}`);
  return chapters.map((item) => {
    const body = item.lines.join('\n').trim();
    const sourceLine = body.match(/^Source modules: (.+)$/m);
    const sources = [...(sourceLine?.[1] || '').matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    return { id: item.id, title: item.title.replace(/`/g, ''), sources, body: body.replace(/^Source modules: .+\n?/m, '').trim(), filename };
  });
}

export function filesUnder(directory, extensions = ['.mjs', '.cjs', '.js', '.py']) {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .flatMap((entry) => {
      const file = join(directory, entry.name);
      return entry.isDirectory() ? filesUnder(file, extensions) : extensions.includes(extname(file)) ? [file] : [];
    });
}

export function createReferenceCoverage({ topics, chapters, modules, exports: publicExports }) {
  const references = chapters.filter((chapter) => topics.some((topic) => topic.id === chapter.id && topic.part === 'reference'));
  const owners = (source) => references.filter((chapter) => chapter.sources.some((path) =>
    source === path || source.startsWith(path.replace(/[\\/]$/, '') + '\\'))).map((chapter) => chapter.id);
  const coverage = {
    modules: modules.map((module) => ({
      ...module,
      topics: module.reExportOnly ? ['ref-exports'] : owners(module.source),
    })),
    exports: publicExports.map(({ name, source }) => ({ name, source, topics: owners(source) })),
  };
  const missing = [
    ...coverage.modules.filter((module) => !module.topics.length).map((module) => 'module ' + module.source),
    ...coverage.exports.filter((record) => !record.topics.length).map((record) => 'export ' + record.name + ' (' + record.source + ')'),
  ];
  if (coverage.modules.some((module) => module.reExportOnly) && !references.some((chapter) => chapter.id === 'ref-exports')) {
    missing.push('reference topic ref-exports for re-export-only modules');
  }
  if (missing.length) throw new Error('Missing handbook reference ownership:\n' + missing.join('\n'));
  return coverage;
}

export function walkAst(node, visit, parent = null) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (['start', 'end', 'loc'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach((item) => walkAst(item, visit, node));
    else if (value && typeof value === 'object') walkAst(value, visit, node);
  }
}

export function createSourceCatalog(root) {
  const cache = new Map();
  const repoPath = (file) => relative(root, file).split(sep).join('\\');
  function load(file) {
    const absolute = resolve(file);
    if (cache.has(absolute)) return cache.get(absolute);
    const text = readFileSync(absolute, 'utf8');
    const comments = [];
    const ast = parse(text, { ecmaVersion: 'latest', sourceType: 'module', locations: true, onComment: comments });
    const module = { file: absolute, text, ast, comments, bindings: new Map(), exports: new Map(), stars: [] };
    cache.set(absolute, module);
    function declaration(node) {
      if (node?.id?.name) module.bindings.set(node.id.name, { node });
      if (node?.type === 'VariableDeclaration') {
        node.declarations.forEach((item) => {
          if (item.id.type === 'Identifier') module.bindings.set(item.id.name, { node: item.init || item });
        });
      }
    }
    for (const statement of ast.body) {
      if (statement.type === 'ImportDeclaration') {
        for (const specifier of statement.specifiers) {
          module.bindings.set(specifier.local.name, {
            from: statement.source.value,
            imported: specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.imported?.name,
          });
        }
      } else if (statement.type === 'ExportAllDeclaration') {
        module.stars.push(statement.source.value);
      } else if (statement.type === 'ExportNamedDeclaration') {
        declaration(statement.declaration);
        const node = statement.declaration;
        if (node?.id?.name) module.exports.set(node.id.name, { local: node.id.name });
        if (node?.type === 'VariableDeclaration') {
          node.declarations.forEach((item) => {
            if (item.id.type === 'Identifier') module.exports.set(item.id.name, { local: item.id.name });
          });
        }
        for (const specifier of statement.specifiers) {
          module.exports.set(specifier.exported.name || specifier.exported.value, statement.source
            ? { from: statement.source.value, imported: specifier.local.name || specifier.local.value }
            : { local: specifier.local.name });
        }
      } else if (statement.type === 'ExportDefaultDeclaration') {
        declaration(statement.declaration);
        module.exports.set('default', statement.declaration.type === 'Identifier'
          ? { local: statement.declaration.name } : { node: statement.declaration });
      } else declaration(statement);
    }
    return module;
  }
  function local(module, name, seen = new Set()) {
    const key = module.file + ':' + name;
    if (seen.has(key)) throw new Error(`Circular documentation binding: ${key}`);
    const next = new Set([...seen, key]);
    const binding = module.bindings.get(name);
    if (!binding) throw new Error(`Unresolved documentation binding ${name} in ${repoPath(module.file)}`);
    if (binding.from) return exported(load(resolve(dirname(module.file), binding.from)), binding.imported, next);
    if (binding.node?.type === 'Identifier' && module.bindings.has(binding.node.name)) return local(module, binding.node.name, next);
    return { module, node: binding.node };
  }
  function exported(module, name, seen = new Set()) {
    const binding = module.exports.get(name);
    if (binding?.from) return exported(load(resolve(dirname(module.file), binding.from)), binding.imported, seen);
    if (binding?.local) return local(module, binding.local, seen);
    if (binding?.node) return { module, node: binding.node };
    for (const source of module.stars) {
      const other = load(resolve(dirname(module.file), source));
      if (exportNames(other).has(name)) return exported(other, name, seen);
    }
    throw new Error(`Unresolved exported symbol ${name} in ${repoPath(module.file)}`);
  }
  function exportNames(module, seen = new Set()) {
    if (seen.has(module.file)) return new Set();
    const next = new Set([...seen, module.file]);
    const names = new Set(module.exports.keys());
    for (const source of module.stars) {
      for (const name of exportNames(load(resolve(dirname(module.file), source)), next)) if (name !== 'default') names.add(name);
    }
    return names;
  }
  function comment(module, node) {
    const before = module.text.slice(0, node.start);
    const match = module.comments.filter((item) => item.type === 'Block' && item.value.startsWith('*') && item.end <= node.start)
      .findLast((item) => isDeclarationPrefix(before.slice(item.end)));
    if (!match) return '';
    return match.value.replace(/^\*/gm, '').split('\n').map((line) => line.replace(/^\s*\* ?/, '').trim()).join('\n').trim();
  }
  function isDeclarationPrefix(text) {
    const token = /\s+|(?:export|default|const|let|var)\b|[A-Za-z_$][\w$]*\s*=/y;
    let offset = 0;
    while (offset < text.length) {
      token.lastIndex = offset;
      const match = token.exec(text);
      if (!match) return false;
      offset = token.lastIndex;
    }
    return true;
  }
  const params = (module, node) => (node.params || []).map((param) => module.text.slice(param.start, param.end)).join(', ');
  function memberRecords(module, node) {
    if (node.type !== 'ClassDeclaration' && node.type !== 'ClassExpression') return [];
    return node.body.body.filter((item) => item.type === 'MethodDefinition' && item.key.type !== 'PrivateIdentifier')
      .map((item) => {
        const name = item.computed ? '[' + module.text.slice(item.key.start, item.key.end) + ']' : String(item.key.name ?? item.key.value);
        return {
          name,
          signature: (item.static ? 'static ' : '') + (item.kind === 'get' || item.kind === 'set' ? item.kind + ' ' : '')
            + (item.value.async ? 'async ' : '') + name + '(' + params(module, item.value) + ')',
          description: comment(module, item),
          line: item.loc.start.line,
          kind: item.kind,
          static: item.static,
          internalConvention: name.startsWith('_'),
        };
      });
  }
  function records(entry, entryPoint) {
    const module = load(resolve(root, ...entry.split(/[\\/]/)));
    return [...exportNames(module)].filter((name) => name !== 'default').sort().map((name) => {
      const found = exported(module, name);
      const { node, module: origin } = found;
      const isClass = node.type === 'ClassDeclaration' || node.type === 'ClassExpression';
      const isFunction = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type);
      let signature = name;
      if (isClass) signature = 'class ' + name + (node.superClass ? ' extends ' + origin.text.slice(node.superClass.start, node.superClass.end) : '');
      else if (isFunction) signature = (node.async ? 'async ' : '') + name + '(' + params(origin, node) + ')';
      const members = memberRecords(origin, node);
      const fields = isClass ? node.body.body.filter((item) => item.type === 'PropertyDefinition' && item.key.type !== 'PrivateIdentifier')
        .map((item) => ({ name: origin.text.slice(item.key.start, item.key.end), static: item.static })) : [];
      return { name, entryPoint, kind: isClass ? 'class' : isFunction ? 'function' : 'value',
        signature, source: repoPath(origin.file), line: node.loc.start.line,
        description: comment(origin, node), members, fields };
    });
  }
  function environment(files) {
    const results = [];
    for (const file of files.filter((item) => !/\.unit\.(?:[cm]?js|py)$/.test(item))) {
      if (extname(file) === '.py') {
        const text = readFileSync(file, 'utf8');
        for (const match of text.matchAll(/(?:os\.environ\.get|os\.getenv)\(\s*['"]([A-Z][A-Z0-9_]+)['"]|os\.environ\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]/g)) {
          results.push({ name: match[1] || match[2], source: repoPath(file), line: text.slice(0, match.index).split('\n').length, fallback: 'See Python consumer' });
        }
        continue;
      }
      const module = load(file);
      const aliases = new Set(['env']);
      const isEnvironment = (node) => node?.type === 'MemberExpression' && node.object.name === 'process' && node.property.name === 'env';
      walkAst(module.ast, (node) => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && isEnvironment(node.init)) aliases.add(node.id.name);
        if (node.type === 'AssignmentPattern' && node.left.type === 'Identifier' && isEnvironment(node.right)) aliases.add(node.left.name);
      });
      walkAst(module.ast, (node, parent) => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' && isEnvironment(node.init)) {
          for (const property of node.id.properties) {
            const name = property.key?.name || property.key?.value;
            if (name) results.push({ name, source: repoPath(file), line: node.loc.start.line, fallback: 'Destructured consumer; see source' });
          }
        }
        if (node.type !== 'MemberExpression') return;
        const env = node.object;
        if (!isEnvironment(env) && !(env.type === 'Identifier' && aliases.has(env.name))) return;
        let name = !node.computed ? node.property.name : node.property.type === 'Literal' ? node.property.value : '';
        if (!name && node.property.type === 'Identifier') {
          const binding = module.bindings.get(node.property.name);
          if (binding?.node?.type === 'Literal') name = binding.node.value;
          else if (binding?.from && !binding.from.startsWith('node:') && binding.from.startsWith('.')) {
            const found = exported(load(resolve(dirname(module.file), binding.from)), binding.imported);
            if (found.node?.type === 'Literal') name = found.node.value;
          }
        }
        if (typeof name !== 'string' || !name) name = '[dynamic key: ' + module.text.slice(node.property.start, node.property.end) + ']';
        const fallback = parent?.type === 'LogicalExpression' && parent.left === node
          ? module.text.slice(parent.right.start, parent.right.end) : 'Consumer-specific; no adjacent fallback';
        results.push({ name, source: repoPath(file), line: node.loc.start.line,
          fallback: fallback.length > 180 ? 'Expression; see consumer line' : fallback });
      });
    }
    return results.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.source.localeCompare(b.source, 'en') || a.line - b.line);
  }
  function flags(file) {
    const module = load(file);
    const values = new Set();
    walkAst(module.ast, (node) => {
      if (node.type === 'Literal' && typeof node.value === 'string' && /^--[a-z][a-z0-9-]*$/.test(node.value)) values.add(node.value);
    });
    return [...values].sort();
  }
  return { records, environment, flags, load, repoPath };
}
