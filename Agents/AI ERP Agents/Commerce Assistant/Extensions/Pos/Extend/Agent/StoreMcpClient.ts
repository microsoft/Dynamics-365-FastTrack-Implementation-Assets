/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Calls the Commerce store MCP tools (Retail Server `/mcp/store`) directly from POS.
 *
 * The side panel's shift, cash and return cards read their data here rather than from the agent's reply, so
 * every amount, count and status on a card is what Commerce returned, never something the model
 * wrote. The agent still reaches the same tools through its own MCP connection for conversational
 * requests; this client is what lets POS show the exact figures and run the operator's own clicks
 * (reconcile the selected lines, record the movement in the form) without another model turn.
 *
 * The endpoint is stateless, so each call is one JSON-RPC `tools/call` POST with no `initialize`
 * handshake. It is authenticated the same way POS calls Retail Server: the signed-in worker's token,
 * plus the device token so the tools that need a device-bound session (reconciliation, safes) work.
 *
 * This is a POS (SystemJS) module, not part of the React bundle.
 */

import { IExtensionContext } from "PosApi/Framework/ExtensionContext";
import { ClientEntities, ProxyEntities } from "PosApi/Entities";
import {
    GetAuthenticationTokenClientRequest,
    GetAuthenticationTokenClientResponse,
    GetDeviceConfigurationClientRequest,
    GetDeviceConfigurationClientResponse
} from "PosApi/Consume/Device";
import { GetCurrentShiftClientRequest, GetCurrentShiftClientResponse } from "PosApi/Consume/Shifts";
import { StringExtensions } from "PosApi/TypeExtensions";
import { capturePosSession } from "./PosSession";

/** The Retail Server route of the store MCP endpoint. */
const STORE_MCP_PATH: string = "/mcp/store";

/** An explicit endpoint, when the deployment does not serve MCP from the POS Retail Server. */
let endpointOverride: string = StringExtensions.EMPTY;

/** JSON-RPC request identifiers. Any increasing number will do; the endpoint only echoes it. */
let nextRequestId: number = 1;

/** The register POS is running on, as the MCP tools address it. */
export interface IStoreRegister {
    /** The terminal (register) identifier, for example "HOUSTON-19". */
    terminalId: string;
    /** The store number, for example "HOUSTON". */
    storeNumber: string;
    /** The store's channel record identifier. Every store tool takes it as `channelId`. */
    channelId: number;
    /** The shift open on this register, when there is one. */
    shiftId?: number;
    /** The terminal that owns the open shift. Differs from terminalId for a shared or resumed shift. */
    shiftTerminalId?: string;
    /** Whether POS verified its shift attachment, including an explicit no-shift response. */
    shiftAttachmentKnown?: boolean;
}

/**
 * Points the client at a specific MCP endpoint instead of the one derived from the POS Retail Server.
 * @param endpoint The full endpoint URL, for example "https://contoso.commerce.dynamics.com/mcp/store". Empty resets.
 */
export function setStoreMcpEndpoint(endpoint: string): void {
    endpointOverride = (endpoint || StringExtensions.EMPTY).trim();
}

/**
 * Works out the MCP endpoint: the override when set, otherwise the Retail Server POS already talks to,
 * with `/Commerce` replaced by `/mcp/store`.
 * @returns The endpoint URL.
 */
export function getStoreMcpEndpoint(): string {
    if (!StringExtensions.isNullOrWhitespace(endpointOverride)) {
        return endpointOverride;
    }

    const commerceGlobal: any = (typeof window !== "undefined") ? (window as any).Commerce : undefined;
    let retailServerUrl: unknown = commerceGlobal?.ApplicationSession?.instance?.posConfiguration?.retailServerUrl;

    if ((typeof retailServerUrl !== "string" || StringExtensions.isNullOrWhitespace(retailServerUrl))
        && commerceGlobal?.ApplicationStorage && commerceGlobal?.ApplicationStorageIDs) {
        retailServerUrl = commerceGlobal.ApplicationStorage.getItem(commerceGlobal.ApplicationStorageIDs.RETAIL_SERVER_URL);
    }

    if (typeof retailServerUrl !== "string" || StringExtensions.isNullOrWhitespace(retailServerUrl)) {
        throw new Error("POS has no Retail Server URL, so the store tools cannot be reached.");
    }

    const baseUrl: string = retailServerUrl.trim().replace(/\/+$/, "").replace(/\/commerce$/i, "");

    return baseUrl + STORE_MCP_PATH;
}

/**
 * Reads which register POS is running on and the shift open on it.
 * @param context The POS extension context.
 * @param correlationId The correlation identifier for logging.
 * @returns The register.
 */
export async function getCurrentRegisterAsync(context: IExtensionContext, correlationId?: string): Promise<IStoreRegister> {
    const deviceResult: ClientEntities.ICancelableDataResult<GetDeviceConfigurationClientResponse> =
        await context.runtime.executeAsync(
            new GetDeviceConfigurationClientRequest<GetDeviceConfigurationClientResponse>(correlationId));
    const device: ProxyEntities.DeviceConfiguration | undefined =
        deviceResult.canceled ? undefined : deviceResult.data?.result;

    if (!device || StringExtensions.isNullOrWhitespace(device.TerminalId) || !(device.ChannelId > 0)) {
        throw new Error("POS could not read this register's terminal and store.");
    }

    const register: IStoreRegister = {
        terminalId: device.TerminalId,
        storeNumber: device.StoreNumber,
        channelId: device.ChannelId,
        shiftAttachmentKnown: false
    };

    try {
        const shiftResult: ClientEntities.ICancelableDataResult<GetCurrentShiftClientResponse> =
            await context.runtime.executeAsync(new GetCurrentShiftClientRequest<GetCurrentShiftClientResponse>(correlationId));
        if (!shiftResult.canceled && shiftResult.data && "result" in shiftResult.data) {
            const shift: ProxyEntities.Shift | undefined = shiftResult.data.result;
            if (shift === undefined || shift === null || shift.ShiftId === 0) {
                register.shiftAttachmentKnown = true;
            } else if (typeof shift.ShiftId === "number" && isFinite(shift.ShiftId)
                && shift.ShiftId > 0 && Math.floor(shift.ShiftId) === shift.ShiftId
                && typeof shift.TerminalId === "string" && !StringExtensions.isNullOrWhitespace(shift.TerminalId)) {
                register.shiftId = shift.ShiftId;
                register.shiftTerminalId = shift.TerminalId;
                register.shiftAttachmentKnown = true;
            }
        }
    } catch (error) {
        context.logger.logWarning(`StoreMcpClient: current shift attachment could not be verified. ${describeError(error)}`, correlationId);
    }

    return register;
}

/**
 * Calls one store MCP tool and returns its structured result.
 * @param context The POS extension context.
 * @param toolName The tool, for example "get_store_shifts".
 * @param args The tool's arguments. `channelId` is filled in from the register when absent.
 * @param correlationId The correlation identifier for logging.
 * @param options Returns omit channelId. Shift actions can also guard the originating session
 * and verify the current attachment immediately before dispatch.
 * @returns The tool's structured content.
 */
export async function callStoreToolAsync(
    context: IExtensionContext,
    toolName: string,
    args?: Record<string, unknown>,
    correlationId?: string,
    options?: {
        includeChannelId?: boolean;
        assertCurrentSession?: () => void;
        beforeDispatch?: () => Promise<void>;
    }
): Promise<any> {
    const assertCurrentSession: () => void = options?.assertCurrentSession ?? capturePosSession();
    const logCorrelationId: string = StringExtensions.isNullOrWhitespace(correlationId)
        ? context.logger.getNewCorrelationId()
        : correlationId;
    const toolArguments: Record<string, unknown> = { ...(args || {}) };

    try {
        assertCurrentSession();
        if (options?.includeChannelId !== false && typeof toolArguments.channelId !== "number") {
            const register: IStoreRegister = await getCurrentRegisterAsync(context, logCorrelationId);
            assertCurrentSession();
            toolArguments.channelId = register.channelId;
        }

        const headers: Record<string, string> = await getHeadersAsync(context);
        assertCurrentSession();
        if (options?.beforeDispatch) {
            await options.beforeDispatch();
            assertCurrentSession();
        }
        const response: Response = await fetch(getStoreMcpEndpoint(), {
            method: "POST",
            headers: headers,
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: nextRequestId++,
                method: "tools/call",
                params: { name: toolName, arguments: toolArguments }
            })
        });
        const responseText: string = await response.text();

        if (!response.ok) {
            throw new Error(`The store tools answered ${response.status} ${response.statusText}.`
                + (StringExtensions.isNullOrWhitespace(responseText) ? "" : ` ${responseText.substring(0, 300)}`));
        }

        return readToolResult(toolName, readJsonRpcMessage(responseText));
    } catch (error) {
        const detail: string = describeError(error);
        context.logger.logError(`StoreMcpClient: ${toolName} failed. Code: STORE_MCP_REQUEST_FAILED.`, logCorrelationId);
        throw new Error(detail);
    }
}

/**
 * Builds the request headers: the signed-in worker's token and, when POS has one, the device token.
 * @param context The POS extension context.
 * @returns The headers.
 */
async function getHeadersAsync(context: IExtensionContext): Promise<Record<string, string>> {
    const authenticationResponse: ClientEntities.ICancelableDataResult<GetAuthenticationTokenClientResponse> =
        await context.runtime.executeAsync(new GetAuthenticationTokenClientRequest<GetAuthenticationTokenClientResponse>());
    const authenticationToken: any = authenticationResponse.data?.result;
    const userToken: string = authenticationToken?.token ?? StringExtensions.EMPTY;

    if (StringExtensions.isNullOrWhitespace(userToken)) {
        throw new Error("Could not get the signed-in worker's authentication token.");
    }

    const headers: Record<string, string> = {
        Authorization: `${authenticationToken.tokenType || "id_token"} ${userToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream"
    };

    const authentication: any = (window as any).Commerce?.Authentication;
    const deviceTokenResult: any = authentication?.AuthenticationProviderManager
        ? await authentication.AuthenticationProviderManager.instance
            .acquireToken(authentication.AuthenticationProviderResourceType.DEVICE)
            .getPromise()
        : null;
    const deviceToken: string = deviceTokenResult?.token ?? StringExtensions.EMPTY;

    if (!StringExtensions.isNullOrWhitespace(deviceToken)) {
        headers.DeviceToken = deviceToken;
    }

    return headers;
}

/**
 * Reads the JSON-RPC message from the response, which the endpoint may send as plain JSON or as one
 * server-sent event.
 * @param responseText The response body.
 * @returns The JSON-RPC message.
 */
function readJsonRpcMessage(responseText: string): any {
    const text: string = (responseText || StringExtensions.EMPTY).trim();
    if (text.length === 0) {
        throw new Error("The store tools returned an empty response.");
    }

    if (text.charAt(0) === "{") {
        return JSON.parse(text);
    }

    const dataLines: string[] = text.split(/\r?\n/)
        .filter((line: string) => line.indexOf("data:") === 0)
        .map((line: string) => line.substring(5).trim())
        .filter((line: string) => line.length > 0);

    for (let index: number = dataLines.length - 1; index >= 0; index--) {
        try {
            const message: any = JSON.parse(dataLines[index]);
            if (message && (message.result !== undefined || message.error !== undefined)) {
                return message;
            }
        } catch {
            // Not a JSON-RPC message; keep looking.
        }
    }

    throw new Error("The store tools returned a response POS could not read.");
}

/**
 * Takes the tool's structured result out of a JSON-RPC message, or throws the tool's error.
 * @param toolName The tool called, for the error message.
 * @param message The JSON-RPC message.
 * @returns The structured result.
 */
function readToolResult(toolName: string, message: any): any {
    if (message?.error) {
        throw new Error(`${toolName}: ${message.error.message || JSON.stringify(message.error)}`);
    }

    const result: any = message?.result;
    const firstText: string | undefined = Array.isArray(result?.content)
        ? result.content.filter((block: any) => block && block.type === "text").map((block: any) => block.text)[0]
        : undefined;

    if (result?.isError) {
        throw new Error(`${toolName}: ${firstText || "the tool reported an error."}`);
    }

    if (result?.structuredContent !== undefined && result.structuredContent !== null) {
        return result.structuredContent;
    }

    if (typeof firstText === "string") {
        try {
            return JSON.parse(firstText);
        } catch {
            return { text: firstText };
        }
    }

    throw new Error(`${toolName} returned no result.`);
}

/**
 * Describes an error for the operator and the log.
 * @param error The error.
 * @returns A readable description.
 */
function describeError(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }

    if (typeof error === "string") {
        return error;
    }

    try {
        return JSON.stringify(error);
    } catch {
        return "Unexpected error.";
    }
}
