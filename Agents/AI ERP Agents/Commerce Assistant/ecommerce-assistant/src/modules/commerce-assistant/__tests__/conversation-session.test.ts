/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import {
    getConversationStorageKeyAsync,
    IAssistantSession,
    readConversationSession,
    writeConversationSession
} from '../services/conversation-session';

describe('Commerce assistant tab session continuity', () => {
    const cryptoDescriptor = Object.getOwnPropertyDescriptor(window, 'crypto');
    const encoderDescriptor = Object.getOwnPropertyDescriptor(global, 'TextEncoder');
    beforeEach(() => {
        Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
        Object.defineProperty(global, 'TextEncoder', { configurable: true, value: TextEncoder });
        window.sessionStorage.clear();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        if (cryptoDescriptor) {
            Object.defineProperty(window, 'crypto', cryptoDescriptor);
        }
        if (encoderDescriptor) {
            Object.defineProperty(global, 'TextEncoder', encoderDescriptor);
        }
    });

    it('uses a deterministic opaque tab key that separates shoppers, stores and endpoints', async () => {
        const key = await getConversationStorageKeyAsync('endpoint|store|issuer|shopper-1');
        expect(key).toMatch(/^commerce-assistant:[a-f0-9]{64}$/);
        expect(key).not.toContain('shopper');
        expect(await getConversationStorageKeyAsync('endpoint|store|issuer|shopper-1')).toBe(key);
        for (const scope of ['endpoint|store|issuer|shopper-2', 'endpoint|other-store|issuer|shopper-1', 'other|store|issuer|shopper-1']) {
            expect(await getConversationStorageKeyAsync(scope)).not.toBe(key);
        }
    });

    it('projects only opaque handles, not tokens, transcript, approvals or payment details', () => {
        writeConversationSession('key', ({
            responseId: 'public-id',
            guestSessionId: '00000000-0000-4000-8000-000000000000',
            uncertain: true,
            token: 'never-persist',
            entries: [{ text: 'payment detail' }],
            approvals: [{ arguments: 'amount' }]
        } as unknown) as IAssistantSession);
        const json = window.sessionStorage.getItem('key');
        expect(json).not.toMatch(/never-persist|payment|amount|entries|approvals/);
        expect(readConversationSession('key')).toEqual({
            responseId: 'public-id',
            guestSessionId: '00000000-0000-4000-8000-000000000000',
            uncertain: true
        });
        writeConversationSession('key');
        expect(readConversationSession('key')).toBeUndefined();
    });

    it('does not resurrect a previous shopper/store session after a different scope has mounted', async () => {
        const first = await getConversationStorageKeyAsync('first-shopper-store');
        const second = await getConversationStorageKeyAsync('different-shopper-or-store');
        writeConversationSession(first, { responseId: 'old-public-id' });
        expect(readConversationSession(second)).toBeUndefined();
        expect(readConversationSession(first)).toBeUndefined();
    });

    it('tolerates corrupted storage, blocked storage and unavailable browser crypto without retries', async () => {
        window.sessionStorage.setItem('key', '{');
        expect(readConversationSession('key')).toBeUndefined();
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('Storage disabled');
        });
        expect(() => writeConversationSession('key', { responseId: 'public-id' })).not.toThrow();
        Object.defineProperty(window, 'crypto', { configurable: true, value: {} });
        expect(await getConversationStorageKeyAsync('scope')).toBeUndefined();
    });
});
