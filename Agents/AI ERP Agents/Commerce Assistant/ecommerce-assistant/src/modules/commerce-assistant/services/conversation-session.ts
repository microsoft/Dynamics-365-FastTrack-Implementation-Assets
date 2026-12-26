/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

export interface IAssistantTurn {
    responseId: string;
    text: string;
    expiresAt: number;
}

export interface IAssistantSession {
    responseId?: string;
    guestSessionId?: string;
    uncertain?: boolean;
    lastAssistantTurn?: IAssistantTurn;
}

export const ASSISTANT_TURN_TTL_MS: number = 60 * 60 * 1000;

const ACTIVE_SESSION_KEY = 'commerce-assistant:active';
const ACTIVE_OUTCOME_KEY = 'commerce-assistant:active-outcome';

const activateSession = (key: string, activeKey: string = ACTIVE_SESSION_KEY): void => {
    const previous = window.sessionStorage.getItem(activeKey);
    if (previous && previous !== key && /^commerce-assistant:[a-f0-9]{64}$/.test(previous)) {
        window.sessionStorage.removeItem(previous);
    }
    window.sessionStorage.setItem(activeKey, key);
};

// One bounded displayed assistant turn accompanies its matching handle, never a full transcript or raw SDK state.
// Tab-scoped restoration expires after one hour; tokens and tool arguments are never selected for storage.
// The backend remains authoritative for the opaque continuation's shopper/channel binding.
export const getRestorableAssistantTurn = (session?: IAssistantSession): IAssistantTurn | undefined => {
    const turn = session?.lastAssistantTurn;
    const now = Date.now();
    if (
        typeof session?.responseId !== 'string' ||
        !session.responseId ||
        session.responseId.length > 2048 ||
        !turn ||
        turn.responseId !== session.responseId ||
        typeof turn.text !== 'string' ||
        !turn.text.trim() ||
        turn.text.length > 32768 ||
        !Number.isSafeInteger(turn.expiresAt) ||
        turn.expiresAt <= now ||
        turn.expiresAt > now + ASSISTANT_TURN_TTL_MS
    ) {
        return undefined;
    }
    return { responseId: turn.responseId, text: turn.text, expiresAt: turn.expiresAt };
};

export const getConversationStorageKeyAsync = async (scope: string): Promise<string | undefined> => {
    try {
        const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
        return `commerce-assistant:${Array.from(new Uint8Array(digest), byte => `0${byte.toString(16)}`.slice(-2)).join('')}`;
    } catch {
        // Storage/crypto may be disabled; in-memory chat must still work.
        return undefined;
    }
};

export const readConversationSession = (key?: string, outcomeKey?: string): IAssistantSession | undefined => {
    try {
        let uncertain = false;
        if (outcomeKey) {
            activateSession(outcomeKey, ACTIVE_OUTCOME_KEY);
            const outcome = window.sessionStorage.getItem(outcomeKey);
            uncertain = !!outcome && (JSON.parse(outcome) as IAssistantSession).uncertain === true;
        }
        if (key) {
            activateSession(key);
        }
        const value = key ? window.sessionStorage.getItem(key) : undefined;
        if (!value) {
            return uncertain ? { uncertain: true } : undefined;
        }
        const session = JSON.parse(value) as IAssistantSession;
        const lastAssistantTurn = getRestorableAssistantTurn(session);
        if (!lastAssistantTurn && key) {
            // Legacy, expired or malformed state cannot restore a chooser without its visible choices.
            window.sessionStorage.removeItem(key);
        }
        return {
            responseId: lastAssistantTurn?.responseId,
            lastAssistantTurn,
            guestSessionId:
                typeof session.guestSessionId === 'string' && /^[a-f0-9-]{36}$/.test(session.guestSessionId)
                    ? session.guestSessionId
                    : undefined,
            uncertain: uncertain || session.uncertain === true
        };
    } catch {
        return undefined;
    }
};

export const writeConversationSession = (key: string | undefined, session?: IAssistantSession, outcomeKey?: string): void => {
    try {
        if (outcomeKey) {
            activateSession(outcomeKey, ACTIVE_OUTCOME_KEY);
            // Stable outcome scope carries only a warning, never locale-specific continuation.
            if (session?.uncertain) {
                window.sessionStorage.setItem(outcomeKey, JSON.stringify({ uncertain: true }));
            } else {
                window.sessionStorage.removeItem(outcomeKey);
            }
        }
        if (!key) {
            return;
        }
        if (session) {
            activateSession(key);
            const lastAssistantTurn = getRestorableAssistantTurn(session);
            // Explicit projection prevents accidentally persisting new sensitive state fields.
            window.sessionStorage.setItem(
                key,
                JSON.stringify({
                    responseId: lastAssistantTurn?.responseId,
                    lastAssistantTurn,
                    guestSessionId: session.guestSessionId,
                    uncertain: session.uncertain
                })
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
