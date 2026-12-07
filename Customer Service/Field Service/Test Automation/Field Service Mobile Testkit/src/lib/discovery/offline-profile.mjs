// offline-profile.mjs — Dataverse helpers for mobile offline profile assignment.
//
// This module is intentionally host-side only: it uses the Dataverse Web API to
// read profiles and PATCH a systemuser's `mobileofflineprofileid` lookup before
// a device sync benchmark. It does not talk to the mobile app directly.

import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trimTrailingSlashes } from '../core/text.mjs';

const API_VERSION = 'v9.2';
const DEFAULT_USER_AGENT = 'field-service-mobile-playwright-testkit-offline-profile-helper/1.0';
const DEFAULT_PUBLIC_CLIENT_ID = '51f81489-12ee-4a9e-aaae-a2591f45987d';
const __dirname = dirname(fileURLToPath(import.meta.url));
const TOKEN_HELPER = join(__dirname, '..', '..', 'tools', 'dataverse-token.py');

/**
 * @typedef {{
 *   orgUrl: string,
 *   token?: string,
 *   userAgent?: string,
 *   auth?: 'auto'|'msal'|'az'|'none',
 *   tenantId?: string,
 *   clientId?: string,
 *   cacheName?: string,
 *   python?: string
 * }} DataverseOptions
 * @typedef {{ id: string, name: string, isvalidated?: boolean|null, ismanaged?: boolean|null }} OfflineProfile
 * @typedef {{ id: string, fullName?: string|null, domainName?: string|null, profile?: OfflineProfile|null }} OfflineProfileUser
 */

/** Normalize `https://org.crm.dynamics.com/` to `https://org.crm.dynamics.com`. */
export function normalizeOrgUrl(orgUrl) {
  if (!orgUrl || typeof orgUrl !== 'string') {
    throw new Error('normalizeOrgUrl: orgUrl is required.');
  }
  const normalized = trimTrailingSlashes(orgUrl.trim());
  return /^https?:\/\//i.test(normalized) ? normalized : `https://${normalized}`;
}

/**
 * Acquire a Dataverse bearer token.
 *
 * Preferred order:
 * 1. Explicit `token`
 * 2. `DATAVERSE_TOKEN` env var
 * 3. MSAL Public Client cached token (default)
 * 4. Azure CLI `az account get-access-token`
 *
 * @param {DataverseOptions} opts
 */
export function getDataverseAccessToken(opts) {
  if (opts.token) return opts.token;
  if (process.env.DATAVERSE_TOKEN) return process.env.DATAVERSE_TOKEN;

  const auth = opts.auth ?? process.env.DATAVERSE_AUTH ?? 'auto';
  if (auth === 'none') {
    throw new Error('getDataverseAccessToken: no token available and DATAVERSE_AUTH=none.');
  }
  if (!['auto', 'msal', 'az'].includes(auth)) {
    throw new Error(`getDataverseAccessToken: unsupported auth mode "${auth}". Use auto, msal, az, or none.`);
  }

  if (auth !== 'az') {
    const token = getDataverseAccessTokenViaMsal(opts);
    if (token) return token;
    if (auth === 'msal') {
      throw new Error('getDataverseAccessToken: MSAL auth failed and DATAVERSE_AUTH=msal prevents Azure CLI fallback.');
    }
  }

  return getDataverseAccessTokenViaAz(opts);
}

/** @param {DataverseOptions} opts */
export function getDataverseAccessTokenViaMsal(opts) {
  const tenantId = opts.tenantId ?? process.env.DATAVERSE_TENANT_ID ?? process.env.TENANT_ID;
  if (!tenantId) return null;

  const orgUrl = normalizeOrgUrl(opts.orgUrl);
  const python = opts.python ?? process.env.PYTHON ?? 'python';
  const args = [
    TOKEN_HELPER,
    '--org-url',
    orgUrl,
    '--tenant-id',
    tenantId,
    '--client-id',
    opts.clientId ?? process.env.DATAVERSE_CLIENT_ID ?? DEFAULT_PUBLIC_CLIENT_ID,
    '--cache-name',
    opts.cacheName ?? process.env.DATAVERSE_CACHE_NAME ?? orgUrl.replace(/^https?:\/\//, ''),
  ];
  const r = spawnSync(python, args, {
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) {
    if (r.error.code === 'ENOENT') return null;
    throw new Error(`getDataverseAccessTokenViaMsal: failed to run Python: ${r.error.message}`);
  }
  if (r.status !== 0) return null;
  const token = (r.stdout || '').trim().split(/\r?\n/).at(-1)?.trim();
  return token || null;
}

/** @param {DataverseOptions} opts */
export function getDataverseAccessTokenViaAz(opts) {
  const orgUrl = normalizeOrgUrl(opts.orgUrl);
  const resource = `${orgUrl}/`;
  const azArgs = [
    'account',
    'get-access-token',
    '--resource',
    resource,
    '--query',
    'accessToken',
    '-o',
    'tsv',
  ];
  const commands = ['az'];
  let r = null;
  for (const command of commands) {
    r = spawnSync(command, azArgs, { encoding: 'utf8', shell: process.platform === 'win32' });
    if (!r.error || r.error.code !== 'ENOENT') break;
  }

  if (r?.error) {
    throw new Error(`getDataverseAccessToken: failed to run Azure CLI: ${r.error.message}`);
  }
  if (r.status !== 0) {
    const detail = (r.stderr || r.stdout || '').trim();
    throw new Error(`getDataverseAccessToken: az exited ${r.status}${detail ? `: ${detail}` : ''}`);
  }
  const token = (r.stdout || '').trim();
  if (!token) {
    throw new Error('getDataverseAccessToken: az returned an empty access token.');
  }
  return token;
}

/**
 * Low-level Dataverse Web API request helper.
 *
 * @param {DataverseOptions} opts
 * @param {string} path Path under `/api/data/v9.2`, with leading slash.
 * @param {{ method?: string, body?: object, headers?: Record<string, string>, signal?: AbortSignal }} [request]
 */
export async function dataverseRequest(opts, path, request = {}) {
  const orgUrl = normalizeOrgUrl(opts.orgUrl);
  let token = getDataverseAccessToken(opts);
  const method = request.method ?? 'GET';
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'OData-MaxVersion': '4.0',
    'OData-Version': '4.0',
    'User-Agent': opts.userAgent ?? DEFAULT_USER_AGENT,
    ...request.headers,
  };
  if (request.body !== undefined) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
  }

  const send = () => fetch(`${orgUrl}/api/data/${API_VERSION}${path}`, {
    method,
    headers: { ...headers, Authorization: `Bearer ${token}` },
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: request.signal,
  });

  let response = await send();
  // A token captured at start-up expires during long device runs; renew once and keep it for later calls.
  if (response.status === 401 && opts.token && !process.env.DATAVERSE_TOKEN) {
    token = getDataverseAccessToken({ ...opts, token: undefined });
    opts.token = token;
    response = await send();
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Dataverse ${method} ${path} failed (${response.status} ${response.statusText}): ${text}`);
  }
  if (response.status === 204) return null;

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

/**
 * Delete one exact Dataverse record, retrying only transient transport/service failures.
 * A 404 is success because the requested postcondition is already satisfied.
 */
export async function deleteDataverseRecordWithRetry(opts, path, {
  attempts = 8,
  delayMs = 3_000,
  request = dataverseRequest,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await request(opts, path, { method: 'DELETE' });
      return { ok: true, path, attempt, alreadyDeleted: false };
    } catch (error) {
      lastError = String(error?.message || error);
      if (/\(404 Not Found\)/i.test(lastError)) {
        return { ok: true, path, attempt, alreadyDeleted: true };
      }
      const retryable = /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|TLS|transport stream|\((429|502|503|504)\b/i.test(lastError);
      if (!retryable || attempt === attempts) break;
      await sleep(delayMs * attempt);
    }
  }
  return { ok: false, path, attempts, error: lastError };
}

/** @param {string} value */
function odataString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** @param {string} value */
function guidValue(value) {
  const guid = String(value).replace(/[{}]/g, '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)) {
    throw new Error(`Invalid GUID: ${value}`);
  }
  return guid;
}

/** @param {Record<string, unknown>} row */
function mapProfile(row) {
  if (!row) return null;
  return {
    id: row.mobileofflineprofileid,
    name: row.name,
    isvalidated: row.isvalidated ?? null,
    ismanaged: row.ismanaged ?? null,
  };
}

/** @param {Record<string, unknown>} row */
function mapUser(row) {
  if (!row) return null;
  const profileId = row._mobileofflineprofileid_value ?? null;
  const profileName = row['_mobileofflineprofileid_value@OData.Community.Display.V1.FormattedValue'] ?? null;
  return {
    id: row.systemuserid,
    fullName: row.fullname ?? null,
    domainName: row.domainname ?? null,
    profile: profileId ? { id: profileId, name: profileName ?? profileId } : null,
  };
}

/**
 * List mobile offline profiles in the target org.
 *
 * @param {DataverseOptions} opts
 * @returns {Promise<OfflineProfile[]>}
 */
export async function listOfflineProfiles(opts) {
  const query = [
    '$select=mobileofflineprofileid,name,isvalidated,ismanaged',
    '$orderby=name asc',
  ].join('&');
  const r = await dataverseRequest(opts, `/mobileofflineprofiles?${query}`);
  return (r.value ?? []).map(mapProfile);
}

/**
 * Find exactly one mobile offline profile by name.
 *
 * @param {DataverseOptions & { name: string }} opts
 * @returns {Promise<OfflineProfile>}
 */
export async function findOfflineProfileByName(opts) {
  const query = [
    '$select=mobileofflineprofileid,name,isvalidated,ismanaged',
    `$filter=name eq ${odataString(opts.name)}`,
  ].join('&');
  const r = await dataverseRequest(opts, `/mobileofflineprofiles?${query}`);
  const rows = r.value ?? [];
  if (rows.length !== 1) {
    throw new Error(`findOfflineProfileByName: expected 1 profile named "${opts.name}", found ${rows.length}.`);
  }
  return mapProfile(rows[0]);
}

/**
 * Resolve a systemuser by `domainname`.
 *
 * @param {DataverseOptions & { domainName: string }} opts
 * @returns {Promise<OfflineProfileUser>}
 */
export async function findUserByDomainName(opts) {
  const query = [
    '$select=systemuserid,fullname,domainname,_mobileofflineprofileid_value',
    `$filter=domainname eq ${odataString(opts.domainName)}`,
  ].join('&');
  const r = await dataverseRequest(opts, `/systemusers?${query}`, {
    headers: { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' },
  });
  const rows = r.value ?? [];
  if (rows.length !== 1) {
    throw new Error(`findUserByDomainName: expected 1 user with domainname "${opts.domainName}", found ${rows.length}.`);
  }
  return mapUser(rows[0]);
}

/**
 * Read a user's current mobile offline profile assignment.
 *
 * @param {DataverseOptions & { userId: string }} opts
 * @returns {Promise<OfflineProfileUser>}
 */
export async function getUserOfflineProfile(opts) {
  const userId = guidValue(opts.userId);
  const query = '$select=systemuserid,fullname,domainname,_mobileofflineprofileid_value';
  const row = await dataverseRequest(opts, `/systemusers(${userId})?${query}`, {
    headers: { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' },
  });
  return mapUser(row);
}

/**
 * Assign a mobile offline profile to a user.
 *
 * @param {DataverseOptions & { userId: string, profileId: string }} opts
 * @returns {Promise<OfflineProfileUser>}
 */
export async function setUserOfflineProfile(opts) {
  const userId = guidValue(opts.userId);
  const profileId = guidValue(opts.profileId);
  await dataverseRequest(opts, `/systemusers(${userId})`, {
    method: 'PATCH',
    body: {
      'mobileofflineprofileid@odata.bind': `/mobileofflineprofiles(${profileId})`,
    },
  });
  return getUserOfflineProfile({ ...opts, userId });
}

/**
 * Convenience wrapper for benchmark scripts: resolve profile by name and user
 * by domain name, then PATCH the assignment.
 *
 * @param {DataverseOptions & { domainName: string, profileName: string }} opts
 * @returns {Promise<{ user: OfflineProfileUser, profile: OfflineProfile }>}
 */
export async function setUserOfflineProfileByName(opts) {
  const [user, profile] = await Promise.all([
    findUserByDomainName(opts),
    findOfflineProfileByName({ ...opts, name: opts.profileName }),
  ]);
  const updated = await setUserOfflineProfile({ ...opts, userId: user.id, profileId: profile.id });
  return { user: updated, profile };
}
