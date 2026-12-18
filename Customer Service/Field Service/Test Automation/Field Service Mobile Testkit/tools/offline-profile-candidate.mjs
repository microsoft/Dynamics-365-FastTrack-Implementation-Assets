import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  cloneOnlyMutation,
  inspectionLateMaterializeMutation,
  prepareOfflineProfileCandidate,
} from '../src/lib/index.mjs';

function parseArgs(argv) {
  const args = {
    orgUrl: '',
    tenantId: '',
    auth: 'msal',
    sourceProfileName: '',
    candidateProfileName: '',
    candidateProfileId: '',
    approvalEvidence: '',
    mutation: 'inspection-latematerialize',
    out: '',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--org-url') args.orgUrl = argv[++index];
    else if (value === '--tenant-id') args.tenantId = argv[++index];
    else if (value === '--auth') args.auth = argv[++index];
    else if (value === '--source-profile-name') args.sourceProfileName = argv[++index];
    else if (value === '--candidate-profile-name') args.candidateProfileName = argv[++index];
    else if (value === '--candidate-profile-id') args.candidateProfileId = argv[++index];
    else if (value === '--approval-evidence') args.approvalEvidence = argv[++index];
    else if (value === '--mutation') args.mutation = argv[++index];
    else if (value === '--out') args.out = argv[++index];
    else if (value === '--help' || value === '-h') {
      printHelp();
      process.exit(0);
    } else throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

function printHelp() {
  console.log(`Usage:
  npm run profile:candidate -- --org-url https://org.crm.dynamics.com \\
    --tenant-id <tenant-guid> --auth msal \\
    --source-profile-name "Field Service Mobile - Offline Profile" \\
    --candidate-profile-name "M9 Candidate - Inspection latematerialize" \\
    --mutation inspection-latematerialize \\
    --approval-evidence "Approved by <reviewer/reference>" \\
    --out artifacts/offline-profile-advisor/m9-candidate.json

Clones the source through Dataverse CloneMobileOfflineProfile and verifies every
profile item before returning success. Use --mutation clone-only for a matched
control duplicate, or inspection-latematerialize for the one-change candidate.
Dataverse assigns the clone's actual name;
--candidate-profile-name is retained as a local label. For an idempotent rerun,
pass the candidate ID from the output manifest with --candidate-profile-id.
The source profile is never modified.
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mutation = args.mutation === 'clone-only'
    ? cloneOnlyMutation()
    : args.mutation === 'inspection-latematerialize'
      ? inspectionLateMaterializeMutation()
      : null;
  if (!mutation) {
    throw new Error(`Unsupported mutation: ${args.mutation}`);
  }
  const result = await prepareOfflineProfileCandidate({
    orgUrl: args.orgUrl,
    tenantId: args.tenantId,
    auth: args.auth,
  }, {
    sourceProfileName: args.sourceProfileName,
    candidateProfileName: args.candidateProfileName,
    candidateProfileId: args.candidateProfileId,
    approvalEvidence: args.approvalEvidence,
    mutation,
  });
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (args.out) {
    const path = resolve(args.out);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, json, 'utf8');
    console.log(`Offline profile candidate manifest: ${path}`);
  } else {
    process.stdout.write(json);
  }
}

main().catch((error) => {
  console.error(`offline-profile-candidate failed: ${error.stack || error.message}`);
  process.exitCode = 1;
});
