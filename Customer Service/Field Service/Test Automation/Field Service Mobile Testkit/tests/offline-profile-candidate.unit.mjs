import assert from 'node:assert/strict';
import {
  addFetchRootAttribute,
  cloneOnlyMutation,
  inspectionLateMaterializeMutation,
  prepareOfflineProfileCandidate,
  verifyCandidateItems,
} from '../src/lib/index.mjs';

const sourceFetch = '<fetch version="1.0"><entity name="msdyn_inspection"/></fetch>';
assert.equal(
  addFetchRootAttribute(sourceFetch, 'latematerialize', 'true'),
  '<fetch version="1.0" latematerialize="true"><entity name="msdyn_inspection"/></fetch>',
);
assert.equal(
  addFetchRootAttribute('<fetch latematerialize="true"><entity name="x"/></fetch>', 'latematerialize', 'true'),
  '<fetch latematerialize="true"><entity name="x"/></fetch>',
);
assert.throws(
  () => addFetchRootAttribute('<fetch latematerialize="false"/>', 'latematerialize', 'true'),
  /conflicting/,
);

const mutation = inspectionLateMaterializeMutation();
const sourceItems = [{
  mobileofflineprofileitemid: '22222222-2222-2222-2222-222222222222',
  name: 'Inspection',
  selectedentitytypecode: 'msdyn_inspection',
  recorddistributioncriteria: 3,
  profileitementityfilter: sourceFetch,
  isvisibleingrid: true,
}, {
  mobileofflineprofileitemid: '33333333-3333-3333-3333-333333333333',
  name: 'Accounts',
  selectedentitytypecode: 'account',
  recorddistributioncriteria: 1,
  profileitementityfilter: null,
  isvisibleingrid: true,
}];
const candidateItems = sourceItems.map((item, index) => ({
  ...item,
  mobileofflineprofileitemid: `${index + 4}4444444-4444-4444-4444-444444444444`,
  profileitementityfilter: item.selectedentitytypecode === mutation.entity
    ? mutation.apply(item.profileitementityfilter)
    : item.profileitementityfilter,
}));
assert.deepEqual(verifyCandidateItems(sourceItems, candidateItems, mutation), {
  sourceItemCount: 2,
  itemCount: 2,
  changedEntities: ['msdyn_inspection'],
  platformOmittedManagedEntities: [],
  platformNormalizations: [],
});

assert.deepEqual(
  verifyCandidateItems(sourceItems, sourceItems, cloneOnlyMutation()).changedEntities,
  [],
);

{
  const sourceId = '11111111-1111-1111-1111-111111111111';
  const candidateId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  let candidateName = 'Copied profile';
  let cloneCreated = false;
  let candidateRows = sourceItems.map((item, index) => ({
    ...item,
    mobileofflineprofileitemid: `${index + 4}4444444-4444-4444-4444-444444444444`,
  }));
  const calls = [];
  const request = async (_opts, path, requestOptions = {}) => {
    calls.push({ path, requestOptions });
    if (path.startsWith('/mobileofflineprofiles?')) {
      if (path.includes('$select=mobileofflineprofileid,name&$top=5000')) {
        return {
          value: [
            { mobileofflineprofileid: sourceId, name: 'Managed source' },
            ...(cloneCreated ? [{ mobileofflineprofileid: candidateId, name: candidateName }] : []),
          ],
        };
      }
      const requestedCandidate = path.includes('M9 Candidate');
      if (requestedCandidate && candidateName !== 'M9 Candidate') return { value: [] };
      return {
        value: requestedCandidate
          ? [{
            mobileofflineprofileid: candidateId,
            name: candidateName,
            ismanaged: false,
          }]
          : [{
            mobileofflineprofileid: sourceId,
            name: 'Managed source',
            description: null,
            ismanaged: true,
          }],
      };
    }
    if (path.includes('CloneMobileOfflineProfile')) {
      cloneCreated = true;
      return {};
    }
    if (path.startsWith(`/mobileofflineprofiles(${candidateId})?`)) {
      return {
        mobileofflineprofileid: candidateId,
        name: candidateName,
        ismanaged: false,
      };
    }
    if (path.startsWith('/mobileofflineprofileitems?')) {
      return { value: path.includes(sourceId) ? sourceItems : candidateRows };
    }
    if (path.startsWith('/mobileofflineprofileitems(')) {
      const id = path.match(/\(([^)]+)\)/)?.[1];
      candidateRows = candidateRows.filter((item) => item.mobileofflineprofileitemid !== id);
      return null;
    }
    if (path === '/mobileofflineprofileitems') {
      candidateRows.push({
        ...requestOptions.body,
        mobileofflineprofileitemid: requestOptions.body.mobileofflineprofileitemid,
      });
      return null;
    }
    throw new Error(`Unexpected request: ${path}`);
  };

  const result = await prepareOfflineProfileCandidate({ orgUrl: 'https://org.crm.dynamics.com' }, {
    sourceProfileName: 'Managed source',
    candidateProfileName: 'M9 Candidate',
    approvalEvidence: 'User approved candidate workflow',
    request,
    cloneWaitStablePolls: 1,
  });
  assert.equal(result.status, 'created-verified');
  assert.equal(result.sourceProfile.isManaged, true);
  assert.equal(result.candidateProfile.isManaged, false);
  assert.equal(result.candidateProfile.label, 'M9 Candidate');
  assert.deepEqual(result.verification.changedEntities, ['msdyn_inspection']);
  assert.equal(calls.some((call) => call.path.includes('CloneMobileOfflineProfile')), true);
  assert.equal(calls.some((call) => call.path === `/mobileofflineprofiles(${sourceId})`), false);

  const reused = await prepareOfflineProfileCandidate({ orgUrl: 'https://org.crm.dynamics.com' }, {
    sourceProfileName: 'Managed source',
    candidateProfileName: 'M9 Candidate',
    candidateProfileId: candidateId,
    approvalEvidence: 'User approved candidate workflow',
    request,
    cloneWaitStablePolls: 1,
  });
  assert.equal(reused.status, 'reused-verified');
}

await assert.rejects(
  prepareOfflineProfileCandidate({ orgUrl: 'https://org.crm.dynamics.com' }, {
    sourceProfileName: 'Source',
    candidateProfileName: 'Candidate',
  }),
  /explicit approval evidence/,
);

console.log('offline profile candidate unit checks passed');
