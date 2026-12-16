/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Builds the side panel's return card from the Commerce store MCP returns tools.
 *
 * The agent only names the purchase and, optionally, the lines the customer said they are returning.
 * POS reads the purchase itself with find_purchase_for_return, so the card shows Commerce's lines,
 * returnable quantities and reason codes rather than ones the model wrote. Nothing is returned or
 * refunded until the associate confirms on the card, which runs the operations made by
 * createReturnOperations.
 *
 * Tools used: find_purchase_for_return, create_return_cart, process_return_refund and
 * suspend_return_cart. They take the store and register from the signed-in POS session, so none of
 * them is sent a channelId. To finish a return with POS's own payment operations, the card suspends
 * it with suspend_return_cart and POS recalls that same cart with ResumeSuspendedCartClientRequest,
 * so there is only ever one return cart and one place that refunds it.
 *
 * Once a return is complete, the card can show its receipt and print it. Both use POS's own
 * requests: GetReceiptsClientRequest reads the receipts Commerce formats for this register's hardware
 * profile, the way Show journal does, and PrinterPrintRequest prints them on its printers.
 */

import { ResumeSuspendedCartClientRequest, ResumeSuspendedCartClientResponse } from "PosApi/Consume/Cart";
import { GetHardwareProfileClientRequest, GetHardwareProfileClientResponse } from "PosApi/Consume/Device";
import { PrinterPrintRequest, PrinterPrintResponse } from "PosApi/Consume/Peripherals";
import { GetReceiptsClientRequest, GetReceiptsClientResponse } from "PosApi/Consume/SalesOrders";
import { ClientEntities, ProxyEntities } from "PosApi/Entities";
import { IExtensionContext } from "PosApi/Framework/ExtensionContext";
import { StringExtensions } from "PosApi/TypeExtensions";
import {
    IAgentActionDetails,
    IAgentReceiptTextRun,
    IAgentRefundCard,
    IAgentReturnCart,
    IAgentReturnCartLine,
    IAgentReturnInvoiceChoice,
    IAgentReturnLineRequest,
    IAgentReturnOperations,
    IAgentReturnPurchaseReceipt,
    IAgentReturnReasonCode,
    IAgentReturnReceipt,
    IAgentReturnReceipts,
    IAgentReturnRefund,
    IAgentReturnRefundOutcome,
    IAgentReturnSubReasonCode,
    IAgentReturnableLine,
    IAgentSuspendedReturn
} from "ContosoSideChat";
import {
    GetInvoicesBySalesIdRequest,
    GetInvoicesBySalesIdResponse,
    GetSalesOrderDetailsByTransactionIdRequest,
    GetSalesOrderDetailsByTransactionIdResponse,
    SearchSalesTransactionsByReceiptIdRequest,
    SearchSalesTransactionsByReceiptIdResponse
} from "./OobRetailServerRequests";
import { callStoreToolAsync } from "./StoreMcpClient";
import { capturePosSession } from "./PosSession";

/** Reads a purchase and what can be returned from it. */
export const FIND_PURCHASE_FOR_RETURN_TOOL: string = "find_purchase_for_return";

/** Creates a return cart, or adds lines to a cash-and-carry return cart. Refunds nothing. */
export const CREATE_RETURN_CART_TOOL: string = "create_return_cart";

/** Refunds a return cart to the original cards and completes the return. */
export const PROCESS_RETURN_REFUND_TOOL: string = "process_return_refund";

/** Suspends a return cart so it can be recalled in POS. */
export const SUSPEND_RETURN_CART_TOOL: string = "suspend_return_cart";

/** The limits the returns tools enforce, checked here first so a bad request never reaches them. */
export const MAX_ORDER_REFERENCE_LENGTH: number = 50;
export const MAX_RETURN_LINES: number = 100;
export const MAX_REASON_CODE_INPUT_LENGTH: number = 100;
export const MAX_RECEIPT_EMAIL_LENGTH: number = 80;
const MAX_CART_ID_LENGTH: number = 100;
const MAX_ERROR_DETAIL_LENGTH: number = 240;

/**
 * The style markers in receipt text. Text after |2C (bold) or |4C (double-size bold) prints double
 * width; text after |1C or |3C prints normally. Commerce writes the escape as &#x1B;.
 */
const RECEIPT_STYLE_MARKER: RegExp = /(?:&#x1B;|\x1B)\|([1-4])C/;

/** The returns tools read the store and register from the signed-in session and take no channelId. */
const RETURN_TOOL_OPTIONS: { includeChannelId: boolean } = { includeChannelId: false };

/** The reason find_purchase_for_return gives for a line voided on the original sale. */
const VOIDED_LINE_REASON: string = "Voided";

/** The error find_purchase_for_return reports for a sales order it can't choose an invoice of. */
const MULTIPLE_INVOICES_CODE: string = "MultipleInvoicesForSalesOrder";

/** The sales type of a return invoice, which find_purchase_for_return never returns items from. */
const RETURN_INVOICE_SALES_TYPE: string = "RETURNITEM";

/** What a card helper returns: a summary for the agent and the card's data. */
export interface IReturnCardResult<TReceipt> {
    summary: string;
    receipt: TReceipt;
    /** Follow-up requests that fit the data read, used when the agent sent none. */
    prompts: string[];
}

/**
 * What the associate is told for each error code the returns tools report. The card also reads the
 * code itself, to decide whether trying again is safe.
 */
const RETURN_ERROR_TEXT: { [code: string]: string } = {
    AuthenticatedChannelRequired: "Returns need a register signed in to the store. Sign in to POS on a register and try again.",
    CannotReturnMultipleTransactions: "A return can include items from one purchase only. Start a separate return for the other purchase.",
    CartHasTenderLines: "This return already has a payment on it, so it can't be refunded here. Finish it in POS.",
    CartIdNotSupportedForCustomerOrders: "Items can't be added to a customer order return. Start a separate return for them.",
    CartNotFound: "The return cart wasn't found. It may already have been finished or voided.",
    CartNotReturnCart: "This cart isn't a return this register can finish.",
    CartOnAnotherTerminal: "This return was started on another register. Finish it on that register.",
    CartSuspended: "This return was suspended. Recall it in POS to finish it.",
    CreateReturnCartOperationFailed: "Commerce couldn't create the return. Nothing was refunded. Try again, or make the return in POS.",
    FindPurchaseForReturnOperationFailed: "Commerce couldn't read that purchase. Try again, or look it up in POS.",
    InvalidCartId: "The return cart reference isn't valid.",
    InvalidEmail: "Enter a valid email address of up to 80 characters, or leave it empty.",
    InvalidOrderReference: "Enter a receipt, order or invoice number of up to 50 characters.",
    InvalidQuantity: "Each quantity must be more than zero.",
    InvalidReasonCode: "A return reason is no longer valid. Look up the purchase again.",
    InvalidReasonCodeInput: "Keep each reason note to 100 characters.",
    InvalidRefundAmount: "The refund must be more than zero.",
    InvalidReturnLines: "Choose between 1 and 100 lines, each once.",
    InvalidSubReasonCode: "A detailed return reason is no longer valid. Look up the purchase again.",
    MultipleInvoicesForSalesOrder: "That sales order has more than one invoice. Enter the invoice number to return from.",
    OpenShiftRequired: "Open a shift on this register before making a return.",
    OrderReferenceAmbiguous: "More than one purchase matches that number. Enter the full receipt or invoice number.",
    ProcessReturnRefundOperationFailed: "POS couldn't confirm whether the refund went through. Don't refund again: check the "
        + "payment in POS or with the payment provider first.",
    ReasonCodeInputRequired: "Answer the reason's question for each line that asks for it.",
    ReasonCodeRequired: "Choose a return reason for each line.",
    ReasonCodesRequired: "Each line on this return needs a reason. Suspend the return and finish it in POS.",
    RefundAmountChanged: "The refund changed since the return was created, so nothing was refunded. Suspend the return and "
        + "review it in POS.",
    RefundIncompleteAfterPartialRefund: "Part of the refund went through, but not all of it. Don't refund here again: finish "
        + "the rest of the refund for this return in POS.",
    RefundNotCoveredByOriginalPayment: "The original cards can't take the whole refund, so nothing was refunded. Suspend the "
        + "return and finish it in POS.",
    RefundProcessingFailed: "The refund couldn't be processed, and nothing was refunded. Try again, or suspend the return and "
        + "finish it in POS.",
    RefundStatusUnknown: "POS couldn't confirm whether the refund went through. Don't refund again: check the payment in POS "
        + "or with the payment provider first.",
    ReturnCheckoutFailedAfterRefund: "The refund went through, but the return wasn't finished. Finish the return to complete "
        + "it; the customer won't be refunded again.",
    ReturnCheckoutStatusUnknownAfterRefund: "The refund went through, but POS couldn't confirm the return was finished. Finish "
        + "the return to check and complete it; the customer won't be refunded again.",
    ReturnLineAlreadyInCart: "A chosen line is already on this return.",
    ReturnLineNotFound: "A chosen line isn't on this purchase. Look up the purchase again.",
    ReturnLineNotReturnable: "A chosen line can't be returned. Look up the purchase again.",
    ReturnPaymentMethodNotSupported: "Only purchases paid entirely by card can be returned here. Make this return in POS.",
    ReturnPermissionDenied: "You don't have permission for this return, or it's over your return limit. Ask a manager.",
    ReturnPolicyViolation: "The store's return policy doesn't allow this return.",
    ReturnQuantityExceedsReturnable: "A quantity is more than can still be returned. Look up the purchase again.",
    ReturnReasonCodesNotConfigured: "The store has no return reason codes set up, so returns can't be made here.",
    ReturnRegisterContextRequired: "Returns need a register signed in to the store. Sign in to POS on a register and try again.",
    ReturnTransactionNotFound: "No purchase was found for that number. Check the receipt, order or invoice number.",
    ShiftRequired: "Open a shift on this register before making a return.",
    SubReasonCodeRequired: "Choose a detailed reason for each line whose reason has them.",
    SuspendReturnCartOperationFailed: "Commerce couldn't suspend the return. Try again, or check it in POS."
};

/**
 * Reads the error code a returns tool reported, without its Microsoft_Dynamics_Mcp_ prefix.
 * @param error The error a return operation threw.
 * @returns The code, or undefined when the tool didn't report one, for example when the request failed.
 */
export function returnErrorCode(error: unknown): string | undefined {
    const code: unknown = (error as { code?: unknown } | undefined)?.code;
    if (typeof code === "string" && code.length > 0) {
        return code;
    }

    const message: string = error instanceof Error ? error.message : typeof error === "string" ? error : StringExtensions.EMPTY;
    const match: RegExpExecArray | null = /Microsoft_Dynamics_Mcp_(\w+)/.exec(message);
    return match ? match[1] : undefined;
}

/**
 * Turns a returns tool's error into one the associate can act on, keeping the tool's code on it as
 * `code` so the card can tell whether trying again is safe.
 * @param error The error.
 * @param fallback What to say when the tool didn't report a code.
 * @returns The error to throw.
 */
export function toReturnError(error: unknown, fallback: string): Error {
    const code: string | undefined = returnErrorCode(error);
    const raw: string = error instanceof Error ? error.message : typeof error === "string" ? error : StringExtensions.EMPTY;
    let text: string | undefined = code ? RETURN_ERROR_TEXT[code] : undefined;

    if (code === "DownstreamOperationFailed") {
        const detail: RegExpExecArray | null = /Microsoft_Dynamics_Commerce_\w+:\s*(.+)$/.exec(raw)
            || /DownstreamOperationFailed:\s*(.+)$/.exec(raw);
        text = detail ? `Commerce reported: ${detail[1].trim().substring(0, MAX_ERROR_DETAIL_LENGTH)}` : "Commerce reported an error.";
    }

    const result: Error & { code?: string } = new Error(text || `${fallback}${raw ? ` ${raw}` : StringExtensions.EMPTY}`);
    if (code) {
        result.code = code;
    }

    return result;
}

/**
 * Reads a number from a tool value, which may arrive as a number or a numeric string.
 * @param value The value.
 * @returns The number, or undefined when it is not one.
 */
function readNumber(value: unknown): number | undefined {
    if (typeof value === "number") {
        return isFinite(value) ? value : undefined;
    }

    if (typeof value === "string" && value.trim().length > 0) {
        const parsed: number = Number(value);
        return isFinite(parsed) ? parsed : undefined;
    }

    return undefined;
}

/**
 * Reads non-empty text from a tool value.
 * @param value The value.
 * @returns The trimmed text, or undefined when it is empty.
 */
function readText(value: unknown): string | undefined {
    if (typeof value === "number") {
        return String(value);
    }

    return (typeof value === "string" && value.trim().length > 0) ? value.trim() : undefined;
}

/**
 * Compares two identifiers the way Commerce does, ignoring case.
 * @param left One identifier.
 * @param right The other.
 * @returns True when they are the same.
 */
function isSameId(left: string | undefined, right: string | undefined): boolean {
    return left !== undefined && right !== undefined && left.toLowerCase() === right.toLowerCase();
}

/**
 * Checks whether a purchase line was voided on the original sale, so it was never sold and can't be returned.
 * @param line The line.
 * @returns True when the line was voided.
 */
function isVoidedLine(line: IAgentReturnableLine): boolean {
    return isSameId(line.notReturnableReason, VOIDED_LINE_REASON);
}

/**
 * Reads a product's variant dimensions, which the tool sends as a name-to-value map.
 * @param value The dimensions.
 * @returns The dimensions as "Name: Value", or undefined when there are none.
 */
function readDimensions(value: unknown): string[] | undefined {
    const result: string[] = [];
    if (Array.isArray(value)) {
        value.forEach((entry: any) => {
            const name: string | undefined = readText(entry?.name ?? entry?.dimensionName);
            const dimensionValue: string | undefined = readText(entry?.value ?? entry?.dimensionValue);
            if (dimensionValue) {
                result.push(name ? `${name}: ${dimensionValue}` : dimensionValue);
            }
        });
    } else if (value && typeof value === "object") {
        Object.keys(value).forEach((name: string) => {
            const dimensionValue: string | undefined = readText((value as Record<string, unknown>)[name]);
            if (dimensionValue) {
                result.push(`${name}: ${dimensionValue}`);
            }
        });
    }

    return result.length > 0 ? result : undefined;
}

/**
 * Checks a purchase reference before it is sent.
 * @param orderReference The reference.
 * @returns The trimmed reference.
 */
function requireOrderReference(orderReference: unknown): string {
    const text: string | undefined = typeof orderReference === "string" ? readText(orderReference) : undefined;
    if (!text || text.length > MAX_ORDER_REFERENCE_LENGTH) {
        throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidOrderReference"), StringExtensions.EMPTY);
    }

    return text;
}

/**
 * Checks a return cart identifier before it is sent.
 * @param cartId The identifier.
 * @returns The identifier.
 */
function requireCartId(cartId: unknown): string {
    if (typeof cartId !== "string" || cartId.trim().length === 0 || cartId.length > MAX_CART_ID_LENGTH) {
        throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidCartId"), StringExtensions.EMPTY);
    }

    return cartId;
}

/**
 * Reads one purchase line from find_purchase_for_return.
 * @param raw The line.
 * @returns The line, or undefined when it has no line number.
 */
function mapReturnableLine(raw: any): IAgentReturnableLine | undefined {
    const lineNumber: number | undefined = readNumber(raw?.lineNumber);
    if (lineNumber === undefined || lineNumber <= 0) {
        return undefined;
    }

    const product: any = raw.product || {};
    const returnableQuantity: number = Math.max(0, readNumber(raw.returnableQuantity) ?? 0);
    return {
        lineNumber: lineNumber,
        name: readText(raw.name) ?? readText(product.name) ?? `Line ${lineNumber}`,
        productId: readNumber(product.productId),
        itemId: readText(product.itemId),
        imageUrl: readText(product.imageUrl),
        dimensions: readDimensions(product.dimensions),
        returnableQuantity: returnableQuantity,
        totalAmount: readNumber(raw.totalAmount) ?? 0,
        notReturnableReason: readText(raw.notReturnableReason)
            ?? (returnableQuantity > 0 ? undefined : "Nothing is left to return on this line.")
    };
}

/**
 * Reads one return reason code from find_purchase_for_return.
 * @param raw The reason code.
 * @returns The reason code, or undefined when it has no identifier.
 */
function mapReasonCode(raw: any): IAgentReturnReasonCode | undefined {
    const reasonCodeId: string | undefined = readText(raw?.reasonCodeId);
    if (!reasonCodeId) {
        return undefined;
    }

    const subReasonCodes: IAgentReturnSubReasonCode[] = [];
    (Array.isArray(raw.subReasonCodes) ? raw.subReasonCodes : []).forEach((subCode: any) => {
        const subReasonCodeId: string | undefined = readText(subCode?.subReasonCodeId);
        if (subReasonCodeId) {
            subReasonCodes.push({ subReasonCodeId: subReasonCodeId, description: readText(subCode.description) ?? subReasonCodeId });
        }
    });

    return {
        reasonCodeId: reasonCodeId,
        description: readText(raw.description) ?? reasonCodeId,
        inputPrompt: readText(raw.inputPrompt),
        subReasonCodes: subReasonCodes
    };
}

/**
 * Keeps the lines the agent proposed that the purchase allows, so the card starts from a valid selection.
 * Lines not on the purchase or not returnable are dropped, quantities are capped at what can be
 * returned, and reasons the store doesn't have are cleared for the associate to choose.
 * @param proposal The agent's proposed lines.
 * @param lines The purchase's lines.
 * @param reasonCodes The store's return reason codes.
 * @returns The lines kept, and what was changed.
 */
export function applyReturnProposal(
    proposal: unknown,
    lines: ReadonlyArray<IAgentReturnableLine>,
    reasonCodes: ReadonlyArray<IAgentReturnReasonCode>
): { proposedLines: IAgentReturnLineRequest[]; notes: string[] } {
    const proposedLines: IAgentReturnLineRequest[] = [];
    const notes: string[] = [];
    if (!Array.isArray(proposal)) {
        return { proposedLines: proposedLines, notes: notes };
    }

    proposal.forEach((raw: any) => {
        const lineNumber: number | undefined = readNumber(raw?.lineNumber);
        if (lineNumber === undefined || proposedLines.length >= MAX_RETURN_LINES
            || proposedLines.filter((kept: IAgentReturnLineRequest) => kept.lineNumber === lineNumber).length > 0) {
            return;
        }

        const line: IAgentReturnableLine | undefined = lines.filter((candidate: IAgentReturnableLine) => candidate.lineNumber === lineNumber)[0];
        if (!line) {
            notes.push(`Line ${lineNumber} isn't on this purchase.`);
            return;
        }

        if (isVoidedLine(line)) {
            notes.push(`${line.name} was voided on the original sale, so it can't be returned.`);
            return;
        }

        if (line.notReturnableReason || line.returnableQuantity <= 0) {
            notes.push(`${line.name} can't be returned${line.notReturnableReason ? `: ${line.notReturnableReason}` : "."}`);
            return;
        }

        const requested: number | undefined = readNumber(raw.quantity);
        let quantity: number = requested !== undefined && requested > 0 ? requested : 1;
        if (quantity > line.returnableQuantity) {
            notes.push(`Only ${line.returnableQuantity} of ${line.name} can be returned.`);
            quantity = line.returnableQuantity;
        }

        const kept: IAgentReturnLineRequest = { lineNumber: lineNumber, quantity: quantity };
        const requestedReason: string | undefined = readText(raw.reasonCodeId);
        const reason: IAgentReturnReasonCode | undefined = requestedReason
            ? reasonCodes.filter((candidate: IAgentReturnReasonCode) => isSameId(candidate.reasonCodeId, requestedReason))[0]
            : undefined;
        if (requestedReason && !reason) {
            notes.push(`Choose a return reason for ${line.name}.`);
        }

        if (reason) {
            kept.reasonCodeId = reason.reasonCodeId;
            const requestedSubReason: string | undefined = readText(raw.subReasonCodeId);
            const subReason: IAgentReturnSubReasonCode | undefined = requestedSubReason
                ? reason.subReasonCodes.filter((candidate: IAgentReturnSubReasonCode) => isSameId(candidate.subReasonCodeId, requestedSubReason))[0]
                : undefined;
            if (subReason) {
                kept.subReasonCodeId = subReason.subReasonCodeId;
            }

            const input: string | undefined = readText(raw.reasonCodeInput);
            if (input && reason.inputPrompt && reason.subReasonCodes.length === 0) {
                kept.reasonCodeInput = input.substring(0, MAX_REASON_CODE_INPUT_LENGTH);
            }
        }

        proposedLines.push(kept);
    });

    return { proposedLines: proposedLines, notes: notes };
}

/**
 * Builds the return card's data from what find_purchase_for_return read. Lines voided on the original
 * sale are left out, since they were never sold; only their count is kept.
 * @param orderReference The reference the purchase was found by.
 * @param result The tool's result.
 * @param proposal The lines the agent proposed, if any.
 * @returns The card's data.
 */
export function buildReturnPurchaseReceipt(orderReference: string, result: any, proposal?: unknown): IAgentReturnPurchaseReceipt {
    const lines: IAgentReturnableLine[] = [];
    (Array.isArray(result?.lines) ? result.lines : []).forEach((raw: any) => {
        const line: IAgentReturnableLine | undefined = mapReturnableLine(raw);
        if (line) {
            lines.push(line);
        }
    });

    const reasonCodes: IAgentReturnReasonCode[] = [];
    (Array.isArray(result?.reasonCodes) ? result.reasonCodes : []).forEach((raw: any) => {
        const reason: IAgentReturnReasonCode | undefined = mapReasonCode(raw);
        if (reason) {
            reasonCodes.push(reason);
        }
    });

    const applied: { proposedLines: IAgentReturnLineRequest[]; notes: string[] } = applyReturnProposal(proposal, lines, reasonCodes);
    const shownLines: IAgentReturnableLine[] = lines.filter((line: IAgentReturnableLine) => !isVoidedLine(line));
    const voidedLineCount: number = lines.length - shownLines.length;
    return {
        orderReference: orderReference,
        lines: shownLines,
        voidedLineCount: voidedLineCount > 0 ? voidedLineCount : undefined,
        reasonCodes: reasonCodes,
        proposedLines: applied.proposedLines,
        proposalNotes: applied.notes.length > 0 ? applied.notes : undefined
    };
}

/**
 * Reads one invoice of a sales order for the associate to choose from.
 * @param invoice An invoice SalesOrders/GetInvoicesBySalesId read.
 * @returns The choice, or undefined for a return invoice or one with no number.
 */
function mapInvoiceChoice(invoice: any): IAgentReturnInvoiceChoice | undefined {
    const invoiceId: string = typeof invoice?.Id === "string" ? invoice.Id.trim() : StringExtensions.EMPTY;
    const salesType: string = String(invoice?.SalesType ?? StringExtensions.EMPTY).toUpperCase();
    if (!invoiceId || salesType === RETURN_INVOICE_SALES_TYPE || salesType === "4") {
        return undefined;
    }

    const date: Date | undefined = invoice.InvoiceDate instanceof Date ? invoice.InvoiceDate
        : typeof invoice.InvoiceDate === "string" ? new Date(invoice.InvoiceDate) : undefined;
    const currencyCode: string = typeof invoice.CurrencyCode === "string" ? invoice.CurrencyCode.trim() : StringExtensions.EMPTY;
    return {
        invoiceId: invoiceId,
        // Headquarters stores "no date" as 1900-01-01.
        invoiceDate: date && !isNaN(date.getTime()) && date.getUTCFullYear() > 1900 ? date.toISOString() : undefined,
        amount: typeof invoice.Amount === "number" && isFinite(invoice.Amount) ? invoice.Amount : undefined,
        currencyCode: currencyCode || undefined
    };
}

/**
 * Reads the invoices of a sales order that find_purchase_for_return couldn't choose between, with the
 * Retail Server operation POS's sales order screens use. Return invoices are left out, as the tool
 * leaves them out.
 * @param context The POS extension context.
 * @param salesId The sales order.
 * @returns The invoices, oldest first, or none when they couldn't be read.
 */
async function readSalesOrderInvoicesAsync(context: IExtensionContext, salesId: string): Promise<IAgentReturnInvoiceChoice[]> {
    const correlationId: string = context.logger.getNewCorrelationId();
    let result: ClientEntities.ICancelableDataResult<GetInvoicesBySalesIdResponse>;
    try {
        result = await context.runtime.executeAsync(new GetInvoicesBySalesIdRequest<GetInvoicesBySalesIdResponse>(correlationId, salesId));
    } catch (error) {
        context.logger.logWarning(`Side chat: couldn't read the invoices of sales order ${salesId}. ${describePosError(error)}`, correlationId);
        return [];
    }

    const invoices: unknown = result.canceled ? undefined : result.data?.result;
    const choices: IAgentReturnInvoiceChoice[] = [];
    (Array.isArray(invoices) ? invoices : []).forEach((invoice: any) => {
        const choice: IAgentReturnInvoiceChoice | undefined = mapInvoiceChoice(invoice);
        if (choice && !choices.some((existing: IAgentReturnInvoiceChoice) => existing.invoiceId === choice.invoiceId)) {
            choices.push(choice);
        }
    });

    // Undated invoices go last.
    const dateOrder = (choice: IAgentReturnInvoiceChoice): number => choice.invoiceDate ? Date.parse(choice.invoiceDate) : Number.MAX_VALUE;
    return choices.sort((first: IAgentReturnInvoiceChoice, second: IAgentReturnInvoiceChoice) =>
        (dateOrder(first) - dateOrder(second)) || first.invoiceId.localeCompare(second.invoiceId));
}

/**
 * Finds the sales order of a reference find_purchase_for_return said has more than one invoice. The tool
 * looks a reference up as a receipt first, and a receipt of a customer order then stands for its sales
 * order, so the reference is looked up the same way here; when it isn't one receipt, it is the sales order.
 * @param context The POS extension context.
 * @param reference The reference the tool was asked for.
 * @returns The sales order, or undefined when the receipt's sales order couldn't be read.
 */
async function resolveSalesIdAsync(context: IExtensionContext, reference: string): Promise<string | undefined> {
    const correlationId: string = context.logger.getNewCorrelationId();
    let found: ClientEntities.ICancelableDataResult<SearchSalesTransactionsByReceiptIdResponse>;
    try {
        // Two are enough to tell one receipt from several, which the tool reports as ambiguous instead.
        found = await context.runtime.executeAsync(
            new SearchSalesTransactionsByReceiptIdRequest<SearchSalesTransactionsByReceiptIdResponse>(correlationId, reference, 2));
    } catch (error) {
        context.logger.logWarning(`Side chat: couldn't look up ${reference} as a receipt. ${describePosError(error)}`, correlationId);
        return reference;
    }

    const transactions: unknown = found.canceled ? undefined : found.data?.result;
    if (!Array.isArray(transactions) || transactions.length !== 1) {
        return reference;
    }

    const transaction: any = transactions[0];
    const headerSalesId: string = typeof transaction?.SalesId === "string" ? transaction.SalesId.trim() : StringExtensions.EMPTY;
    if (headerSalesId) {
        return headerSalesId;
    }

    const transactionId: string = typeof transaction?.Id === "string" ? transaction.Id.trim() : StringExtensions.EMPTY;
    if (!transactionId) {
        return undefined;
    }

    try {
        const details: ClientEntities.ICancelableDataResult<GetSalesOrderDetailsByTransactionIdResponse> = await context.runtime.executeAsync(
            new GetSalesOrderDetailsByTransactionIdRequest<GetSalesOrderDetailsByTransactionIdResponse>(
                correlationId, transactionId, ProxyEntities.SearchLocation.All));
        const salesId: unknown = details.canceled ? undefined : details.data?.result?.SalesId;
        return typeof salesId === "string" && salesId.trim() ? salesId.trim() : undefined;
    } catch (error) {
        context.logger.logWarning(`Side chat: couldn't read the sales order of receipt ${reference}. ${describePosError(error)}`, correlationId);
        return undefined;
    }
}

/**
 * Reads a purchase and what can be returned from it. Changes nothing. When the reference is a sales
 * order with more than one invoice, or a receipt of one, which find_purchase_for_return won't choose
 * between, the result lists the invoices to choose from instead of lines.
 * @param context The POS extension context.
 * @param orderReference A receipt number, channel reference, sales order or invoice.
 * @param proposal The lines the agent proposed, if any.
 * @returns The card's data.
 */
export async function findReturnPurchaseAsync(
    context: IExtensionContext,
    orderReference: string,
    proposal?: unknown
): Promise<IAgentReturnPurchaseReceipt> {
    const reference: string = requireOrderReference(orderReference);
    let result: any;
    try {
        result = await callStoreToolAsync(context, FIND_PURCHASE_FOR_RETURN_TOOL, { orderReference: reference }, undefined, RETURN_TOOL_OPTIONS);
    } catch (error) {
        // The tool names only the error, so POS finds the sales order the way the tool did: the reference
        // itself, or the sales order of the customer order receipt it names.
        if (returnErrorCode(error) === MULTIPLE_INVOICES_CODE) {
            const salesId: string | undefined = await resolveSalesIdAsync(context, reference);
            const invoiceChoices: IAgentReturnInvoiceChoice[] = salesId ? await readSalesOrderInvoicesAsync(context, salesId) : [];
            if (salesId && invoiceChoices.length > 1) {
                return {
                    orderReference: reference,
                    ...(salesId !== reference ? { salesId: salesId } : {}),
                    lines: [],
                    reasonCodes: [],
                    proposedLines: [],
                    proposalNotes: Array.isArray(proposal) && proposal.length > 0
                        ? ["The items the customer named aren't preselected, because this sales order has more than one invoice."]
                        : undefined,
                    invoiceChoices: invoiceChoices
                };
            }
        }

        throw toReturnError(error, "POS couldn't read that purchase.");
    }

    return buildReturnPurchaseReceipt(reference, result, proposal);
}

/**
 * Shows a purchase as a return card: its lines, what can be returned and the store's reasons, with the
 * agent's proposed lines preselected when the purchase allows them.
 * @param context The POS extension context.
 * @param details The action's details.
 * @returns The summary for the agent and the card's data.
 */
export async function showReturnPurchaseAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined
): Promise<IReturnCardResult<IAgentReturnPurchaseReceipt>> {
    const receipt: IAgentReturnPurchaseReceipt = await findReturnPurchaseAsync(context, details?.orderReference as string, details?.returnLines);
    if (receipt.invoiceChoices && receipt.invoiceChoices.length > 0) {
        const invoiceIds: string = receipt.invoiceChoices.map((choice: IAgentReturnInvoiceChoice) => choice.invoiceId).join(", ");
        const salesOrder: string = receipt.salesId
            ? `${receipt.salesId} (receipt ${receipt.orderReference})`
            : receipt.orderReference;
        return {
            summary: `Sales order ${salesOrder} has ${receipt.invoiceChoices.length} invoices (${invoiceIds}), so the card lists `
                + "them for the associate to choose the one the items are on. Nothing has been returned.",
            receipt: receipt,
            prompts: ["Start a return for another receipt"]
        };
    }

    const returnable: number = receipt.lines.filter((line: IAgentReturnableLine) => !line.notReturnableReason).length;
    const prompts: string[] = [];
    if (returnable < receipt.lines.length) {
        prompts.push("Why can't some items be returned?");
    }

    prompts.push("Start a return for another receipt");
    const preselected: string = receipt.proposedLines.length > 0 ? `, ${receipt.proposedLines.length} preselected` : StringExtensions.EMPTY;
    const voided: string = receipt.voidedLineCount
        ? ` ${receipt.voidedLineCount} voided line${receipt.voidedLineCount === 1 ? " isn't" : "s aren't"} shown.`
        : StringExtensions.EMPTY;
    return {
        summary: `Showed purchase ${receipt.orderReference} for a return: ${returnable} of ${receipt.lines.length} lines can be `
            + `returned${preselected}.${voided} Nothing has been returned; the associate chooses the lines and reasons and confirms on the card.`,
        receipt: receipt,
        prompts: prompts
    };
}

/**
 * Checks the lines to return before they are sent, the way create_return_cart does.
 * @param lines The lines.
 * @returns The lines to send, without empty optional values.
 */
export function cleanReturnLines(lines: ReadonlyArray<IAgentReturnLineRequest>): IAgentReturnLineRequest[] {
    if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_RETURN_LINES) {
        throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidReturnLines"), StringExtensions.EMPTY);
    }

    const seen: { [lineNumber: string]: boolean } = {};
    return lines.map((line: IAgentReturnLineRequest) => {
        const lineNumber: number | undefined = readNumber(line?.lineNumber);
        if (lineNumber === undefined || lineNumber <= 0 || seen[String(lineNumber)]) {
            throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidReturnLines"), StringExtensions.EMPTY);
        }

        seen[String(lineNumber)] = true;
        const quantity: number | undefined = readNumber(line.quantity);
        if (quantity === undefined || quantity <= 0) {
            throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidQuantity"), StringExtensions.EMPTY);
        }

        const cleaned: IAgentReturnLineRequest = { lineNumber: lineNumber, quantity: quantity };
        const reasonCodeId: string | undefined = readText(line.reasonCodeId);
        const subReasonCodeId: string | undefined = readText(line.subReasonCodeId);
        const reasonCodeInput: string | undefined = readText(line.reasonCodeInput);
        if (reasonCodeInput && reasonCodeInput.length > MAX_REASON_CODE_INPUT_LENGTH) {
            throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidReasonCodeInput"), StringExtensions.EMPTY);
        }

        if (reasonCodeId) {
            cleaned.reasonCodeId = reasonCodeId;
        }

        if (subReasonCodeId) {
            cleaned.subReasonCodeId = subReasonCodeId;
        }

        if (reasonCodeInput) {
            cleaned.reasonCodeInput = reasonCodeInput;
        }

        return cleaned;
    });
}

/**
 * Reads the return cart create_return_cart answered with.
 * @param raw The tool's result.
 * @returns The cart.
 */
function mapReturnCart(raw: any): IAgentReturnCart {
    const cartId: string | undefined = readText(raw?.cartId);
    if (!cartId) {
        throw new Error("Commerce didn't confirm the return cart. Nothing was refunded. Look up the purchase again before trying again.");
    }

    const lines: IAgentReturnCartLine[] = (Array.isArray(raw.lines) ? raw.lines : []).map((line: any, index: number) => {
        const product: any = line?.product || {};
        return {
            lineId: readText(line?.lineId) ?? String(index + 1),
            originalLineNumber: readNumber(line?.originalLineNumber) ?? 0,
            productId: readNumber(line?.productId) ?? readNumber(product.productId),
            itemId: readText(line?.itemId) ?? readText(product.itemId),
            name: readText(line?.name) ?? readText(product.name) ?? `Line ${index + 1}`,
            imageUrl: readText(product.imageUrl),
            dimensions: readDimensions(product.dimensions),
            quantity: readNumber(line?.quantity) ?? 0,
            unitPrice: readNumber(line?.unitPrice) ?? 0,
            netAmountWithTax: readNumber(line?.netAmountWithTax) ?? 0,
            reasonCodeId: readText(line?.reasonCodeId)
        };
    });

    const cards: IAgentRefundCard[] = (Array.isArray(raw.refundToCards) ? raw.refundToCards : []).map((card: any) => ({
        tenderTypeName: readText(card?.tenderTypeName),
        cardTypeId: readText(card?.cardTypeId),
        cardLast4: readText(card?.cardLast4)
    }));

    return {
        cartId: cartId,
        returnTransactionId: readText(raw.returnTransactionId),
        currencyCode: readText(raw.currencyCode),
        lines: lines,
        subtotalAmount: readNumber(raw.subtotalAmount) ?? 0,
        taxAmount: readNumber(raw.taxAmount) ?? 0,
        // Sent back unchanged as expectedRefundAmount, which must match the cart exactly.
        refundDue: readNumber(raw.refundDue) ?? 0,
        refundToCards: cards
    };
}

/**
 * Creates a return cart for the lines, or adds them to a cash-and-carry return cart. Refunds nothing.
 * @param context The POS extension context.
 * @param orderReference The purchase the lines are returned from.
 * @param lines The lines to return.
 * @param cartId The return cart to add the lines to, if any.
 * @returns The return cart.
 */
export async function createReturnCartAsync(
    context: IExtensionContext,
    orderReference: string,
    lines: ReadonlyArray<IAgentReturnLineRequest>,
    cartId?: string
): Promise<IAgentReturnCart> {
    const args: Record<string, unknown> = {
        orderReference: requireOrderReference(orderReference),
        lines: cleanReturnLines(lines)
    };

    if (cartId !== undefined) {
        args.cartId = requireCartId(cartId);
    }

    let result: any;
    try {
        result = await callStoreToolAsync(context, CREATE_RETURN_CART_TOOL, args, undefined, RETURN_TOOL_OPTIONS);
    } catch (error) {
        throw toReturnError(error, "POS couldn't create the return. Nothing was refunded.");
    }

    return mapReturnCart(result);
}

/**
 * Checks an optional receipt email before it is sent.
 * @param receiptEmail The email.
 * @returns The trimmed email, or undefined when none was given.
 */
export function cleanReceiptEmail(receiptEmail: string | undefined): string | undefined {
    const email: string | undefined = readText(receiptEmail);
    if (email === undefined) {
        return undefined;
    }

    if (email.length > MAX_RECEIPT_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidEmail"), StringExtensions.EMPTY);
    }

    return email;
}

/**
 * Refunds a return cart to the original cards and completes the return. Called only when the associate
 * confirms, and never retried here: what is safe to do after a failure depends on its code.
 * @param context The POS extension context.
 * @param cartId The return cart.
 * @param expectedRefundAmount The refund the customer agreed to, exactly as create_return_cart reported it.
 * @param receiptEmail Where to email the receipt, if anywhere.
 * @returns What refunding did.
 */
export async function processReturnRefundAsync(
    context: IExtensionContext,
    cartId: string,
    expectedRefundAmount: number,
    receiptEmail?: string
): Promise<IAgentReturnRefundOutcome> {
    const args: Record<string, unknown> = { cartId: requireCartId(cartId) };
    if (typeof expectedRefundAmount !== "number" || !isFinite(expectedRefundAmount) || expectedRefundAmount <= 0) {
        throw toReturnError(new Error("Microsoft_Dynamics_Mcp_InvalidRefundAmount"), StringExtensions.EMPTY);
    }

    args.expectedRefundAmount = expectedRefundAmount;
    const email: string | undefined = cleanReceiptEmail(receiptEmail);
    if (email) {
        args.receiptEmail = email;
    }

    let result: any;
    try {
        result = await callStoreToolAsync(context, PROCESS_RETURN_REFUND_TOOL, args, undefined, RETURN_TOOL_OPTIONS);
    } catch (error) {
        throw toReturnError(error, "POS couldn't confirm whether the refund went through. Don't refund again: check the payment "
            + "in POS or with the payment provider first.");
    }

    // The refund may have happened, so an unexpected answer is reported as incomplete rather than thrown.
    const refunds: IAgentReturnRefund[] = (Array.isArray(result?.refunds) ? result.refunds : []).map((refund: any) => ({
        tenderTypeName: readText(refund?.tenderTypeName),
        cardTypeId: readText(refund?.cardTypeId),
        maskedCardNumber: readText(refund?.maskedCardNumber),
        amount: readNumber(refund?.amount) ?? 0
    }));

    return {
        cartId: readText(result?.cartId) ?? cartId,
        isCompleted: result?.isCompleted === true,
        alreadyCompleted: result?.alreadyCompleted === true,
        refundedAmount: readNumber(result?.refundedAmount) ?? 0,
        remainingRefundDue: readNumber(result?.remainingRefundDue) ?? 0,
        refunds: refunds,
        returnTransactionId: readText(result?.returnTransactionId),
        receiptId: readText(result?.receiptId)
    };
}

/**
 * Suspends a return cart so it can be recalled and finished in POS.
 * @param context The POS extension context.
 * @param cartId The return cart.
 * @returns What suspending did.
 */
export async function suspendReturnCartAsync(context: IExtensionContext, cartId: string): Promise<IAgentSuspendedReturn> {
    const id: string = requireCartId(cartId);
    let result: any;
    try {
        result = await callStoreToolAsync(context, SUSPEND_RETURN_CART_TOOL, { cartId: id }, undefined, RETURN_TOOL_OPTIONS);
    } catch (error) {
        throw toReturnError(error, "POS couldn't suspend the return.");
    }

    return {
        cartId: readText(result?.cartId) ?? id,
        isSuspended: result?.isSuspended === true,
        suspendedReceiptId: readText(result?.suspendedReceiptId),
        refundDue: readNumber(result?.refundDue) ?? 0,
        lineCount: readNumber(result?.lineCount) ?? 0
    };
}

/**
 * Reads the reason out of whatever POS rejected a client request with.
 * @param error The rejection, usually an array of Commerce errors.
 * @returns The reason, ending with a full stop.
 */
function describePosError(error: unknown): string {
    const first: unknown = Array.isArray(error) ? error[0] : error;
    let text: string = StringExtensions.EMPTY;
    if (typeof first === "string") {
        text = first;
    } else if (first && typeof first === "object") {
        const fields: Record<string, unknown> = first as Record<string, unknown>;
        const names: string[] = ["localizedMessage", "LocalizedMessage", "ErrorLocalizedMessage", "ExternalLocalizedErrorMessage", "message", "ErrorCode"];
        for (const name of names) {
            const value: string | undefined = typeof fields[name] === "string" ? readText(fields[name]) : undefined;
            if (value) {
                text = value;
                break;
            }
        }
    }

    text = text.trim().substring(0, MAX_ERROR_DETAIL_LENGTH);
    if (!text) {
        return "POS gave no reason.";
    }

    return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * Recalls a suspended return cart into POS, the way Recall transaction does for a known cart, and
 * opens the transaction screen so the associate finishes the return with POS's payment operations.
 * POS only recalls into an empty transaction, so the associate finishes or voids any open sale first.
 * @param context The POS extension context.
 * @param cartId The suspended return cart.
 */
export async function openSuspendedReturnInPosAsync(context: IExtensionContext, cartId: string): Promise<void> {
    const assertCurrentSession: () => void = capturePosSession();
    const id: string = requireCartId(cartId);
    const correlationId: string = context.logger.getNewCorrelationId();
    const stillSuspended: string = "The return is still suspended, so nothing was refunded: recall it with Recall transaction.";
    let result: ClientEntities.ICancelableDataResult<ResumeSuspendedCartClientResponse>;
    try {
        result = await context.runtime.executeAsync(
            new ResumeSuspendedCartClientRequest<ResumeSuspendedCartClientResponse>(id, correlationId));
    } catch (error) {
        throw new Error(`POS couldn't open the return: ${describePosError(error)} ${stillSuspended}`);
    }

    if (result.canceled) {
        throw new Error(`Opening the return in POS was canceled. ${stillSuspended}`);
    }

    assertCurrentSession();
    try {
        context.navigator.navigateToPOSView("CartView", new ClientEntities.CartViewNavigationParameters(correlationId));
    } catch (error) {
        context.logger.logWarning(`Side chat: the return is open in POS, but the transaction screen didn't open. ${describePosError(error)}`, correlationId);
    }
}

/**
 * Splits receipt text into lines of plain and bold runs, laid out the way POS's receipt preview lays
 * it out: logo and image tags are dropped, and double-width text keeps the room it takes on paper, so
 * the columns still line up in a fixed-width font.
 * @param text The receipt text, as Commerce formats it for the register's printer.
 * @returns The lines.
 */
export function parseReceiptText(text: string | undefined): IAgentReceiptTextRun[][] {
    if (typeof text !== "string" || text.trim().length === 0) {
        return [];
    }

    const lines: string[] = text
        .replace(/<(L|I)>/g, StringExtensions.EMPTY)
        .replace(/<(L|I):(.+?)>/g, StringExtensions.EMPTY)
        .split(/\r?\n/);
    if (lines[lines.length - 1] === StringExtensions.EMPTY) {
        lines.pop();
    }

    return lines.map((line: string): IAgentReceiptTextRun[] => {
        const runs: IAgentReceiptTextRun[] = [];
        const add = (value: string, bold: boolean): void => {
            if (value.length === 0) {
                return;
            }

            const last: IAgentReceiptTextRun | undefined = runs[runs.length - 1];
            if (last && !!last.bold === bold) {
                last.text += value;
            } else {
                runs.push(bold ? { text: value, bold: true } : { text: value });
            }
        };

        // Splitting on the marker's capture group alternates text and style: text, style, text, ...
        const parts: string[] = line.split(RECEIPT_STYLE_MARKER);
        const spaces = (count: number): string => new Array(Math.max(0, count) + 1).join(" ");
        add(parts[0], false);
        for (let index: number = 1; index + 1 < parts.length; index += 2) {
            const item: string = parts[index + 1];
            if (parts[index] !== "2" && parts[index] !== "4") {
                add(item, false);
            } else if (item.trim().length > 0 && item.charAt(0) === " " && item.charAt(item.length - 1) === " ") {
                // Centered double-width text: POS keeps it centered across the room it takes.
                const half: string = spaces(Math.round((item.length + 1) / 2) - 1);
                add(item.charAt(0) + half, false);
                add(item, true);
                add(half, false);
            } else {
                add(item, true);
                add(spaces(item.length), false);
            }
        }

        return runs;
    });
}

/**
 * Checks the transaction a completed return's receipts are read by.
 * @param transactionId The return transaction.
 * @returns The transaction.
 */
function requireTransactionId(transactionId: unknown): string {
    if (typeof transactionId !== "string" || transactionId.trim().length === 0 || transactionId.length > MAX_CART_ID_LENGTH) {
        throw new Error("The return's transaction isn't known, so its receipt can't be read. Find it in POS with Show journal.");
    }

    return transactionId.trim();
}

/**
 * Gets the key that identifies a receipt's copies: POS treats copies with the same receipt type and
 * layout as one receipt.
 * @param receipt A receipt copy.
 * @returns The key.
 */
function receiptKey(receipt: ProxyEntities.Receipt): string {
    return `${receipt.ReceiptTypeValue ?? ProxyEntities.ReceiptType.Unknown}:${receipt.LayoutId || StringExtensions.EMPTY}`;
}

/**
 * Tells a preview copy, which POS shows, from a print copy, which has the printers to print it on.
 * @param receipt A receipt copy.
 * @returns True for a preview copy.
 */
function isPreviewCopy(receipt: ProxyEntities.Receipt): boolean {
    return !Array.isArray(receipt.Printers) || receipt.Printers.length === 0;
}

/**
 * Checks whether a print copy has a printer that prints it.
 * @param receipt A receipt copy.
 * @returns True when a printer's print behavior isn't Never.
 */
function canPrintCopy(receipt: ProxyEntities.Receipt): boolean {
    return !isPreviewCopy(receipt)
        && receipt.Printers.some((printer: ProxyEntities.Printer) => !!printer && printer.PrintBehaviorValue !== ProxyEntities.PrintBehavior.Never);
}

/**
 * Names a receipt the way the associate knows it.
 * @param receipt A receipt copy.
 * @returns Its title, or its receipt type in words, such as "Card receipt for customer return".
 */
function receiptTitle(receipt: ProxyEntities.Receipt): string {
    const title: string | undefined = readText(receipt.ReceiptTitle);
    if (title) {
        return title;
    }

    const type: string | undefined = readText(receipt.ReceiptTypeStrValue);
    if (!type) {
        return "Receipt";
    }

    const words: string = type.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
    return words.charAt(0).toUpperCase() + words.substring(1);
}

/**
 * Reads a completed return's receipts the way Show journal does: every receipt type, for this
 * register's hardware profile, as previews. Commerce emails a receipt only when it isn't read as a
 * preview, so reading them never emails the customer again.
 * @param context The POS extension context.
 * @param transactionId The return transaction.
 * @param isCopy True to read them as copies.
 * @param correlationId The correlation identifier.
 * @returns The receipt copies, without gift receipts, which a return doesn't have.
 */
async function readReturnReceiptsAsync(
    context: IExtensionContext,
    transactionId: string,
    isCopy: boolean,
    correlationId: string
): Promise<ProxyEntities.Receipt[]> {
    let hardwareProfileId: string | undefined;
    try {
        const profile: ClientEntities.ICancelableDataResult<GetHardwareProfileClientResponse> = await context.runtime.executeAsync(
            new GetHardwareProfileClientRequest<GetHardwareProfileClientResponse>(correlationId));
        hardwareProfileId = profile && !profile.canceled ? readText(profile.data?.result?.ProfileId) : undefined;
    } catch (error) {
        // Without it Commerce uses the register's hardware profile, which is the same one.
        context.logger.logWarning(`Side chat: POS couldn't read the hardware profile for the receipt. ${describePosError(error)}`, correlationId);
    }

    const criteria: ProxyEntities.ReceiptRetrievalCriteria = {
        IsCopy: isCopy,
        IsPreview: true,
        IsRemoteTransaction: false,
        QueryBySalesId: false,
        ReceiptTypeValue: ProxyEntities.ReceiptType.Unknown
    };
    if (hardwareProfileId) {
        criteria.HardwareProfileId = hardwareProfileId;
    }

    let result: ClientEntities.ICancelableDataResult<GetReceiptsClientResponse>;
    try {
        result = await context.runtime.executeAsync(
            new GetReceiptsClientRequest<GetReceiptsClientResponse>(transactionId, criteria, correlationId));
    } catch (error) {
        throw new Error(`POS couldn't read the receipt: ${describePosError(error)}`);
    }

    if (!result || result.canceled) {
        throw new Error("Reading the receipt was canceled.");
    }

    const receipts: unknown = result.data?.result;
    return (Array.isArray(receipts) ? receipts : []).filter((receipt: ProxyEntities.Receipt) =>
        !!receipt && receipt.ReceiptTypeValue !== ProxyEntities.ReceiptType.GiftReceipt);
}

/**
 * Reads a completed return's receipts for the card to show. Copies of the same receipt are shown as
 * one, the way Show journal groups them; a receipt Commerce sent no preview copy of is shown from its
 * first print copy.
 * @param context The POS extension context.
 * @param transactionId The return transaction.
 * @returns The receipts, in receipt type order.
 */
export async function getReturnReceiptsAsync(context: IExtensionContext, transactionId: string): Promise<IAgentReturnReceipts> {
    const id: string = requireTransactionId(transactionId);
    const copies: ProxyEntities.Receipt[] = await readReturnReceiptsAsync(context, id, false, context.logger.getNewCorrelationId());
    const ordered: ProxyEntities.Receipt[] = copies.slice().sort((left: ProxyEntities.Receipt, right: ProxyEntities.Receipt) =>
        ((left.ReceiptTypeValue ?? 0) - (right.ReceiptTypeValue ?? 0)) || (Number(isPreviewCopy(right)) - Number(isPreviewCopy(left))));
    const groups: Array<{ key: string; previewCopies: ProxyEntities.Receipt[]; printCopies: ProxyEntities.Receipt[] }> = [];
    ordered.forEach((copy: ProxyEntities.Receipt) => {
        const key: string = receiptKey(copy);
        let group: { key: string; previewCopies: ProxyEntities.Receipt[]; printCopies: ProxyEntities.Receipt[] } | undefined =
            groups.filter((candidate: { key: string }) => candidate.key === key)[0];
        if (!group) {
            group = { key: key, previewCopies: [], printCopies: [] };
            groups.push(group);
        }

        (isPreviewCopy(copy) ? group.previewCopies : group.printCopies).push(copy);
    });

    const titleCounts: { [title: string]: number } = {};
    const receipts: IAgentReturnReceipt[] = [];
    groups.forEach((group: { key: string; previewCopies: ProxyEntities.Receipt[]; printCopies: ProxyEntities.Receipt[] }) => {
        const shown: ProxyEntities.Receipt[] = group.previewCopies.length > 0 ? group.previewCopies : group.printCopies.slice(0, 1);
        const lines: IAgentReceiptTextRun[][] = [];
        shown.forEach((copy: ProxyEntities.Receipt, index: number) => {
            if (index > 0) {
                lines.push([]);
            }

            lines.push(...parseReceiptText(`${copy.Header || StringExtensions.EMPTY}${copy.Body || StringExtensions.EMPTY}${copy.Footer || StringExtensions.EMPTY}`));
        });
        const canPrint: boolean = group.printCopies.some(canPrintCopy);
        if (lines.length === 0 && !canPrint) {
            return;
        }

        const baseTitle: string = receiptTitle(shown[0]);
        titleCounts[baseTitle] = (titleCounts[baseTitle] || 0) + 1;
        const receipt: IAgentReturnReceipt = {
            key: group.key,
            title: titleCounts[baseTitle] > 1 ? `${baseTitle} ${titleCounts[baseTitle]}` : baseTitle,
            lines: lines,
            canPrint: canPrint
        };
        const receiptId: string | undefined = readText(shown[0].ReceiptId);
        if (receiptId) {
            receipt.receiptId = receiptId;
        }

        receipts.push(receipt);
    });

    return { transactionId: id, receipts: receipts };
}

/**
 * Prints one of a completed return's receipts on this register's printers, the way Show journal's
 * Print does: every printer for the receipt prints it right away, including one set to Prompt, and
 * one set to Never is skipped.
 * @param context The POS extension context.
 * @param transactionId The return transaction.
 * @param key The receipt's key from getReturnReceiptsAsync.
 * @param isCopy True to print it as a copy, for a receipt that was already printed.
 */
export async function printReturnReceiptAsync(context: IExtensionContext, transactionId: string, key: string, isCopy: boolean): Promise<void> {
    const assertCurrentSession: () => void = capturePosSession();
    const id: string = requireTransactionId(transactionId);
    const correlationId: string = context.logger.getNewCorrelationId();
    const copies: ProxyEntities.Receipt[] = (await readReturnReceiptsAsync(context, id, isCopy, correlationId))
        .filter((copy: ProxyEntities.Receipt) => receiptKey(copy) === key && !isPreviewCopy(copy));
    if (!copies.some(canPrintCopy)) {
        throw new Error("This register has no printer set up to print this receipt.");
    }

    assertCurrentSession();
    let result: ClientEntities.ICancelableDataResult<PrinterPrintResponse>;
    try {
        result = await context.runtime.executeAsync(new PrinterPrintRequest<PrinterPrintResponse>(copies, correlationId));
    } catch (error) {
        throw new Error(`POS couldn't print the receipt: ${describePosError(error)}`);
    }

    if (!result || result.canceled) {
        throw new Error("Printing the receipt was canceled.");
    }
}

/**
 * Makes the operations the return card runs when the associate confirms.
 * @param context The POS extension context.
 * @returns The operations.
 */
export function createReturnOperations(context: IExtensionContext): IAgentReturnOperations {
    const assertCurrentSession: () => void = capturePosSession();
    const run = async <T>(operation: () => Promise<T>): Promise<T> => {
        assertCurrentSession();
        const result: T = await operation();
        assertCurrentSession();
        return result;
    };
    return {
        findPurchaseAsync: (orderReference: string): Promise<IAgentReturnPurchaseReceipt> =>
            run(() => findReturnPurchaseAsync(context, orderReference)),
        createReturnCartAsync: (orderReference: string, lines: ReadonlyArray<IAgentReturnLineRequest>, cartId?: string): Promise<IAgentReturnCart> =>
            run(() => createReturnCartAsync(context, orderReference, lines, cartId)),
        processReturnRefundAsync: (cartId: string, expectedRefundAmount: number, receiptEmail?: string): Promise<IAgentReturnRefundOutcome> =>
            run(() => processReturnRefundAsync(context, cartId, expectedRefundAmount, receiptEmail)),
        suspendReturnCartAsync: (cartId: string): Promise<IAgentSuspendedReturn> =>
            run(() => suspendReturnCartAsync(context, cartId)),
        openSuspendedReturnInPosAsync: (cartId: string): Promise<void> =>
            run(() => openSuspendedReturnInPosAsync(context, cartId)),
        getReturnReceiptsAsync: (transactionId: string): Promise<IAgentReturnReceipts> =>
            run(() => getReturnReceiptsAsync(context, transactionId)),
        printReturnReceiptAsync: (transactionId: string, key: string, isCopy: boolean): Promise<void> =>
            run(() => printReturnReceiptAsync(context, transactionId, key, isCopy))
    };
}
