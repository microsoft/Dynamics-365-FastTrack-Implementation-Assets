import {
  arrangeInspectionDispatch,
  readFixtureConfig,
} from '../src/lib/index.mjs';

const { fixture, path } = readFixtureConfig();
const orgUrl = fixture.org?.url;
const tenantId = fixture.org?.tenantId;
const resourceId = fixture.resource?.id;

if (!orgUrl || !tenantId || !resourceId) {
  throw new Error(`Fixture ${path} must define org.url, org.tenantId, and resource.id.`);
}

const result = await arrangeInspectionDispatch({ orgUrl, tenantId, resourceId });
console.log(JSON.stringify({ orgUrl, ...result }, null, 2));
