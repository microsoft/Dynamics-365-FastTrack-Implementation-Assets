#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { scaffoldFieldPcf } from '../src/lib/adapters/scaffold.mjs';

function parseArgs(argv) {
  const args = { force: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--catalog') args.catalogPath = argv[++index];
    else if (value === '--implementation') args.implementation = argv[++index];
    else if (value === '--table') args.table = argv[++index];
    else if (value === '--field') args.field = argv[++index];
    else if (value === '--control') args.control = argv[++index];
    else if (value === '--template') args.template = argv[++index];
    else if (value === '--slug') args.slug = argv[++index];
    else if (value === '--force') args.force = true;
    else if (!value.startsWith('-') && !args.implementation) args.implementation = value;
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!args.implementation && !args.catalogPath) {
    throw new Error(
      'Usage: npm run pcf:adapter:create -- Namespace.Constructor [--table name --field name|--control name] [--template text|rating|dataset]\n' +
      '   or: npm run pcf:adapter:create -- --catalog path.json [--implementation Namespace.Constructor] [--template text|rating|dataset]'
    );
  }
  return args;
}

try {
  const args = parseArgs(process.argv.slice(2));
  const catalog = args.catalogPath
    ? JSON.parse(readFileSync(args.catalogPath, 'utf8'))
    : null;
  const result = scaffoldFieldPcf({ ...args, catalog });
  console.log(`Created adapter scaffold for ${result.identity.implementation}`);
  for (const file of result.files) console.log(`  ${file}`);
  console.log(`Registration: ${result.registration}`);
  if (result.registrationInstruction) {
    console.log(`Add manually: ${result.registrationInstruction}`);
  }
  console.log('Review selectors and add PCF-specific methods before running the generated spec.');
} catch (error) {
  console.error(String(error?.message || error));
  process.exitCode = 1;
}
