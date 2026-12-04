import { readdir } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const scanRoots = ['src', 'tests', 'tools'];

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  }));
  return nested.flat();
}

const files = (await Promise.all(scanRoots.map((path) => filesUnder(join(root, path)))))
  .flat()
  .filter((path) => ['.mjs', '.js'].includes(extname(path)));

for (const path of files) {
  const result = spawnSync(process.execPath, ['--check', path], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    throw new Error(`Syntax check failed: ${relative(root, path)}`);
  }
}

console.log(`JavaScript syntax ok (${files.length} files)`);
