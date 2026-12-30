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

    it('projects a single displayed assistant turn with opaque handles, never raw SDK data or tool details', () => {
        const lastAssistantTurn = {
            responseId: 'public-id',
            text: 'Choose a catalog: 1. First, 2. Second',
            expiresAt: Date.now() + 3600000
        };
        writeConversationSession('key', ({
            responseId: 'public-id',
            lastAssistantTurn,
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
            lastAssistantTurn,
            guestSessionId: '00000000-0000-4000-8000-000000000000',
            uncertain: true
        });
        writeConversationSession('key');
        expect(readConversationSession('key')).toBeUndefined();
    });

    it.each(['legacy', 'expired', 'mismatched', 'oversized', 'malformed', 'too-far-future'])(
        'does not restore a hidden-choice continuation from a %s record',
        kind => {
            const lastAssistantTurn = {
                responseId: kind === 'mismatched' ? 'other' : 'public-id',
                text: kind === 'oversized' ? 'x'.repeat(32769) : 'Choose a catalog: 1. First, 2. Second',
                expiresAt: kind === 'expired' ? Date.now() - 1 : Date.now() + (kind === 'too-far-future' ? 7200000 : 3600000)
            };
            window.sessionStorage.setItem(
                'key',
                JSON.stringify({
                    responseId: 'public-id',
                    lastAssistantTurn: kind === 'legacy' ? undefined : kind === 'malformed' ? 'invalid' : lastAssistantTurn,
                    uncertain: true
                })
            );
            const restored = readConversationSession('key');
            expect(restored?.responseId).toBeUndefined();
            expect((restored as IAssistantSession & { lastAssistantTurn?: object })?.lastAssistantTurn).toBeUndefined();
            expect(restored?.uncertain).toBe(true);
        }
    );

    it('does not resurrect a previous shopper/store session after a different scope has mounted', async () => {
        const first = await getConversationStorageKeyAsync('first-shopper-store');
        const second = await getConversationStorageKeyAsync('different-shopper-or-store');
        writeConversationSession(first, { responseId: 'old-public-id' });
        expect(readConversationSession(second)).toBeUndefined();
        expect(readConversationSession(first)).toBeUndefined();
    });

    it('hands off only a warning to compatible scoped hydration, never a hidden continuation', async () => {
        const known = await getConversationStorageKeyAsync('known-account-store');
        const knownOutcome = await getConversationStorageKeyAsync('outcome-known-account-store');
        const unknown = await getConversationStorageKeyAsync('unknown-account-store');
        const unknownOutcome = await getConversationStorageKeyAsync('outcome-unknown-account-store');
        const handoff = (await getConversationStorageKeyAsync('same-shopper-store-unknown-profile')) as string;
        const other = (await getConversationStorageKeyAsync('other-shopper-store')) as string;
        writeConversationSession(
            known,
            {
                responseId: 'saved',
                lastAssistantTurn: { responseId: 'saved', text: 'Saved order context', expiresAt: Date.now() + 3600000 },
                uncertain: true
            },
            knownOutcome,
            [handoff]
        );
        expect(readConversationSession(unknown, unknownOutcome, true, handoff)).toEqual({
            uncertain: true,
            uncertaintyHandoffScopes: [handoff]
        });
        expect(readConversationSession(unknown, unknownOutcome, true, other)).toBeUndefined();
        expect(window.sessionStorage.getItem(known as string)).toContain('saved');
        writeConversationSession(unknown, { uncertain: true }, unknownOutcome, [handoff], true);
        expect(readConversationSession(unknown, unknownOutcome, true, handoff)).toEqual({
            uncertain: true,
            uncertaintyHandoffScopes: [handoff]
        });
    });

    it('requires exact profile restoration before executing against an unbound legacy warning', async () => {
        const known = await getConversationStorageKeyAsync('legacy-account-store');
        const unknown = await getConversationStorageKeyAsync('unknown-account-store');
        const handoff = (await getConversationStorageKeyAsync('same-shopper-store-unknown-profile')) as string;
        writeConversationSession(undefined, { uncertain: true }, known);
        expect(readConversationSession(undefined, unknown, true, handoff)).toEqual({ pendingOutcomeScope: true });
        expect(readConversationSession(undefined, known)?.uncertain).toBe(true);
    });

    it('defers only missing-scope activation until an unresolved profile can select its exact saved scope', async () => {
        const known = await getConversationStorageKeyAsync('known-account-store');
        const knownOutcome = await getConversationStorageKeyAsync('outcome-known-account-store');
        const unknown = await getConversationStorageKeyAsync('unknown-account-store');
        const unknownOutcome = await getConversationStorageKeyAsync('outcome-unknown-account-store');
        writeConversationSession(
            known,
            {
                responseId: 'saved',
                lastAssistantTurn: { responseId: 'saved', text: 'Visible saved choice', expiresAt: Date.now() + 3600000 },
                uncertain: true
            },
            knownOutcome
        );
        expect(readConversationSession(unknown, unknownOutcome, true)).toBeUndefined();
        expect(window.sessionStorage.getItem(known as string)).toContain('saved');
        expect(readConversationSession(known, knownOutcome, true)).toMatchObject({ responseId: 'saved', uncertain: true });
        // A resolved/default boundary still removes old state and cannot restore it.
        expect(readConversationSession(unknown, unknownOutcome)).toBeUndefined();
        expect(readConversationSession(known, knownOutcome)?.responseId).toBeUndefined();
        expect(readConversationSession(known, knownOutcome)?.uncertain).not.toBe(true);
    });

    it('keeps only a stable outcome warning across locale continuations and clears it at scope boundaries', async () => {
        const english = await getConversationStorageKeyAsync('en-US|shopper|store|endpoint');
        const french = await getConversationStorageKeyAsync('fr-FR|shopper|store|endpoint');
        const outcome = await getConversationStorageKeyAsync('outcome|shopper|store|endpoint');
        writeConversationSession(english, { responseId: 'old-response', uncertain: true }, outcome);
        expect(JSON.parse(window.sessionStorage.getItem(outcome as string) as string)).toEqual({ uncertain: true });
        expect(readConversationSession(french, outcome)).toEqual({ uncertain: true });
        expect(window.sessionStorage.getItem(english as string)).toBeNull();
        for (const boundary of ['other-shopper', 'guest', 'other-store', 'other-endpoint']) {
            writeConversationSession(french, { uncertain: true }, outcome);
            const isolated = await getConversationStorageKeyAsync(boundary);
            const isolatedOutcome = await getConversationStorageKeyAsync(`outcome|${boundary}`);
            expect(readConversationSession(isolated, isolatedOutcome)).toBeUndefined();
            expect(readConversationSession(french, outcome)?.uncertain).not.toBe(true);
        }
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
