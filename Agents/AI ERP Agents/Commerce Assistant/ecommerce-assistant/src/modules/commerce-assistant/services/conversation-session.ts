/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

export interface IAssistantSession {
    responseId?: string;
    guestSessionId?: string;
    uncertain?: boolean;
}

const ACTIVE_SESSION_KEY = 'commerce-assistant:active';

const activateSession = (key: string): void => {
    const previous = window.sessionStorage.getItem(ACTIVE_SESSION_KEY);
    if (previous && previous !== key && /^commerce-assistant:[a-f0-9]{64}$/.test(previous)) {
        window.sessionStorage.removeItem(previous);
    }
    window.sessionStorage.setItem(ACTIVE_SESSION_KEY, key);
};

// Tab-scoped continuity only. Never store transcripts, tokens, tool arguments or receipts.
// The backend remains authoritative for the opaque continuation's shopper/channel binding.
export const getConversationStorageKeyAsync = async (scope: string): Promise<string | undefined> => {
    try {
        const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
        return `commerce-assistant:${Array.from(new Uint8Array(digest), byte => `0${byte.toString(16)}`.slice(-2)).join('')}`;
    } catch {
        // Storage/crypto may be disabled; in-memory chat must still work.
        return undefined;
    }
};

export const readConversationSession = (key?: string): IAssistantSession | undefined => {
    try {
        if (key) {
            activateSession(key);
        }
        const value = key ? window.sessionStorage.getItem(key) : undefined;
        if (!value) {
            return undefined;
        }
        const session = JSON.parse(value) as IAssistantSession;
        return {
            responseId: typeof session.responseId === 'string' && session.responseId.length <= 2048 ? session.responseId : undefined,
            guestSessionId:
                typeof session.guestSessionId === 'string' && /^[a-f0-9-]{36}$/.test(session.guestSessionId)
                    ? session.guestSessionId
                    : undefined,
            uncertain: session.uncertain === true
        };
    } catch {
        return undefined;
    }
};

export const writeConversationSession = (key: string | undefined, session?: IAssistantSession): void => {
    if (!key) {
        return;
    }
    try {
        if (session) {
            activateSession(key);
            // Explicit projection prevents accidentally persisting new sensitive state fields.
            window.sessionStorage.setItem(
                key,
                JSON.stringify({ responseId: session.responseId, guestSessionId: session.guestSessionId, uncertain: session.uncertain })
            );
        } else {
            window.sessionStorage.removeItem(key);
            if (window.sessionStorage.getItem(ACTIVE_SESSION_KEY) === key) {
                window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
            }
        }
    } catch {
        // A storage failure is not a reason to repeat a transaction.
    }
};
