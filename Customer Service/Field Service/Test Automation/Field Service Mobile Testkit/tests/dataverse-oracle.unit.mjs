import assert from 'node:assert/strict';
import {
  buildBookingByNamePrefixQuery,
  buildBookingNotesQuery,
  buildDataverseEntityPath,
  escapeOData,
  normalizeOrgUrl,
  normalizeRecordId,
  parseTokenOutput,
} from '../src/lib/dataverse/oracle.mjs';

assert.equal(normalizeOrgUrl('  org.crm.dynamics.com/ '), 'https://org.crm.dynamics.com');
assert.equal(normalizeOrgUrl('https://org.crm.dynamics.com///'), 'https://org.crm.dynamics.com');
assert.throws(() => normalizeOrgUrl('   '), /requires orgUrl/);

assert.equal(normalizeRecordId('{ABCDEF12-3456-7890-ABCD-EF1234567890}'), 'abcdef12-3456-7890-abcd-ef1234567890');
assert.equal(
  buildDataverseEntityPath('bookableresourcebookings', '{ABCDEF12-3456-7890-ABCD-EF1234567890}'),
  'bookableresourcebookings(abcdef12-3456-7890-abcd-ef1234567890)',
);

assert.equal(escapeOData("O'Reilly"), "O''Reilly");
const token = 'x'.repeat(100);
assert.equal(parseTokenOutput(`noise\n${token}\r\n`), token);
assert.throws(() => parseTokenOutput('too short'), /produced no token/);

assert.equal(
  buildBookingByNamePrefixQuery("M3 O'Reilly"),
  "bookableresourcebookings?$select=bookableresourcebookingid,name&$filter=startswith(name,'M3%20O''Reilly')&$orderby=name asc&$top=1",
);

assert.equal(
  buildBookingNotesQuery({
    bookingId: '{ABCDEF12-3456-7890-ABCD-EF1234567890}',
    text: "it's",
    filename: 'note 1.txt',
  }),
  'annotations?$select=annotationid,subject,notetext,filename,filesize,createdon,_objectid_value&' +
    `$filter=${encodeURIComponent("_objectid_value eq abcdef12-3456-7890-abcd-ef1234567890 and contains(notetext,'it''s') and filename eq 'note 1.txt'")}&` +
    '$orderby=createdon desc&$top=10',
);

console.log('dataverse oracle unit checks passed');
