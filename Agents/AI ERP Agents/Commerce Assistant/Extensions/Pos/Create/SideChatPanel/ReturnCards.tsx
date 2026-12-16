/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * ReturnCards — the card the panel shows for a return request.
 *
 * It shows the purchase POS read with find_purchase_for_return and walks the associate through the
 * return one step at a time, with a progress row on top: set how many of each line to return and why,
 * side by side, with one reason for all items when it suits; create the return cart;
 * then refund it to the original cards after confirming the amount with the customer, suspend it,
 * or finish it in POS. Finishing in POS suspends the cart and recalls that same cart into the POS
 * transaction screen, so POS's own payment operations refund it and the card no longer can. Every
 * step that changes store data runs only when the associate confirms, through the operations POS
 * supplies; without them the card is read-only.
 *
 * A refund is never retried on its own. After a failure the card offers another try only when the
 * store tool said nothing was refunded, and finishes a return once more only when the refund went
 * through but the return wasn't completed. When the refund's state is unknown it stops and says what
 * to check.
 */

import * as React from "react";
import {
    Button,
    Field,
    GriffelStyle,
    Input,
    Select,
    SpinButton,
    Spinner,
    makeStyles,
    mergeClasses,
    shorthands,
    tokens
} from "@fluentui/react-components";
import { ArrowSyncRegular, CheckmarkCircleFilled, InfoRegular, SparkleRegular, WarningRegular } from "@fluentui/react-icons";
import {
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
} from "./agentContracts";

function formatAmount(amount: number, formatCurrency?: (amount: number) => string): string {
    if (formatCurrency) {
        try {
            return formatCurrency(amount);
        } catch {
            // Keep the amount readable if the host formatter is unavailable.
        }
    }

    return amount.toFixed(2);
}

function formatMoney(
    amount: number,
    currency: string | undefined,
    formatCurrency?: (amount: number) => string,
    storeCurrency?: string
): string {
    if (!currency || (storeCurrency && currency.toLowerCase() === storeCurrency.toLowerCase() && formatCurrency)) {
        return formatAmount(amount, formatCurrency);
    }

    try {
        return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
    } catch {
        return `${amount.toFixed(2)} ${currency}`;
    }
}

function errorText(error: unknown): string {
    return error instanceof Error && error.message ? error.message : "Something went wrong. Try again.";
}

function Note(props: { tone?: "info" | "warning" | "success"; children: React.ReactNode }): JSX.Element {
    const styles = useStyles();
    return (
        <div
            className={mergeClasses(styles.note, props.tone === "warning" && styles.noteWarning, props.tone === "success" && styles.noteSuccess)}
            role={props.tone === "warning" ? "alert" : undefined}
        >
            {props.tone === "warning" ? <WarningRegular aria-hidden="true" />
                : props.tone === "success" ? <CheckmarkCircleFilled aria-hidden="true" />
                    : <InfoRegular aria-hidden="true" />}
            <span>{props.children}</span>
        </div>
    );
}

function PromptChips(props: {
    prompts?: ReadonlyArray<string>;
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
}): JSX.Element | null {
    const styles = useStyles();
    const prompts: string[] = (props.prompts || [])
        .filter((prompt: string, index: number, all: ReadonlyArray<string>) => !!prompt && all.indexOf(prompt) === index)
        .slice(0, 4);
    return prompts.length > 0 ? (
        <div className={styles.footerButtons} role="group" aria-label="Suggested requests">
            {prompts.map((prompt: string) => (
                <Button
                    key={prompt}
                    appearance="outline"
                    size="small"
                    icon={<SparkleRegular />}
                    disabled={props.disabled}
                    onClick={() => props.onPrompt(prompt)}
                >
                    {prompt}
                </Button>
            ))}
        </div>
    ) : null;
}

/** The longest reason note create_return_cart accepts. */
const MAX_REASON_CODE_INPUT_LENGTH: number = 100;

/** Refund failures after which the customer was refunded but the return wasn't finished; finishing once more won't refund again. */
export const FINISH_RETURN_CODES: ReadonlyArray<string> = ["ReturnCheckoutFailedAfterRefund", "ReturnCheckoutStatusUnknownAfterRefund"];

/** Refund failures the store tools raise before any card is refunded, so the associate may fix the cause and try again. */
export const NOTHING_REFUNDED_CODES: ReadonlyArray<string> = [
    "AuthenticatedChannelRequired",
    "CartHasTenderLines",
    "CartNotFound",
    "CartNotReturnCart",
    "CartSuspended",
    "DownstreamOperationFailed",
    "InvalidCartId",
    "InvalidEmail",
    "InvalidRefundAmount",
    "ReasonCodesRequired",
    "RefundAmountChanged",
    "RefundNotCoveredByOriginalPayment",
    "RefundProcessingFailed",
    "ReturnPermissionDenied",
    "ReturnPolicyViolation",
    "ReturnRegisterContextRequired",
    "ShiftRequired"
];

/** The widths of each line's quantity box and reason list. Reason for all lines up with the reasons. */
const QUANTITY_COLUMN_WIDTH: string = "72px";
const REASON_COLUMN_WIDTH: string = "128px";

/** Fluent's own look for the text box inside its Input and SpinButton. */
const FLUENT_INPUT_LOOK: GriffelStyle = {
    height: "auto",
    ...shorthands.borderStyle("none"),
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontSize: "inherit",
    ":disabled": {
        color: tokens.colorNeutralForegroundDisabled
    }
};

const useStyles = makeStyles({
    note: {
        display: "flex",
        alignItems: "flex-start",
        columnGap: "8px",
        ...shorthands.padding("8px"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground2,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },
    noteWarning: {
        backgroundColor: tokens.colorStatusWarningBackground1,
        color: tokens.colorStatusWarningForeground1
    },
    noteSuccess: {
        backgroundColor: tokens.colorStatusSuccessBackground1,
        color: tokens.colorStatusSuccessForeground1
    },
    card: {
        alignSelf: "stretch",
        display: "flex",
        flexDirection: "column",
        rowGap: "10px",
        ...shorthands.padding("12px"),
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusLarge),
        backgroundColor: tokens.colorNeutralBackground1,
        boxShadow: tokens.shadow4,
        /* POS styles every text input (32px high, its own border and 14px text) with selectors that
           outrank Fluent's classes, which puts a second, taller box inside Fluent's Input and SpinButton.
           These give the card's inputs Fluent's look back. */
        "& .fui-Input > input.fui-Input__input": FLUENT_INPUT_LOOK,
        "& .fui-SpinButton > input.fui-SpinButton__input": FLUENT_INPUT_LOOK
    },

    header: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: "8px",
        rowGap: "4px",
        marginLeft: "-12px",
        marginRight: "-12px",
        ...shorthands.padding("0", "12px", "10px"),
        ...shorthands.borderBottom("1px", "solid", tokens.colorNeutralStroke2)
    },

    headerTitle: {
        display: "flex",
        flexDirection: "column",
        rowGap: "2px",
        minWidth: 0,
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase400,
        lineHeight: tokens.lineHeightBase400,
        fontWeight: tokens.fontWeightSemibold
    },

    subtitle: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        fontWeight: tokens.fontWeightRegular
    },

    pill: {
        display: "inline-flex",
        alignItems: "center",
        flexShrink: 0,
        ...shorthands.padding("1px", "8px"),
        ...shorthands.borderRadius(tokens.borderRadiusCircular),
        backgroundColor: tokens.colorNeutralBackground3,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        fontWeight: tokens.fontWeightSemibold,
        whiteSpace: "nowrap"
    },

    pillSuccess: {
        backgroundColor: tokens.colorStatusSuccessBackground1,
        color: tokens.colorStatusSuccessForeground1
    },

    pillWarning: {
        backgroundColor: tokens.colorStatusWarningBackground1,
        color: tokens.colorStatusWarningForeground3
    },

    pillBrand: {
        backgroundColor: tokens.colorBrandBackground2,
        color: tokens.colorBrandForeground2
    },

    pillDanger: {
        backgroundColor: tokens.colorStatusDangerBackground1,
        color: tokens.colorStatusDangerForeground1
    },

    rows: {
        display: "grid",
        gridTemplateColumns: "96px minmax(0, 1fr)",
        columnGap: "8px",
        rowGap: "6px",
        fontSize: tokens.fontSizeBase200
    },

    label: {
        color: tokens.colorNeutralForeground3
    },

    value: {
        color: tokens.colorNeutralForeground1,
        fontWeight: tokens.fontWeightSemibold,
        overflowWrap: "anywhere"
    },

    total: {
        fontSize: tokens.fontSizeBase400,
        lineHeight: tokens.lineHeightBase400
    },

    list: {
        listStyleType: "none",
        display: "flex",
        flexDirection: "column",
        ...shorthands.margin("0"),
        ...shorthands.padding("0")
    },

    listItem: {
        display: "flex",
        alignItems: "flex-start",
        columnGap: "8px",
        ...shorthands.padding("8px", "0"),
        ...shorthands.borderTop("1px", "solid", tokens.colorNeutralStroke2),
        ":first-child": {
            ...shorthands.borderTop("0", "none", "transparent")
        }
    },

    itemMain: {
        flexGrow: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        rowGap: "2px"
    },

    itemTitle: {
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        fontWeight: tokens.fontWeightSemibold,
        overflowWrap: "anywhere"
    },

    itemMeta: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        overflowWrap: "anywhere"
    },

    itemBlocked: {
        color: tokens.colorPaletteRedForeground1
    },

    itemAmount: {
        flexShrink: 0,
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        fontWeight: tokens.fontWeightSemibold,
        fontVariantNumeric: "tabular-nums"
    },

    invoiceItem: {
        alignItems: "center"
    },

    footerButtons: {
        display: "flex",
        flexWrap: "wrap",
        columnGap: "8px",
        rowGap: "8px"
    },

    primaryButton: {
        flexGrow: 1,
        minWidth: 0
    },

    smallButton: {
        minWidth: 0,
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightRegular
    },

    hint: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },

    progress: {
        listStyleType: "none",
        display: "flex",
        flexWrap: "wrap",
        columnGap: "4px",
        rowGap: "4px",
        ...shorthands.margin("0"),
        ...shorthands.padding("0")
    },

    progressStep: {
        ...shorthands.padding("1px", "6px"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase100,
        lineHeight: tokens.lineHeightBase200,
        whiteSpace: "nowrap"
    },

    progressDone: {
        color: tokens.colorBrandForeground1
    },

    progressCurrent: {
        backgroundColor: tokens.colorBrandBackground2,
        color: tokens.colorBrandForeground2,
        fontWeight: tokens.fontWeightSemibold
    },

    toolbar: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: "8px",
        rowGap: "6px"
    },

    /* POS's own label style stretches labels, adds a bottom margin and uses Segoe UI Semilight. */
    toolbarLabel: {
        display: "flex",
        flexGrow: 0,
        alignItems: "center",
        columnGap: "6px",
        minWidth: 0,
        ...shorthands.margin("0"),
        color: tokens.colorNeutralForeground3,
        fontFamily: tokens.fontFamilyBase,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },

    toolbarSelect: {
        width: REASON_COLUMN_WIDTH,
        minWidth: 0
    },

    pickGrid: {
        display: "grid",
        gridTemplateColumns: `minmax(0, 1fr) ${QUANTITY_COLUMN_WIDTH} ${REASON_COLUMN_WIDTH}`,
        alignItems: "center",
        columnGap: "8px",
        rowGap: "6px"
    },

    pickGridNoReason: {
        gridTemplateColumns: `minmax(0, 1fr) ${QUANTITY_COLUMN_WIDTH}`
    },

    pickHeading: {
        ...shorthands.padding("0", "0", "4px"),
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase100,
        lineHeight: tokens.lineHeightBase100,
        fontWeight: tokens.fontWeightSemibold
    },

    pickItem: {
        ...shorthands.padding("8px", "0"),
        ...shorthands.borderTop("1px", "solid", tokens.colorNeutralStroke2)
    },

    pickFull: {
        gridColumn: "1 / -1"
    },

    quantity: {
        boxSizing: "border-box",
        width: "100%",
        minWidth: 0
    },

    pickReason: {
        width: "100%",
        minWidth: 0
    },

    /* The receipt as the register prints it: fixed-width, so its columns line up, and scrollable,
       because a receipt is longer and can be wider than the card. */
    receiptPreview: {
        boxSizing: "border-box",
        maxHeight: "320px",
        overflowX: "auto",
        overflowY: "auto",
        ...shorthands.padding("8px", "10px"),
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke1),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground1,
        color: tokens.colorNeutralForeground1,
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: "10px",
        lineHeight: "14px",
        whiteSpace: "pre",
        // POS sets a font on every element (`*`), which would break the receipt's columns.
        "& *": {
            fontFamily: "inherit"
        },
        "& strong": {
            fontWeight: tokens.fontWeightBold
        }
    },

    receiptLine: {
        minHeight: "14px"
    }
});

/** Where the return card is in the return. */
export type ReturnCardStep =
    | "select"
    | "review"
    | "confirmRefund"
    | "confirmSuspend"
    | "confirmHandoff"
    | "finishPending"
    | "refunded"
    | "suspended"
    | "inPos"
    | "stopped";

/** A return reason as typed: the reason code, its detail, and the answer to its prompt. */
export interface IReturnReasonChoice {
    reasonCodeId: string;
    subReasonCodeId: string;
    reasonCodeInput: string;
}

/**
 * What the associate chose for one purchase line, as typed: how many to return, and why. A quantity
 * of 0, or none, skips the line.
 */
export interface IReturnLineChoice extends IReturnReasonChoice {
    quantity: string;
}

/** The associate's choices, by purchase line number. */
export type ReturnLineChoices = { [lineNumber: string]: IReturnLineChoice };

/** A line nothing was chosen for yet. */
const EMPTY_CHOICE: IReturnLineChoice = { quantity: "0", reasonCodeId: "", subReasonCodeId: "", reasonCodeInput: "" };

/** No reason chosen. */
const NO_REASON: IReturnReasonChoice = { reasonCodeId: "", subReasonCodeId: "", reasonCodeInput: "" };

/**
 * Reads the error code a return operation failed with, without its Microsoft_Dynamics_Mcp_ prefix.
 * @param error The error.
 * @returns The code, or undefined when the store tool didn't report one.
 */
export function returnErrorCode(error: unknown): string | undefined {
    const code: unknown = (error as { code?: unknown } | undefined)?.code;
    if (typeof code === "string" && code.length > 0) {
        return code;
    }

    const message: string = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    const match: RegExpExecArray | null = /Microsoft_Dynamics_Mcp_(\w+)/.exec(message);
    return match ? match[1] : undefined;
}

/**
 * Says whether a purchase line can be chosen.
 * @param line The line.
 * @returns True when some of it can still be returned.
 */
function isReturnable(line: IAgentReturnableLine): boolean {
    return !line.notReturnableReason && line.returnableQuantity > 0;
}

/**
 * Shows the day of an invoice. Headquarters dates invoices without a time, so the day is read in UTC.
 * @param isoDate The invoice date.
 * @returns The day, or the date as given when it can't be read.
 */
function formatInvoiceDate(isoDate: string): string {
    const date: Date = new Date(isoDate);
    return isNaN(date.getTime()) ? isoDate : date.toLocaleDateString(undefined, { timeZone: "UTC" });
}

/**
 * Starts the associate's choices from the agent's proposal: each proposed line with its quantity and
 * reason, and every other line at 0 with no reason. Without a proposal, a purchase with only one
 * returnable line starts with all of it.
 * @param purchase The purchase.
 * @param previous Earlier choices to keep, when the purchase is read again.
 * @returns The choices.
 */
export function initialReturnChoices(purchase: IAgentReturnPurchaseReceipt, previous?: ReturnLineChoices): ReturnLineChoices {
    const choices: ReturnLineChoices = {};
    const proposals: ReadonlyArray<IAgentReturnLineRequest> = purchase.proposedLines || [];
    const returnable: IAgentReturnableLine[] = purchase.lines.filter(isReturnable);
    purchase.lines.forEach((line: IAgentReturnableLine) => {
        const key: string = String(line.lineNumber);
        const proposed: IAgentReturnLineRequest | undefined =
            proposals.filter((candidate: IAgentReturnLineRequest) => candidate.lineNumber === line.lineNumber)[0];
        const kept: IReturnLineChoice | undefined = previous ? previous[key] : undefined;
        if (kept) {
            const quantity: number = Number(kept.quantity);
            choices[key] = {
                ...kept,
                quantity: !isReturnable(line) ? "0"
                    : isFinite(quantity) && quantity > line.returnableQuantity ? String(line.returnableQuantity) : kept.quantity
            };
            return;
        }

        const quantity: number = !isReturnable(line) ? 0
            : proposed ? proposed.quantity
                : returnable.length === 1 && proposals.length === 0 ? line.returnableQuantity : 0;
        choices[key] = {
            quantity: String(quantity),
            reasonCodeId: proposed?.reasonCodeId || "",
            subReasonCodeId: proposed?.subReasonCodeId || "",
            reasonCodeInput: proposed?.reasonCodeInput || ""
        };
    });

    return choices;
}

/**
 * Says whether a line can be added to the return.
 * @param line The line.
 * @param inCart The line numbers already on the return cart.
 * @returns True when some of it can be returned and it isn't on the return yet.
 */
function isAddable(line: IAgentReturnableLine, inCart: ReadonlyArray<number>): boolean {
    return isReturnable(line) && inCart.indexOf(line.lineNumber) < 0;
}

/**
 * Sets every line that can still be returned to all of its returnable quantity, keeping its reason.
 * @param purchase The purchase.
 * @param choices The choices so far.
 * @param inCart The line numbers already on the return cart.
 * @returns The new choices.
 */
export function chooseAllReturnable(purchase: IAgentReturnPurchaseReceipt, choices: ReturnLineChoices, inCart: ReadonlyArray<number>): ReturnLineChoices {
    const next: ReturnLineChoices = { ...choices };
    purchase.lines.forEach((line: IAgentReturnableLine) => {
        if (isAddable(line, inCart)) {
            const key: string = String(line.lineNumber);
            next[key] = { ...(next[key] || EMPTY_CHOICE), quantity: String(line.returnableQuantity) };
        }
    });

    return next;
}

/**
 * Gives every line that can still be returned the same reason, replacing the reasons chosen per line.
 * @param purchase The purchase.
 * @param choices The choices so far.
 * @param inCart The line numbers already on the return cart.
 * @param reason The reason.
 * @returns The new choices.
 */
export function applyReasonToAll(
    purchase: IAgentReturnPurchaseReceipt,
    choices: ReturnLineChoices,
    inCart: ReadonlyArray<number>,
    reason: IReturnReasonChoice
): ReturnLineChoices {
    const next: ReturnLineChoices = { ...choices };
    purchase.lines.forEach((line: IAgentReturnableLine) => {
        if (isAddable(line, inCart)) {
            const key: string = String(line.lineNumber);
            next[key] = {
                ...(next[key] || EMPTY_CHOICE),
                reasonCodeId: reason.reasonCodeId,
                subReasonCodeId: reason.subReasonCodeId,
                reasonCodeInput: reason.reasonCodeInput
            };
        }
    });

    return next;
}

/**
 * Finds the reason the lines being returned share, to show as the reason for all items.
 * @param purchase The purchase.
 * @param choices The choices.
 * @param inCart The line numbers already on the return cart.
 * @returns The reason the lines with a quantity share, or that every line shares when none has a
 * quantity; no reason when they differ.
 */
export function commonReturnReason(
    purchase: IAgentReturnPurchaseReceipt,
    choices: ReturnLineChoices,
    inCart: ReadonlyArray<number>
): IReturnReasonChoice {
    const addable: IReturnLineChoice[] = purchase.lines
        .filter((line: IAgentReturnableLine) => isAddable(line, inCart))
        .map((line: IAgentReturnableLine) => choices[String(line.lineNumber)] || EMPTY_CHOICE);
    const returning: IReturnLineChoice[] = addable.filter((choice: IReturnLineChoice) => Number(choice.quantity) > 0);
    const lines: IReturnLineChoice[] = returning.length > 0 ? returning : addable;
    const first: IReturnLineChoice | undefined = lines[0];
    if (!first || lines.some((choice: IReturnLineChoice) =>
        choice.reasonCodeId !== first.reasonCodeId || choice.subReasonCodeId !== first.subReasonCodeId)) {
        return NO_REASON;
    }

    return { reasonCodeId: first.reasonCodeId, subReasonCodeId: first.subReasonCodeId, reasonCodeInput: "" };
}

/** A reason read for create_return_cart, or what is wrong with it. */
type ReasonReading = { problem: string } | { reason: Pick<IAgentReturnLineRequest, "reasonCodeId" | "subReasonCodeId" | "reasonCodeInput"> };

/**
 * Checks a reason the way create_return_cart does.
 * @param reasonCodes The purchase's reason codes.
 * @param choice The reason as typed.
 * @param subject What the reason is for, for example "Running shoe".
 * @returns The reason to send, or the problem.
 */
function readReason(reasonCodes: ReadonlyArray<IAgentReturnReasonCode>, choice: IReturnReasonChoice, subject: string): ReasonReading {
    const reason: IAgentReturnReasonCode | undefined =
        reasonCodes.filter((candidate: IAgentReturnReasonCode) => candidate.reasonCodeId === choice.reasonCodeId)[0];
    if (!reason) {
        return { problem: `Choose a reason for returning ${subject}.` };
    }

    if (reason.subReasonCodes.length > 0) {
        const subReason: IAgentReturnSubReasonCode | undefined = reason.subReasonCodes.filter(
            (candidate: IAgentReturnSubReasonCode) => candidate.subReasonCodeId === choice.subReasonCodeId)[0];
        return subReason
            ? { reason: { reasonCodeId: reason.reasonCodeId, subReasonCodeId: subReason.subReasonCodeId } }
            : { problem: `Choose a detail under "${reason.description}" for ${subject}.` };
    }

    if (reason.inputPrompt) {
        const input: string = choice.reasonCodeInput.trim();
        if (input.length === 0) {
            return { problem: `Answer "${reason.inputPrompt}" for ${subject}.` };
        }

        if (input.length > MAX_REASON_CODE_INPUT_LENGTH) {
            return { problem: `Keep the note for ${subject} to ${MAX_REASON_CODE_INPUT_LENGTH} characters.` };
        }

        return { reason: { reasonCodeId: reason.reasonCodeId, reasonCodeInput: input } };
    }

    return { reason: { reasonCodeId: reason.reasonCodeId } };
}

/**
 * Checks a line's quantity as typed.
 * @param line The line.
 * @param text The quantity as typed.
 * @returns The quantity, 0 when the line is skipped, or what is wrong with it.
 */
function readQuantity(line: IAgentReturnableLine, text: string): { quantity: number } | { problem: string } {
    if (text.trim().length === 0) {
        return { quantity: 0 };
    }

    const quantity: number = Number(text);
    if (!isFinite(quantity) || quantity < 0) {
        return { problem: `Enter a quantity from 0 to ${line.returnableQuantity} for ${line.name}.` };
    }

    if (quantity > line.returnableQuantity) {
        return { problem: `Only ${line.returnableQuantity} of ${line.name} can be returned.` };
    }

    if (Number.isInteger(line.returnableQuantity) && !Number.isInteger(quantity)) {
        return { problem: `Enter a whole number of ${line.name} to return.` };
    }

    return { quantity: quantity };
}

/**
 * Turns the associate's choices into the lines to return, with what still needs fixing. A line is
 * returned when its quantity is more than 0, and then needs a reason when the store has reason codes.
 * @param purchase The purchase.
 * @param choices The choices.
 * @param inCart The line numbers already on the return cart, which can't be added again.
 * @returns The lines, and the problems that stop them being sent: quantities first, then missing reasons.
 */
export function readReturnSelection(
    purchase: IAgentReturnPurchaseReceipt,
    choices: ReturnLineChoices,
    inCart: ReadonlyArray<number>
): { lines: IAgentReturnLineRequest[]; problems: string[] } {
    const lines: IAgentReturnLineRequest[] = [];
    const quantityProblems: string[] = [];
    const reasonProblems: string[] = [];
    const missingReasons: string[] = [];
    purchase.lines.forEach((line: IAgentReturnableLine) => {
        const choice: IReturnLineChoice | undefined = choices[String(line.lineNumber)];
        if (!choice || !isAddable(line, inCart)) {
            return;
        }

        const quantity: { quantity: number } | { problem: string } = readQuantity(line, choice.quantity);
        if ("problem" in quantity) {
            quantityProblems.push(quantity.problem);
            return;
        }

        if (quantity.quantity === 0) {
            return;
        }

        const request: IAgentReturnLineRequest = { lineNumber: line.lineNumber, quantity: quantity.quantity };
        if (purchase.reasonCodes.length === 0) {
            lines.push(request);
            return;
        }

        if (!choice.reasonCodeId) {
            missingReasons.push(line.name);
            return;
        }

        const reading: ReasonReading = readReason(purchase.reasonCodes, choice, line.name);
        if ("problem" in reading) {
            reasonProblems.push(reading.problem);
            return;
        }

        lines.push({ ...request, ...reading.reason });
    });

    const problems: string[] = quantityProblems.slice();
    if (missingReasons.length === 1) {
        problems.push(`Choose a reason for returning ${missingReasons[0]}.`);
    } else if (missingReasons.length > 1) {
        problems.push(`Choose a reason for each item you're returning. ${missingReasons.length} still need one.`);
    }

    return { lines: lines, problems: problems.concat(reasonProblems) };
}

/**
 * Names the cards a refund goes to.
 * @param cards The cards.
 * @returns For example "Visa ending 1234".
 */
function cardsText(cards: ReadonlyArray<IAgentRefundCard>): string {
    const names: string[] = cards.map((card: IAgentRefundCard) =>
        `${card.tenderTypeName || "Card"}${card.cardLast4 ? ` ending ${card.cardLast4}` : ""}`);
    return names.length > 0 ? names.join(", ") : "the original card";
}

/**
 * Names the card one refund went to.
 * @param refund The refund.
 * @returns For example "Visa ending 1234".
 */
function refundCardText(refund: IAgentReturnRefund): string {
    return `${refund.tenderTypeName || "Card"}${refund.maskedCardNumber ? ` ending ${refund.maskedCardNumber}` : ""}`;
}

/** What one purchase line row needs. */
interface IReturnLineRowProps {
    line: IAgentReturnableLine;
    choice: IReturnLineChoice;
    reasonCodes: ReadonlyArray<IAgentReturnReasonCode>;
    inCart: boolean;
    disabled: boolean;
    formatCurrency?: (amount: number) => string;
    /** Changes part of the line's choice. */
    onChange: (change: Partial<IReturnLineChoice>) => void;
}

/**
 * One purchase line, with how many to return and why side by side. The quantity box has up and down
 * buttons, and 0 skips the line. A line that can't be returned says why instead.
 * @param props The line and what was chosen for it.
 * @returns The row.
 */
function ReturnLineRow(props: IReturnLineRowProps): JSX.Element {
    const styles = useStyles();
    const line: IAgentReturnableLine = props.line;
    const choice: IReturnLineChoice = props.choice;
    const blocked: string | undefined = props.inCart ? "Already on this return." : line.notReturnableReason;
    const hasReasons: boolean = props.reasonCodes.length > 0;
    const wholeUnits: boolean = Number.isInteger(line.returnableQuantity);
    const meta: string[] = [];
    if (line.itemId) {
        meta.push(line.itemId);
    }

    (line.dimensions || []).forEach((dimension: string) => meta.push(dimension));
    const typed: number = Number(choice.quantity);
    const value: number | null = choice.quantity.trim().length > 0 && isFinite(typed) ? typed : null;
    const reason: IAgentReturnReasonCode | undefined =
        props.reasonCodes.filter((candidate: IAgentReturnReasonCode) => candidate.reasonCodeId === choice.reasonCodeId)[0];
    // The SpinButton reports a typed value only on Enter or when it loses focus, so follow each keystroke too;
    // otherwise Create return would still go by the old quantity when it is pressed straight after typing.
    const onTyped = (event: React.ChangeEvent<HTMLInputElement>): void => props.onChange({ quantity: event.target.value });
    const inputPrompt: string | undefined = !blocked && typed > 0 && reason && reason.subReasonCodes.length === 0 ? reason.inputPrompt : undefined;
    return (
        <li className={mergeClasses(styles.pickGrid, styles.pickItem, hasReasons ? undefined : styles.pickGridNoReason)}>
            <div className={mergeClasses(styles.itemMain, blocked ? styles.pickFull : undefined)}>
                <span className={styles.itemTitle}>{line.name}</span>
                {meta.length > 0 && <span className={styles.itemMeta}>{meta.join(" \u00b7 ")}</span>}
                <span className={mergeClasses(styles.itemMeta, blocked && !props.inCart ? styles.itemBlocked : undefined)}>
                    {blocked || `${line.returnableQuantity} returnable \u00b7 paid ${formatAmount(line.totalAmount, props.formatCurrency)}`}
                </span>
            </div>
            {!blocked && (
                <SpinButton
                    className={styles.quantity}
                    size="small"
                    min={0}
                    max={line.returnableQuantity}
                    step={1}
                    precision={wholeUnits ? 0 : 3}
                    value={value}
                    displayValue={choice.quantity}
                    inputMode={wholeUnits ? "numeric" : "decimal"}
                    aria-label={`Quantity of ${line.name} to return`}
                    disabled={props.disabled}
                    input={{ onChange: onTyped }}
                    onChange={(_event, data) => props.onChange({
                        quantity: typeof data.value === "number" ? String(data.value) : data.displayValue !== undefined ? data.displayValue : choice.quantity
                    })}
                />
            )}
            {!blocked && hasReasons && (
                <ReasonSelect
                    className={styles.pickReason}
                    reasonCodes={props.reasonCodes}
                    choice={choice}
                    ariaLabel={`Reason for returning ${line.name}`}
                    emptyOption={"Choose\u2026"}
                    disabled={props.disabled}
                    onChange={(next: IReturnReasonChoice) => props.onChange(next)}
                />
            )}
            {inputPrompt && (
                <Field className={styles.pickFull} label={inputPrompt} size="small">
                    <Input
                        size="small"
                        maxLength={MAX_REASON_CODE_INPUT_LENGTH}
                        value={choice.reasonCodeInput}
                        disabled={props.disabled}
                        onChange={(_event, data) => props.onChange({ reasonCodeInput: data.value })}
                    />
                </Field>
            )}
        </li>
    );
}

/** What the reason select needs. */
interface IReasonSelectProps {
    reasonCodes: ReadonlyArray<IAgentReturnReasonCode>;
    choice: IReturnReasonChoice;
    /** Names the select when no label does. */
    ariaLabel?: string;
    /** The select's empty option. */
    emptyOption: string;
    disabled: boolean;
    className?: string;
    onChange: (choice: IReturnReasonChoice) => void;
}

/**
 * Names a reason in the reason select: the reason code's index, then its detail's index when it has details.
 * Indexes keep the value unambiguous whatever characters the store's codes contain.
 * @param reasonCodes The purchase's reason codes.
 * @param choice The reason as typed.
 * @returns The option value, "" when no reason is chosen, or the reason's index and a dot when the reason
 * needs a detail that isn't chosen yet.
 */
function reasonOptionValue(reasonCodes: ReadonlyArray<IAgentReturnReasonCode>, choice: IReturnReasonChoice): string {
    const reasonIndex: number = reasonCodes.map((code: IAgentReturnReasonCode) => code.reasonCodeId).indexOf(choice.reasonCodeId);
    if (reasonIndex < 0) {
        return "";
    }

    const subReasonCodes: ReadonlyArray<IAgentReturnSubReasonCode> = reasonCodes[reasonIndex].subReasonCodes;
    if (subReasonCodes.length === 0) {
        return String(reasonIndex);
    }

    const subReasonIndex: number = subReasonCodes.map((code: IAgentReturnSubReasonCode) => code.subReasonCodeId).indexOf(choice.subReasonCodeId);
    return subReasonIndex < 0 ? `${reasonIndex}.` : `${reasonIndex}.${subReasonIndex}`;
}

/**
 * Reads the reason an option of the reason select names.
 * @param reasonCodes The purchase's reason codes.
 * @param value The option value.
 * @returns The reason, with no answer to its prompt yet.
 */
function reasonFromOptionValue(reasonCodes: ReadonlyArray<IAgentReturnReasonCode>, value: string): IReturnReasonChoice {
    const parts: string[] = value.split(".");
    const reason: IAgentReturnReasonCode | undefined = value ? reasonCodes[Number(parts[0])] : undefined;
    const subReason: IAgentReturnSubReasonCode | undefined = reason && parts.length > 1 && parts[1] !== ""
        ? reason.subReasonCodes[Number(parts[1])]
        : undefined;
    return reason
        ? { reasonCodeId: reason.reasonCodeId, subReasonCodeId: subReason ? subReason.subReasonCodeId : "", reasonCodeInput: "" }
        : NO_REASON;
}

/**
 * A return reason in one select that lists each reason, with the details of a reason that has them
 * grouped under it, so one choice picks both.
 * @param props The reason codes and the reason chosen.
 * @returns The select.
 */
function ReasonSelect(props: IReasonSelectProps): JSX.Element {
    const value: string = reasonOptionValue(props.reasonCodes, props.choice);
    return (
        <Select
            className={props.className}
            size="small"
            value={value}
            disabled={props.disabled}
            aria-label={props.ariaLabel}
            onChange={(_event, data) => props.onChange(reasonFromOptionValue(props.reasonCodes, data.value))}
        >
            <option value="">{props.emptyOption}</option>
            {props.reasonCodes.map((code: IAgentReturnReasonCode, reasonIndex: number) => code.subReasonCodes.length > 0
                ? (
                    <optgroup key={code.reasonCodeId} label={code.description}>
                        {value === `${reasonIndex}.` && (
                            <option value={value} disabled>{`${code.description}: choose a detail`}</option>
                        )}
                        {code.subReasonCodes.map((subCode: IAgentReturnSubReasonCode, subReasonIndex: number) => (
                            <option key={subCode.subReasonCodeId} value={`${reasonIndex}.${subReasonIndex}`}>{subCode.description}</option>
                        ))}
                    </optgroup>
                )
                : <option key={code.reasonCodeId} value={String(reasonIndex)}>{code.description}</option>
            )}
        </Select>
    );
}

/** The steps the progress row shows. */
type ReturnProgressStep = "items" | "review" | "refund" | "done";

/**
 * Finds the progress step a card step belongs to.
 * @param step The card step.
 * @returns The progress step.
 */
function progressStepOf(step: ReturnCardStep): ReturnProgressStep {
    switch (step) {
        case "select":
            return "items";
        case "review":
        case "confirmSuspend":
        case "confirmHandoff":
            return "review";
        case "confirmRefund":
        case "finishPending":
        case "stopped":
            return "refund";
        default:
            return "done";
    }
}

/** What the progress row needs. */
interface IReturnProgressProps {
    step: ReturnCardStep;
    /** True when the purchase needs a return reason, which is chosen with the items. */
    hasReasons: boolean;
}

/**
 * The return's steps, with the one the card is at marked.
 * @param props The card step.
 * @returns The progress row.
 */
function ReturnProgress(props: IReturnProgressProps): JSX.Element {
    const styles = useStyles();
    const steps: Array<{ key: ReturnProgressStep; label: string }> = [{ key: "items", label: props.hasReasons ? "Items + reason" : "Items" }];
    steps.push({ key: "review", label: "Review" });
    if (props.step === "suspended") {
        steps.push({ key: "done", label: "Suspended" });
    } else if (props.step === "inPos") {
        steps.push({ key: "done", label: "In POS" });
    } else {
        steps.push({ key: "refund", label: "Refund" }, { key: "done", label: "Done" });
    }

    const current: ReturnProgressStep = progressStepOf(props.step);
    const currentIndex: number = steps.map((candidate: { key: ReturnProgressStep }) => candidate.key).indexOf(current);
    return (
        <ol className={styles.progress} aria-label="Return progress">
            {steps.map((candidate: { key: ReturnProgressStep; label: string }, index: number) => (
                <li
                    key={candidate.key}
                    className={mergeClasses(
                        styles.progressStep,
                        index < currentIndex ? styles.progressDone : undefined,
                        index === currentIndex ? styles.progressCurrent : undefined
                    )}
                    aria-current={index === currentIndex ? "step" : undefined}
                >
                    {index < currentIndex ? `\u2713 ${candidate.label}` : candidate.label}
                </li>
            ))}
        </ol>
    );
}

/** What the return card needs. */
export interface IReturnPurchaseCardProps {
    receipt: IAgentReturnPurchaseReceipt;
    /** Creates, refunds and suspends the return. Without it the card is read-only. */
    operations?: IAgentReturnOperations;
    formatCurrency?: (amount: number) => string;
    /** Follow-up requests shown while the associate is choosing what to return. */
    prompts?: ReadonlyArray<string>;
    /** Sends a request as if the associate had typed it. */
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
    /** Where the card starts. For tests and previews; the panel always starts at "select". */
    initialStep?: ReturnCardStep;
    /** The return cart the card starts with. For tests and previews. */
    initialCart?: IAgentReturnCart;
}

/** What the card is busy doing. */
type ReturnBusy = "find" | "create" | "refund" | "suspend" | "handoff" | "open" | "receipt" | "print";

/** Everything the card remembers about its return. */
interface IReturnCardState {
    purchase: IAgentReturnPurchaseReceipt;
    choices: ReturnLineChoices;
    cart: IAgentReturnCart | undefined;
    step: ReturnCardStep;
    busy: ReturnBusy | undefined;
    error: string | undefined;
    refund: IAgentReturnRefundOutcome | undefined;
    /** True when the refund shown finished a return whose cards were refunded on an earlier try. */
    refundFinishedEarlierTry: boolean;
    suspended: IAgentSuspendedReturn | undefined;
    /** The completed return's receipts, once read. */
    receipts: IAgentReturnReceipts | undefined;
    /** The receipt shown, by key. */
    receiptKey: string | undefined;
    receiptShown: boolean;
    /** The receipts printed from the card, by key, so printing one again prints a copy. */
    printedReceiptKeys: ReadonlyArray<string>;
    /** What the last print did. */
    receiptNotice: string | undefined;
}

/** One card's return, kept outside React so that it survives the card being unmounted. */
interface IReturnCardSession {
    generation: number;
    /** The purchase the return was started from. */
    origin: IAgentReturnPurchaseReceipt;
    state: IReturnCardState;
    /** True while a store operation runs, so that only one runs at a time. */
    running: boolean;
    revision: number;
    listeners: Array<() => void>;
}

/**
 * The returns in progress, by the purchase each card shows. The panel unmounts its cards while it is
 * closed. A card that kept its return only in React state would start over when the panel reopened,
 * offering Create return and Refund again for a purchase that may already have been refunded, and
 * would lose a refund's answer that arrived while the panel was closed.
 */
let returnCardSessions: WeakMap<IAgentReturnPurchaseReceipt, IReturnCardSession> = new WeakMap();
let returnCardGeneration: number = 0;

/**
 * The returns with a return cart that isn't refunded or suspended yet, by purchase. A new card for one
 * of these purchases, in this chat or a new one, continues that return instead of starting another.
 * Otherwise the associate could create a second return cart and refund the purchase again while the
 * first refund is running, failed after the customer was refunded, or is unknown.
 */
const activeReturnSessions: Map<string, IReturnCardSession> = new Map();

/** Forgets the signed-out operator's cards without letting pending completions restore them. */
export function resetReturnCards(): void {
    returnCardGeneration += 1;
    returnCardSessions = new WeakMap();
    activeReturnSessions.clear();
}

/**
 * Gets the key a purchase's active return is kept under.
 * @param orderReference The purchase's receipt or order reference.
 * @returns The key.
 */
function returnOrderKey(orderReference: string): string {
    return (orderReference || "").trim().toUpperCase();
}

/**
 * Keeps a return in the active returns while it is creating its return cart, or has one that isn't
 * refunded, suspended or handed to POS.
 * @param session The card's return.
 */
function trackActiveReturn(session: IReturnCardSession): void {
    if (session.generation !== returnCardGeneration) {
        return;
    }

    const key: string = returnOrderKey(session.state.purchase.orderReference);
    const step: ReturnCardStep = session.state.step;
    const active: boolean = session.state.busy === "create"
        || (!!session.state.cart && step !== "refunded" && step !== "suspended" && step !== "inPos");
    if (active) {
        activeReturnSessions.set(key, session);
    } else if (activeReturnSessions.get(key) === session) {
        activeReturnSessions.delete(key);
    }
}

/**
 * Gets the return a card shows. The first time a purchase is shown it continues the purchase's active
 * return, if there is one, or else starts a new one.
 * @param props The card's props.
 * @returns The card's return.
 */
function getReturnCardSession(props: IReturnPurchaseCardProps): IReturnCardSession {
    let session: IReturnCardSession | undefined = returnCardSessions.get(props.receipt)
        || activeReturnSessions.get(returnOrderKey(props.receipt.orderReference));
    if (!session) {
        session = {
            generation: returnCardGeneration,
            origin: props.receipt,
            state: {
                purchase: props.receipt,
                choices: initialReturnChoices(props.receipt),
                cart: props.initialCart,
                step: props.initialStep || "select",
                busy: undefined,
                error: undefined,
                refund: undefined,
                refundFinishedEarlierTry: false,
                suspended: undefined,
                receipts: undefined,
                receiptKey: undefined,
                receiptShown: false,
                printedReceiptKeys: [],
                receiptNotice: undefined
            },
            running: false,
            revision: 0,
            listeners: []
        };
        trackActiveReturn(session);
    }

    returnCardSessions.set(props.receipt, session);
    return session;
}

/**
 * Makes a setter, like React's, for one part of a card's return. It updates the return even when no
 * card is mounted, and re-renders the cards that are.
 * @param session The card's return.
 * @param key The part to set.
 * @returns The setter.
 */
function sessionSetter<K extends keyof IReturnCardState>(
    session: IReturnCardSession,
    key: K
): (next: IReturnCardState[K] | ((previous: IReturnCardState[K]) => IReturnCardState[K])) => void {
    return (next: IReturnCardState[K] | ((previous: IReturnCardState[K]) => IReturnCardState[K])): void => {
        const value: IReturnCardState[K] = typeof next === "function"
            ? (next as (previous: IReturnCardState[K]) => IReturnCardState[K])(session.state[key])
            : next;
        if (value === session.state[key]) {
            return;
        }

        const state: IReturnCardState = { ...session.state };
        state[key] = value;
        session.state = state;
        session.revision += 1;
        trackActiveReturn(session);
        session.listeners.slice().forEach((listener: () => void) => listener());
    };
}

/**
 * Walks the associate through one return, from choosing the lines to the refund. It runs the return
 * with the operations POS supplied, so it doesn't depend on the agent once it is shown. The return is
 * kept per purchase, so closing and reopening the panel shows it where it was.
 * @param props The purchase.
 * @returns The card.
 */
export function ReturnPurchaseCard(props: IReturnPurchaseCardProps): JSX.Element {
    const styles = useStyles();
    const noPrinterHintId: string = React.useId();
    const operations: IAgentReturnOperations | undefined = props.operations;
    const [session] = React.useState<IReturnCardSession>(() => getReturnCardSession(props));
    const [, setRevision] = React.useState<number>(0);
    const renderedRevision: number = session.revision;
    React.useEffect(() => {
        const listener = (): void => setRevision((value: number) => value + 1);
        session.listeners.push(listener);
        if (session.revision !== renderedRevision) {
            listener();
        }

        return () => {
            session.listeners = session.listeners.filter((candidate: () => void) => candidate !== listener);
        };
    }, [session]);

    const {
        purchase, choices, cart, step, busy, error, refund, refundFinishedEarlierTry, suspended,
        receipts, receiptKey, receiptShown, printedReceiptKeys, receiptNotice
    } = session.state;
    const setPurchase = sessionSetter(session, "purchase");
    const setChoices = sessionSetter(session, "choices");
    const setCart = sessionSetter(session, "cart");
    const setStep = sessionSetter(session, "step");
    const setBusy = sessionSetter(session, "busy");
    const setError = sessionSetter(session, "error");
    const setRefund = sessionSetter(session, "refund");
    const setRefundFinishedEarlierTry = sessionSetter(session, "refundFinishedEarlierTry");
    const setSuspended = sessionSetter(session, "suspended");
    const setReceipts = sessionSetter(session, "receipts");
    const setReceiptKey = sessionSetter(session, "receiptKey");
    const setReceiptShown = sessionSetter(session, "receiptShown");
    const setPrintedReceiptKeys = sessionSetter(session, "printedReceiptKeys");
    const setReceiptNotice = sessionSetter(session, "receiptNotice");

    const readOnly: boolean = !operations;
    const canOpenInPos: boolean = !!operations && typeof operations.openSuspendedReturnInPosAsync === "function";
    const canShowReceipt: boolean = !!operations && typeof operations.getReturnReceiptsAsync === "function";
    const canPrintReceipts: boolean = !!operations && typeof operations.printReturnReceiptAsync === "function";
    const invoiceChoices: ReadonlyArray<IAgentReturnInvoiceChoice> = purchase.invoiceChoices || [];
    const choosingInvoice: boolean = step === "select" && !cart && invoiceChoices.length > 0;
    const canChooseOtherInvoice: boolean = !readOnly && !cart && !choosingInvoice
        && (session.origin.invoiceChoices || []).length > 0 && purchase !== session.origin;
    const hasReasons: boolean = purchase.reasonCodes.length > 0;
    const inCart: number[] = cart ? cart.lines.map((line: IAgentReturnCartLine) => line.originalLineNumber) : [];
    const selection: { lines: IAgentReturnLineRequest[]; problems: string[] } = readReturnSelection(purchase, choices, inCart);
    const addable: number = purchase.lines.filter((line: IAgentReturnableLine) => isAddable(line, inCart)).length;
    const money = (amount: number): string => cart
        ? formatMoney(amount, cart.currencyCode, props.formatCurrency, cart.currencyCode)
        : formatAmount(amount, props.formatCurrency);
    const reasonName = (reasonCodeId: string | undefined): string | undefined =>
        purchase.reasonCodes.filter((code: IAgentReturnReasonCode) => code.reasonCodeId === reasonCodeId)[0]?.description || reasonCodeId;
    const changeChoice = (lineNumber: number, change: Partial<IReturnLineChoice>): void =>
        setChoices((previous: ReturnLineChoices) => {
            const key: string = String(lineNumber);
            return { ...previous, [key]: { ...(previous[key] || EMPTY_CHOICE), ...change } };
        });

    /**
     * Runs one store operation, at most one at a time for the return. Its answer is kept even when the
     * panel was closed meanwhile, so the card shows it when the panel reopens.
     * @param action What the card is doing.
     * @param work The operation.
     * @param onDone What to do with its result.
     * @param onFail What to do when it fails.
     */
    async function runAsync<T>(action: ReturnBusy, work: () => Promise<T>, onDone: (value: T) => void, onFail: (failure: unknown) => void): Promise<void> {
        if (session.running) {
            return;
        }

        session.running = true;
        setBusy(action);
        setError(undefined);
        try {
            const value: T = await work();
            onDone(value);
        } catch (failure) {
            onFail(failure);
        } finally {
            session.running = false;
            setBusy(undefined);
        }
    }

    const onLookUpAgain = (): void => {
        if (!operations) {
            return;
        }

        void runAsync("find", () => operations.findPurchaseAsync(purchase.orderReference), (fresh: IAgentReturnPurchaseReceipt) => {
            setPurchase(fresh);
            setChoices((previous: ReturnLineChoices) => initialReturnChoices(fresh, previous));
        }, (failure: unknown) => setError(errorText(failure)));
    };

    /** Reads the purchase again by the sales order's invoice the associate chose, and shows its items. */
    const onChooseInvoice = (invoiceId: string): void => {
        if (!operations || props.disabled) {
            return;
        }

        const active: IReturnCardSession | undefined = activeReturnSessions.get(returnOrderKey(invoiceId));
        if (active && active !== session) {
            setError(`Invoice ${invoiceId} already has a return in progress. Continue it on its card, or ask for a return of ${invoiceId}.`);
            return;
        }

        void runAsync("find", () => operations.findPurchaseAsync(invoiceId), (fresh: IAgentReturnPurchaseReceipt) => {
            setPurchase(fresh);
            setChoices(initialReturnChoices(fresh));
        }, (failure: unknown) => setError(errorText(failure)));
    };

    /** Goes back to the sales order's invoices, before any of the chosen invoice's items are on a return. */
    const onOtherInvoice = (): void => {
        setError(undefined);
        setPurchase(session.origin);
        setChoices(initialReturnChoices(session.origin));
    };

    const onAllReturnable = (): void => setChoices((previous: ReturnLineChoices) => chooseAllReturnable(purchase, previous, inCart));

    const onReasonForAll = (reason: IReturnReasonChoice): void =>
        setChoices((previous: ReturnLineChoices) => applyReasonToAll(purchase, previous, inCart, reason));

    const onCreate = (): void => {
        if (!operations || selection.lines.length === 0 || selection.problems.length > 0 || props.disabled) {
            return;
        }

        const other: IReturnCardSession | undefined = activeReturnSessions.get(returnOrderKey(purchase.orderReference));
        if (other && other !== session) {
            setError("Another card already started a return for this purchase. Continue it on that card, or ask for this purchase "
                + "again to show that return here.");
            return;
        }

        const lines: IAgentReturnLineRequest[] = selection.lines;
        void runAsync("create", () => operations.createReturnCartAsync(purchase.orderReference, lines, cart?.cartId), (created: IAgentReturnCart) => {
            setCart(created);
            setStep("review");
        }, (failure: unknown) => setError(errorText(failure)));
    };

    const onRefund = (finishing: boolean): void => {
        if (!operations || !cart) {
            return;
        }

        const target: IAgentReturnCart = cart;
        void runAsync("refund", () => operations.processReturnRefundAsync(target.cartId, target.refundDue), (outcome: IAgentReturnRefundOutcome) => {
            setRefund(outcome);
            setRefundFinishedEarlierTry(finishing);
            if (outcome.isCompleted) {
                setStep("refunded");
                return;
            }

            setError(`The refund isn't complete: ${money(outcome.refundedAmount)} was refunded and ${money(outcome.remainingRefundDue)} `
                + "is still due. Don't refund here again: finish the rest of the refund for this return in POS.");
            setStep("stopped");
        }, (failure: unknown) => {
            const code: string | undefined = returnErrorCode(failure);
            if (finishing) {
                setError("The return still isn't finished. The customer was already refunded, so don't refund again: ask a manager "
                    + `to finish return cart ${target.cartId} in POS. ${errorText(failure)}`);
                setStep("stopped");
            } else if (code && FINISH_RETURN_CODES.indexOf(code) >= 0) {
                setError(errorText(failure));
                setStep("finishPending");
            } else if (code && NOTHING_REFUNDED_CODES.indexOf(code) >= 0) {
                setError(errorText(failure));
                setStep("review");
            } else {
                setError(errorText(failure));
                setStep("stopped");
            }
        });
    };

    const onSuspend = (): void => {
        if (!operations || !cart) {
            return;
        }

        const target: IAgentReturnCart = cart;
        void runAsync("suspend", () => operations.suspendReturnCartAsync(target.cartId), (result: IAgentSuspendedReturn) => {
            if (!result.isSuspended) {
                setError("Commerce didn't confirm the return was suspended. Check it in POS before trying again.");
                setStep("review");
                return;
            }

            setSuspended(result);
            setStep("suspended");
        }, (failure: unknown) => {
            setError(errorText(failure));
            setStep("review");
        });
    };

    /**
     * Finishes the return in POS: suspends the return cart with the store tool, then has POS recall
     * that same cart into the transaction screen, where POS's own payment operations refund it. Once
     * the cart is suspended the card doesn't refund it any more, so POS is the only one that does.
     */
    const onHandoff = (): void => {
        const open: ((cartId: string) => Promise<void>) | undefined = operations?.openSuspendedReturnInPosAsync?.bind(operations);
        if (!operations || !cart || !open) {
            return;
        }

        const target: IAgentReturnCart = cart;
        type Handoff = { result: IAgentSuspendedReturn; openFailure?: unknown };
        void runAsync("handoff", async (): Promise<Handoff> => {
            const result: IAgentSuspendedReturn = await operations.suspendReturnCartAsync(target.cartId);
            if (!result.isSuspended) {
                return { result: result };
            }

            try {
                await open(result.cartId || target.cartId);
                return { result: result };
            } catch (failure) {
                return { result: result, openFailure: failure || new Error("POS couldn't open the return.") };
            }
        }, (handoff: Handoff) => {
            if (!handoff.result.isSuspended) {
                setError("Commerce didn't confirm the return was suspended, so POS didn't open it. Check it in POS before trying again.");
                setStep("review");
                return;
            }

            setSuspended(handoff.result);
            if (handoff.openFailure) {
                setError(errorText(handoff.openFailure));
                setStep("suspended");
                return;
            }

            setStep("inPos");
        }, (failure: unknown) => {
            setError(errorText(failure));
            setStep("review");
        });
    };

    const onOpenInPos = (): void => {
        const open: ((cartId: string) => Promise<void>) | undefined = operations?.openSuspendedReturnInPosAsync?.bind(operations);
        if (!open || !suspended) {
            return;
        }

        const cartId: string = suspended.cartId || cart?.cartId || "";
        void runAsync("open", () => open(cartId), () => setStep("inPos"), (failure: unknown) => setError(errorText(failure)));
    };

    /** The receipt shown, once the associate asked to see it. */
    const shownReceipt: IAgentReturnReceipt | undefined = receiptShown && receipts
        ? receipts.receipts.filter((candidate: IAgentReturnReceipt) => candidate.key === receiptKey)[0] || receipts.receipts[0]
        : undefined;

    /** Prints a copy when the receipt was printed from the card already, or the return was completed earlier. */
    const printsCopy = (receipt: IAgentReturnReceipt): boolean =>
        !!refund?.alreadyCompleted || printedReceiptKeys.indexOf(receipt.key) >= 0;

    /** Reads the completed return's receipts, once, and shows the first. Reading them prints and emails nothing. */
    const onShowReceipt = (): void => {
        const read: ((transactionId: string) => Promise<IAgentReturnReceipts>) | undefined = operations?.getReturnReceiptsAsync?.bind(operations);
        if (!read || !refund) {
            return;
        }

        setReceiptNotice(undefined);
        if (receipts) {
            setReceiptShown(true);
            return;
        }

        const transactionId: string = refund.returnTransactionId || refund.cartId;
        void runAsync("receipt", () => read(transactionId), (result: IAgentReturnReceipts) => {
            if (!result || result.receipts.length === 0) {
                setError("Commerce has no receipt for this return yet. Find it in POS with Show journal.");
                return;
            }

            setReceipts(result);
            setReceiptKey(result.receipts[0].key);
            setReceiptShown(true);
        }, (failure: unknown) => setError(errorText(failure)));
    };

    const onPrintReceipt = (receipt: IAgentReturnReceipt): void => {
        const print: ((transactionId: string, key: string, isCopy: boolean) => Promise<void>) | undefined =
            operations?.printReturnReceiptAsync?.bind(operations);
        if (!print || !receipts || props.disabled || !receipt.canPrint) {
            return;
        }

        const isCopy: boolean = printsCopy(receipt);
        const transactionId: string = receipts.transactionId;
        setReceiptNotice(undefined);
        void runAsync("print", () => print(transactionId, receipt.key, isCopy), () => {
            setPrintedReceiptKeys((previous: ReadonlyArray<string>) => previous.indexOf(receipt.key) >= 0 ? previous : previous.concat([receipt.key]));
            setReceiptNotice(`Sent to the printer: ${receipt.title}${isCopy ? " (copy)" : ""}.`);
        }, (failure: unknown) => setError(errorText(failure)));
    };

    const onHideReceipt = (): void => {
        setReceiptShown(false);
        setReceiptNotice(undefined);
    };

    const titles: { [key in ReturnCardStep]: string } = {
        select: cart ? "Add items to the return" : "Return items",
        review: "Review the return",
        confirmRefund: "Confirm the refund",
        confirmSuspend: "Suspend the return",
        confirmHandoff: "Finish in POS",
        finishPending: "Finish the return",
        refunded: "Return complete",
        suspended: "Return suspended",
        inPos: "Finishing in POS",
        stopped: "Return needs attention"
    };
    const pill: { text: string; className?: string } =
        step === "refunded" ? { text: "Refunded", className: styles.pillSuccess }
            : step === "suspended" ? { text: "Suspended" }
                : step === "inPos" ? { text: "In POS", className: styles.pillBrand }
                    : step === "stopped" ? { text: "Check payment", className: styles.pillDanger }
                        : step === "finishPending" ? { text: "Not finished", className: styles.pillWarning }
                            : step === "select" ? { text: choosingInvoice ? "Choose invoice" : cart ? "Adding items" : "Choose items", className: styles.pillBrand }
                                : { text: "Not refunded", className: styles.pillWarning };

    const cartRows = (target: IAgentReturnCart): JSX.Element => (
        <>
            <ul className={styles.list}>
                {target.lines.map((line: IAgentReturnCartLine) => (
                    <li key={line.lineId} className={styles.listItem}>
                        <div className={styles.itemMain}>
                            <span className={styles.itemTitle}>{line.name}</span>
                            <span className={styles.itemMeta}>
                                {`${line.quantity} \u00d7 ${money(line.unitPrice)}`}
                                {line.reasonCodeId ? ` \u00b7 ${reasonName(line.reasonCodeId)}` : ""}
                            </span>
                        </div>
                        <span className={styles.itemAmount}>{money(line.netAmountWithTax)}</span>
                    </li>
                ))}
            </ul>
            <div className={styles.rows}>
                <span className={styles.label}>Subtotal</span>
                <span className={styles.value}>{money(target.subtotalAmount)}</span>
                <span className={styles.label}>Tax</span>
                <span className={styles.value}>{money(target.taxAmount)}</span>
                <span className={styles.label}>Refund due</span>
                <span className={mergeClasses(styles.value, styles.total)}>{money(target.refundDue)}</span>
                <span className={styles.label}>Refund to</span>
                <span className={styles.value}>{cardsText(target.refundToCards)}</span>
            </div>
        </>
    );

    let body: JSX.Element;
    if (choosingInvoice) {
        body = (
            <>
                <Note>
                    {purchase.salesId
                        ? `Receipt ${purchase.orderReference} is on sales order ${purchase.salesId}, which has ${invoiceChoices.length} invoices. `
                            + "Choose the one the items are on."
                        : `Sales order ${purchase.orderReference} has ${invoiceChoices.length} invoices. Choose the one the items are on.`}
                </Note>
                {(purchase.proposalNotes || []).map((note: string, index: number) => <Note key={`${index}-${note}`}>{note}</Note>)}
                <ul className={styles.list} aria-label="Sales order invoices">
                    {invoiceChoices.map((invoice: IAgentReturnInvoiceChoice) => (
                        <li key={invoice.invoiceId} className={mergeClasses(styles.listItem, styles.invoiceItem)}>
                            <div className={styles.itemMain}>
                                <span className={styles.itemTitle}>{invoice.invoiceId}</span>
                                {invoice.invoiceDate && (
                                    <span className={styles.itemMeta}>{`Invoiced ${formatInvoiceDate(invoice.invoiceDate)}`}</span>
                                )}
                            </div>
                            {invoice.amount !== undefined && (
                                <span className={styles.itemAmount}>
                                    {formatMoney(invoice.amount, invoice.currencyCode, props.formatCurrency, invoice.currencyCode)}
                                </span>
                            )}
                            {!readOnly && (
                                <Button
                                    className={styles.smallButton}
                                    aria-label={`Choose invoice ${invoice.invoiceId}`}
                                    disabled={!!busy || !!props.disabled}
                                    onClick={() => onChooseInvoice(invoice.invoiceId)}
                                >
                                    Choose
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
                {busy === "find" && <Spinner size="tiny" label={"Reading the invoice\u2026"} />}
                {error && <Note tone="warning">{error}</Note>}
                {readOnly && <Note>This card is read-only here. Make the return in POS.</Note>}
                <PromptChips prompts={props.prompts} onPrompt={props.onPrompt} disabled={!!busy || props.disabled} />
            </>
        );
    } else if (step === "select") {
        const returnableCount: number = purchase.lines.filter(isReturnable).length;
        const controlsDisabled: boolean = readOnly || !!busy || !!props.disabled;
        const problem: string | undefined = selection.problems[0]
            || (selection.lines.length === 0 && addable > 0 ? "Set a quantity for at least one item." : undefined);
        body = (
            <>
                {(purchase.proposalNotes || []).map((note: string, index: number) => <Note key={`${index}-${note}`}>{note}</Note>)}
                {purchase.lines.length === 0
                    ? (
                        <Note tone="warning">
                            {purchase.voidedLineCount
                                ? "Every line on this purchase was voided on the original sale, so there's nothing to return."
                                : "Commerce found no lines on this purchase."}
                        </Note>
                    )
                    : (
                        <>
                            {!readOnly && addable > 0 && (
                                <span className={styles.hint}>
                                    {hasReasons
                                        ? "Set how many of each item to return, and why. 0 skips an item."
                                        : "Set how many of each item to return. 0 skips an item."}
                                </span>
                            )}
                            {!readOnly && addable > 1 && (
                                <div className={styles.toolbar}>
                                    <Button className={styles.smallButton} appearance="subtle" disabled={controlsDisabled} onClick={onAllReturnable}>
                                        All returnable
                                    </Button>
                                    {hasReasons && (
                                        <label className={styles.toolbarLabel}>
                                            Reason for all
                                            <ReasonSelect
                                                className={styles.toolbarSelect}
                                                reasonCodes={purchase.reasonCodes}
                                                choice={commonReturnReason(purchase, choices, inCart)}
                                                emptyOption={"Choose\u2026"}
                                                disabled={controlsDisabled}
                                                onChange={onReasonForAll}
                                            />
                                        </label>
                                    )}
                                </div>
                            )}
                            <div>
                                {addable > 0 && (
                                    <div className={mergeClasses(styles.pickGrid, styles.pickHeading, hasReasons ? undefined : styles.pickGridNoReason)} aria-hidden="true">
                                        <span>Item / returnable</span>
                                        <span>Qty</span>
                                        {hasReasons && <span>Reason</span>}
                                    </div>
                                )}
                                <ul className={styles.list} aria-label="Purchase lines">
                                    {purchase.lines.map((line: IAgentReturnableLine) => (
                                        <ReturnLineRow
                                            key={line.lineNumber}
                                            line={line}
                                            choice={choices[String(line.lineNumber)] || EMPTY_CHOICE}
                                            reasonCodes={purchase.reasonCodes}
                                            inCart={inCart.indexOf(line.lineNumber) >= 0}
                                            disabled={controlsDisabled}
                                            formatCurrency={props.formatCurrency}
                                            onChange={(change: Partial<IReturnLineChoice>) => changeChoice(line.lineNumber, change)}
                                        />
                                    ))}
                                </ul>
                            </div>
                        </>
                    )}
                {purchase.lines.length > 0 && returnableCount === 0 && (
                    <Note tone="warning">Nothing on this purchase can be returned here.</Note>
                )}
                {error && <Note tone="warning">{error}</Note>}
                {readOnly ? (
                    <Note>This card is read-only here. Make the return in POS.</Note>
                ) : (
                    <>
                        {problem && <span className={styles.hint} role="note">{problem}</span>}
                        <div className={styles.footerButtons}>
                            <Button
                                className={styles.primaryButton}
                                appearance="primary"
                                icon={busy === "create" ? <Spinner size="tiny" /> : undefined}
                                disabled={!!busy || !!props.disabled || selection.lines.length === 0 || selection.problems.length > 0}
                                onClick={onCreate}
                            >
                                {busy === "create" ? "Creating\u2026" : cart ? "Add to return" : "Create return"}
                            </Button>
                            {cart ? (
                                <Button className={styles.primaryButton} disabled={!!busy} onClick={() => { setError(undefined); setStep("review"); }}>
                                    Back to return
                                </Button>
                            ) : (
                                <Button
                                    className={styles.smallButton}
                                    appearance="subtle"
                                    icon={busy === "find" ? <Spinner size="tiny" /> : <ArrowSyncRegular />}
                                    disabled={!!busy || !!props.disabled}
                                    onClick={onLookUpAgain}
                                >
                                    Look up again
                                </Button>
                            )}
                            {canChooseOtherInvoice && (
                                <Button className={styles.smallButton} appearance="subtle" disabled={!!busy || !!props.disabled} onClick={onOtherInvoice}>
                                    Other invoice
                                </Button>
                            )}
                        </div>
                        {!cart && <span className={styles.hint}>Creating the return doesn't refund anything yet.</span>}
                    </>
                )}
                {!cart && <PromptChips prompts={props.prompts} onPrompt={props.onPrompt} disabled={!!busy || props.disabled} />}
            </>
        );
    } else if ((step === "review" || step === "confirmRefund" || step === "confirmSuspend" || step === "confirmHandoff") && cart) {
        const refundable: boolean = cart.refundDue > 0;
        body = (
            <>
                {cartRows(cart)}
                {cart.refundToCards.length === 0 && (
                    <Note tone="warning">
                        {canOpenInPos
                            ? "Commerce named no original card for this refund. Finish the return in POS."
                            : "Commerce named no original card for this refund. Suspend the return and finish it in POS."}
                    </Note>
                )}
                {!refundable && <Note tone="warning">There is nothing to refund on this return. Suspend it and review it in POS.</Note>}
                {error && <Note tone="warning">{error}</Note>}
                {step === "confirmRefund" ? (
                    <>
                        <Note tone="warning">
                            {`Refund ${money(cart.refundDue)} to ${cardsText(cart.refundToCards)}? Confirm the amount and card with the customer first. A refund can't be undone.`}
                        </Note>
                        <div className={styles.footerButtons}>
                            <Button
                                className={styles.primaryButton}
                                appearance="primary"
                                icon={busy === "refund" ? <Spinner size="tiny" /> : undefined}
                                disabled={!!busy}
                                onClick={() => onRefund(false)}
                            >
                                {busy === "refund" ? "Refunding\u2026" : `Yes, refund ${money(cart.refundDue)}`}
                            </Button>
                            <Button className={styles.primaryButton} disabled={!!busy} onClick={() => setStep("review")}>Back</Button>
                        </div>
                    </>
                ) : step === "confirmSuspend" ? (
                    <>
                        <Note tone="warning">Suspend this return? Nothing is refunded. Recall it in POS to finish it.</Note>
                        <div className={styles.footerButtons}>
                            <Button
                                className={styles.primaryButton}
                                appearance="primary"
                                icon={busy === "suspend" ? <Spinner size="tiny" /> : undefined}
                                disabled={!!busy}
                                onClick={onSuspend}
                            >
                                {busy === "suspend" ? "Suspending\u2026" : "Yes, suspend it"}
                            </Button>
                            <Button className={styles.primaryButton} disabled={!!busy} onClick={() => setStep("review")}>Back</Button>
                        </div>
                    </>
                ) : step === "confirmHandoff" ? (
                    <>
                        <Note tone="warning">
                            {"Finish this return in POS? Chat suspends the return and POS opens it on the transaction screen, which must be "
                                + "empty. Take the refund there with Pay card or Pay cash. Nothing is refunded here, and chat can't refund "
                                + "this return afterwards."}
                        </Note>
                        <div className={styles.footerButtons}>
                            <Button
                                className={styles.primaryButton}
                                appearance="primary"
                                icon={busy === "handoff" ? <Spinner size="tiny" /> : undefined}
                                disabled={!!busy}
                                onClick={onHandoff}
                            >
                                {busy === "handoff" ? "Opening in POS\u2026" : "Yes, open in POS"}
                            </Button>
                            <Button className={styles.primaryButton} disabled={!!busy} onClick={() => setStep("review")}>Back</Button>
                        </div>
                    </>
                ) : (
                    <>
                        <Note>Nothing has been refunded. Confirm the refund amount and card with the customer before you refund.</Note>
                        <div className={styles.footerButtons}>
                            {refundable && cart.refundToCards.length > 0 && (
                                <Button
                                    className={styles.primaryButton}
                                    appearance="primary"
                                    disabled={!!busy || !!props.disabled}
                                    onClick={() => { setError(undefined); setStep("confirmRefund"); }}
                                >
                                    {`Refund ${money(cart.refundDue)}`}
                                </Button>
                            )}
                            {canOpenInPos && (
                                <Button
                                    className={styles.primaryButton}
                                    disabled={!!busy || !!props.disabled}
                                    onClick={() => { setError(undefined); setStep("confirmHandoff"); }}
                                >
                                    Finish in POS
                                </Button>
                            )}
                            <Button
                                className={styles.primaryButton}
                                disabled={!!busy || !!props.disabled}
                                onClick={() => { setError(undefined); setStep("confirmSuspend"); }}
                            >
                                Suspend
                            </Button>
                            {addable > 0 && (
                                <Button
                                    className={styles.smallButton}
                                    appearance="subtle"
                                    disabled={!!busy || !!props.disabled}
                                    onClick={() => { setError(undefined); setStep("select"); }}
                                >
                                    Add items
                                </Button>
                            )}
                        </div>
                        {canOpenInPos && refundable && cart.refundToCards.length > 0 && (
                            <span className={styles.hint}>
                                {`A refund here goes back to ${cardsText(cart.refundToCards)}. To refund another way, such as cash, finish in POS.`}
                            </span>
                        )}
                    </>
                )}
            </>
        );
    } else if (step === "finishPending" && cart) {
        body = (
            <>
                <Note tone="warning">{error || "The refund went through, but the return wasn't finished."}</Note>
                <div className={styles.rows}>
                    <span className={styles.label}>Return cart</span>
                    <span className={styles.value}>{cart.cartId}</span>
                </div>
                <div className={styles.footerButtons}>
                    <Button
                        className={styles.primaryButton}
                        appearance="primary"
                        icon={busy === "refund" ? <Spinner size="tiny" /> : undefined}
                        disabled={!!busy}
                        onClick={() => onRefund(true)}
                    >
                        {busy === "refund" ? "Finishing\u2026" : "Finish return"}
                    </Button>
                </div>
            </>
        );
    } else if (step === "refunded" && refund) {
        body = (
            <>
                <Note tone="success">
                    {refundFinishedEarlierTry
                        ? "The return is complete. The customer was refunded on the earlier try, so nothing was refunded again."
                        : `Refunded ${money(refund.refundedAmount)}. The return is complete.`}
                </Note>
                <div className={styles.rows}>
                    {refund.receiptId && (
                        <>
                            <span className={styles.label}>Receipt</span>
                            <span className={styles.value}>{refund.receiptId}</span>
                        </>
                    )}
                    {refund.refunds.map((item: IAgentReturnRefund, index: number) => (
                        <React.Fragment key={`${index}-${item.maskedCardNumber || ""}`}>
                            <span className={styles.label}>{index === 0 ? "Refunded to" : ""}</span>
                            <span className={styles.value}>{`${refundCardText(item)}: ${money(item.amount)}`}</span>
                        </React.Fragment>
                    ))}
                </div>
                {refund.receiptId && <span className={styles.hint}>{`Find it in POS with Show journal: receipt ${refund.receiptId}.`}</span>}
                {error && <Note tone="warning">{error}</Note>}
                {canShowReceipt && !shownReceipt && (
                    <div className={styles.footerButtons}>
                        <Button
                            className={styles.primaryButton}
                            appearance="primary"
                            icon={busy === "receipt" ? <Spinner size="tiny" /> : undefined}
                            disabled={!!busy}
                            onClick={onShowReceipt}
                        >
                            {busy === "receipt" ? "Loading receipt\u2026" : "Show receipt"}
                        </Button>
                    </div>
                )}
                {shownReceipt && receipts && (
                    <>
                        {receipts.receipts.length > 1 && (
                            <div className={styles.footerButtons} role="group" aria-label="Receipts">
                                {receipts.receipts.map((receipt: IAgentReturnReceipt) => (
                                    <Button
                                        key={receipt.key}
                                        className={styles.smallButton}
                                        size="small"
                                        appearance={receipt.key === shownReceipt.key ? "primary" : "secondary"}
                                        aria-pressed={receipt.key === shownReceipt.key}
                                        disabled={!!busy}
                                        onClick={() => {
                                            setReceiptKey(receipt.key);
                                            setReceiptNotice(undefined);
                                        }}
                                    >
                                        {receipt.title}
                                    </Button>
                                ))}
                            </div>
                        )}
                        <div className={styles.receiptPreview} role="region" aria-label={`Receipt preview: ${shownReceipt.title}`} tabIndex={0}>
                            {shownReceipt.lines.map((line: ReadonlyArray<IAgentReceiptTextRun>, index: number) => (
                                <div key={index} className={styles.receiptLine}>
                                    {line.map((run: IAgentReceiptTextRun, runIndex: number) => run.bold
                                        ? <strong key={runIndex}>{run.text}</strong>
                                        : <React.Fragment key={runIndex}>{run.text}</React.Fragment>)}
                                </div>
                            ))}
                        </div>
                        {receiptNotice && <span className={styles.hint} role="status">{receiptNotice}</span>}
                        <div className={styles.footerButtons}>
                            {canPrintReceipts && (
                                // Without a printer the button stays, grayed out but focusable, so the hint below is read with it.
                                <Button
                                    className={styles.primaryButton}
                                    appearance="primary"
                                    icon={busy === "print" ? <Spinner size="tiny" /> : undefined}
                                    disabled={!!busy || !!props.disabled}
                                    disabledFocusable={!shownReceipt.canPrint}
                                    aria-describedby={shownReceipt.canPrint ? undefined : noPrinterHintId}
                                    onClick={() => onPrintReceipt(shownReceipt)}
                                >
                                    {busy === "print" ? "Printing\u2026" : printsCopy(shownReceipt) ? "Print copy" : "Print receipt"}
                                </Button>
                            )}
                            <Button disabled={!!busy} onClick={onHideReceipt}>Hide receipt</Button>
                        </div>
                        {canPrintReceipts && !shownReceipt.canPrint && (
                            <span id={noPrinterHintId} className={styles.hint}>This register has no printer set up for this receipt.</span>
                        )}
                    </>
                )}
            </>
        );
    } else if (step === "suspended" && suspended) {
        body = (
            <>
                <Note tone="success">
                    {suspended.suspendedReceiptId
                        ? `Return suspended. Nothing was refunded. Recall receipt ${suspended.suspendedReceiptId} in POS to finish it.`
                        : "Return suspended. Nothing was refunded. Recall it in POS to finish it."}
                </Note>
                <div className={styles.rows}>
                    <span className={styles.label}>Refund due</span>
                    <span className={styles.value}>{money(suspended.refundDue)}</span>
                    <span className={styles.label}>Lines</span>
                    <span className={styles.value}>{suspended.lineCount}</span>
                </div>
                {error && <Note tone="warning">{error}</Note>}
                {canOpenInPos && (
                    <>
                        <div className={styles.footerButtons}>
                            <Button
                                className={styles.primaryButton}
                                appearance="primary"
                                icon={busy === "open" ? <Spinner size="tiny" /> : undefined}
                                disabled={!!busy || !!props.disabled}
                                onClick={onOpenInPos}
                            >
                                {busy === "open" ? "Opening\u2026" : "Open in POS"}
                            </Button>
                        </div>
                        <span className={styles.hint}>POS opens the return on the transaction screen, which must be empty.</span>
                    </>
                )}
            </>
        );
    } else if (step === "inPos" && suspended) {
        body = (
            <>
                <Note tone="success">
                    The return is open on the POS transaction screen. Take the refund there with Pay card or Pay cash. Chat won't refund this return.
                </Note>
                <div className={styles.rows}>
                    <span className={styles.label}>Refund due</span>
                    <span className={styles.value}>{money(suspended.refundDue)}</span>
                    <span className={styles.label}>Lines</span>
                    <span className={styles.value}>{suspended.lineCount}</span>
                    {suspended.suspendedReceiptId && (
                        <>
                            <span className={styles.label}>Receipt</span>
                            <span className={styles.value}>{suspended.suspendedReceiptId}</span>
                        </>
                    )}
                </div>
            </>
        );
    } else {
        body = (
            <>
                <Note tone="warning">{error || "This return can't continue here. Check it in POS."}</Note>
                {cart && (
                    <div className={styles.rows}>
                        <span className={styles.label}>Return cart</span>
                        <span className={styles.value}>{cart.cartId}</span>
                    </div>
                )}
            </>
        );
    }

    return (
        <div className={styles.card} data-message-card="">
            <div className={styles.header}>
                <span className={styles.headerTitle}>
                    {titles[step]}
                    <span className={styles.subtitle}>
                        {choosingInvoice ? `Sales order ${purchase.salesId || purchase.orderReference}` : `Purchase ${purchase.orderReference}`}
                    </span>
                </span>
                <span className={mergeClasses(styles.pill, pill.className)}>{pill.text}</span>
            </div>
            <ReturnProgress step={step} hasReasons={hasReasons} />
            {session.origin !== props.receipt && (
                <Note tone="info">This purchase already had a return in progress, so this card continues it.</Note>
            )}
            {body}
        </div>
    );
}
