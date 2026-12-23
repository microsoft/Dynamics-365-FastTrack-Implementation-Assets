/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { IRequestContext } from '@msdyn365-commerce/core-internal/dist/types/interfaces/context/IRequestContext';

const ASSISTANT_ROUTES = [
    'account',
    'accountProfile',
    'backToShopping',
    'cart',
    'checkout',
    'home',
    'loyalty',
    'loyaltyJoin',
    'orderConfirmation',
    'orderDetails',
    'search',
    'wishlist',
    'loyaltyTerms'
] as const;

export interface IAssistantRequestContext {
    channelId?: string | number;
    apiSettings?: { channelId?: string | number; baseImageUrl?: string };
    channel?: { RecordId?: string | number };
    storefront?: IAssistantContext;
    cartId?: string;
}

export interface IAssistantContext {
    channelId?: string;
    channelRecordId?: string;
    channelNaturalId?: string;
    channelCustomerType?: string;
    eCommerceChannelId?: string;
    catalogId?: string;
    eCommerceOperatingUnitNumber?: string;
    eCommerceBaseUrl?: string;
    eCommerceDataAreaId?: string;
    baseImageUrl?: string;
    currency?: string;
    locale?: string;
    market?: string;
    countryRegionId?: string;
    channelCountryRegionISOCode?: string;
    defaultLanguageId?: string;
    timeZoneInfoId?: string;
    textDirection?: string;
    sitePath?: string;
    canonicalDomain?: string;
    canonicalUrl?: string;
    AccountNumber?: string;
    Name?: string;
    FirstName?: string;
    LastName?: string;
    EmailAddress?: string;
    SignInName?: string;
    UserCatalogId?: string;
    ContactPersonId?: string;
    IsAuthenticated?: boolean;
    IsSignedIn?: boolean;
    IsB2b?: boolean;
    IsB2bContact?: boolean;
    IsB2bAdmin?: boolean;
    routes?: Partial<Record<typeof ASSISTANT_ROUTES[number], string>>;
    currentPage?: { url?: string; pageType?: string };
    currentProduct?: { productId?: string; itemId?: string; name?: string };
}

const asString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

const asBoolean = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined);

const asIdentifier = (value: unknown): string | undefined => {
    if (typeof value === 'string') {
        return value;
    }

    return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : undefined;
};

export const getAssistantRequestContext = (
    context?: IAssistantRequestContext,
    hasShopperToken: boolean = false,
    cartId?: string
): IAssistantRequestContext | undefined => {
    const result: IAssistantRequestContext = {};
    const channelId = asIdentifier(context?.channelId);
    if (channelId !== undefined) {
        result.channelId = channelId;
    }

    const apiChannelId = asIdentifier(context?.apiSettings?.channelId);
    const imageBase = asString(context?.apiSettings?.baseImageUrl);
    const baseImageUrl =
        imageBase &&
        /^https:\/\/images-[a-z0-9-]+\.cms\.commerce\.dynamics\.com\/cms\/api\/[A-Za-z0-9_-]+\/imageFileData\/(?:search(?:\?fileName=\/)?)?$/.test(
            imageBase
        )
            ? imageBase
            : undefined;
    if (apiChannelId !== undefined || baseImageUrl !== undefined) {
        result.apiSettings = { channelId: apiChannelId, baseImageUrl };
    }

    const recordId = asIdentifier(context?.channel?.RecordId);
    if (recordId !== undefined) {
        result.channel = { RecordId: recordId };
    }

    if (context) {
        const storefront = getAssistantContext(context as IRequestContext, hasShopperToken);
        delete storefront.baseImageUrl;
        if (Object.values(storefront).some(value => value !== undefined)) {
            result.storefront = storefront;
        }
    }
    if (hasShopperToken && cartId && /^[A-Za-z0-9_-]{1,128}$/.test(cartId)) {
        result.cartId = cartId;
    }

    return Object.keys(result).length ? result : undefined;
};

const getBaseUrl = (value?: string): string | undefined => {
    if (!value) {
        return undefined;
    }

    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password) {
            return undefined;
        }

        url.search = '';
        url.hash = '';
        return url.toString();
    } catch {
        return undefined;
    }
};

const getInternalPath = (value: unknown): string | undefined => {
    if (
        typeof value !== 'string' ||
        !value.startsWith('/') ||
        value.startsWith('//') ||
        /[\\\s]/.test(value) ||
        Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    ) {
        return undefined;
    }

    return value.split(/[?#]/)[0];
};

const getRoutes = (value: unknown): IAssistantContext['routes'] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }

    const source = value as Record<string, unknown>;
    const routes: IAssistantContext['routes'] = {};
    for (const name of ASSISTANT_ROUTES) {
        const route = source[name];
        if (route && typeof route === 'object' && !Array.isArray(route)) {
            const path = getInternalPath((route as Record<string, unknown>).destinationUrl);
            if (path) {
                routes[name] = path;
            }
        }
    }

    return Object.keys(routes).length ? routes : undefined;
};

export const getAssistantContext = (request: IRequestContext, hasShopperToken: boolean): IAssistantContext => {
    const user = request.user;
    const tokens = request.urlTokens;
    const pageUrl = getBaseUrl(request.url?.requestUrl?.toString());
    const pageType = asString(tokens?.pageType);
    const productId = pageType === 'Product' ? asIdentifier(tokens?.recordId) : undefined;
    const itemId = pageType === 'Product' ? asString(tokens?.itemId) : undefined;
    const name = pageType === 'Product' ? asString(tokens?.productName) : undefined;
    return {
        channelId: asIdentifier(request.apiSettings?.channelId),
        channelRecordId: asIdentifier(request.channel?.RecordId),
        channelNaturalId: asString(request.channel?.ChannelNaturalId),
        channelCustomerType: asString(request.apiSettings?.channelCustomerType),
        eCommerceChannelId: asString(request.apiSettings?.eCommerceChannelId),
        catalogId: asIdentifier(request.apiSettings?.catalogId),
        eCommerceOperatingUnitNumber: request.apiSettings?.oun,
        eCommerceBaseUrl: getBaseUrl(request.apiSettings?.baseUrl),
        eCommerceDataAreaId: request.channel?.InventLocationDataAreaId,
        baseImageUrl: getBaseUrl(request.apiSettings?.baseImageUrl),
        currency: request.channel?.Currency,
        locale: request.locale,
        market: request.market,
        countryRegionId: request.channel?.CountryRegionId,
        channelCountryRegionISOCode: asString(request.channel?.ChannelCountryRegionISOCode),
        defaultLanguageId: request.channel?.DefaultLanguageId,
        timeZoneInfoId: asString(request.channel?.TimeZoneInfoId),
        textDirection: asString(request.textDirection),
        sitePath: asString(request.sitePath),
        canonicalDomain: asString(request.canonicalDomain),
        canonicalUrl: getBaseUrl(request.canonicalUrl),
        ...(hasShopperToken
            ? {
                  AccountNumber: asIdentifier(user?.customerAccountNumber),
                  Name: asString(user?.name),
                  FirstName: asString(user?.firstName),
                  LastName: asString(user?.lastName),
                  EmailAddress: asString(user?.emailAddress),
                  SignInName: asString(user?.signinName),
                  UserCatalogId: asIdentifier(user?.catalogId),
                  ContactPersonId: asIdentifier(user?.contactPersonId),
                  IsAuthenticated: asBoolean(user?.isAuthenticated),
                  IsSignedIn: asBoolean(user?.isSignedIn),
                  IsB2b: asBoolean(user?.isB2b),
                  IsB2bContact: asBoolean(user?.isB2bContact),
                  IsB2bAdmin: asBoolean(user?.isB2bAdmin)
              }
            : {}),
        routes: getRoutes(request.app?.routes),
        currentPage: pageUrl || pageType ? { url: pageUrl, pageType } : undefined,
        currentProduct: productId || itemId || name ? { productId, itemId, name } : undefined
    };
};

export const getAssistantConversationContextKey = (request: IRequestContext): string => {
    // Keep local reset detection separate from the gateway's request-context allowlist.
    // Shopper identity is checked separately; profile hydration/renewal is not a store change.
    const context = getAssistantContext(request, false);
    delete context.currentPage;
    delete context.currentProduct;
    delete context.canonicalUrl;
    return JSON.stringify(context);
};

// This is only a local reset key, never authentication or authorization.
export const getAssistantShopperIdentity = (token?: string): string => {
    if (!token) {
        return 'guest';
    }

    try {
        const encoded = token
            .split('.')[1]
            .replace(/-/g, '+')
            .replace(/_/g, '/');
        const claims = JSON.parse(atob(encoded + '='.repeat((4 - (encoded.length % 4)) % 4))) as { iss?: unknown; sub?: unknown };
        if (typeof claims.iss === 'string' && claims.iss && typeof claims.sub === 'string' && claims.sub) {
            return JSON.stringify([claims.iss, claims.sub]);
        }
    } catch {
        // An opaque/malformed token cannot prove continuity; isolate conservatively.
    }
    return `opaque:${token}`;
};
