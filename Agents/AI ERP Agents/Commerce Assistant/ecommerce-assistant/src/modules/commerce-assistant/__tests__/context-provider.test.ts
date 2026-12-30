/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { IRequestContext } from '@msdyn365-commerce/core-internal/dist/types/interfaces/context/IRequestContext';
import {
    getAssistantContext,
    getAssistantConversationContextKey,
    getAssistantRequestContext,
    getAssistantShopperIdentity,
    IAssistantRequestContext
} from '../services/context-provider';

const request = ({
    apiSettings: {
        channelId: 5637144607,
        eCommerceChannelId: 'online',
        catalogId: 42,
        oun: '067',
        baseUrl: 'https://store.example.test/Commerce?secret=api-secret#fragment',
        channelCustomerType: 'B2C',
        baseImageUrl: 'https://images.example.test/search?fileName=/&secret=image-secret'
    },
    channel: {
        RecordId: 5637144607,
        ChannelNaturalId: '000032',
        InventLocationDataAreaId: 'usrt',
        Currency: 'USD',
        CountryRegionId: 'USA',
        ChannelCountryRegionISOCode: 'US',
        DefaultLanguageId: 'en-US',
        TimeZoneInfoId: 'PACIFIC STANDARD TIME',
        PriceIncludesSalesTax: false,
        IsInventoryAutomaticValidationEnabled: true,
        BingMapsApiKey: 'maps-secret'
    },
    locale: 'en-US',
    market: 'US',
    textDirection: 'ltr',
    sitePath: '/store',
    canonicalDomain: 'store.example.test',
    canonicalUrl: 'https://store.example.test/?secret=canonical-secret#fragment',
    user: {
        token: 'shopper-token',
        customerAccountNumber: 'account-1',
        emailAddress: 'shopper@example.test',
        firstName: 'Alex',
        lastName: 'Smith',
        name: 'Alex Smith',
        signinName: 'Alex Smith',
        catalogId: '0',
        contactPersonId: 'contact-1',
        isAuthenticated: true,
        isSignedIn: true,
        isB2b: false,
        isB2bContact: false,
        isB2bAdmin: false,
        userClaims: { secret: 'claim-secret' }
    },
    cookieString: 'session=cookie-secret',
    telemetryData: {
        activeCart: {
            Id: 'cart-secret',
            TotalItems: 2,
            SubtotalAmount: 20,
            TotalAmount: 21,
            ShippingAddress: { Street: 'address-secret' },
            TenderLines: [{ CardNumber: 'payment-secret' }],
            CartLines: [
                {
                    ProductId: 123,
                    ItemId: 'sku-1',
                    Description: 'Product',
                    Quantity: 2,
                    Price: 10,
                    TotalAmount: 21,
                    GiftCardId: 'gift-card-secret'
                }
            ]
        }
    }
} as unknown) as IRequestContext;

const jsonContext = (value: IRequestContext, hasShopperToken: boolean): object =>
    JSON.parse(JSON.stringify(getAssistantContext(value, hasShopperToken)));

describe('Commerce Assistant context provider', () => {
    it.each([false, true])('projects declared nested context with shopper-token hint %s', hasShopperToken => {
        const nested = {
            storefront: {
                locale: 'fr-FR',
                currency: 'EUR',
                channelCustomerType: 'B2B',
                currentProduct: { productId: '123', itemId: 'sku', name: 'Coat', secret: 'product-secret' },
                currentPage: { url: 'https://store.example.test/product?secret=value#fragment', pageType: 'Product' },
                routes: { cart: '/cart?secret=value', checkout: '//external.example.test', secret: '/secret' },
                FirstName: 'Alex',
                IsAuthenticated: true,
                IsB2b: true,
                IsB2bAdmin: 'true',
                token: 'token-secret'
            }
        };
        const context = getAssistantRequestContext((nested as unknown) as IAssistantRequestContext, hasShopperToken);
        expect(JSON.parse(JSON.stringify(context))).toEqual({
            storefront: {
                locale: 'fr-FR',
                currency: 'EUR',
                channelCustomerType: 'B2B',
                currentProduct: { productId: '123', itemId: 'sku', name: 'Coat' },
                currentPage: { url: 'https://store.example.test/product', pageType: 'Product' },
                routes: { cart: '/cart' },
                ...(hasShopperToken ? { FirstName: 'Alex', IsAuthenticated: true, IsB2b: true } : {})
            }
        });
        expect(JSON.stringify(context)).not.toMatch(/secret|token/i);
        expect(getAssistantRequestContext({ storefront: { locale: 'fr-FR' } })).toEqual({ storefront: { locale: 'fr-FR' } });
    });

    it('keeps page navigation out of reset keys, while retaining store/domain isolation', () => {
        const key = getAssistantConversationContextKey(request);
        expect(
            getAssistantConversationContextKey({
                ...request,
                canonicalUrl: 'https://store.example.test/order-confirmation',
                urlTokens: { pageType: 'OrderConfirmation' }
            })
        ).toBe(key);
        expect(getAssistantConversationContextKey({ ...request, canonicalDomain: 'other.example.test' })).not.toBe(key);
        expect(getAssistantConversationContextKey({ ...request, apiSettings: { ...request.apiSettings, channelId: 123 } })).not.toBe(key);
    });

    it('isolates known account and catalog scopes without selecting other profile fields', () => {
        const key = getAssistantConversationContextKey(request);
        expect(getAssistantConversationContextKey({ ...request, user: { ...request.user, customerAccountNumber: 'other' } })).not.toBe(key);
        expect(getAssistantConversationContextKey({ ...request, user: { ...request.user, catalogId: '20' } })).not.toBe(key);
        expect(getAssistantConversationContextKey({ ...request, user: { ...request.user, emailAddress: 'other@example.test' } })).toBe(key);
        expect(key).not.toContain('shopper-token');
        expect(key).not.toContain('shopper@example.test');
    });

    it('excludes only market presentation changes from the outcome scope', () => {
        const changed = { ...request, market: 'DE' };
        expect(getAssistantConversationContextKey(changed)).not.toBe(getAssistantConversationContextKey(request));
        expect(getAssistantConversationContextKey(changed, true)).toBe(getAssistantConversationContextKey(request, true));
        expect(
            getAssistantConversationContextKey({ ...changed, user: { ...request.user, customerAccountNumber: 'other' } }, true)
        ).not.toBe(getAssistantConversationContextKey(request, true));
    });

    it('uses issuer and subject for local continuity, never token expiry or signature bytes', () => {
        const token = (iss: string, sub: string, exp: number): string => `header.${btoa(JSON.stringify({ iss, sub, exp }))}.signature`;
        const key = getAssistantShopperIdentity(token('issuer', 'shopper', 1));
        expect(getAssistantShopperIdentity(token('issuer', 'shopper', 2))).toBe(key);
        expect(getAssistantShopperIdentity(token('other-issuer', 'shopper', 1))).not.toBe(key);
        expect(getAssistantShopperIdentity(token('issuer', 'other-shopper', 1))).not.toBe(key);
        expect(getAssistantShopperIdentity()).not.toBe(key);
        expect(getAssistantShopperIdentity('opaque-1')).not.toBe(getAssistantShopperIdentity('opaque-2'));
    });

    it('keeps outcome scope stable across localized direction, path and routes without changing normal reset isolation', () => {
        const localized = {
            ...request,
            locale: 'fr-FR',
            textDirection: 'rtl',
            sitePath: '/fr',
            app: { routes: { cart: { destinationUrl: '/fr/cart' } } }
        };
        expect(getAssistantConversationContextKey(localized, true)).toBe(getAssistantConversationContextKey(request, true));
        expect(getAssistantConversationContextKey(localized)).not.toBe(getAssistantConversationContextKey(request));
        expect(getAssistantConversationContextKey({ ...localized, canonicalDomain: 'other.example.test' }, true)).not.toBe(
            getAssistantConversationContextKey(request, true)
        );
        expect(
            getAssistantConversationContextKey({ ...localized, apiSettings: { ...request.apiSettings, channelId: 456 } }, true)
        ).not.toBe(getAssistantConversationContextKey(request, true));
    });

    it('selects store and customer fields without cart data, credentials or raw sensitive data', () => {
        const context = jsonContext(request, true);
        expect(context).toEqual({
            channelId: '5637144607',
            channelRecordId: '5637144607',
            channelNaturalId: '000032',
            channelCustomerType: 'B2C',
            eCommerceChannelId: 'online',
            catalogId: '42',
            eCommerceOperatingUnitNumber: '067',
            eCommerceBaseUrl: 'https://store.example.test/Commerce',
            eCommerceDataAreaId: 'usrt',
            baseImageUrl: 'https://images.example.test/search',
            currency: 'USD',
            locale: 'en-US',
            market: 'US',
            countryRegionId: 'USA',
            channelCountryRegionISOCode: 'US',
            defaultLanguageId: 'en-US',
            timeZoneInfoId: 'PACIFIC STANDARD TIME',
            textDirection: 'ltr',
            sitePath: '/store',
            canonicalDomain: 'store.example.test',
            canonicalUrl: 'https://store.example.test/',
            AccountNumber: 'account-1',
            Name: 'Alex Smith',
            FirstName: 'Alex',
            LastName: 'Smith',
            EmailAddress: 'shopper@example.test',
            SignInName: 'Alex Smith',
            UserCatalogId: '0',
            ContactPersonId: 'contact-1',
            IsAuthenticated: true,
            IsSignedIn: true,
            IsB2b: false,
            IsB2bContact: false,
            IsB2bAdmin: false
        });
        expect(JSON.stringify(context)).not.toMatch(/token|secret|cookie/i);
    });

    it('omits customer fields and cart data for guests', () => {
        const context = jsonContext(request, false) as Record<string, unknown>;
        for (const field of [
            'AccountNumber',
            'Name',
            'FirstName',
            'LastName',
            'EmailAddress',
            'SignInName',
            'UserCatalogId',
            'ContactPersonId',
            'IsAuthenticated',
            'IsSignedIn',
            'IsB2b',
            'IsB2bContact',
            'IsB2bAdmin'
        ]) {
            expect(context[field]).toBeUndefined();
        }
        expect(context.cart).toBeUndefined();
    });

    it('omits unavailable or invalid profile fields without coercing flags', () => {
        const context = jsonContext(
            ({
                ...request,
                user: { firstName: 'Alex', emailAddress: null, contactPersonId: null, isB2b: 'false', isB2bAdmin: null }
            } as unknown) as IRequestContext,
            true
        ) as Record<string, unknown>;
        expect(context.FirstName).toBe('Alex');
        expect(context.EmailAddress).toBeUndefined();
        expect(context.ContactPersonId).toBeUndefined();
        expect(context.IsB2b).toBeUndefined();
        expect(context.IsB2bAdmin).toBeUndefined();
    });

    it('selects only authored internal navigation paths without query strings or fragments', () => {
        const context = getAssistantContext(
            {
                ...request,
                app: {
                    routes: {
                        account: { destinationUrl: '/myaccount' },
                        cart: { destinationUrl: '/cart?secret=cart-secret#fragment' },
                        checkout: { destinationUrl: '/checkout' },
                        orderDetails: { destinationUrl: '/order-details' },
                        external: { destinationUrl: '/unselected' }
                    }
                }
            },
            false
        );
        expect(context.routes).toEqual({
            account: '/myaccount',
            cart: '/cart',
            checkout: '/checkout',
            orderDetails: '/order-details'
        });
        expect(context).not.toHaveProperty('cart');
    });

    it.each(['https://external.example.test/cart', '//external.example.test/cart', '/\\external.example.test/cart', '/\n/cart', null])(
        'omits an unsafe authored navigation destination: %s',
        destinationUrl => {
            const context = getAssistantContext({ ...request, app: { routes: { cart: { destinationUrl } } } }, false);
            expect(context.routes).toBeUndefined();
        }
    );

    it('omits unsafe numeric identifiers', () => {
        const context = jsonContext(
            {
                ...request,
                apiSettings: { ...request.apiSettings, channelId: Number.MAX_SAFE_INTEGER + 1 }
            },
            false
        ) as Record<string, unknown>;
        expect(context.channelId).toBeUndefined();
    });

    it('selects page and product context without forwarding cart data', () => {
        const context = jsonContext(
            {
                ...request,
                url: { ...request.url, requestUrl: new URL('https://store.example.test/product?secret=value#fragment') },
                urlTokens: { pageType: 'Product', recordId: '123', itemId: 'sku', productName: 'Product' }
            },
            false
        ) as Record<string, unknown>;
        expect(context.cart).toBeUndefined();
        expect(context.currentPage).toEqual({ url: 'https://store.example.test/product', pageType: 'Product' });
        expect(context.currentProduct).toEqual({ productId: '123', itemId: 'sku', name: 'Product' });
        expect(context.checkout).toBeUndefined();
    });

    it('does not interpret category tokens as product data', () => {
        const context = jsonContext({ ...request, urlTokens: { pageType: 'Category', recordId: '123' } }, false) as Record<string, unknown>;
        expect(context.currentProduct).toBeUndefined();
    });

    it.each(['not a URL', 'http://store.example.test', 'https://user:password@store.example.test'])(
        'omits an unsafe base URL: %s',
        baseUrl => {
            const context = getAssistantContext({ ...request, apiSettings: { ...request.apiSettings, baseUrl } }, false);
            expect(context.eCommerceBaseUrl).toBeUndefined();
        }
    );
});
