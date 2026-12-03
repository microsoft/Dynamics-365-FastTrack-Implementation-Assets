#!/usr/bin/env node
import { deleteRuns, listRuns, searchRuns, selectRunsForDeletion } from '../src/lib/evidence/run-folder.mjs';

const [command, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((arg) => arg.startsWith('--')));
const positional = rest.filter((arg) => !arg.startsWith('--'));
const valueOf = (name) => {
  const index = rest.indexOf(name);
  return index >= 0 ? rest[index + 1] : null;
};

function print(runs) {
  for (const run of runs) {
    console.log(`${run.id}  ${run.status}${run.failed ? ' (FAILED)' : ''}  incidents=${run.incidents.length}`);
  }
  if (!runs.length) console.log('No runs.');
}

if (command === 'list') {
  print(listRuns());
} else if (command === 'search' && positional[0]) {
  print(searchRuns(positional[0]));
} else if (command === 'delete') {
  const olderThan = valueOf('--older-than');
  const ids = positional.filter((arg) => arg !== olderThan);
  const selected = selectRunsForDeletion({
    ids,
    olderThanDays: olderThan == null ? null : Number(olderThan),
    failedOnly: flags.has('--failed-only'),
  });
  const result = deleteRuns(selected, { apply: flags.has('--yes') });
  console.log(`${result.applied ? 'Deleted' : 'Would delete (dry run; add --yes)'}: ${result.deleted.length} run(s)`);
  for (const id of result.deleted) console.log(`  ${id}`);
} else {
  console.error('Usage: runs list | runs search <term> | runs delete [<id>...] [--older-than <days>] [--failed-only] [--yes]');
  process.exit(1);
}
