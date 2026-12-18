import {
  dataverseRequest,
  getDataverseAccessToken,
} from './offline-profile.mjs';

export async function readDataverseLanguageContext({
  orgUrl,
  tenantId,
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (language-context)',
  request = dataverseRequest,
} = {}) {
  if (!orgUrl) throw new Error('readDataverseLanguageContext requires orgUrl.');
  const client = createClient({ orgUrl, tenantId, token, auth, userAgent });
  const who = await request(client, '/WhoAmI');
  const userId = cleanGuid(who?.UserId);
  if (!userId) throw new Error(`WhoAmI returned no UserId: ${JSON.stringify(who)}`);
  const [available, settings] = await Promise.all([
    request(client, '/RetrieveAvailableLanguages'),
    request(
      client,
      `/usersettingscollection(${userId})?` +
        '$select=systemuserid,uilanguageid,localeid,timezonecode,dateformatstring,timeformatstring',
    ),
  ]);
  return {
    userId,
    availableLanguageIds: available?.LocaleIds || [],
    uiLanguageId: settings?.uilanguageid ?? null,
    localeId: settings?.localeid ?? null,
    settings,
  };
}

export async function setDataverseUserLanguage({
  orgUrl,
  tenantId,
  userId,
  languageId,
  localeId = languageId,
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (set-user-language)',
  request = dataverseRequest,
} = {}) {
  if (!orgUrl) throw new Error('setDataverseUserLanguage requires orgUrl.');
  if (!Number.isInteger(languageId)) {
    throw new Error('setDataverseUserLanguage requires an integer languageId.');
  }
  const client = createClient({ orgUrl, tenantId, token, auth, userAgent });
  const context = await readDataverseLanguageContext({
    orgUrl,
    tenantId,
    token: client.token,
    auth,
    userAgent,
    request,
  });
  const targetUserId = cleanGuid(userId || context.userId);
  if (!targetUserId) throw new Error('setDataverseUserLanguage requires a valid userId.');
  if (!context.availableLanguageIds.includes(languageId)) {
    throw new Error(
      `Language ${languageId} is not provisioned. Available: ${context.availableLanguageIds.join(', ')}`,
    );
  }
  await request(client, `/usersettingscollection(${targetUserId})`, {
    method: 'PATCH',
    body: {
      uilanguageid: languageId,
      localeid: localeId,
    },
  });
  const verified = await readDataverseLanguageContext({
    orgUrl,
    tenantId,
    token: client.token,
    auth,
    userAgent,
    request,
  });
  if (verified.uiLanguageId !== languageId || verified.localeId !== localeId) {
    throw new Error(`User language did not verify after update: ${JSON.stringify(verified)}`);
  }
  return verified;
}

function createClient({ orgUrl, tenantId, token, auth, userAgent }) {
  return {
    orgUrl,
    tenantId,
    auth,
    token: token || getDataverseAccessToken({ orgUrl, tenantId, auth }),
    userAgent,
  };
}

function cleanGuid(value) {
  return String(value || '').replace(/[{}]/g, '').toLowerCase();
}
