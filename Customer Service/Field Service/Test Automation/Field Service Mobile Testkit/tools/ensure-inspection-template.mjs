import {
  ensureBasicMobileInspectionTemplate,
  readFixtureConfig,
} from '../src/lib/index.mjs';

const { fixture, path } = readFixtureConfig();
const orgUrl = fixture.org?.url;
const tenantId = fixture.org?.tenantId;

if (!orgUrl || !tenantId) {
  throw new Error(`Fixture ${path} must define org.url and org.tenantId.`);
}

const result = await ensureBasicMobileInspectionTemplate({ orgUrl, tenantId });
console.log(JSON.stringify({ orgUrl, ...result }, null, 2));
