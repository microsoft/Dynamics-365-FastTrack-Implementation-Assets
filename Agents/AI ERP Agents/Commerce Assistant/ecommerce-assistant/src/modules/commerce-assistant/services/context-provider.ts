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

const getRoutes = (value: unknown, declared: boolean = false): IAssistantContext['routes'] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }

    const source = value as Record<string, unknown>;
    const routes: IAssistantContext['routes'] = {};
    for (const name of ASSISTANT_ROUTES) {
        const route = source[name];
        const path = getInternalPath(
            declared
                ? route
                : route && typeof route === 'object' && !Array.isArray(route)
                ? (route as Record<string, unknown>).destinationUrl
                : undefined
        );
        if (path) {
            routes[name] = path;
        }
    }

    return Object.keys(routes).length ? routes : undefined;
};

const getStoreContext = (request: IRequestContext, storefront?: IAssistantContext): IAssistantContext => {
    return {
        channelId: asIdentifier(request.apiSettings?.channelId ?? storefront?.channelId),
        channelRecordId: asIdentifier(request.channel?.RecordId ?? storefront?.channelRecordId),
        channelNaturalId: asString(request.channel?.ChannelNaturalId ?? storefront?.channelNaturalId),
        channelCustomerType: asString(request.apiSettings?.channelCustomerType ?? storefront?.channelCustomerType),
        eCommerceChannelId: asString(request.apiSettings?.eCommerceChannelId ?? storefront?.eCommerceChannelId),
        catalogId: asIdentifier(request.apiSettings?.catalogId ?? storefront?.catalogId),
        eCommerceOperatingUnitNumber: asString(request.apiSettings?.oun ?? storefront?.eCommerceOperatingUnitNumber),
        eCommerceBaseUrl: getBaseUrl(request.apiSettings?.baseUrl ?? storefront?.eCommerceBaseUrl),
        eCommerceDataAreaId: asString(request.channel?.InventLocationDataAreaId ?? storefront?.eCommerceDataAreaId),
        baseImageUrl: getBaseUrl(request.apiSettings?.baseImageUrl ?? storefront?.baseImageUrl),
        currency: asString(request.channel?.Currency ?? storefront?.currency),
        locale: asString(request.locale ?? storefront?.locale),
        market: asString(request.market ?? storefront?.market),
        countryRegionId: asString(request.channel?.CountryRegionId ?? storefront?.countryRegionId),
        channelCountryRegionISOCode: asString(request.channel?.ChannelCountryRegionISOCode ?? storefront?.channelCountryRegionISOCode),
        defaultLanguageId: asString(request.channel?.DefaultLanguageId ?? storefront?.defaultLanguageId),
        timeZoneInfoId: asString(request.channel?.TimeZoneInfoId ?? storefront?.timeZoneInfoId),
        textDirection: asString(request.textDirection ?? storefront?.textDirection),
        sitePath: asString(request.sitePath ?? storefront?.sitePath),
        canonicalDomain: asString(request.canonicalDomain ?? storefront?.canonicalDomain),
        canonicalUrl: getBaseUrl(request.canonicalUrl ?? storefront?.canonicalUrl)
    };
};

const getProfileContext = (user: IRequestContext['user'], storefront?: IAssistantContext): IAssistantContext => ({
    AccountNumber: asIdentifier(user?.customerAccountNumber ?? storefront?.AccountNumber),
    Name: asString(user?.name ?? storefront?.Name),
    FirstName: asString(user?.firstName ?? storefront?.FirstName),
    LastName: asString(user?.lastName ?? storefront?.LastName),
    EmailAddress: asString(user?.emailAddress ?? storefront?.EmailAddress),
    SignInName: asString(user?.signinName ?? storefront?.SignInName),
    UserCatalogId: asIdentifier(user?.catalogId ?? storefront?.UserCatalogId),
    ContactPersonId: asIdentifier(user?.contactPersonId ?? storefront?.ContactPersonId),
    IsAuthenticated: asBoolean(user?.isAuthenticated ?? storefront?.IsAuthenticated),
    IsSignedIn: asBoolean(user?.isSignedIn ?? storefront?.IsSignedIn),
    IsB2b: asBoolean(user?.isB2b ?? storefront?.IsB2b),
    IsB2bContact: asBoolean(user?.isB2bContact ?? storefront?.IsB2bContact),
    IsB2bAdmin: asBoolean(user?.isB2bAdmin ?? storefront?.IsB2bAdmin)
});

export const getAssistantContext = (request: IRequestContext, hasShopperToken: boolean): IAssistantContext => {
    const storefront = (request as IAssistantRequestContext).storefront;
    const tokens = request.urlTokens;
    const pageUrl = getBaseUrl(request.url?.requestUrl?.toString() ?? storefront?.currentPage?.url);
    const pageType = asString(tokens?.pageType ?? storefront?.currentPage?.pageType);
    const productId = asIdentifier(tokens ? (pageType === 'Product' ? tokens.recordId : undefined) : storefront?.currentProduct?.productId);
    const itemId = asString(tokens ? (pageType === 'Product' ? tokens.itemId : undefined) : storefront?.currentProduct?.itemId);
    const name = asString(tokens ? (pageType === 'Product' ? tokens.productName : undefined) : storefront?.currentProduct?.name);
    return {
        ...getStoreContext(request, storefront),
        ...(hasShopperToken ? getProfileContext(request.user, storefront) : {}),
        routes: getRoutes(request.app?.routes) ?? getRoutes(storefront?.routes, true),
        currentPage: pageUrl || pageType ? { url: pageUrl, pageType } : undefined,
        currentProduct: productId || itemId || name ? { productId, itemId, name } : undefined
    };
};

export const getAssistantConversationContextKey = (request: IRequestContext, ignoreLocaleCurrency: boolean = false): string => {
    // Keep local reset detection separate from the gateway's request-context allowlist.
    // Known account/catalog values isolate persisted continuations. The component separately
    // preserves a live conversation during initial (unknown-to-known) profile hydration.
    const context = getAssistantContext(request, false);
    const profile = getProfileContext(request.user, (request as IAssistantRequestContext).storefront);
    context.AccountNumber = profile.AccountNumber;
    context.UserCatalogId = profile.UserCatalogId;
    delete context.currentPage;
    delete context.currentProduct;
    delete context.canonicalUrl;
    if (ignoreLocaleCurrency) {
        delete context.locale;
        delete context.currency;
        delete context.textDirection;
        delete context.sitePath;
        delete context.routes;
        delete context.market;
    }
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
