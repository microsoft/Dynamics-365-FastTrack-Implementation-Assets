import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  applyFilterMutationToPackage,
  buildProfileCopyPackage,
} from '../src/lib/discovery/offline-profile-solution-copy.mjs';

const P = '11111111-1111-1111-1111-111111111111';
const I = '22222222-2222-2222-2222-222222222222';
const A = '33333333-3333-3333-3333-333333333333';
const filter = '<fetch><entity name="contact"><all-attributes/></entity></fetch>';
const esc = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const customizations = `<ImportExportXml><Entities><Entity>x</Entity></Entities><MobileOfflineProfiles>
<MobileOfflineProfile MobileOfflineProfileId="{${P}}" Name="Source"><MobileOfflineProfileItems>
<MobileOfflineProfileItem MobileOfflineProfileItemId="{${I}}" Name="c">
<MobileOfflineProfileItemAssociations><MobileOfflineProfileItemAssociation MobileOfflineProfileItemAssociationId="{${A}}" MobileOfflineProfileItemId="{${I}}" /></MobileOfflineProfileItemAssociations>
<MobileOfflineProfileItemId>{${I}}</MobileOfflineProfileItemId><RegardingObjectId>{${P}}</RegardingObjectId>
<ProfileItemEntityFilter>${esc(filter)}</ProfileItemEntityFilter><EntitySchemaName>Contact</EntitySchemaName>
</MobileOfflineProfileItem></MobileOfflineProfileItems>
<MobileOfflineProfileId>{${P}}</MobileOfflineProfileId>
<Name>Source</Name></MobileOfflineProfile></MobileOfflineProfiles></ImportExportXml>`;

const solution = `<ImportExportXml><SolutionManifest><UniqueName>Src</UniqueName><LocalizedNames><LocalizedName description="Src" languagecode="1033" /></LocalizedNames>
<RootComponents><RootComponent type="1" schemaName="account" behavior="1" /></RootComponents>
<MissingDependencies><MissingDependency>x</MissingDependency></MissingDependencies></SolutionManifest></ImportExportXml>`;

const zip = new JSZip();
zip.file('customizations.xml', customizations);
zip.file('solution.xml', solution);
const source = await zip.generateAsync({ type: 'nodebuffer' });

const copy = await buildProfileCopyPackage(source, { copyName: 'Copy & Test', solutionName: 'CopySol' });
const out = await JSZip.loadAsync(copy.buffer);
const c = await out.file('customizations.xml').async('string');
const s = await out.file('solution.xml').async('string');

assert.notEqual(copy.profileId, P);
assert.ok(c.includes(copy.profileId));
for (const old of [P, I, A]) assert.ok(!c.includes(old), `old id ${old} remapped`);
assert.ok(c.includes('<Entities />'));
assert.ok(c.includes('<Name>Copy &amp; Test</Name>'));
assert.ok(c.includes('Name="Copy &amp; Test"'));
assert.ok(!c.includes('Source'));
assert.equal(copy.itemIdMap.size, 2);
assert.ok(s.includes('<UniqueName>CopySol</UniqueName>'));
assert.ok(s.includes('<MissingDependencies />'));
assert.ok(s.includes(`type="161" id="{${copy.profileId}}"`));
assert.ok(!s.includes('schemaName="account"'));

const mutated = await applyFilterMutationToPackage(copy.buffer, {
  id: 'trim', entity: 'contact', apply: (f) => f.replace('<all-attributes/>', '<attribute name="fullname"/>'),
});
assert.equal(mutated.changedItems, 1);
const m = await (await JSZip.loadAsync(mutated.buffer)).file('customizations.xml').async('string');
assert.ok(m.includes('&lt;attribute name="fullname"/&gt;'));
assert.ok(!m.includes('all-attributes'));

await assert.rejects(
  applyFilterMutationToPackage(copy.buffer, { id: 'none', entity: 'account', apply: (f) => f }),
  /changed no items/,
);

console.log('offline-profile-solution-copy unit tests passed');
