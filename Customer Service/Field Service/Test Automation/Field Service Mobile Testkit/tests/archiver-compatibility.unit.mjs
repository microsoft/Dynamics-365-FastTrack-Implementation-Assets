import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';

// Exercise the archiver resolved by WebdriverIO, including nested installations.
const webdriverRequire = createRequire(import.meta.resolve('webdriverio'));
const { ZipArchive } = await import(pathToFileURL(webdriverRequire.resolve('archiver')).href);

async function archiveContents(append) {
  const archive = new ZipArchive();
  archive.on('warning', (error) => archive.destroy(error));
  try {
    const [bytes] = await Promise.all([
      buffer(archive),
      (async () => {
        append(archive);
        await archive.finalize();
      })(),
    ]);
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    const files = Object.values(zip.files).filter((entry) => !entry.dir);
    return Object.fromEntries(await Promise.all(
      files.map(async (entry) => [entry.name, await entry.async('string')]),
    ));
  } finally {
    archive.destroy();
  }
}

const directory = await mkdtemp(join(tmpdir(), 'fsm-archiver-compatibility-'));
try {
  await mkdir(join(directory, 'nested', 'deeper'), { recursive: true });
  const fixtures = [
    { path: ['root.txt'], content: 'root file\n' },
    { path: ['config.json'], content: '{"enabled":true}\n' },
    { path: ['.hidden.txt'], content: 'hidden file\n' },
    { path: ['skip.tmp'], content: 'excluded root file\n' },
    { path: ['nested', 'child.txt'], content: 'nested file\n' },
    { path: ['nested', 'skip.tmp'], content: 'excluded nested file\n' },
    { path: ['nested', 'deeper', 'last.txt'], content: 'deep file\n' },
  ];
  await Promise.all(fixtures.map((file) => writeFile(
    join(directory, ...file.path), file.content, 'utf8',
  )));

  const wholeDirectory = await archiveContents((archive) => archive.directory(directory, 'bundle'));
  assert.deepEqual(wholeDirectory, Object.fromEntries(
    fixtures.map((file) => [`bundle/${file.path.join('/')}`, file.content]),
  ));

  const textFiles = await archiveContents((archive) => archive.glob('**/*.txt', {
    cwd: directory,
    nodir: true,
    ignore: ['nested/deeper/**'],
  }));
  assert.deepEqual(textFiles, {
    'root.txt': 'root file\n',
    'nested/child.txt': 'nested file\n',
  });

  const filtered = await archiveContents((archive) => archive.glob('**/*', {
    cwd: directory,
    dot: true,
    nodir: true,
    ignore: ['**/*.tmp', 'nested/deeper/**'],
  }));
  assert.deepEqual(filtered, {
    '.hidden.txt': 'hidden file\n',
    'config.json': '{"enabled":true}\n',
    'root.txt': 'root file\n',
    'nested/child.txt': 'nested file\n',
  });
} finally {
  await rm(directory, { recursive: true, force: true });
}

console.log('archiver compatibility unit checks passed');
