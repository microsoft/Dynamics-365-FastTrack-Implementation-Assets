/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import {
    ASSISTANT_REQUEST_TIMEOUT_MS,
    AssistantGatewayError,
    IApimAssistantClientOptions,
    isSecureEndpoint,
    MAX_MESSAGE_LENGTH,
    sendAssistantMessageAsync
} from '../services/apim-assistant-client';

const ENDPOINT = 'https://assistant.example.test/chat';
const IMAGE_BASE_URL = 'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/search?fileName=/';

describe('Commerce Assistant gateway authentication', () => {
    const originalFetch = global.fetch;
    let fetchMock: jest.Mock<Promise<Partial<Response>>, Parameters<typeof fetch>>;

    beforeEach(() => {
        fetchMock = jest.fn<Promise<Partial<Response>>, Parameters<typeof fetch>>();
        global.fetch = fetchMock as typeof fetch;
        fetchMock.mockResolvedValue({ ok: true, text: async () => '{"id":"reply"}' });
    });

    afterEach(() => {
        global.fetch = originalFetch;
        jest.useRealTimers();
    });

    it('aborts a timed-out request without retrying as guest', async () => {
        jest.useFakeTimers();
        fetchMock.mockImplementation(
            async (_endpoint, options) =>
                new Promise((_resolve, reject) => {
                    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
                })
        );
        const request = sendAssistantMessageAsync({ endpointUrl: ENDPOINT, authorizationToken: 'shopper-access-token' }, 'Hello');
        const result = expect(request).rejects.toThrow('timed out');

        jest.advanceTimersByTime(ASSISTANT_REQUEST_TIMEOUT_MS);

        await result;
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('clears the timeout after a successful response', async () => {
        jest.useFakeTimers();

        await sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Hello');

        expect(jest.getTimerCount()).toBe(0);
    });

    it.each([undefined, ''])('sends a guest request when the SDK token is %p', async authorizationToken => {
        await sendAssistantMessageAsync({ endpointUrl: ENDPOINT, authorizationToken, guestSessionId: 'guest-session' }, 'Find a shirt');

        expect(fetchMock).toHaveBeenCalledWith(
            ENDPOINT,
            expect.objectContaining({ headers: { 'Content-Type': 'application/json', 'X-Commerce-Assistant-Session': 'guest-session' } })
        );
    });

    it('forwards the shopper token only as an Authorization header and disallows redirects', async () => {
        await sendAssistantMessageAsync(
            { endpointUrl: ENDPOINT, authorizationToken: 'shopper-access-token', guestSessionId: 'guest-session' },
            'Find my order'
        );

        expect(fetchMock).toHaveBeenCalledWith(
            ENDPOINT,
            expect.objectContaining({
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer shopper-access-token' },
                body: '{"message":"Find my order"}',
                redirect: 'error'
            })
        );
    });

    it('does not retry a rejected shopper request as guest', async () => {
        fetchMock.mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized', text: async () => '' });

        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT, authorizationToken: 'invalid' }, 'Find my order')).rejects.toThrow(
            '401'
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(
            ENDPOINT,
            expect.objectContaining({ headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid' } })
        );
    });

    it.each(['https://user:password@example.test/chat', 'https://user@example.test/chat'])(
        'rejects URL credentials before fetch for %s',
        async endpointUrl => {
            expect(isSecureEndpoint(endpointUrl)).toBe(false);
            await expect(sendAssistantMessageAsync({ endpointUrl }, 'Hello')).rejects.toThrow();
            expect(fetchMock).not.toHaveBeenCalled();
        }
    );

    it('rejects oversized messages without truncating or sending them', async () => {
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'x'.repeat(MAX_MESSAGE_LENGTH + 1))).rejects.toThrow(
            `${MAX_MESSAGE_LENGTH} characters`
        );

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('preserves the gateway status on HTTP errors', async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 409,
            statusText: 'Conflict',
            text: async () => '{"error":{"message":"This conversation is unavailable."}}'
        });

        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Hello')).rejects.toMatchObject({
            name: 'AssistantGatewayError',
            status: 409,
            message: 'This conversation is unavailable.'
        } as Partial<AssistantGatewayError>);
    });

    it.each([400, 401, 409, 429, 503])('preserves the gateway pre-execution proof for HTTP %s', async status => {
        fetchMock.mockResolvedValue({
            ok: false,
            status,
            text: async () => '{"error":{"code":"gateway_pre_execution_rejected","message":"Rejected before model dispatch."}}'
        });
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Checkout')).rejects.toMatchObject({
            name: 'AssistantGatewayError',
            status,
            message: 'Rejected before model dispatch.',
            preExecutionRejected: true
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
        { error: 'Backend throttled' },
        { error: { code: 'rate_limit_exceeded' } },
        { error: { code: true } },
        { error: { message: 'gateway_pre_execution_rejected' } },
        { error: 'Backend throttled', preExecutionRejected: true }
    ])('does not infer pre-execution proof from HTTP 429 or unrelated fields: %p', async payload => {
        fetchMock.mockResolvedValue({ ok: false, status: 429, text: async () => JSON.stringify(payload) });
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Checkout')).rejects.toMatchObject({
            status: 429,
            preExecutionRejected: false
        });
    });

    it.each(['Channel context does not match.', { message: 'Channel context does not match.' }])(
        'normalizes string and envelope APIM errors: %p',
        async error => {
            fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => JSON.stringify({ error }) });
            await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Hello')).rejects.toMatchObject({
                message: 'Channel context does not match.',
                status: 400
            });
        }
    );

    it.each([undefined, 'shopper-token'])(
        'sends a conversational confirmation with the public continuation as %s',
        async authorizationToken => {
            await sendAssistantMessageAsync(
                { endpointUrl: ENDPOINT, authorizationToken, guestSessionId: 'guest-session' },
                'Yes, add it to my cart',
                'public-id'
            );
            expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
                message: 'Yes, add it to my cart',
                previous_response_id: 'public-id'
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);
        }
    );

    it('treats a legacy tool pause as an unfinished response without exposing technical controls', async () => {
        const approval = {
            type: 'mcp_approval_request',
            id: 'approval-1',
            name: 'create_payment_link',
            arguments: '{"cartId":"cart-1","amount":42}',
            server_label: 'commerce-ecommerce'
        };
        fetchMock.mockResolvedValue({
            ok: true,
            text: async () => JSON.stringify({ id: 'public-id', status: 'completed', output: [approval] })
        });
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Pay')).resolves.toEqual({
            responseId: 'public-id',
            status: 'failed',
            text: ''
        });
    });

    it.each(['incomplete', 'failed', 'queued'])('preserves an opaque reconciliation handle for status %s', async status => {
        fetchMock.mockResolvedValue({
            ok: true,
            text: async () =>
                JSON.stringify({
                    id: 'reconcile-id',
                    status,
                    incomplete_details: { reason: 'max_output_tokens' },
                    output: [
                        { type: 'mcp_approval_request', id: 'a', name: 'place_order', arguments: '{}', server_label: 'commerce-ecommerce' }
                    ]
                })
        });
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Checkout')).resolves.toEqual({
            responseId: 'reconcile-id',
            status: status === 'incomplete' ? 'incomplete' : 'failed',
            text: ''
        });
    });

    it.each(['other-server', 'commerce-ecommerce'])('fails closed on malformed or duplicate approvals from %s', async server_label => {
        const approval = { type: 'mcp_approval_request', id: 'a', name: 'place_order', arguments: '{}', server_label };
        fetchMock.mockResolvedValue({
            ok: true,
            text: async () => JSON.stringify({ id: 'public-id', status: 'completed', output: [approval, approval] })
        });
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Checkout')).resolves.toMatchObject({
            responseId: 'public-id',
            status: 'failed'
        });
    });

    it('renders only assistant messages, not internal tool content', async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            text: async () =>
                JSON.stringify({
                    id: 'public-id',
                    output: [
                        { type: 'mcp_call', content: 'internal tool result' },
                        { type: 'message', role: 'user', content: 'not assistant output' },
                        { type: 'message', role: 'assistant', content: [{ text: 'Safe reply' }] }
                    ]
                })
        });
        await expect(sendAssistantMessageAsync({ endpointUrl: ENDPOINT }, 'Hello')).resolves.toMatchObject({
            text: 'Safe reply',
            status: undefined
        });
    });

    it.each([undefined, 'shopper-access-token'])('sends only policy-consumed body fields with token %s', async authorizationToken => {
        const options = {
            endpointUrl: ENDPOINT,
            authorizationToken,
            guestSessionId: 'guest-session',
            context: {
                channelId: '5637144607',
                apiSettings: { channelId: 5637144607, baseImageUrl: IMAGE_BASE_URL, oun: '067', key: 'not-for-apim' },
                channel: { RecordId: 5637144607, Currency: 'USD' },
                FirstName: 'Alex',
                EmailAddress: 'alex@example.test',
                user: { token: 'shopper-access-token' },
                routes: { cart: '/cart' },
                currentProduct: { productId: '123' }
            }
        };
        await sendAssistantMessageAsync(options, 'Hello');
        await sendAssistantMessageAsync(options, 'Hello again', 'resp_123');

        const context = {
            channelId: '5637144607',
            apiSettings: { channelId: '5637144607', baseImageUrl: IMAGE_BASE_URL },
            channel: { RecordId: '5637144607' },
            storefront: {
                channelId: '5637144607',
                channelRecordId: '5637144607',
                eCommerceOperatingUnitNumber: '067',
                currency: 'USD'
            }
        };
        expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ message: 'Hello', context });
        const request = fetchMock.mock.calls[1][1];
        expect(JSON.parse(request?.body as string)).toEqual({
            message: 'Hello again',
            previous_response_id: 'resp_123',
            context
        });
        expect(request?.body).not.toContain('shopper-access-token');
    });

    it('preserves independent channel assertions for APIM to detect conflicting configuration', async () => {
        await sendAssistantMessageAsync(
            { endpointUrl: ENDPOINT, context: { channelId: '111', apiSettings: { channelId: 222 }, channel: { RecordId: 333 } } },
            'Hello'
        );

        expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
            message: 'Hello',
            context: {
                channelId: '111',
                apiSettings: { channelId: '222' },
                channel: { RecordId: '333' },
                storefront: { channelId: '222', channelRecordId: '333' }
            }
        });
    });

    it.each([
        IMAGE_BASE_URL,
        'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/',
        'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/search'
    ])('preserves an APIM-supported Commerce CMS image base %s', async baseImageUrl => {
        await sendAssistantMessageAsync({ endpointUrl: ENDPOINT, context: { apiSettings: { baseImageUrl } } }, 'Hello');

        expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
            message: 'Hello',
            context: { apiSettings: { baseImageUrl } }
        });
    });

    it.each([
        undefined,
        'https://images.example.test/cms/image?fileName=/',
        `${IMAGE_BASE_URL}&token=not-for-apim`,
        'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/../private',
        'http://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/'
    ])('omits empty context and unsupported image settings %s', async baseImageUrl => {
        await sendAssistantMessageAsync({ endpointUrl: ENDPOINT, context: { apiSettings: { baseImageUrl } } }, 'Hello');

        expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ message: 'Hello' });
    });

    it.each([undefined, 'shopper-token'])('projects SDK profile/page/routes and the active cart only with a token: %s', async token => {
        await sendAssistantMessageAsync(
            {
                endpointUrl: ENDPOINT,
                authorizationToken: token,
                cartId: 'active-cart_1',
                context: ({
                    user: { firstName: 'Alex', emailAddress: 'alex@example.test', token: 'secret-marker' },
                    locale: 'en-US',
                    app: { routes: { cart: { destinationUrl: '/cart?token=secret-marker' } } },
                    urlTokens: { pageType: 'Product', recordId: 123 },
                    cookies: { value: 'secret-marker' },
                    telemetryData: { activeCart: { ShippingAddress: 'secret-marker' } }
                } as unknown) as IApimAssistantClientOptions['context']
            },
            'hello'
        );
        const request = fetchMock.mock.calls[0][1];
        const context = JSON.parse(request?.body as string).context;
        expect(context.storefront.locale).toBe('en-US');
        expect(context.storefront.routes).toEqual({ cart: '/cart' });
        expect(context.storefront.currentProduct).toEqual({ productId: '123' });
        expect(context.storefront.FirstName).toBe(token ? 'Alex' : undefined);
        expect(context.cartId).toBe(token ? 'active-cart_1' : undefined);
        expect(request?.body).not.toContain('secret-marker');
    });
});
