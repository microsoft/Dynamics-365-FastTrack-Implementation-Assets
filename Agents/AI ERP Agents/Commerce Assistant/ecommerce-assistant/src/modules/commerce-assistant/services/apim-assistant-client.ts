/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { getAssistantRequestContext, IAssistantRequestContext } from './context-provider';

/**
 * Shape accepted by the `POST /commerce-assistant-ecommerce/chat` API Management operation.
 */
export interface IAssistantChatRequest {
    message: string;
    previous_response_id?: string;
    context?: IAssistantRequestContext;
    approvals?: IAssistantApproval[];
}

export interface IAssistantApproval {
    id: string;
    approve: boolean;
}

export interface IAssistantApprovalRequest {
    type: 'mcp_approval_request';
    id: string;
    name: string;
    arguments: string;
    server_label: 'commerce-ecommerce';
}

export interface IAssistantContentPart {
    text?: string;
}

export interface IAssistantOutputItem {
    type?: string;
    role?: string;
    content?: IAssistantContentPart[] | string;
    id?: string;
    name?: string;
    arguments?: string;
    server_label?: string;
}

/**
 * Shape returned by the API Management operation once it has relayed the Foundry response.
 */
export interface IAssistantChatResponse {
    id?: string;
    output?: IAssistantOutputItem[];
    status?: string;
    incomplete_details?: { reason?: string };
    error?: { message?: string } | string;
}

export interface IAssistantReply {
    responseId?: string;
    text: string;
    status?: 'completed' | 'incomplete' | 'failed';
    approvals: IAssistantApprovalRequest[];
}

export interface IApimAssistantClientOptions {
    /**
     * Absolute HTTPS URL of the API Management chat operation.
     */
    endpointUrl: string;

    /**
     * Delegated shopper access token forwarded to API Management for caller validation.
     */
    authorizationToken?: string;

    guestSessionId?: string;

    context?: IAssistantRequestContext;

    cartId?: string;
}

export const MAX_MESSAGE_LENGTH: number = 4000;

export const ASSISTANT_REQUEST_TIMEOUT_MS: number = 180000;

/**
 * Preserves the gateway status so the module can reset an unavailable conversation.
 */
export class AssistantGatewayError extends Error {
    public readonly status: number;

    public constructor(message: string, status: number) {
        super(message);
        this.name = 'AssistantGatewayError';
        this.status = status;
        Object.setPrototypeOf(this, AssistantGatewayError.prototype);
    }
}

/**
 * Validates that the configured gateway URL is an absolute HTTPS URL.
 * Tokens are only ever sent to an endpoint that passes this check.
 * @param endpointUrl - Configured API Management endpoint.
 * @returns True when the endpoint is safe to call.
 */
export const isSecureEndpoint = (endpointUrl?: string): boolean => {
    if (!endpointUrl) {
        return false;
    }

    try {
        return new URL(endpointUrl).protocol.toLowerCase() === 'https:';
    } catch {
        return false;
    }
};

/**
 * Flattens the Foundry style `output` array into the assistant reply text.
 * @param payload - Parsed gateway response.
 * @returns The assistant text, or an empty string when nothing usable was returned.
 */
export const extractReplyText = (payload: IAssistantChatResponse): string => {
    const outputItems = payload.output ?? [];
    const texts: string[] = [];

    for (const item of outputItems) {
        if ((item.type && item.type !== 'message') || (item.role && item.role !== 'assistant')) {
            continue;
        }

        if (typeof item.content === 'string') {
            texts.push(item.content);
            continue;
        }

        for (const part of item.content ?? []) {
            if (typeof part.text === 'string') {
                texts.push(part.text);
            }
        }
    }

    return texts.join('\n\n').trim();
};

const getPendingApprovals = (payload: IAssistantChatResponse): IAssistantApprovalRequest[] => {
    const items = (payload.output ?? []).filter(item => item.type === 'mcp_approval_request');
    const ids = new Set<string>();
    for (const item of items) {
        if (
            typeof item.id !== 'string' ||
            !item.id ||
            ids.has(item.id) ||
            typeof item.name !== 'string' ||
            !item.name ||
            typeof item.arguments !== 'string' ||
            item.server_label !== 'commerce-ecommerce'
        ) {
            throw new Error('The assistant gateway returned invalid approval details.');
        }
        ids.add(item.id);
    }
    return items as IAssistantApprovalRequest[];
};

/**
 * Sends a single shopper turn to the API Management assistant gateway.
 * API Management owns the Foundry credentials and backend routing, so the storefront
 * only needs the gateway URL and, optionally, the signed-in shopper's token.
 * @param options - Gateway endpoint and caller token.
 * @param message - Shopper prompt.
 * @param previousResponseId - Identifier returned by the previous turn, used to continue the conversation.
 * @param approvals - Explicit shopper decisions for the entire current pending list.
 * @returns The assistant reply plus the response identifier for the next turn.
 */
export const sendAssistantMessageAsync = async (
    options: IApimAssistantClientOptions,
    message: string,
    previousResponseId?: string,
    approvals?: IAssistantApproval[]
): Promise<IAssistantReply> => {
    if (!isSecureEndpoint(options.endpointUrl)) {
        throw new Error('The commerce assistant endpoint must be an absolute HTTPS URL.');
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
        throw new RangeError(`Assistant messages cannot exceed ${MAX_MESSAGE_LENGTH} characters.`);
    }

    const body: IAssistantChatRequest = { message };
    if (approvals) {
        if (!previousResponseId || !approvals.length || new Set(approvals.map(approval => approval.id)).size !== approvals.length) {
            throw new Error('Approvals require a current conversation and unique request identifiers.');
        }
        body.approvals = approvals;
    }

    if (previousResponseId) {
        body.previous_response_id = previousResponseId;
    }

    const context = getAssistantRequestContext(options.context, !!options.authorizationToken, options.cartId);
    if (context) {
        body.context = context;
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (options.authorizationToken) {
        headers.Authorization = `Bearer ${options.authorizationToken}`;
    } else if (options.guestSessionId) {
        headers['X-Commerce-Assistant-Session'] = options.guestSessionId;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ASSISTANT_REQUEST_TIMEOUT_MS);
    try {
        const httpResponse = await fetch(options.endpointUrl, {
            method: 'POST',
            headers,
            redirect: 'error',
            signal: controller.signal,
            body: JSON.stringify(body)
        });

        const responseText = await httpResponse.text();
        let payload: IAssistantChatResponse | undefined;

        if (responseText) {
            try {
                payload = JSON.parse(responseText) as IAssistantChatResponse;
            } catch {
                payload = undefined;
            }
        }

        if (!httpResponse.ok) {
            const gatewayMessage = typeof payload?.error === 'string' ? payload.error : payload?.error?.message;
            throw new AssistantGatewayError(
                gatewayMessage ?? `The assistant gateway returned ${httpResponse.status} ${httpResponse.statusText}.`,
                httpResponse.status
            );
        }

        if (!payload || (payload.output !== undefined && !Array.isArray(payload.output))) {
            throw new Error('The assistant gateway returned an empty or invalid response.');
        }

        let status: IAssistantReply['status'] =
            payload.status === undefined || payload.status === 'completed' || payload.status === 'incomplete' ? payload.status : 'failed';
        let pending: IAssistantApprovalRequest[] = [];
        try {
            pending = getPendingApprovals(payload);
            if (pending.length && (status !== 'completed' || !payload.id)) {
                status = status === 'incomplete' ? 'incomplete' : 'failed';
                pending = [];
            }
        } catch {
            status = 'failed';
        }
        return { responseId: payload.id, text: extractReplyText(payload), status, approvals: pending };
    } catch (error) {
        if (controller.signal.aborted) {
            throw new Error('The assistant request timed out; its outcome is unknown.');
        }
        throw error;
    } finally {
        clearTimeout(timeout);
    }
};
