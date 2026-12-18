/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Builds the side panel's shift and cash cards from the Commerce store MCP tools.
 *
 * The agent decides which card to show (a shift list, an X or Z report, the cash lines to reconcile,
 * the safes, a cash movement form or closing steps); POS reads every figure on the card from the store
 * tools itself, so the operator sees Commerce's numbers rather than ones the model wrote. Report reads
 * are logged as printing, but never close shifts or move cash. Submitted financial changes run through
 * the operations made by createShiftOperations.
 *
 * Tools used: get_store_shifts, get_shift_report, manage_cash_reconciliation, get_safe_snapshot,
 * get_cash_management_options, record_cash_movement and close_shift.
 */

import { IExtensionContext } from "PosApi/Framework/ExtensionContext";
import { ClientEntities, ProxyEntities } from "PosApi/Entities";
import { GetLoggedOnEmployeeClientRequest, GetLoggedOnEmployeeClientResponse } from "PosApi/Consume/Employees";
import { LogOffOperationRequest, LogOffOperationResponse } from "PosApi/Consume/Authentication";
import { StringExtensions } from "PosApi/TypeExtensions";
import {
    AgentCashCounterpartyKind,
    AgentCashMovementType,
    AgentClosePhase,
    AgentClosingStepAction,
    AgentClosingStepStatus,
    AgentReconciliationStatus,
    IAgentActionDetails,
    IAgentCashLine,
    IAgentCashMovementAmount,
    IAgentCashMovementFormReceipt,
    IAgentCashMovementOutcome,
    IAgentCashMovementRequest,
    IAgentCashMovementSubmission,
    IAgentCashReconciliationGroup,
    IAgentCashReconciliationOutcome,
    IAgentCashReconciliationReceipt,
    IAgentCashTenderOption,
    IAgentCloseShiftOutcome,
    IAgentCloseShiftReceipt,
    IAgentClosingFact,
    IAgentClosingStep,
    IAgentClosingStepsReceipt,
    IAgentReportSection,
    IAgentSafeBalance,
    IAgentSafeSnapshotReceipt,
    IAgentShiftAlertRules,
    IAgentShiftCloseRequest,
    IAgentShiftCloseWorkflow,
    IAgentShiftFilters,
    IAgentShiftKey,
    IAgentShiftListScope,
    IAgentShiftMetrics,
    IAgentShiftOperations,
    IAgentShiftReportReceipt,
    IAgentShiftReportTotals,
    IAgentShiftSnapshotReceipt,
    IAgentShiftSummary,
    IAgentShiftTenderTotal,
    IAgentStartingAmountBatch,
    IAgentStartingAmountResult,
    matchesShiftCardFilters,
    notifyShiftDataChanged,
    readShiftFilters
} from "ContosoSideChat";
import { IStoreRegister, callStoreToolAsync, getCurrentRegisterAsync } from "./StoreMcpClient";
import { capturePosSession } from "./PosSession";
import { GetOperationPermissionByIdRequest, GetOperationPermissionByIdResponse } from "./OobRetailServerRequests";

/** Locally observed operation access; undefined means it could not be verified. */
interface IShiftAccess {
    staffId?: string;
    isManager: boolean;
    manageShared: boolean;
    closeOthers: boolean;
    close?: boolean;
    blindClose?: boolean;
    printX?: boolean;
    printZ?: boolean;
}

/** Reads current employee access without manager elevation or executing a protected operation. */
async function readShiftAccessAsync(context: IExtensionContext, correlationId?: string): Promise<IShiftAccess> {
    const id: string = correlationId || context.logger.getNewCorrelationId();
    const unknown: IShiftAccess = { isManager: false, manageShared: false, closeOthers: false };
    let employee: ProxyEntities.Employee;
    try {
        const response: ClientEntities.ICancelableDataResult<GetLoggedOnEmployeeClientResponse> =
            await context.runtime.executeAsync(new GetLoggedOnEmployeeClientRequest<GetLoggedOnEmployeeClientResponse>(id));
        if (response.canceled || !response.data?.result?.StaffId || !Array.isArray(response.data.result.Permissions?.Roles)) {
            throw new Error("Signed-in employee permissions are unavailable.");
        }
        employee = response.data.result;
    } catch (error: unknown) {
        context.logger.logWarning(`ShiftCashHelper: employee permissions could not be read. ${String(error)}`, id);
        return unknown;
    }

    const roles: string[] = employee.Permissions.Roles;
    const isManager: boolean = roles.indexOf("MANAGERPRIVILEGES") >= 0;
    const allowed = async (operationId: number): Promise<boolean | undefined> => {
        if (isManager) {
            return true;
        }
        try {
            const response: ClientEntities.ICancelableDataResult<GetOperationPermissionByIdResponse> =
                await context.runtime.executeAsync(new GetOperationPermissionByIdRequest<GetOperationPermissionByIdResponse>(id, operationId));
            const rule: ProxyEntities.OperationPermission | undefined = response.canceled ? undefined : response.data?.result;
            if (!rule || rule.OperationId !== operationId || typeof rule.CheckUserAccess !== "boolean"
                || (rule.CheckUserAccess && !Array.isArray(rule.Permissions))) {
                throw new Error("The operation access rule is unavailable.");
            }
            return !rule.CheckUserAccess || rule.Permissions.length === 0
                || rule.Permissions.some((permission: string) => roles.indexOf(permission.toUpperCase()) >= 0);
        } catch (error: unknown) {
            context.logger.logWarning(`ShiftCashHelper: permission for operation ${operationId} could not be read. ${String(error)}`, id);
            return undefined;
        }
    };
    const access: Array<boolean | undefined> = await Promise.all([
        allowed(ProxyEntities.RetailOperation.CloseShift),
        allowed(ProxyEntities.RetailOperation.BlindCloseShift),
        allowed(ProxyEntities.RetailOperation.PrintX),
        allowed(ProxyEntities.RetailOperation.PrintZ)
    ]);
    return {
        staffId: employee.StaffId,
        isManager: isManager,
        manageShared: isManager || employee.Permissions.AllowManageSharedShift === true,
        closeOthers: isManager || roles.indexOf("ALLOWCLOSESHIFT") >= 0,
        close: access[0], blindClose: access[1], printX: access[2], printZ: access[3]
    };
}

/** Shift status names by the numeric value get_shift_report returns. */
export const SHIFT_STATUS_NAMES: ReadonlyArray<string> = ["None", "Open", "Closed", "BlindClosed", "Suspended", "Invalid"];

/** The most shifts manage_cash_reconciliation takes in one call. */
export const MAX_RECONCILIATION_SHIFTS: number = 50;

/** The longest reconciliation reason manage_cash_reconciliation accepts. */
export const MAX_RECONCILIATION_DESCRIPTION_LENGTH: number = 150;

/** The most follow-up prompts a card shows. */
export const MAX_PROMPT_SUGGESTIONS: number = 4;

/** The longest follow-up prompt a card shows. */
const MAX_PROMPT_LENGTH: number = 80;

/** The most closing steps a card shows. */
export const MAX_CLOSING_STEPS: number = 12;

/** Bounds concurrent report reads without limiting the snapshot's coverage. */
const SNAPSHOT_REPORT_BATCH_SIZE: number = 8;

/** The snapshot's closed history is bounded by opening time, not closing time. */
const SNAPSHOT_CLOSED_SHIFT_LOOKBACK_DAYS: number = 2;

/** The most sections, and rows per section, kept from a printed report. */
const MAX_REPORT_SECTIONS: number = 12;
const MAX_REPORT_SECTION_ROWS: number = 40;

/** The longest safe selector get_safe_snapshot accepts. */
const MAX_SAFE_SELECTOR_LENGTH: number = 60;

/** The longest bank bag number record_cash_movement accepts. */
const MAX_BAG_NUMBER_LENGTH: number = 30;

/** Prevents a submitted review from being replayed by another render or concurrent click. */
const submittedStartingAmountBatches: string[] = [];

/**
 * How many days back, by opening time, POS looks for the store's last closed shift. get_store_shifts
 * returns closed shifts by when they opened, and its default is shifts opened today, which misses a
 * shift opened yesterday and closed this morning. The tool accepts up to 31 days.
 */
const LAST_CLOSED_SHIFT_LOOKBACK_DAYS: number = 7;

/** The cash movements a form can record. */
const CASH_MOVEMENT_TYPES: ReadonlyArray<AgentCashMovementType> =
    ["startingAmount", "floatEntry", "tenderRemoval", "safeDrop", "bankDrop", "tenderDeclaration"];

/** What the operator reads for each cash movement. */
const CASH_MOVEMENT_NAMES: { [movementType: string]: string } = {
    startingAmount: "starting amount",
    floatEntry: "float entry",
    tenderRemoval: "tender removal",
    safeDrop: "safe drop",
    bankDrop: "bank drop",
    tenderDeclaration: "tender declaration"
};

/** The closing steps shown when the agent did not read any from the store's guidelines. */
const DEFAULT_CLOSING_STEPS: ReadonlyArray<IAgentClosingStep> = [
    {
        title: "Finish or suspend open transactions",
        detail: "Complete, suspend or void anything still on the register.",
        status: "todo",
        action: "confirm",
        actionLabel: "Sales finished, nothing pending"
    },
    {
        title: "Review today's voids",
        detail: "Check that every voided transaction has a reason.",
        status: "todo",
        prompt: "Show the X report for {shift}",
        repeatActionLabel: "Review again"
    },
    {
        title: "Drop excess cash to the safe",
        detail: "Keep only the float in the drawer.",
        status: "todo",
        prompt: "Record a safe drop for {shift}",
        repeatActionLabel: "Record again"
    },
    { title: "Declare tender", detail: "Count the drawer and declare each tender that needs counting.", status: "todo", prompt: "Declare tender for {shift}", action: "declareTender" },
    { title: "Reconcile cash lines", detail: "Reconcile the shift's cash movements before closing.", status: "todo", prompt: "Show cash lines to reconcile", action: "reconcile" },
    { title: "Close the shift", detail: "Close the shift and print the Z report.", status: "todo", action: "close" }
];

/** The reminder and alert rules used until the agent reads the store's own guidelines. */
export const DEFAULT_SHIFT_ALERT_RULES: Readonly<IAgentShiftAlertRules> = {
    closeReminderTime: "21:00",
    closeReminderMessage: "It's time to close your shift. Open the closing checklist to finish up.",
    voidCountThreshold: 5,
    voidMessage: "Voids on this shift are unusually high. Review the voided transactions with a manager.",
    source: "Sample defaults"
};

/** What a card helper returns: a summary for the agent and the card's data. */
export interface IShiftCardResult<TReceipt> {
    summary: string;
    receipt: TReceipt;
    /** Follow-up requests that fit the data read, used when the agent sent none. */
    prompts: string[];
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
 * Names a shift status, which the tools return as a name or as its numeric value.
 * @param value The status.
 * @returns The status name.
 */
export function shiftStatusName(value: unknown): string {
    const numeric: number | undefined = typeof value === "number" ? value : undefined;
    if (numeric !== undefined) {
        return SHIFT_STATUS_NAMES[numeric] || String(numeric);
    }

    const text: string | undefined = readText(value);
    if (text === undefined) {
        return "None";
    }

    const asNumber: number = Number(text);
    if (isFinite(asNumber) && SHIFT_STATUS_NAMES[asNumber]) {
        return SHIFT_STATUS_NAMES[asNumber];
    }

    const known: string[] = SHIFT_STATUS_NAMES.filter((name: string) => isSameText(name, text));
    return known.length > 0 ? known[0] : text;
}

/**
 * Compares two pieces of text without regard to case or surrounding spaces.
 * @param left The first text.
 * @param right The second text.
 * @returns True when they match.
 */
function isSameText(left: string | undefined, right: string | undefined): boolean {
    return (left || StringExtensions.EMPTY).trim().toLowerCase() === (right || StringExtensions.EMPTY).trim().toLowerCase();
}

/**
 * Identifies a shift for the operator, for example "HOUSTON-19/12".
 * @param terminalId The shift's original terminal.
 * @param shiftId The shift's number.
 * @returns The label.
 */
export function formatShiftKey(terminalId: string | undefined, shiftId: number | string | undefined): string {
    return `${terminalId || "?"}/${shiftId === undefined ? "?" : shiftId}`;
}

/**
 * Removes the OPOS printer control codes, such as ESC|bC (bold) or ESC|1C (normal), from report text.
 * Commerce sometimes sends the escape character as an HTML entity.
 * @param text The report text.
 * @returns The plain text.
 */
export function stripPrinterCodes(text: string): string {
    return (text || StringExtensions.EMPTY)
        .replace(/&#x1B;|&#27;/gi, "\x1B")
        .replace(/\x1B\|\d*[a-z]*[A-Z]/g, StringExtensions.EMPTY)
        .replace(/\x1B/g, StringExtensions.EMPTY)
        .replace(/\r\n?/g, "\n");
}

/**
 * Counts the voided sales printed on an X report. The structured totals of an open shift stay at zero
 * until it closes, so the printed report is the only live figure. The label is the store's report
 * layout text, so a store with a translated or customized layout must change the pattern.
 * @param reportText The report text without printer codes.
 * @returns The count, or undefined when the report has no "Voided sales" line.
 */
export function parseVoidCount(reportText: string | undefined): number | undefined {
    const match: RegExpExecArray | null = /^\s*Voided sales\s*:?\s*(\d+(?:[.,]\d{3})*)\s*$/im.exec(reportText || StringExtensions.EMPTY);
    if (!match) {
        return undefined;
    }

    const count: number = parseInt(match[1].replace(/[.,]/g, StringExtensions.EMPTY), 10);
    return isFinite(count) ? count : undefined;
}

/**
 * Splits a printed X or Z report into its headed sections, such as "Total amounts" and "Statistics",
 * so the card can show it as a table. A heading is a line followed by a line of dashes; the first
 * section, under the report title, holds the shift's details. Header lines that print two fields side
 * by side, such as "Store Id...: HOUSTON  Date...: 11/12/2026", become two rows. The labels are the
 * store's report layout text, so a translated or customized layout gives different labels.
 * @param reportText The report text without printer codes.
 * @returns The sections; empty when the report has none.
 */
export function parseReportSections(reportText: string | undefined): IAgentReportSection[] {
    const lines: string[] = (reportText || StringExtensions.EMPTY).split("\n");
    const sections: Array<{ title: string; rows: Array<{ label: string; value: string }> }> = [];
    let current: { title: string; rows: Array<{ label: string; value: string }> } | undefined;
    const isRule: (text: string) => boolean = (text: string): boolean => /^[-=_*]{5,}$/.test(text);

    for (let index: number = 0; index < lines.length; index++) {
        const line: string = lines[index].trim();
        if (line.length === 0 || isRule(line)) {
            continue;
        }

        const next: string = index + 1 < lines.length ? lines[index + 1].trim() : StringExtensions.EMPTY;
        if (isRule(next) && line.indexOf(":") < 0) {
            if (sections.length >= MAX_REPORT_SECTIONS) {
                break;
            }

            current = { title: sections.length === 0 ? "Shift details" : line, rows: [] };
            sections.push(current);
            continue;
        }

        if (!current) {
            current = { title: "Shift details", rows: [] };
            sections.push(current);
        }

        const section: { title: string; rows: Array<{ label: string; value: string }> } = current;
        line.split(/\s{2,}(?=[A-Za-z](?:[\w.'()/]| (?! ))*:)/).forEach((pair: string) => {
            if (section.rows.length >= MAX_REPORT_SECTION_ROWS) {
                return;
            }

            const colon: number = pair.indexOf(":");
            const label: string = (colon >= 0 ? pair.substring(0, colon) : pair).replace(/\.+\s*$/, StringExtensions.EMPTY).trim();
            const value: string = colon >= 0 ? pair.substring(colon + 1).trim() : StringExtensions.EMPTY;
            if (label.length > 0) {
                section.rows.push({ label: label, value: value });
            }
        });
    }

    return sections.filter((section: IAgentReportSection) => section.rows.length > 0);
}

/**
 * Reads an amount or count printed on a report, such as "$1,234.50" or "-$12.00". Only the digits,
 * decimal point and sign are kept, so it reads layouts that use a point for decimals.
 * @param value The printed value.
 * @returns The number, or undefined when the value has no digits.
 */
function parseReportAmount(value: string | undefined): number | undefined {
    const text: string = value || StringExtensions.EMPTY;
    const digits: string = text.replace(/[^\d.]/g, StringExtensions.EMPTY);
    if (!/\d/.test(digits)) {
        return undefined;
    }

    const amount: number = parseFloat(digits);
    if (!isFinite(amount)) {
        return undefined;
    }

    return /-|^\s*\(.*\)\s*$/.test(text) ? -amount : amount;
}

/**
 * Finds one printed value in a report's sections.
 * @param sections The sections.
 * @param title The section heading.
 * @param label The row label.
 * @returns The printed value, or undefined when the report has no such row.
 */
function readSectionValue(sections: ReadonlyArray<IAgentReportSection> | undefined, title: string, label: string): string | undefined {
    const section: IAgentReportSection | undefined = (sections || []).filter((item: IAgentReportSection) => isSameText(item.title, title))[0];
    const row: { label: string; value: string } | undefined = section
        ? section.rows.filter((item: { label: string; value: string }) => isSameText(item.label, label))[0]
        : undefined;

    return row ? row.value : undefined;
}

/**
 * Takes a shift's figures for the shift list from its report: the stored totals of a closed shift, or
 * the printed X report of an open one, whose stored totals stay at zero until it closes.
 * @param report The shift's report.
 * @returns The figures.
 */
export function readShiftMetrics(report: IAgentShiftReportReceipt): IAgentShiftMetrics {
    const fromText: boolean = report.reportType === "X";
    return {
        salesTotal: fromText ? parseReportAmount(readSectionValue(report.sections, "Total amounts", "Sales")) : report.totals.salesTotal,
        returnsTotal: fromText ? parseReportAmount(readSectionValue(report.sections, "Total amounts", "Returns")) : report.totals.returnsTotal,
        saleCount: fromText
            ? parseReportAmount(readSectionValue(report.sections, "Statistics", "Sales"))
            : report.totals.saleTransactionCount ?? report.totals.transactionCount,
        voidCount: fromText ? report.liveVoidCount : report.totals.voidTransactionCount,
        unreconciledLineCount: report.unreconciledLineCount,
        hasPendingOfflineTransactions: report.hasPendingOfflineTransactions,
        fromReportText: fromText
    };
}

/**
 * Maps one shift from get_store_shifts.
 * @param raw The tool's shift.
 * @returns The shift.
 */
function mapShiftSummary(raw: any): IAgentShiftSummary {
    return {
        shiftId: readNumber(raw?.shiftId) ?? 0,
        terminalId: readText(raw?.terminalId) ?? StringExtensions.EMPTY,
        currentTerminalId: readText(raw?.currentTerminalId),
        status: shiftStatusName(raw?.status),
        staffId: readText(raw?.workerId ?? raw?.staffId),
        currentStaffId: readText(raw?.currentWorkerId ?? raw?.currentStaffId),
        cashDrawer: readText(raw?.cashDrawer),
        openedAt: readText(raw?.openedAt),
        statusChangedAt: readText(raw?.statusChangedAt),
        closedAt: readText(raw?.closedAt),
        isShared: typeof raw?.isShared === "boolean" ? raw.isShared : undefined
    };
}

/**
 * Describes where reconciled cash came from or went to.
 * @param party The tool's party: a shift, a safe or the bank.
 * @returns The description, or undefined when there is no party.
 */
function describeParty(party: any): string | undefined {
    const type: string = (readText(party?.type) || StringExtensions.EMPTY).toLowerCase();
    switch (type) {
        case "shift":
            return party.shiftId === undefined || party.shiftId === null
                ? `Shift ${party.terminalId || "?"}`
                : `Shift ${formatShiftKey(readText(party.terminalId), readText(party.shiftId))}`;
        case "safe":
            return `Safe ${readText(party.safeName) || readText(party.safeId) || "?"}`;
        case "bank":
            return "Bank";
        default:
            return undefined;
    }
}

/**
 * Maps one cash line from manage_cash_reconciliation.
 * @param raw The tool's line.
 * @returns The line.
 */
function mapCashLine(raw: any): IAgentCashLine {
    const amount: number | undefined = readNumber(raw?.amount);
    if (amount === undefined) {
        throw new Error("Commerce did not return a readable cash-line amount. Refresh before making changes.");
    }
    return {
        lineId: readText(raw?.lineId) ?? StringExtensions.EMPTY,
        transactionId: readText(raw?.transactionId),
        terminalId: readText(raw?.terminalId),
        shiftId: readText(raw?.shiftId),
        staffId: readText(raw?.staffId),
        transactionType: readText(raw?.transactionType) ?? readText(raw?.transactionTypeValue) ?? "Cash",
        description: readText(raw?.description),
        amount: amount,
        currencyCode: readText(raw?.currencyCode),
        tenderType: readText(raw?.tenderType),
        createdDateTime: readText(raw?.createdDateTime),
        source: describeParty(raw?.source),
        destination: describeParty(raw?.destination),
        groupId: readText(raw?.groupId)
    };
}

/**
 * Maps one reconciliation group from manage_cash_reconciliation.
 * @param raw The tool's group.
 * @returns The group.
 */
function mapReconciliationGroup(raw: any): IAgentCashReconciliationGroup {
    return {
        groupId: readText(raw?.groupId) ?? StringExtensions.EMPTY,
        description: readText(raw?.description),
        memberCount: readNumber(raw?.memberCount),
        closedMemberCount: readNumber(raw?.closedMemberCount),
        isComplete: typeof raw?.isComplete === "boolean" ? raw.isComplete : undefined,
        lines: Array.isArray(raw?.lines) ? raw.lines.map(mapCashLine) : []
    };
}

/**
 * Maps one safe from get_safe_snapshot.
 * @param raw The tool's safe.
 * @returns The safe.
 */
function mapSafe(raw: any): IAgentSafeBalance {
    const balance: number | undefined = readNumber(raw?.safeBalance ?? raw?.balance);
    if (balance === undefined) {
        throw new Error(`Commerce did not return a readable balance for safe ${readText(raw?.safeNumber) || "unknown"}. Refresh the safes before relying on their balances.`);
    }
    return {
        safeNumber: readText(raw?.safeNumber) ?? StringExtensions.EMPTY,
        name: readText(raw?.name),
        balance: balance,
        lastUpdatedTime: readText(raw?.lastUpdatedTime)
    };
}

/**
 * Maps one tender's cash from get_shift_report. The tool reports every amount in the store's currency.
 * @param raw The tool's tender row.
 * @returns The tender's totals.
 */
function mapTenderTotal(raw: any): IAgentShiftTenderTotal {
    return {
        tenderTypeId: readText(raw?.tenderTypeId) ?? StringExtensions.EMPTY,
        name: readText(raw?.tenderTypeName) ?? readText(raw?.tenderTypeId) ?? "Tender",
        currency: readText(raw?.tenderCurrency),
        startingAmount: readNumber(raw?.startingAmountOfStoreCurrency),
        floatEntryAmount: readNumber(raw?.floatingEntryAmountOfStoreCurrency),
        safeDropAmount: readNumber(raw?.safeDropAmountOfStoreCurrency),
        bankDropAmount: readNumber(raw?.bankDropAmountOfStoreCurrency),
        removeTenderAmount: readNumber(raw?.removeTenderAmountOfStoreCurrency),
        declaredAmount: readNumber(raw?.declareTenderAmountOfStoreCurrency),
        tenderedAmount: readNumber(raw?.tenderedAmountOfStoreCurrency),
        changeAmount: readNumber(raw?.changeAmountOfStoreCurrency),
        expectedAmount: readNumber(raw?.shiftAmountInStoreCurrency),
        overShortAmount: readNumber(raw?.overShortAmountOfStoreCurrency)
    };
}

/**
 * Maps a shift's sales and transaction totals from get_shift_report.
 * @param raw The tool's salesAndTransactions section.
 * @returns The totals.
 */
function mapReportTotals(raw: any): IAgentShiftReportTotals {
    return {
        salesTotal: readNumber(raw?.salesTotal),
        returnsTotal: readNumber(raw?.returnsTotal),
        taxTotal: readNumber(raw?.taxTotal),
        discountTotal: readNumber(raw?.discountTotal),
        transactionCount: readNumber(raw?.transactionCount),
        saleTransactionCount: readNumber(raw?.saleTransactionCount),
        customerCount: readNumber(raw?.customerCount),
        voidTransactionCount: readNumber(raw?.voidTransactionCount),
        voidedSalesTotal: readNumber(raw?.voidedSalesTotal),
        suspendedTransactionCount: readNumber(raw?.suspendedTransactionCount),
        noSaleTransactionCount: readNumber(raw?.noSaleTransactionCount)
    };
}

/**
 * Joins the printed sections of a report into one plain text.
 * @param content The tool's reportContent.
 * @returns The text, or undefined when the report has none.
 */
function readReportText(content: any): string | undefined {
    const sections: string[] = [content?.header, content?.body, content?.footer]
        .filter((section: unknown) => typeof section === "string" && section.length > 0)
        .map((section: string) => stripPrinterCodes(section).replace(/\s+$/, StringExtensions.EMPTY));

    return sections.length > 0 ? sections.join("\n") : undefined;
}

/**
 * Cleans the follow-up prompts the agent suggested: at most four short, distinct requests.
 * @param prompts The agent's prompts.
 * @returns The prompts to show.
 */
export function sanitizePrompts(prompts: unknown): string[] {
    const result: string[] = [];
    if (!Array.isArray(prompts)) {
        return result;
    }

    prompts.forEach((prompt: unknown) => {
        const text: string = typeof prompt === "string" ? prompt.replace(/\s+/g, " ").trim() : StringExtensions.EMPTY;
        if (text.length === 0 || text.length > MAX_PROMPT_LENGTH || result.length >= MAX_PROMPT_SUGGESTIONS) {
            return;
        }

        if (result.filter((existing: string) => isSameText(existing, text)).length === 0) {
            result.push(text);
        }
    });

    return result;
}

/**
 * Keeps the shift statuses get_store_shifts knows, by their canonical names.
 * @param statuses The statuses the agent asked for.
 * @returns The distinct known statuses.
 */
function sanitizeStatuses(statuses: unknown): string[] {
    const result: string[] = [];
    if (!Array.isArray(statuses)) {
        return result;
    }

    statuses.forEach((status: unknown) => {
        const name: string = shiftStatusName(status);
        if (SHIFT_STATUS_NAMES.indexOf(name) >= 0 && result.indexOf(name) < 0) {
            result.push(name);
        }
    });

    return result;
}

/**
 * Lists the store's shifts.
 * @param context The POS extension context.
 * @param register The register POS is running on.
 * @param statuses The statuses to list; every non-closed status when empty.
 * @param includeClosed Whether to include closed shifts: by default those opened today.
 * @param correlationId The correlation identifier for logging.
 * @param openedWindow The opening times to include closed shifts for, instead of today.
 * @returns The shifts.
 */
export async function readStoreShiftsAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    statuses: ReadonlyArray<string>,
    includeClosed: boolean,
    correlationId?: string,
    openedWindow?: { from: Date; to: Date },
    assertCurrentSession?: () => void
): Promise<IAgentShiftSummary[]> {
    const args: Record<string, unknown> = {
        channelId: register.channelId,
        includeClosed: includeClosed || statuses.indexOf("Closed") >= 0
    };

    if (statuses.length > 0) {
        args.statuses = statuses.slice();
    }

    if (openedWindow && args.includeClosed) {
        args.openedFrom = openedWindow.from.toISOString();
        args.openedTo = openedWindow.to.toISOString();
    }

    const result: any = await callStoreToolAsync(context, "get_store_shifts", args, correlationId, { assertCurrentSession });
    assertCurrentSession?.();
    if (!Array.isArray(result?.shifts)) {
        throw new Error("Commerce did not return the store's shift list. Refresh before continuing.");
    }

    const shifts: IAgentShiftSummary[] = result.shifts.map(mapShiftSummary);
    if (shifts.some((shift: IAgentShiftSummary) =>
        !isValidShiftKey(shift) && !(shift.terminalId && shift.status === "None" && shift.shiftId === 0))) {
        throw new Error("Commerce returned an invalid shift identity. Refresh before continuing.");
    }

    return shifts;
}

/**
 * Tells whether a shift is the one open on this register.
 * @param shift The shift.
 * @param register The register.
 * @returns True for this register's shift.
 */
function isRegisterShift(shift: IAgentShiftKey, register: IStoreRegister): boolean {
    return register.shiftId !== undefined
        && shift.shiftId === register.shiftId
        && isSameText(shift.terminalId, register.shiftTerminalId || register.terminalId);
}

/**
 * Works out which shift a request means: the one the agent named, otherwise this register's shift.
 * When the agent gives only a shift number, POS looks up the terminal it was opened on.
 * @param context The POS extension context.
 * @param details The action details.
 * @param register The register.
 * @param correlationId The correlation identifier for logging.
 * @returns The shift, or undefined when none was named and the register has none open.
 */
async function resolveShiftKeyAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    register: IStoreRegister,
    correlationId?: string,
    assertCurrentSession?: () => void
): Promise<IAgentShiftKey | undefined> {
    const shiftId: number | undefined = readNumber(details?.shiftId);
    const terminalId: string | undefined = readText(details?.terminalId);

    if ((details?.terminalId !== undefined || details?.shiftId !== undefined)
        && (shiftId === undefined || !isValidShiftKey({ terminalId: terminalId || register.terminalId, shiftId: shiftId })
            || (details?.terminalId !== undefined && terminalId === undefined))) {
        throw new Error("Specify a positive shift number and its original terminal ID; an incomplete target cannot use the current shift.");
    }
    if (shiftId === undefined || shiftId <= 0) {
        return register.shiftId !== undefined
            ? { terminalId: register.shiftTerminalId || register.terminalId, shiftId: register.shiftId }
            : undefined;
    }

    if (terminalId !== undefined) {
        return { terminalId: terminalId, shiftId: shiftId };
    }

    if (shiftId === register.shiftId) {
        return { terminalId: register.shiftTerminalId || register.terminalId, shiftId: shiftId };
    }

    const matches: IAgentShiftSummary[] = (await readStoreShiftsAsync(context, register, [], true, correlationId, undefined, assertCurrentSession))
        .filter((shift: IAgentShiftSummary) => shift.shiftId === shiftId);
    if (matches.length !== 1) {
        throw new Error(`Specify the terminal ID for shift ${shiftId}; the store could not identify one matching shift.`);
    }

    return { terminalId: matches[0].terminalId, shiftId: shiftId };
}

/**
 * Orders shifts for the operator: this register's shift, then open, blind-closed, suspended and the
 * rest, newest first within each.
 * @param shifts The shifts.
 * @param register The register.
 * @returns The ordered shifts.
 */
function orderShifts(shifts: IAgentShiftSummary[], register: IStoreRegister): IAgentShiftSummary[] {
    const rank: (shift: IAgentShiftSummary) => number = (shift: IAgentShiftSummary): number => {
        if (isRegisterShift(shift, register)) {
            return 0;
        }

        const order: number = ["Open", "BlindClosed", "Suspended"].indexOf(shift.status);
        return order >= 0 ? order + 1 : (shift.status === "Closed" ? 5 : 4);
    };

    return shifts.slice().sort((left: IAgentShiftSummary, right: IAgentShiftSummary) => {
        const byRank: number = rank(left) - rank(right);
        if (byRank !== 0) {
            return byRank;
        }

        return (right.openedAt || StringExtensions.EMPTY).localeCompare(left.openedAt || StringExtensions.EMPTY);
    });
}

/**
 * Reads live pending cash-line counts for non-closed shifts, independently of report reads.
 * @param context The POS extension context.
 * @param register The current register.
 * @param shifts The snapshot's shifts.
 * @param correlationId The correlation identifier for logging.
 */
async function readSnapshotReconciliationCountsAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    shifts: ReadonlyArray<IAgentShiftSummary>,
    correlationId?: string,
    assertCurrentSession?: () => void
): Promise<void> {
    const eligible: IAgentShiftSummary[] = shifts.filter((shift: IAgentShiftSummary) =>
        shift.status !== "None" && shift.status !== "Closed");

    for (let offset: number = 0; offset < eligible.length; offset += MAX_RECONCILIATION_SHIFTS) {
        assertCurrentSession?.();
        const batch: IAgentShiftSummary[] = eligible.slice(offset, offset + MAX_RECONCILIATION_SHIFTS);
        batch.forEach((shift: IAgentShiftSummary) => {
            shift.metrics = { ...shift.metrics, unreconciledLineCount: undefined };
        });

        try {
            const result: { pendingLines?: Array<{ shiftId?: unknown; shiftTerminalId?: unknown }> } =
                await callReconciliationAsync(context, register, batch, { action: "review", status: "pending" }, correlationId, assertCurrentSession);
            assertCurrentSession?.();
            if (!Array.isArray(result?.pendingLines)) {
                throw new Error("Cash reconciliation did not return pending lines.");
            }

            const keys: string[] = batch.map((shift: IAgentShiftSummary) =>
                formatShiftKey(shift.terminalId, shift.shiftId).toLowerCase());
            const counts: number[] = batch.map(() => 0);
            for (const line of result.pendingLines) {
                const terminalId: string | undefined = readText(line?.shiftTerminalId);
                const shiftId: number | undefined = readNumber(line?.shiftId);
                const index: number = terminalId !== undefined && shiftId !== undefined
                    ? keys.indexOf(formatShiftKey(terminalId, shiftId).toLowerCase()) : -1;
                if (index < 0) {
                    throw new Error("A pending cash line could not be matched to its owning shift.");
                }

                counts[index] += 1;
            }

            batch.forEach((shift: IAgentShiftSummary, index: number) => {
                shift.metrics = { ...shift.metrics, unreconciledLineCount: counts[index] };
            });
        } catch (error: unknown) {
            assertCurrentSession?.();
            context.logger.logWarning(
                `ShiftCashHelper: could not read reconciliation counts for ${batch.length} shift(s). ${error instanceof Error ? error.message : String(error)}`,
                correlationId);
        }
    }
}

/**
 * Reads the store's shifts for the shift snapshot card.
 * @param context The POS extension context.
 * @param details The action details, including statuses, scope and requested opening filters.
 * @param correlationId The correlation identifier for logging.
 * @param listScope Original POS-resolved scope and membership when refreshing an existing card.
 * @returns The card.
 */
export async function showShiftSnapshotAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string,
    listScope?: IAgentShiftListScope,
    requery: boolean = false,
    assertActive?: () => void
): Promise<IShiftCardResult<IAgentShiftSnapshotReceipt>> {
    const assertCurrentSession: () => void = capturePosSession();
    const assertSnapshotActive: () => void = (): void => {
        assertCurrentSession();
        assertActive?.();
    };
    assertSnapshotActive();
    const shiftFilters: IAgentShiftFilters | undefined = readShiftFilters(listScope ? listScope.shiftFilters : details?.shiftFilters);
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertSnapshotActive();
    if (listScope && (listScope.channelId !== register.channelId || !isSameText(listScope.storeNumber, register.storeNumber))) {
        throw new Error("This shift list belongs to another store. Start a new request.");
    }
    if (details?.shiftScope !== undefined && details.shiftScope !== "mine" && details.shiftScope !== "store") {
        throw new Error("Choose a mine or store shift scope.");
    }
    const access: IShiftAccess = await readShiftAccessAsync(context, correlationId);
    assertSnapshotActive();
    const workflow: IAgentShiftCloseRequest | undefined = details?.closeWorkflow;
    if (workflow && ((workflow.phase !== "close" && workflow.phase !== "blindClose")
        || (workflow.scope !== "mine" && workflow.scope !== "store"))) {
        throw new Error("Choose a full or blind close and a mine or store scope.");
    }

    const statuses: string[] = sanitizeStatuses(details?.statuses);
    const includeClosed: boolean = details?.includeClosed === true || statuses.indexOf("Closed") >= 0;
    if (workflow && includeClosed) {
        throw new Error("A closing workflow cannot include closed shifts.");
    }
    const addingClosedHistory: boolean = includeClosed && !!listScope && !listScope.includeClosed;
    const now: number = Date.now();
    const openedWindow: { from: Date; to: Date } | undefined = includeClosed
        ? {
            from: new Date(listScope?.openedFrom || now - SNAPSHOT_CLOSED_SHIFT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000),
            to: new Date(listScope?.openedTo || now)
        }
        : undefined;
    let shifts: IAgentShiftSummary[] =
        orderShifts(await readStoreShiftsAsync(context, register, statuses, includeClosed, correlationId, openedWindow, assertSnapshotActive), register);
    assertSnapshotActive();
    shifts = shifts.filter((shift: IAgentShiftSummary) => (includeClosed || shift.status !== "Closed")
        && (statuses.length === 0 || statuses.indexOf(shift.status) >= 0));
    if (listScope && !requery) {
        shifts = shifts.filter((shift: IAgentShiftSummary) => listScope.shifts.some((key: IAgentShiftKey) => sameShiftKey(shift, key))
            || (addingClosedHistory && shift.status === "Closed"));
    }
    if (details?.shiftScope && workflow && details.shiftScope !== workflow.scope) {
        throw new Error("The browsing and closing scopes must agree.");
    }
    if ((details?.shiftScope || workflow?.scope) === "mine") {
        if (!access.staffId) {
            throw new Error("POS could not identify the signed-in employee. The scope was not widened to other staff.");
        }
        shifts = shifts.filter((shift: IAgentShiftSummary) => isSameText(shift.staffId, access.staffId));
    }
    if (shiftFilters) {
        shifts = shifts.filter((shift: IAgentShiftSummary) => matchesShiftCardFilters(shift, shiftFilters));
    }

    if (workflow) {
        const selected: ReadonlyArray<IAgentShiftKey> | undefined = workflow.shifts;
        if (selected !== undefined) {
            if (!Array.isArray(selected) || selected.length === 0
                || selected.length > MAX_RECONCILIATION_SHIFTS
                || selected.some((key: IAgentShiftKey) =>
                    !isValidShiftKey(key)
                    || !shifts.some((shift: IAgentShiftSummary) => sameShiftKey(shift, key)))) {
                throw new Error("The named shifts could not all be found in the requested scope. Refresh and specify their original terminals and shift IDs.");
            }

            shifts = shifts.filter((shift: IAgentShiftSummary) => selected.some((key: IAgentShiftKey) => sameShiftKey(shift, key)));
        }

        shifts = shifts.filter((shift: IAgentShiftSummary) => needsShiftClose(shift, workflow.phase));
    }
    const includeTotals: boolean = !workflow && details?.includeTotals !== false;
    shifts.forEach((shift: IAgentShiftSummary) => {
        const preview: IAgentCloseShiftReceipt = applyCloseAccess(shift, access, workflow?.phase === "blindClose" ? "blindClose" : undefined);
        shift.allowedClosePhases = preview.allowedPhases;
        shift.closePermissionNote = shift.status === "Open" || shift.status === "BlindClosed" ? preview.blockedReason : undefined;
        shift.canReadReport = (shift.status === "Closed" ? access.printZ : access.printX) === true;
    });

    if (includeTotals) {
        const reportShifts: IAgentShiftSummary[] = shifts
            .filter((shift: IAgentShiftSummary) => shift.status !== "None" && shift.canReadReport);
        for (let offset: number = 0; offset < reportShifts.length; offset += SNAPSHOT_REPORT_BATCH_SIZE) {
            assertSnapshotActive();
            await Promise.all(reportShifts.slice(offset, offset + SNAPSHOT_REPORT_BATCH_SIZE)
                .map((shift: IAgentShiftSummary) =>
                    readShiftReportAsync(context, register, shift, shift.status !== "Closed", correlationId, assertSnapshotActive)
                        .then((report: IAgentShiftReportReceipt) => {
                            assertSnapshotActive();
                            shift.metrics = readShiftMetrics(report);
                        })
                        .catch((error: Error) => {
                            assertSnapshotActive();
                            context.logger.logWarning(
                                `ShiftCashHelper: could not read figures for shift ${formatShiftKey(shift.terminalId, shift.shiftId)}. ${error?.message}`,
                                correlationId);
                        })));
        }

        await readSnapshotReconciliationCountsAsync(context, register, shifts, correlationId, assertSnapshotActive);
    }

    assertSnapshotActive();
    const counts: { [status: string]: number } = {};
    shifts.forEach((shift: IAgentShiftSummary) => {
        counts[shift.status] = (counts[shift.status] || 0) + 1;
    });

    const countText: string = Object.keys(counts).map((status: string) => `${counts[status]} ${status}`).join(", ");
    const listed: string = shifts.slice(0, 10).map((shift: IAgentShiftSummary) =>
        `${formatShiftKey(shift.terminalId, shift.shiftId)} ${shift.status}${shift.staffId ? ` (staff ${shift.staffId})` : ""}`
        + formatMetricsText(shift.metrics)).join("; ");
    const registerText: string = register.shiftId !== undefined
        ? ` This register's shift is ${formatShiftKey(register.shiftTerminalId || register.terminalId, register.shiftId)}.`
        : " This register has no open shift.";
    const historyText: string = includeClosed
        ? ` Closed shifts are limited to those opened in the last ${SNAPSHOT_CLOSED_SHIFT_LOOKBACK_DAYS} days.`
        : StringExtensions.EMPTY;
    const filterText: string = shiftFilters
        ? ` Opening filters:${shiftFilters.terminalId ? ` terminal ${shiftFilters.terminalId};` : ""}`
            + `${shiftFilters.openedFrom ? ` from ${shiftFilters.openedFrom};` : ""}`
            + `${shiftFilters.openedThrough ? ` through ${shiftFilters.openedThrough};` : ""} inclusive POS-local dates.`
        : StringExtensions.EMPTY;

    return {
        summary: (shifts.length === 0
            ? shiftFilters ? "No loaded shifts match the requested opening filters."
                : `Store ${register.storeNumber} has no ${includeClosed ? "" : "non-closed "}shifts to show.${registerText}`
            : `Read ${shifts.length} shift(s) for store ${register.storeNumber}: ${countText}. ${listed}.${registerText}`) + filterText + historyText,
        receipt: {
            listScope: listScope && !addingClosedHistory && !requery ? listScope : {
                employeeScope: details?.shiftScope || workflow?.scope || "store",
                channelId: register.channelId,
                storeNumber: register.storeNumber,
                shifts: addingClosedHistory && listScope && !requery
                    ? listScope.shifts.concat(shifts
                        .filter((shift: IAgentShiftSummary) => !listScope.shifts.some((key: IAgentShiftKey) => sameShiftKey(shift, key)))
                        .map((shift: IAgentShiftSummary) => ({ terminalId: shift.terminalId, shiftId: shift.shiftId })))
                    : shifts.map((shift: IAgentShiftSummary) => ({ terminalId: shift.terminalId, shiftId: shift.shiftId })),
                statuses: statuses,
                includeClosed: includeClosed,
                includeTotals: includeTotals,
                shiftFilters: shiftFilters,
                openedFrom: openedWindow?.from.toISOString(),
                openedTo: openedWindow?.to.toISOString()
            },
            closeWorkflow: workflow ? {
                phase: workflow.phase,
                channelId: register.channelId,
                storeNumber: register.storeNumber,
                shiftFilters: shiftFilters,
                shifts: requery || !listScope ? shifts.map((shift: IAgentShiftSummary) => ({ terminalId: shift.terminalId, shiftId: shift.shiftId }))
                    : listScope.shifts
            } : undefined,
            storeNumber: register.storeNumber,
            terminalId: register.terminalId,
            currentShiftId: register.shiftId,
            currentShiftTerminalId: register.shiftTerminalId,
            includeClosed: includeClosed,
            shifts: shifts,
            totalsIncluded: includeTotals,
            readAt: new Date().toISOString()
        },
        prompts: register.shiftId !== undefined
            ? ["Show my shift's X report", "Show cash lines to reconcile", "Show safe balances", "Help me close my shift"]
            : ["Show closed shifts opened in the last 2 days", "Show the Z report for the last closed shift", "Show safe balances", "Open a shift"]
    };
}

/** Compares original shift identities, never the register currently using them. */
function sameShiftKey(left: IAgentShiftKey, right: IAgentShiftKey): boolean {
    return left.shiftId === right.shiftId && isSameText(left.terminalId, right.terminalId);
}

/** Shift IDs must be positive integers representable exactly by the legacy POS runtime. */
function isValidShiftKey(shift: IAgentShiftKey): boolean {
    return !!readText(shift?.terminalId) && typeof shift?.shiftId === "number"
        && shift.shiftId > 0 && shift.shiftId <= 9007199254740991 && Math.floor(shift.shiftId) === shift.shiftId;
}

/** A blind close finishes a blind-close goal, but remains pending for a full-close goal. */
function needsShiftClose(shift: IAgentShiftSummary, phase: AgentClosePhase): boolean {
    return shift.status !== "Closed" && shift.status !== "None"
        && (phase !== "blindClose" || shift.status !== "BlindClosed");
}

/** Rereads only the original workflow's remaining shifts; new shifts never join it. */
export async function reviewShiftCloseWorkflowAsync(
    context: IExtensionContext,
    workflow: IAgentShiftCloseWorkflow
): Promise<IAgentShiftSnapshotReceipt> {
    const register: IStoreRegister = await getCurrentRegisterAsync(context);
    if (!workflow || workflow.channelId !== register.channelId || !isSameText(workflow.storeNumber, register.storeNumber)
        || (workflow.phase !== "close" && workflow.phase !== "blindClose")
        || !Array.isArray(workflow.shifts)) {
        throw new Error("This closing workflow is not valid for the current store. Start a new request.");
    }

    const result: IAgentShiftSnapshotReceipt = await reviewShiftSnapshotAsync(context, {
        closeWorkflow: workflow, includeClosed: false, shifts: [], readAt: "",
        listScope: { ...workflow, employeeScope: "store", statuses: [], includeClosed: false, includeTotals: false }
    });
    return { ...result, closeWorkflow: workflow };
}

/** Refreshes remaining members, or re-runs criteria after an explicit filter edit. */
export async function reviewShiftSnapshotAsync(
    context: IExtensionContext, snapshot: IAgentShiftSnapshotReceipt, includeClosed?: boolean, filters?: IAgentShiftFilters
): Promise<IAgentShiftSnapshotReceipt> {
    const scope: IAgentShiftListScope | undefined = snapshot.listScope;
    if (!scope) {
        throw new Error("This card has no refresh scope. Request the shifts again.");
    }
    // An empty override explicitly clears browsing criteria; omitted overrides preserve the prior query.
    const shiftFilters: IAgentShiftFilters | undefined = filters === undefined ? scope.shiftFilters
        : filters && !Array.isArray(filters) && Object.keys(filters).length === 0 ? undefined : readShiftFilters(filters);
    const statuses: string[] | undefined = snapshot.closeWorkflow && filters === undefined
        ? undefined : scope.statuses.slice();
    if (includeClosed && statuses?.length && statuses.indexOf("Closed") < 0) {
        statuses.push("Closed");
    }
    return (await showShiftSnapshotAsync(context, {
        statuses: statuses,
        includeClosed: scope.includeClosed || includeClosed === true,
        includeTotals: scope.includeTotals,
        shiftScope: scope.employeeScope,
        shiftFilters: shiftFilters,
        closeWorkflow: snapshot.closeWorkflow ? { phase: snapshot.closeWorkflow.phase, scope: scope.employeeScope } : undefined
    }, undefined, { ...scope, shiftFilters: shiftFilters }, filters !== undefined)).receipt;
}

/**
 * Describes a shift's figures briefly for the agent, for example " — sales 120.00, 2 voided".
 * @param metrics The figures.
 * @returns The text; empty when there are none.
 */
function formatMetricsText(metrics: IAgentShiftMetrics | undefined): string {
    if (!metrics) {
        return StringExtensions.EMPTY;
    }

    const parts: string[] = [];
    if (metrics.salesTotal !== undefined) {
        parts.push(`sales ${metrics.salesTotal.toFixed(2)}`);
    }

    if (metrics.voidCount !== undefined) {
        parts.push(`${metrics.voidCount} voided`);
    }

    if (metrics.unreconciledLineCount) {
        parts.push(`${metrics.unreconciledLineCount} cash line(s) not reconciled`);
    }

    return parts.length > 0 ? ` \u2014 ${parts.join(", ")}` : StringExtensions.EMPTY;
}

/**
 * Reads one shift's report with get_shift_report. An open or blind-closed shift always gets its X
 * report, which Commerce logs as printing it; a closed shift gets its stored totals, and its Z report
 * text only when asked for.
 * @param context The POS extension context.
 * @param register The register.
 * @param key The shift.
 * @param includeReportContent Whether to ask for a closed shift's Z report text.
 * @param correlationId The correlation identifier for logging.
 * @returns The report.
 */
async function readShiftReportAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    key: IAgentShiftKey,
    includeReportContent: boolean,
    correlationId?: string,
    assertCurrentSession?: () => void
): Promise<IAgentShiftReportReceipt> {
    const raw: any = await callStoreToolAsync(context, "get_shift_report", {
        channelId: register.channelId,
        terminalId: key.terminalId,
        shiftId: key.shiftId,
        includeReportContent: includeReportContent
    }, correlationId, { assertCurrentSession });

    return mapShiftReport(raw, key);
}

/**
 * Finds the store's most recently closed shift, for "show the last Z report", among the shifts opened
 * in the last LAST_CLOSED_SHIFT_LOOKBACK_DAYS days.
 * @param context The POS extension context.
 * @param register The register.
 * @param correlationId The correlation identifier for logging.
 * @returns The shift, or undefined when the store has no closed shift to show.
 */
async function findLastClosedShiftAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    correlationId?: string,
    assertCurrentSession?: () => void
): Promise<IAgentShiftKey | undefined> {
    const now: number = Date.now();
    const openedWindow: { from: Date; to: Date } = {
        from: new Date(now - LAST_CLOSED_SHIFT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000),
        // A minute ahead, in case the POS clock is behind the server's.
        to: new Date(now + 60 * 1000)
    };
    const closed: IAgentShiftSummary[] = (await readStoreShiftsAsync(context, register, ["Closed"], true, correlationId, openedWindow, assertCurrentSession))
        .filter((shift: IAgentShiftSummary) => shift.status === "Closed");
    const when: (shift: IAgentShiftSummary) => string = (shift: IAgentShiftSummary): string =>
        shift.closedAt || shift.statusChangedAt || shift.openedAt || StringExtensions.EMPTY;

    closed.sort((left: IAgentShiftSummary, right: IAgentShiftSummary) => {
        const byTime: number = when(right).localeCompare(when(left));
        return byTime !== 0 ? byTime : right.shiftId - left.shiftId;
    });

    return closed.length > 0 ? { terminalId: closed[0].terminalId, shiftId: closed[0].shiftId } : undefined;
}

/**
 * Reads a closed shift's time from get_shift_report. Commerce reads a closed shift's stored UTC clock
 * time back with the store's offset attached; get_store_shifts corrects this and get_shift_report does
 * not, so the offset is dropped and the clock time is read as UTC, as get_store_shifts does.
 * @param value The time get_shift_report returned.
 * @returns The time in UTC, or undefined.
 */
function readClosedShiftTime(value: unknown): string | undefined {
    const text: string | undefined = readText(value);
    const clock: RegExpExecArray | null = text
        ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|[+-]\d{2}:\d{2})?$/.exec(text)
        : null;
    return clock ? `${clock[1]}Z` : text;
}

/**
 * Maps get_shift_report into the report card.
 * @param raw The tool's result.
 * @param key The shift asked for.
 * @returns The report.
 */
function mapShiftReport(raw: any, key: IAgentShiftKey): IAgentShiftReportReceipt {
    const identity: any = raw?.identityAndLifecycle;
    const conditions: any = raw?.operationalConditions;
    const status: string = shiftStatusName(identity?.statusValue ?? identity?.status);
    const isClosed: boolean = status === "Closed";
    const reportText: string | undefined = readReportText(raw?.reportContent);
    const offline: number | undefined = readNumber(conditions?.hasPendingOfflineTransactions);

    return {
        terminalId: readText(identity?.terminalId) ?? key.terminalId,
        shiftId: readNumber(identity?.shiftId) ?? key.shiftId,
        status: status,
        reportType: isClosed ? "Z" : "X",
        staffId: readText(identity?.staffId),
        cashDrawer: readText(identity?.cashDrawer),
        openedAt: isClosed ? readClosedShiftTime(identity?.startDateTime) : readText(identity?.startDateTime),
        closedAt: isClosed ? readClosedShiftTime(identity?.closeDateTime) : undefined,
        totalsPending: !isClosed,
        totals: mapReportTotals(raw?.salesAndTransactions),
        liveVoidCount: isClosed ? undefined : parseVoidCount(reportText),
        unreconciledLineCount: readNumber(conditions?.numberOfUnreconciledLines),
        hasPendingOfflineTransactions: offline === undefined ? undefined : offline > 0,
        tenders: Array.isArray(raw?.tenderAndCash) ? raw.tenderAndCash.map(mapTenderTotal) : [],
        reportTitle: readText(raw?.reportContent?.receiptTitle),
        reportText: reportText,
        sections: reportText ? parseReportSections(reportText) : undefined,
        reportLimitation: readText(raw?.reportLimitation)
    };
}

/**
 * Reads one shift's report: the X report for a shift that is still open or blind closed, the Z report
 * for a closed one. Each read is logged in Commerce as printing that report, so it needs the worker's
 * X or Z report permission.
 * @param context The POS extension context.
 * @param details The action details: terminalId and shiftId, lastClosed for the store's most recently
 * closed shift, or none of them for this register's shift.
 * @param correlationId The correlation identifier for logging.
 * @returns The card.
 */
export async function showShiftReportAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string
): Promise<IShiftCardResult<IAgentShiftReportReceipt>> {
    const assertCurrentSession: () => void = capturePosSession();
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertCurrentSession();
    const key: IAgentShiftKey | undefined = details?.lastClosed === true
        && details?.shiftId === undefined && details?.terminalId === undefined
        ? await findLastClosedShiftAsync(context, register, correlationId, assertCurrentSession)
        : await resolveShiftKeyAsync(context, details, register, correlationId, assertCurrentSession);
    assertCurrentSession();

    if (!key) {
        throw new Error(details?.lastClosed === true
            ? `The store has no shift opened in the last ${LAST_CLOSED_SHIFT_LOOKBACK_DAYS} days that is closed, so there is no Z report to show.`
            : "This register has no open shift. Say which shift (terminal and number) to show the report for.");
    }

    const report: IAgentShiftReportReceipt = await readShiftReportAsync(context, register, key, true, correlationId, assertCurrentSession);
    assertCurrentSession();
    const label: string = formatShiftKey(report.terminalId, report.shiftId);
    const unreconciled: string = report.unreconciledLineCount
        ? ` ${report.unreconciledLineCount} cash line(s) are not reconciled.`
        : StringExtensions.EMPTY;
    const limitation: string = report.reportLimitation ? ` ${report.reportLimitation}` : StringExtensions.EMPTY;

    const summary: string = report.reportType === "X"
        ? `X report for shift ${label} (${report.status})`
            + (report.liveVoidCount !== undefined ? `: ${report.liveVoidCount} voided sale(s) so far.` : ".")
            + " Its stored totals stay at zero until it closes, so the card shows the live report figures." + unreconciled + limitation
        : `Z report for shift ${label}: sales ${(report.totals.salesTotal ?? 0).toFixed(2)}, `
            + `${report.totals.transactionCount ?? 0} transaction(s), ${report.totals.voidTransactionCount ?? 0} voided.` + limitation;

    return {
        summary: summary,
        receipt: report,
        prompts: report.reportType === "X"
            ? ["Show cash lines to reconcile", "Declare tender for my shift", "Help me close my shift"]
            : ["Show closed shifts opened in the last 2 days", "Show safe balances"]
    };
}

/**
 * Validates explicitly named shifts and removes duplicates.
 * @param shifts The agent's shifts.
 * @returns The shifts.
 */
function sanitizeShiftKeys(shifts: unknown): IAgentShiftKey[] {
    const result: IAgentShiftKey[] = [];
    if (!Array.isArray(shifts) || shifts.length === 0 || shifts.length > MAX_RECONCILIATION_SHIFTS) {
        throw new Error("Specify between 1 and 50 shifts with their original terminal IDs and shift IDs.");
    }

    shifts.forEach((shift: any) => {
        const terminalId: string | undefined = readText(shift?.terminalId);
        const shiftId: number = shift?.shiftId;
        if (typeof shift?.terminalId !== "string" || terminalId === undefined || !isValidShiftKey({ terminalId, shiftId })) {
            throw new Error("Every requested shift needs an original terminal ID and a valid numeric shift ID.");
        }

        if (result.filter((key: IAgentShiftKey) => key.shiftId === shiftId && isSameText(key.terminalId, terminalId)).length === 0) {
            result.push({ terminalId: terminalId, shiftId: shiftId });
        }
    });

    return result;
}

/**
 * Works out whose cash lines to list: the shifts the agent named, one named shift, or every
 * non-closed shift in the store. Reconciliation works on non-closed shifts only.
 * @param context The POS extension context.
 * @param details The action details.
 * @param register The register.
 * @param correlationId The correlation identifier for logging.
 * @returns The shifts.
 */
async function resolveReconciliationShiftsAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    register: IStoreRegister,
    correlationId?: string
): Promise<IAgentShiftKey[]> {
    if (details?.shifts !== undefined) {
        return sanitizeShiftKeys(details.shifts);
    }

    if (details?.shiftId !== undefined || details?.terminalId !== undefined) {
        if ((details.terminalId !== undefined && (typeof details.terminalId !== "string" || !details.terminalId.trim()))
            || typeof details.shiftId !== "number" || !isValidShiftKey({
            terminalId: typeof details.terminalId === "string" ? details.terminalId : register.terminalId,
            shiftId: details.shiftId
        })) {
            throw new Error("Specify a valid numeric shift ID and, for another shift, its original terminal ID.");
        }
        const key: IAgentShiftKey | undefined = await resolveShiftKeyAsync(context, details, register, correlationId);
        return key ? [key] : [];
    }

    const shifts: IAgentShiftSummary[] = orderShifts(await readStoreShiftsAsync(context, register, [], false, correlationId), register);
    return shifts.filter((shift: IAgentShiftSummary) =>
        shift.status !== "None" && shift.status !== "Closed" && isValidShiftKey(shift))
        .map((shift: IAgentShiftSummary) => ({ terminalId: shift.terminalId, shiftId: shift.shiftId }));
}

/**
 * Calls manage_cash_reconciliation for some shifts.
 * @param context The POS extension context.
 * @param register The register.
 * @param shifts The shifts.
 * @param args The action's own arguments.
 * @param correlationId The correlation identifier for logging.
 * @returns The tool's result.
 */
async function callReconciliationAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    shifts: ReadonlyArray<IAgentShiftKey>,
    args: Record<string, unknown>,
    correlationId?: string,
    assertCurrentSession?: () => void
): Promise<any> {
    return callStoreToolAsync(context, "manage_cash_reconciliation", {
        channelId: register.channelId,
        shifts: shifts.map((shift: IAgentShiftKey) => ({ terminalId: shift.terminalId, shiftId: shift.shiftId })),
        ...args
    }, correlationId, { assertCurrentSession });
}

/**
 * Reads the pending and reconciled cash lines on some shifts. The tool lists one or the other per
 * call, so POS asks for both at once.
 * @param context The POS extension context.
 * @param shifts The shifts.
 * @param initialTab The tab to show first.
 * @param correlationId The correlation identifier for logging.
 * @param register The register, when already read.
 * @returns The cash lines.
 */
export async function reviewCashLinesAsync(
    context: IExtensionContext,
    shifts: ReadonlyArray<IAgentShiftKey>,
    initialTab: AgentReconciliationStatus,
    correlationId?: string,
    register?: IStoreRegister
): Promise<IAgentCashReconciliationReceipt> {
    const receipt: IAgentCashReconciliationReceipt = {
        shifts: shifts.slice(),
        initialTab: initialTab,
        pendingLines: [],
        reconciledGroups: [],
        maxDescriptionLength: MAX_RECONCILIATION_DESCRIPTION_LENGTH,
        readAt: new Date().toISOString()
    };

    if (receipt.shifts.length === 0) {
        return receipt;
    }

    const storeRegister: IStoreRegister = register || await getCurrentRegisterAsync(context, correlationId);
    const pendingLines: IAgentCashLine[] = [];
    const reconciledGroups: IAgentCashReconciliationGroup[] = [];
    for (let offset: number = 0; offset < receipt.shifts.length; offset += MAX_RECONCILIATION_SHIFTS) {
        const batch: ReadonlyArray<IAgentShiftKey> = receipt.shifts.slice(offset, offset + MAX_RECONCILIATION_SHIFTS);
        const results: any[] = await Promise.all([
            callReconciliationAsync(context, storeRegister, batch, { action: "review", status: "pending" }, correlationId),
            callReconciliationAsync(context, storeRegister, batch, { action: "review", status: "reconciled" }, correlationId)
        ]);
        if (!Array.isArray(results[0]?.pendingLines) || !Array.isArray(results[1]?.reconciledGroups)) {
            throw new Error("Commerce did not return both reconciliation lists. Refresh before making changes.");
        }
        pendingLines.push(...results[0].pendingLines.map(mapCashLine));
        results[1].reconciledGroups.map(mapReconciliationGroup).forEach((group: IAgentCashReconciliationGroup) => {
            const existing: IAgentCashReconciliationGroup | undefined =
                group.groupId ? reconciledGroups.filter(item => item.groupId === group.groupId)[0] : undefined;
            if (!existing) {
                reconciledGroups.push(group);
            } else {
                existing.lines = existing.lines.concat(group.lines.filter(line =>
                    !line.lineId || !existing.lines.some(existingLine => existingLine.lineId === line.lineId)));
                existing.isComplete = existing.isComplete === true && group.isComplete === true;
                existing.closedMemberCount = Math.max(existing.closedMemberCount || 0, group.closedMemberCount || 0);
                existing.memberCount = Math.max(existing.memberCount || 0, group.memberCount || 0) || undefined;
            }
        });
    }

    return { ...receipt, pendingLines, reconciledGroups };
}

/**
 * Reads the cash lines for the reconciliation card.
 * @param context The POS extension context.
 * @param details The action details: shifts, or terminalId and shiftId, and reconciliationStatus.
 * @param correlationId The correlation identifier for logging.
 * @returns The card.
 */
export async function showCashReconciliationAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string
): Promise<IShiftCardResult<IAgentCashReconciliationReceipt>> {
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    const shifts: IAgentShiftKey[] = await resolveReconciliationShiftsAsync(context, details, register, correlationId);
    const initialTab: AgentReconciliationStatus = details?.reconciliationStatus === "reconciled" ? "reconciled" : "pending";
    const receipt: IAgentCashReconciliationReceipt = await reviewCashLinesAsync(context, shifts, initialTab, correlationId, register);
    const shiftText: string = shifts.length === 1
        ? `shift ${formatShiftKey(shifts[0].terminalId, shifts[0].shiftId)}`
        : `${shifts.length} non-closed shift(s)`;
    const pendingTotal: number = receipt.pendingLines.reduce((total: number, line: IAgentCashLine) => total + line.amount, 0);

    return {
        summary: shifts.length === 0
            ? "There are no non-closed shifts in this store, so there are no cash lines to reconcile."
            : `Read the cash lines on ${shiftText}: ${receipt.pendingLines.length} to reconcile (total ${pendingTotal.toFixed(2)}) `
                + `and ${receipt.reconciledGroups.length} reconciled group(s). The associate selects lines and enters a reason on the card; `
                + "nothing is reconciled until they submit it.",
        receipt: receipt,
        prompts: receipt.pendingLines.length > 0
            ? ["Show safe balances", "Show my shift's X report", "Help me close my shift"]
            : ["Show reconciled groups", "Help me close my shift"]
    };
}

/**
 * Reconciles the selected pending cash lines as one group.
 * @param context The POS extension context.
 * @param shifts The shifts the lines were read from.
 * @param lineIds The selected lines.
 * @param description The reconciliation reason.
 * @param correlationId The correlation identifier for logging.
 * @returns What reconciling did.
 */
export async function reconcileCashLinesAsync(
    context: IExtensionContext,
    shifts: ReadonlyArray<IAgentShiftKey>,
    lineIds: ReadonlyArray<string>,
    description: string,
    correlationId?: string
): Promise<IAgentCashReconciliationOutcome> {
    const assertCurrentSession: () => void = capturePosSession();
    const reason: string = (description || StringExtensions.EMPTY).trim();
    if (reason.length === 0 || reason.length > MAX_RECONCILIATION_DESCRIPTION_LENGTH) {
        throw new Error(`Enter a reconciliation reason of 1 to ${MAX_RECONCILIATION_DESCRIPTION_LENGTH} characters.`);
    }

    if (lineIds.length === 0) {
        throw new Error("Select at least one cash line to reconcile.");
    }
    if (shifts.length === 0 || shifts.length > MAX_RECONCILIATION_SHIFTS) {
        throw new Error("Open reconciliation for between 1 and 50 shifts before making a change.");
    }

    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertCurrentSession();
    return mapReconciliationOutcome(await callReconciliationAsync(context, register, shifts, {
        action: "reconcile",
        lineIds: lineIds.slice(),
        description: reason
    }, correlationId, assertCurrentSession), "reconciled");
}

/**
 * Undoes every whole reconciliation group the selected lines belong to.
 * @param context The POS extension context.
 * @param shifts The shifts the lines were read from.
 * @param lineIds The selected reconciled lines.
 * @param correlationId The correlation identifier for logging.
 * @returns What undoing did.
 */
export async function undoCashReconciliationAsync(
    context: IExtensionContext,
    shifts: ReadonlyArray<IAgentShiftKey>,
    lineIds: ReadonlyArray<string>,
    correlationId?: string
): Promise<IAgentCashReconciliationOutcome> {
    const assertCurrentSession: () => void = capturePosSession();
    if (lineIds.length === 0) {
        throw new Error("Select at least one reconciled line to undo.");
    }
    if (shifts.length === 0 || shifts.length > MAX_RECONCILIATION_SHIFTS) {
        throw new Error("Open reconciliation for between 1 and 50 shifts before making a change.");
    }

    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertCurrentSession();
    return mapReconciliationOutcome(await callReconciliationAsync(context, register, shifts, {
        action: "undo",
        lineIds: lineIds.slice()
    }, correlationId, assertCurrentSession), "undone");
}

/**
 * Maps what reconciling or undoing did.
 * @param raw The tool's result.
 * @param expectedResult The successful result for this operation.
 * @returns The outcome.
 */
function mapReconciliationOutcome(raw: any, expectedResult: string): IAgentCashReconciliationOutcome {
    if (raw?.result !== expectedResult || readText(raw?.failureReason)
        || !Array.isArray(raw?.affectedGroupIds) || raw.affectedGroupIds.length === 0
        || raw.affectedGroupIds.some((id: unknown) => typeof id !== "string" || !id.trim())) {
        throw new Error("Commerce did not confirm the reconciliation outcome. Refresh and check the cash lines before trying again.");
    }
    return {
        result: expectedResult,
        affectedGroupIds: raw.affectedGroupIds.map((id: string) => id.trim())
    };
}

/**
 * Reads the store's cash management options: its currency, currencies, tenders and whether it uses
 * advanced cash management.
 * @param context The POS extension context.
 * @param register The register.
 * @param correlationId The correlation identifier for logging.
 * @returns The tool's result.
 */
async function readCashOptionsAsync(context: IExtensionContext, register: IStoreRegister, correlationId?: string): Promise<any> {
    return callStoreToolAsync(context, "get_cash_management_options", { channelId: register.channelId }, correlationId);
}

/**
 * Reads the store's safes.
 * @param context The POS extension context.
 * @param register The register.
 * @param safeSelector A safe number or name, or undefined for every safe.
 * @param correlationId The correlation identifier for logging.
 * @returns The safes.
 */
async function readSafesAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    safeSelector: string | undefined,
    correlationId?: string
): Promise<IAgentSafeBalance[]> {
    const args: Record<string, unknown> = { channelId: register.channelId };
    if (safeSelector) {
        args.safeSelector = safeSelector;
    }

    const result: any = await callStoreToolAsync(context, "get_safe_snapshot", args, correlationId);
    if (!Array.isArray(result?.safes)) {
        throw new Error("Commerce did not return a readable safe snapshot. Refresh the safes before relying on their balances.");
    }
    return result.safes.map(mapSafe);
}

/**
 * Reads the store's safe balances for the safe card. A safe's balance counts what was dropped to it and
 * taken from it during shifts.
 * @param context The POS extension context.
 * @param details The action details: safeSelector.
 * @param correlationId The correlation identifier for logging.
 * @returns The card.
 */
export async function showSafeBalancesAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string
): Promise<IShiftCardResult<IAgentSafeSnapshotReceipt>> {
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    const selector: string | undefined = readText(details?.safeSelector);
    const safeSelector: string | undefined = selector && selector.length <= MAX_SAFE_SELECTOR_LENGTH ? selector : undefined;
    const results: any[] = await Promise.all([
        readSafesAsync(context, register, safeSelector, correlationId),
        readCashOptionsAsync(context, register, correlationId).catch((): any => undefined)
    ]);
    const safes: IAgentSafeBalance[] = results[0];
    const currency: string | undefined = readText(results[1]?.channelCurrency);
    const listed: string = safes.slice(0, 10)
        .map((safe: IAgentSafeBalance) => `${safe.name || safe.safeNumber} ${safe.balance.toFixed(2)}${currency ? ` ${currency}` : ""}`)
        .join("; ");

    return {
        summary: safes.length === 0
            ? (safeSelector ? `No safe in store ${register.storeNumber} matches "${safeSelector}".` : `Store ${register.storeNumber} has no safes.`)
            : `Read ${safes.length} safe(s) in store ${register.storeNumber}: ${listed}.`,
        receipt: { safes: safes, currency: currency, readAt: new Date().toISOString() },
        prompts: ["Record a safe drop", "Show cash lines to reconcile", "Show the store's shifts"]
    };
}

/**
 * Tells whether a tender can be used for a movement, from the store's tender settings.
 * @param tender The tool's tender.
 * @param movementType The movement.
 * @returns True when the tender is allowed.
 */
function isTenderEligible(tender: any, movementType: AgentCashMovementType): boolean {
    switch (movementType) {
        case "tenderDeclaration":
            return tender?.countingRequired === true;
        case "safeDrop":
            return tender?.takenToSafe === true;
        case "bankDrop":
            return tender?.takenToBank === true;
        default:
            return false;
    }
}

/**
 * Works out what the associate picks as the other side of a movement. With advanced cash management a
 * starting amount, float entry or safe drop names a safe and a tender removal names another shift;
 * otherwise there is nothing to pick.
 * @param movementType The movement.
 * @param useAdvancedCashManagement Whether the store uses advanced cash management.
 * @returns The counterparty.
 */
function counterpartyFor(movementType: AgentCashMovementType, useAdvancedCashManagement: boolean): AgentCashCounterpartyKind {
    if (!useAdvancedCashManagement) {
        return "none";
    }

    switch (movementType) {
        case "startingAmount":
        case "floatEntry":
        case "safeDrop":
            return "safe";
        case "tenderRemoval":
            return "shift";
        default:
            return "none";
    }
}

/**
 * Builds a prefilled cash movement form for this register's shift, or the shift the agent named.
 * Nothing is recorded until the associate reviews the form and submits it.
 * @param context The POS extension context.
 * @param details The action details: cashMovement, and terminalId and shiftId for another shift.
 * @param correlationId The correlation identifier for logging.
 * @returns The card.
 */
export async function showCashMovementFormAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string
): Promise<IShiftCardResult<IAgentCashMovementFormReceipt>> {
    const request: IAgentCashMovementRequest | undefined = details?.cashMovement;
    const movementType: AgentCashMovementType | undefined = request
        ? CASH_MOVEMENT_TYPES.filter((type: AgentCashMovementType) => isSameText(type, request.movementType))[0]
        : undefined;
    if (!movementType) {
        throw new Error(`Say which cash movement to record: ${CASH_MOVEMENT_TYPES.join(", ")}.`);
    }
    if (Object.keys(details || {}).some((field: string) =>
        ["cashMovement", "terminalId", "shiftId", "shifts", "shiftScope", "shiftFilters", "prompts"].indexOf(field) < 0)
        || Object.keys(request || {}).some((field: string) =>
            ["movementType", "amount", "currency", "tenderTypeId", "safeId", "bagNumber"].indexOf(field) < 0)) {
        throw new Error("Use the cash movement action's supported details. Shift targets belong beside cashMovement, not inside it.");
    }
    if (details && (details.terminalId !== undefined || details.shiftId !== undefined)
        && (typeof details.terminalId !== "string" || typeof details.shiftId !== "number"
            || !isValidShiftKey({ terminalId: details.terminalId, shiftId: details.shiftId }))) {
        throw new Error("A cash movement target requires both the original terminal ID and a valid numeric shift ID.");
    }

    const shiftFilters: IAgentShiftFilters | undefined = readShiftFilters(details?.shiftFilters);
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    let batch: IAgentStartingAmountBatch | undefined;
    if (details && (details.shifts !== undefined || details.shiftScope !== undefined || shiftFilters)) {
        if (movementType !== "startingAmount" || details.terminalId !== undefined || details.shiftId !== undefined
            || (details.shiftScope !== undefined && details.shiftScope !== "mine" && details.shiftScope !== "store")) {
            throw new Error("Use shift selection, employee scope or opening filters only for starting amounts, without a single-shift target.");
        }
        const selected: IAgentShiftKey[] | undefined = details.shifts;
        if (selected !== undefined && (!Array.isArray(selected) || selected.length === 0
            || selected.some((shift, index) => !isValidShiftKey(shift)
                || selected.slice(0, index).some(previous => sameShiftKey(previous, shift))))) {
            throw new Error("Choose distinct shifts using their original terminal IDs and shift numbers.");
        }
        const staffId: string | undefined = await readLoggedOnStaffIdAsync(context, correlationId || context.logger.getNewCorrelationId());
        if (!staffId) {
            throw new Error("Sign in before preparing starting amounts.");
        }
        const candidates: IAgentShiftSummary[] = (await readStoreShiftsAsync(context, register, ["Open"], false, correlationId))
            .filter(shift => shift.status === "Open" && (details.shiftScope !== "mine" || isSameText(shift.staffId, staffId))
                && (!shiftFilters || matchesShiftCardFilters(shift, shiftFilters)));
        const targets: IAgentShiftKey[] = selected || candidates;
        if (targets.length === 0 || targets.some(target => candidates.filter(candidate => sameShiftKey(candidate, target)).length !== 1)) {
            throw new Error("The requested open shifts could not all be found in this scope. Refresh the list before continuing.");
        }
        batch = {
            id: context.logger.getNewCorrelationId(),
            shifts: targets.map(target => {
                const match: IAgentShiftSummary = candidates.filter(candidate => sameShiftKey(candidate, target))[0];
                return { terminalId: match.terminalId, shiftId: match.shiftId };
            }),
            channelId: register.channelId, storeNumber: register.storeNumber, terminalId: register.terminalId,
            staffId: staffId, currentShiftId: register.shiftId, currentShiftTerminalId: register.shiftTerminalId
        };
    }
    const key: IAgentShiftKey | undefined = batch?.shifts[0]
        || await resolveShiftKeyAsync(context, details, register, correlationId);
    if (!key) {
        throw new Error("This register has no open shift. Open a shift before recording cash, or say which shift to record it on.");
    }

    const options: any = await readCashOptionsAsync(context, register, correlationId);
    const useAdvancedCashManagement: boolean = options?.useAdvancedCashManagement === true;
    const channelCurrency: string = readText(options?.channelCurrency)?.toUpperCase() ?? StringExtensions.EMPTY;
    const currencyCodes: unknown = options?.supportedCurrencyCodes;
    if (!channelCurrency || !Array.isArray(currencyCodes)
        || currencyCodes.some((code: unknown) => typeof code !== "string" || code.trim().length === 0)
        || !Array.isArray(options?.tenders)) {
        throw new Error("Commerce did not return valid cash management settings. Reopen the form before recording cash.");
    }
    const currencies: string[] = [channelCurrency].concat(currencyCodes.map((code: string) => code.trim().toUpperCase()))
        .filter((code: string, index: number, all: string[]) => all.indexOf(code) === index);
    const tenders: IAgentCashTenderOption[] = options.tenders
        .filter((tender: any) => isTenderEligible(tender, movementType))
        .map((tender: { tenderTypeId?: unknown; name?: unknown; paymentOperation?: unknown }): IAgentCashTenderOption => {
            const tenderTypeId: string | undefined = readText(tender.tenderTypeId);
            const paymentOperation: string | undefined = readText(tender.paymentOperation);
            if (!tenderTypeId || !paymentOperation) {
                throw new Error("Commerce did not return currency rules for a tender. Reopen the form before recording cash.");
            }
            return {
                tenderTypeId: tenderTypeId,
                name: readText(tender.name) || tenderTypeId,
                paymentOperation: paymentOperation,
                // Commerce's empty-list fallback counts every tender in the store currency.
                currencies: currencyCodes.length === 0 || !isSameText(paymentOperation, "PayCurrency")
                    ? [channelCurrency] : currencies.filter((code: string) => code !== channelCurrency)
            };
        })
        .filter((tender: IAgentCashTenderOption) => tender.currencies.length > 0);
    const counterparty: AgentCashCounterpartyKind = counterpartyFor(movementType, useAdvancedCashManagement);
    const perTender: boolean = movementType === "bankDrop" || movementType === "tenderDeclaration"
        || (movementType === "safeDrop" && !useAdvancedCashManagement);

    const reads: Array<Promise<any>> = [
        counterparty === "safe" ? readSafesAsync(context, register, undefined, correlationId) : Promise.resolve([]),
        counterparty === "shift" ? readStoreShiftsAsync(context, register, [], false, correlationId) : Promise.resolve([])
    ];
    const results: any[] = await Promise.all(reads);
    const safes: IAgentSafeBalance[] = results[0];
    const counterpartyShifts: IAgentShiftKey[] = (results[1] as IAgentShiftSummary[])
        .filter((shift: IAgentShiftSummary) => isValidShiftKey(shift) && shift.status !== "None" && !sameShiftKey(shift, key))
        .map((shift: IAgentShiftSummary) => ({ terminalId: shift.terminalId, shiftId: shift.shiftId }));

    const requestedCurrency: string | undefined = readText(request?.currency);
    const requestedTender: string | undefined = readText(request?.tenderTypeId);
    const requestedSafe: string | undefined = readText(request?.safeId);
    const requestedBag: string | undefined = readText(request?.bagNumber);
    const requestedAmount: number | undefined = readNumber(request?.amount);
    const defaultCurrency: string | undefined = requestedCurrency
        ? currencies.filter((code: string) => isSameText(code, requestedCurrency))[0] : channelCurrency;
    const defaultTender: IAgentCashTenderOption | undefined = tenders
        .filter((tender: IAgentCashTenderOption) => isSameText(tender.tenderTypeId, requestedTender))[0];
    const needsTender: boolean = perTender || movementType === "safeDrop";
    const prefillWarning: string | undefined = !defaultCurrency
        ? "The suggested currency is not supported by this store. Enter the amount using one of the displayed currencies."
        : needsTender && ((requestedTender && !defaultTender?.currencies.some((code: string) => isSameText(code, defaultCurrency)))
            || (requestedAmount !== undefined && !tenders.some((tender: IAgentCashTenderOption) =>
                tender.currencies.some((code: string) => isSameText(code, defaultCurrency)))))
            ? "The suggested tender and currency do not match the store's counting rules. Enter the amount in a supported tender and currency row."
            : undefined;
    const defaults: IAgentCashMovementRequest = {
        movementType: movementType,
        amount: !prefillWarning && requestedAmount !== undefined && requestedAmount >= 0
            ? requestedAmount : undefined,
        currency: defaultCurrency || channelCurrency,
        tenderTypeId: defaultTender?.tenderTypeId,
        safeId: requestedSafe && safes.filter((safe: IAgentSafeBalance) => isSameText(safe.safeNumber, requestedSafe) || isSameText(safe.name, requestedSafe)).length > 0
            ? safes.filter((safe: IAgentSafeBalance) => isSameText(safe.safeNumber, requestedSafe) || isSameText(safe.name, requestedSafe))[0].safeNumber
            : undefined,
        bagNumber: movementType === "bankDrop" && requestedBag && requestedBag.length <= MAX_BAG_NUMBER_LENGTH ? requestedBag : undefined
    };

    const receipt: IAgentCashMovementFormReceipt = {
        movementType: movementType,
        terminalId: key.terminalId,
        shiftId: key.shiftId,
        channelCurrency: channelCurrency,
        currencies: currencies,
        tenders: tenders,
        perTender: perTender,
        useAdvancedCashManagement: useAdvancedCashManagement,
        safes: safes,
        counterparty: counterparty,
        counterpartyShifts: counterpartyShifts,
        requiresBagNumber: movementType === "bankDrop",
        defaults: defaults,
        prefillWarning: prefillWarning,
        startingAmountBatch: batch
    };

    if (batch) {
        await verifyStartingAmountSessionAsync(context, batch, correlationId);
    }
    const name: string = CASH_MOVEMENT_NAMES[movementType];
    const blocked: string = (counterparty === "safe" && safes.length === 0)
        ? " The store has no safes, so this movement cannot be recorded."
        : (counterparty === "shift" && counterpartyShifts.length === 0)
            ? " There is no other open shift to receive the cash, so this movement cannot be recorded."
            : ((movementType === "safeDrop" || movementType === "bankDrop" || movementType === "tenderDeclaration") && tenders.length === 0)
                ? ` No tender allows a ${name}.`
                : StringExtensions.EMPTY;

    return {
        summary: (batch ? `Opened a starting amount review for ${batch.shifts.length} open shifts`
            : `Opened a ${name} form for shift ${formatShiftKey(key.terminalId, key.shiftId)}`)
            + (defaults.amount !== undefined ? ` with ${defaults.amount} ${defaults.currency}` : StringExtensions.EMPTY)
            + ". Nothing is recorded until the associate reviews and submits it." + blocked,
        receipt: receipt,
        prompts: ["Show safe balances", "Show my shift's X report"]
    };
}

/** Checks the same public register and employee identities used by session-sensitive shift closing. */
async function verifyStartingAmountSessionAsync(
    context: IExtensionContext, batch: IAgentStartingAmountBatch, correlationId?: string
): Promise<IStoreRegister> {
    const staffId: string | undefined = await readLoggedOnStaffIdAsync(context, correlationId || batch.id);
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    if (register.shiftAttachmentKnown !== true || register.channelId !== batch.channelId || !isSameText(register.storeNumber, batch.storeNumber)
        || !isSameText(register.terminalId, batch.terminalId) || !staffId || staffId !== batch.staffId
        || register.shiftId !== batch.currentShiftId
        || (register.shiftTerminalId || register.terminalId) !== (batch.currentShiftTerminalId || batch.terminalId)) {
        throw new Error("The POS operator, register, store or attached shift changed. Open a new starting amount review.");
    }
    return register;
}

/** Prepares only explicitly selected members of a store-bound browsing card. */
export async function prepareStartingAmountsAsync(
    context: IExtensionContext, snapshot: IAgentShiftSnapshotReceipt, shifts: ReadonlyArray<IAgentShiftKey>
): Promise<IAgentCashMovementFormReceipt> {
    const scope: IAgentShiftListScope | undefined = snapshot.listScope;
    const register: IStoreRegister = await getCurrentRegisterAsync(context);
    if (!scope || snapshot.closeWorkflow || scope.channelId !== register.channelId
        || !isSameText(scope.storeNumber, register.storeNumber) || shifts.length === 0
        || shifts.some(shift => !scope.shifts.some(candidate => sameShiftKey(candidate, shift))
            || !snapshot.shifts.some(candidate => sameShiftKey(candidate, shift) && candidate.status === "Open"))) {
        throw new Error("Refresh the shift list and choose open shifts from this store.");
    }
    return (await showCashMovementFormAsync(context, {
        cashMovement: { movementType: "startingAmount" }, shifts: shifts.slice(), shiftScope: scope.employeeScope,
        shiftFilters: scope.shiftFilters
    })).receipt;
}

/** Records a reviewed set once. No rollback or automatic retry is possible across MCP writes. */
export async function recordStartingAmountsAsync(
    context: IExtensionContext,
    receipt: IAgentCashMovementFormReceipt,
    submissions: ReadonlyArray<IAgentCashMovementSubmission>,
    isActive: () => boolean
): Promise<ReadonlyArray<IAgentStartingAmountResult>> {
    const assertCurrentSession: () => void = capturePosSession();
    const batch: IAgentStartingAmountBatch | undefined = receipt.startingAmountBatch;
    if (!batch?.id || receipt.movementType !== "startingAmount" || submissions.length === 0) {
        throw new Error("Open a starting amount review and select at least one shift.");
    }
    const confirmed: IAgentCashMovementSubmission[] = submissions.map((submission, index) => {
        const amount: IAgentCashMovementAmount | undefined = submission.amounts?.[0];
        if (submission.movementType !== "startingAmount" || !isValidShiftKey(submission)
            || !batch.shifts.some(shift => sameShiftKey(shift, submission))
            || submissions.slice(0, index).some(previous => sameShiftKey(previous, submission))
            || submission.amounts?.length !== 1 || typeof amount?.amount !== "number" || !isFinite(amount.amount) || amount.amount < 0
            || receipt.currencies.indexOf(amount.currency) < 0 || amount.tenderTypeId
            || submission.counterpartyShift || submission.bagNumber || submission.recounts
            || (receipt.useAdvancedCashManagement
                ? !receipt.safes.some(safe => safe.safeNumber === submission.safeId)
                : !!submission.safeId)) {
            throw new Error("Review each selected shift, non-negative amount, store currency and required source safe before confirming.");
        }
        return { movementType: "startingAmount", terminalId: submission.terminalId, shiftId: submission.shiftId,
            amounts: [{ currency: amount.currency, amount: amount.amount }], safeId: submission.safeId };
    });
    if (submittedStartingAmountBatches.indexOf(batch.id) >= 0) {
        throw new Error("This starting amount review was already submitted. Check its results and shift reports; do not replay it.");
    }
    submittedStartingAmountBatches.push(batch.id);
    const results: IAgentStartingAmountResult[] = confirmed.map(shift => ({
        terminalId: shift.terminalId, shiftId: shift.shiftId, status: "notAttempted", message: "Not attempted."
    }));
    for (let index: number = 0; index < confirmed.length; index++) {
        const submission: IAgentCashMovementSubmission = confirmed[index];
        let writeStarted: boolean = false;
        try {
            if (!isActive()) {
                throw new Error("The form is no longer active. Remaining shifts were not attempted.");
            }
            const register: IStoreRegister = await verifyStartingAmountSessionAsync(context, batch, batch.id);
            assertCurrentSession();
            const open: IAgentShiftSummary[] = await readStoreShiftsAsync(context, register, ["Open"], false, batch.id);
            // Preflight the entire selection, then recheck each target immediately before its write.
            const targets: ReadonlyArray<IAgentShiftKey> = index === 0 ? confirmed : [submission];
            if (targets.some(target => open.filter(shift => sameShiftKey(shift, target) && shift.status === "Open").length !== 1)) {
                throw new Error("A selected shift is no longer open. Refresh and review the remaining shifts.");
            }
            await verifyStartingAmountSessionAsync(context, batch, batch.id);
            assertCurrentSession();
            if (!isActive()) {
                throw new Error("The form is no longer active. Remaining shifts were not attempted.");
            }
            const raw: any = await callStoreToolAsync(context, "record_cash_movement",
                buildCashMovementArgs(submission, batch.channelId), batch.id, {
                    assertCurrentSession: () => {
                        // The transport invokes this guard only before dispatch, so rejection is not an uncertain write.
                        writeStarted = false;
                        assertCurrentSession();
                        if (!isActive()) {
                            throw new Error("The form is no longer active. Remaining shifts were not attempted.");
                        }
                        writeStarted = true;
                    },
                    beforeDispatch: async () => {
                        writeStarted = false;
                        await verifyStartingAmountSessionAsync(context, batch, batch.id);
                    }
                });
            if (!isConfirmedCashMovement(raw, submission) || !isSameText(raw.channelCurrency, receipt.channelCurrency)) {
                throw new Error("Commerce did not return a matching recorded transaction. Verify this shift's report before any new attempt.");
            }
            results[index] = { ...results[index], status: "recorded", transactionId: raw.transactionId, message: undefined };
        } catch (error: unknown) {
            const message: string = error instanceof Error ? error.message : String(error);
            context.logger.logWarning(`Starting amounts stopped at ${formatShiftKey(submission.terminalId, submission.shiftId)}. ${message}`, batch.id);
            results[index] = { ...results[index], status: writeStarted ? "unknown" : "notAttempted", message: message };
            break;
        }
    }
    return results;
}

/**
 * Builds record_cash_movement's arguments from a submitted form.
 * @param submission The submission.
 * @param channelId The store's channel.
 * @returns The arguments.
 */
function buildCashMovementArgs(submission: IAgentCashMovementSubmission, channelId: number): Record<string, unknown> {
    const args: Record<string, unknown> = {
        channelId: channelId,
        targetType: "shift",
        movementType: submission.movementType,
        terminalId: submission.terminalId,
        shiftId: submission.shiftId,
        amounts: submission.amounts.map((line: { tenderTypeId?: string; currency: string; amount: number }) => {
            const amount: Record<string, unknown> = { currency: line.currency, amount: line.amount };
            if (line.tenderTypeId) {
                amount.tenderTypeId = line.tenderTypeId;
            }

            return amount;
        })
    };

    if (submission.safeId && (submission.movementType === "startingAmount" || submission.movementType === "floatEntry")) {
        args.source = { type: "safe", safeId: submission.safeId };
    } else if (submission.safeId && submission.movementType === "safeDrop") {
        args.destination = { type: "safe", safeId: submission.safeId };
    } else if (submission.counterpartyShift && submission.movementType === "tenderRemoval") {
        args.destination = {
            type: "shift",
            terminalId: submission.counterpartyShift.terminalId,
            shiftId: submission.counterpartyShift.shiftId
        };
    }

    if (submission.movementType === "bankDrop" && submission.bagNumber) {
        args.bagNumber = submission.bagNumber.trim();
    }

    if (submission.movementType === "tenderDeclaration" && submission.recounts && submission.recounts.length > 0) {
        args.recounts = submission.recounts.map((recount: { tenderTypeId: string; count: number }) =>
            ({ tenderTypeId: recount.tenderTypeId, count: recount.count }));
    }

    return args;
}

/** Checks the saved transaction identity and amounts against the associate's submission. */
function isConfirmedCashMovement(raw: any, submission: IAgentCashMovementSubmission): boolean {
    if (raw?.result !== "recorded" || typeof raw.transactionId !== "string" || !raw.transactionId.trim()
        || raw.movementType !== submission.movementType || raw.target?.type !== "shift"
        || typeof raw.target.terminalId !== "string" || !sameShiftKey(raw.target, submission)
        || typeof raw.operatingShift?.terminalId !== "string" || !sameShiftKey(raw.operatingShift, submission)
        || typeof raw.channelCurrency !== "string" || !raw.channelCurrency.trim()
        || !Array.isArray(raw.amounts) || raw.amounts.length === 0) {
        return false;
    }

    if (submission.safeId && (submission.movementType === "startingAmount" || submission.movementType === "floatEntry")
        && (raw.source?.type !== "safe" || !isSameText(readText(raw.source.safeId), submission.safeId))) {
        return false;
    }
    if (submission.safeId && submission.movementType === "safeDrop"
        && (raw.destination?.type !== "safe" || !isSameText(readText(raw.destination.safeId), submission.safeId))) {
        return false;
    }
    if (submission.counterpartyShift && submission.movementType === "tenderRemoval"
        && (raw.destination?.type !== "shift" || typeof raw.destination.terminalId !== "string"
            || !sameShiftKey(raw.destination, submission.counterpartyShift))) {
        return false;
    }

    const remaining: any[] = raw.amounts.slice();
    if (remaining.some(line => !line || typeof line.currency !== "string" || !line.currency.trim()
        || typeof line.amount !== "number" || !isFinite(line.amount)
        || typeof line.channelAmount !== "number" || !isFinite(line.channelAmount))) {
        return false;
    }
    for (const expected of submission.amounts) {
        let index: number = -1;
        for (let candidate: number = 0; candidate < remaining.length; candidate++) {
            const line: any = remaining[candidate];
            if (isSameText(line.currency, expected.currency) && line.amount === expected.amount
                && (!expected.tenderTypeId || isSameText(readText(line.tenderTypeId), expected.tenderTypeId))) {
                index = candidate;
                break;
            }
        }
        if (index < 0) {
            return false;
        }
        remaining.splice(index, 1);
    }
    return remaining.length === 0
        || (submission.movementType === "tenderDeclaration" && remaining.every(line => line.amount === 0 && line.channelAmount === 0));
}

/**
 * Records one cash movement the associate submitted. It is never retried: when a declared tender is
 * outside the store's allowed counting difference, the associate counts that tender again and submits
 * the declaration again.
 * @param context The POS extension context.
 * @param submission The submission.
 * @param correlationId The correlation identifier for logging.
 * @returns What recording did.
 */
export async function recordCashMovementAsync(
    context: IExtensionContext,
    submission: IAgentCashMovementSubmission,
    correlationId?: string
): Promise<IAgentCashMovementOutcome> {
    const assertCurrentSession: () => void = capturePosSession();
    if (CASH_MOVEMENT_TYPES.indexOf(submission.movementType) < 0) {
        throw new Error(`Unknown cash movement "${submission.movementType}".`);
    }

    if (!submission.amounts || submission.amounts.length === 0) {
        throw new Error("Enter at least one amount.");
    }

    if (submission.movementType === "bankDrop"
        && (!submission.bagNumber || submission.bagNumber.trim().length === 0 || submission.bagNumber.trim().length > MAX_BAG_NUMBER_LENGTH)) {
        throw new Error(`Enter a bank bag number of 1 to ${MAX_BAG_NUMBER_LENGTH} characters.`);
    }

    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertCurrentSession();
    let raw: any;
    try {
        raw = await callStoreToolAsync(context, "record_cash_movement", buildCashMovementArgs(submission, register.channelId), correlationId, { assertCurrentSession });
    } catch (error) {
        const message: string = (error as Error)?.message || StringExtensions.EMPTY;
        if (submission.movementType === "tenderDeclaration" && message.indexOf("MaxCountingDifferenceExceeded") >= 0) {
            const tender: RegExpExecArray | null = /tender '([^']+)'/.exec(message);
            return {
                result: "recountRequired",
                recountTenderTypeId: tender ? tender[1] : undefined,
                message: tender
                    ? `The count for tender ${tender[1]} is outside the allowed difference. Count it again and submit the declaration again.`
                    : "A tender's count is outside the allowed difference. Count the drawer again and submit the declaration again."
            };
        }

        throw error;
    }

    if (!isConfirmedCashMovement(raw, submission)) {
        throw new Error("Commerce did not return a matching recorded transaction. The outcome is unknown; check the shift report before trying again.");
    }

    return {
        result: "recorded",
        transactionId: readText(raw?.transactionId),
        channelCurrency: readText(raw?.channelCurrency),
        amounts: Array.isArray(raw?.amounts)
            ? raw.amounts.map((line: any) => ({
                tenderTypeId: readText(line?.tenderTypeId),
                currency: readText(line?.currency) ?? StringExtensions.EMPTY,
                amount: readNumber(line?.amount) ?? 0,
                channelAmount: readNumber(line?.channelAmount) ?? 0
            }))
            : []
    };
}

/**
 * Trims text to a length, or drops it when it is empty.
 * @param value The text.
 * @param maxLength The longest text to keep.
 * @returns The text, or undefined.
 */
function boundedText(value: unknown, maxLength: number): string | undefined {
    const text: string | undefined = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : undefined;
    if (!text) {
        return undefined;
    }

    return text.length <= maxLength ? text : `${text.substring(0, maxLength - 1)}\u2026`;
}

/**
 * Keeps the closing steps the agent built that have a title, up to twelve.
 * @param steps The agent's steps.
 * @returns The steps.
 */
function sanitizeClosingSteps(steps: unknown): IAgentClosingStep[] {
    const statuses: AgentClosingStepStatus[] = ["todo", "done", "attention", "info", "blocked"];
    const actions: AgentClosingStepAction[] = ["confirm", "declareTender", "reconcile", "close"];
    const result: IAgentClosingStep[] = [];
    if (!Array.isArray(steps)) {
        return result;
    }

    steps.forEach((step: any) => {
        const title: string | undefined = boundedText(step?.title, 80);
        if (!title || result.length >= MAX_CLOSING_STEPS) {
            return;
        }

        const status: AgentClosingStepStatus | undefined = statuses.filter((value: AgentClosingStepStatus) => isSameText(value, step?.status))[0];
        const action: AgentClosingStepAction | undefined = actions.filter((value: AgentClosingStepAction) => isSameText(value, step?.action))[0];
        result.push({
            title: title,
            detail: boundedText(step?.detail, 240),
            status: status ?? "todo",
            prompt: boundedText(step?.prompt, 120),
            action: action,
            actionLabel: boundedText(step?.actionLabel, 40),
            repeatActionLabel: boundedText(step?.repeatActionLabel, 40),
            source: boundedText(step?.source, 120)
        });
    });

    return result;
}

/**
 * Works out what the card can do on a step the agent built without saying: declare tender, review cash
 * lines, close the shift, or, for a step with nothing to send, let the associate tick it off.
 * @param step The step.
 * @returns The step with its action.
 */
function withClosingStepAction(step: IAgentClosingStep): IAgentClosingStep {
    if (step.action) {
        return step;
    }

    const action: AgentClosingStepAction | undefined = /declare/i.test(step.title)
        ? "declareTender"
        : /reconcil/i.test(step.title)
            ? "reconcile"
            : /^close\b|close (the |my |your )?shift/i.test(step.title)
                ? "close"
                : step.prompt ? undefined : "confirm";

    return action ? { ...step, action: action } : step;
}

/**
 * Builds the close confirmation for a shift from its report: which ways it can be closed, and what to
 * check first. close_shift closes an open shift fully or blind, and a blind-closed shift fully; a
 * suspended shift has to be resumed on a register first, and an invalid one recovered in POS.
 * @param report The shift's report.
 * @param phase The way the agent asked to close it, when it did.
 * @returns The confirmation.
 */
export function buildCloseShiftReceipt(report: IAgentShiftReportReceipt, phase?: AgentClosePhase): IAgentCloseShiftReceipt {
    return buildCloseShiftReceiptForShift({
        ...report,
        metrics: {
            voidCount: report.liveVoidCount ?? report.totals.voidTransactionCount,
            unreconciledLineCount: report.unreconciledLineCount,
            hasPendingOfflineTransactions: report.hasPendingOfflineTransactions
        }
    }, phase);
}

/**
 * Builds a close confirmation from shift metadata and any available checks, without requiring a report.
 * @param shift The exact shift and its known checks.
 * @param phase The requested close phase.
 * @returns The confirmation.
 */
function buildCloseShiftReceiptForShift(shift: IAgentShiftSummary, phase?: AgentClosePhase): IAgentCloseShiftReceipt {
    const allowed: AgentClosePhase[] = shift.status === "Open"
        ? ["close", "blindClose"]
        : shift.status === "BlindClosed" ? ["close"] : [];
    const blockedReason: string | undefined = allowed.length > 0
        ? undefined
        : shift.status === "Suspended"
            ? "This shift is suspended. Resume it on a register in POS first, then close it."
            : shift.status === "Invalid"
                ? "This shift is in an invalid state. Recover it on the POS terminal before closing it."
                : shift.status === "Closed"
                    ? "This shift is already closed."
                    : `A ${shift.status} shift cannot be closed.`;

    return {
        terminalId: shift.terminalId,
        shiftId: shift.shiftId,
        status: shift.status,
        staffId: shift.staffId,
        cashDrawer: shift.cashDrawer,
        openedAt: shift.openedAt,
        allowedPhases: allowed,
        defaultPhase: phase && allowed.indexOf(phase) >= 0 ? phase : allowed[0],
        voidCount: shift.metrics?.voidCount,
        unreconciledLineCount: shift.metrics?.unreconciledLineCount,
        hasPendingOfflineTransactions: shift.metrics?.hasPendingOfflineTransactions,
        blockedReason: blockedReason
    };
}

/** Intersects state, operation access and known ownership/shared-shift restrictions. */
function applyCloseAccess(shift: IAgentShiftSummary, access: IShiftAccess, requestedPhase?: AgentClosePhase): IAgentCloseShiftReceipt {
    const preview: IAgentCloseShiftReceipt = buildCloseShiftReceiptForShift(shift, requestedPhase);
    if (preview.blockedReason) {
        return preview;
    }
    if (requestedPhase === "blindClose" && shift.status !== "Open") {
        return { ...preview, allowedPhases: [], defaultPhase: undefined, blockedReason: "Only an open shift can be blind closed." };
    }
    const owns: boolean = !!access.staffId && (isSameText(shift.staffId, access.staffId) || isSameText(shift.currentStaffId, access.staffId));
    const sharedAllowed: boolean = !shift.isShared || access.manageShared;
    const allowed: AgentClosePhase[] = preview.allowedPhases.filter((phase: AgentClosePhase) =>
        sharedAllowed && (phase === "close"
            ? access.close === true && (owns || access.closeOthers)
            : access.blindClose === true && (owns || access.isManager)));
    let reason: string | undefined;
    if (requestedPhase && allowed.indexOf(requestedPhase) < 0) {
        reason = `You are not authorized to ${requestedPhase === "blindClose" ? "blind close" : "fully close"} this shift.`;
    } else if (allowed.length === 0) {
        reason = shift.status === "BlindClosed"
            ? "An employee with full-close permission must finish this shift."
            : "You are not authorized to close this shift.";
    }
    if (reason && (requestedPhase ? access[requestedPhase] === undefined
        : access.close === undefined || (shift.status === "Open" && access.blindClose === undefined))) {
        reason = "Closing permissions could not be verified. Refresh before trying again.";
    }
    return {
        ...preview,
        allowedPhases: reason ? [] : requestedPhase === "blindClose" ? ["blindClose"] : allowed,
        defaultPhase: reason ? undefined : requestedPhase || allowed[0],
        blockedReason: reason
    };
}

/** Metadata is required to target a close. Reports and reconciliation are optional review details. */
async function readClosePreviewAsync(
    context: IExtensionContext, register: IStoreRegister, key: IAgentShiftKey,
    phase: AgentClosePhase | undefined, correlationId: string | undefined, assertCurrentSession: () => void
): Promise<IAgentCloseShiftReceipt> {
    assertCurrentSession();
    const access: IShiftAccess = await readShiftAccessAsync(context, correlationId);
    assertCurrentSession();
    const shifts: IAgentShiftSummary[] = await readStoreShiftsAsync(context, register, [], false, correlationId, undefined, assertCurrentSession);
    assertCurrentSession();
    const shift: IAgentShiftSummary | undefined = shifts.filter((candidate: IAgentShiftSummary) => sameShiftKey(candidate, key))[0];
    if (!shift) {
        throw new Error(`Shift ${formatShiftKey(key.terminalId, key.shiftId)} is no longer available. Refresh the shifts before trying again.`);
    }
    const preview: IAgentCloseShiftReceipt = applyCloseAccess(shift, access, phase);
    preview.signOutOnClose = isRegisterShift(key, register);
    if (preview.blockedReason) {
        return preview;
    }
    await Promise.all([
        phase !== "blindClose" && access.printX === true
            ? readShiftReportAsync(context, register, key, true, correlationId, assertCurrentSession).then((report: IAgentShiftReportReceipt): void => {
                assertCurrentSession();
                preview.voidCount = report.liveVoidCount ?? report.totals.voidTransactionCount;
                preview.hasPendingOfflineTransactions = report.hasPendingOfflineTransactions;
            }).catch((error: unknown): void => {
                assertCurrentSession();
                context.logger.logWarning(`ShiftCashHelper: optional close-preview report failed. ${String(error)}`, correlationId);
                preview.reportWarning = "X-report details could not be loaded. They are not required to close this shift.";
            })
            : Promise.resolve(),
        callReconciliationAsync(context, register, [key], { action: "review", status: "pending" }, correlationId, assertCurrentSession)
            .then((result: { pendingLines?: unknown[] }): void => {
                assertCurrentSession();
                if (!Array.isArray(result?.pendingLines)) {
                    throw new Error("Cash reconciliation did not return pending lines.");
                }
                preview.unreconciledLineCount = result.pendingLines.length;
            }).catch((error: unknown): void => {
                assertCurrentSession();
                context.logger.logWarning(`ShiftCashHelper: close confirmation could not read cash lines. ${String(error)}`, correlationId);
            })
    ]);
    assertCurrentSession();
    return preview;
}

/**
 * Reads a shift before closing it and shows the close confirmation: its status, voids, cash lines
 * still to reconcile and offline transactions, and the ways it can be closed. Nothing is closed until
 * the associate confirms on the card.
 * @param context The POS extension context.
 * @param details The action details: terminalId and shiftId for another shift, and closePhase.
 * @param correlationId The correlation identifier for logging.
 * @returns The card.
 */
export async function showCloseShiftAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string
): Promise<IShiftCardResult<IAgentCloseShiftReceipt>> {
    const assertCurrentSession: () => void = capturePosSession();
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertCurrentSession();
    const key: IAgentShiftKey | undefined = await resolveShiftKeyAsync(context, details, register, correlationId, assertCurrentSession);
    assertCurrentSession();

    if (!key) {
        throw new Error("This register has no open shift. Say which shift (terminal and number) to close.");
    }

    const phase: AgentClosePhase = details?.closePhase === "blindClose" ? "blindClose" : "close";
    const receipt: IAgentCloseShiftReceipt = await readClosePreviewAsync(context, register, key, phase, correlationId, assertCurrentSession);
    assertCurrentSession();
    const label: string = formatShiftKey(receipt.terminalId, receipt.shiftId);
    const checks: string[] = [];
    if (receipt.voidCount) {
        checks.push(`${receipt.voidCount} voided sale(s)`);
    }

    if (receipt.unreconciledLineCount) {
        checks.push(`${receipt.unreconciledLineCount} cash line(s) not reconciled`);
    }

    if (receipt.hasPendingOfflineTransactions) {
        checks.push("offline transactions waiting to sync");
    }

    return {
        summary: receipt.blockedReason
            ? `Shift ${label} is ${receipt.status} and cannot be closed from the panel. ${receipt.blockedReason}`
            : `Ready to close shift ${label} (${receipt.status}); waiting for the associate to confirm on the card.`
                + (checks.length > 0 ? ` Check first: ${checks.join(", ")}.` : StringExtensions.EMPTY),
        receipt: receipt,
        prompts: []
    };
}

/** Reads the current operator so a completed close cannot sign out a different operator. */
async function readLoggedOnStaffIdAsync(context: IExtensionContext, correlationId: string): Promise<string | undefined> {
    const employee: ClientEntities.ICancelableDataResult<GetLoggedOnEmployeeClientResponse> =
        await context.runtime.executeAsync(new GetLoggedOnEmployeeClientRequest<GetLoggedOnEmployeeClientResponse>(correlationId));
    return employee.canceled ? undefined : readText(employee.data?.result?.StaffId);
}

/**
 * Closes a shift with close_shift after the associate confirms: a full close, or a blind close that
 * leaves full closing for later. Closing does not declare tender; Commerce validates the configured prerequisites. When the outcome is
 * unclear, read the shift again with get_store_shifts before trying again.
 * @param context The POS extension context.
 * @param shift The shift.
 * @param phase "close" or "blindClose".
 * @returns What closing did.
 */
export async function closeShiftAsync(context: IExtensionContext, shift: IAgentShiftKey, phase: AgentClosePhase): Promise<IAgentCloseShiftOutcome> {
    const assertCurrentSession: () => void = capturePosSession();
    if (phase !== "close" && phase !== "blindClose") {
        throw new Error("Choose a full close or a blind close.");
    }

    const terminalId: string | undefined = readText(shift?.terminalId);
    const shiftId: number | undefined = readNumber(shift?.shiftId);
    if (!terminalId || shiftId === undefined || shiftId <= 0) {
        throw new Error("Say which shift to close.");
    }

    const correlationId: string = context.logger.getNewCorrelationId();
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertCurrentSession();
    if (register.shiftAttachmentKnown !== true) {
        throw new Error("POS could not verify this register's attached shift. Refresh POS before closing a shift.");
    }
    const closesCurrentShift: boolean = isRegisterShift({ terminalId: terminalId, shiftId: shiftId }, register);
    const staffId: string | undefined = closesCurrentShift ? await readLoggedOnStaffIdAsync(context, correlationId) : undefined;
    assertCurrentSession();
    if (closesCurrentShift && !staffId) {
        throw new Error("POS could not verify the current operator. Sign in again before closing this shift.");
    }
    const raw: any = await callStoreToolAsync(context, "close_shift", {
        channelId: register.channelId,
        terminalId: terminalId,
        shiftId: shiftId,
        phase: phase
    }, correlationId, {
        assertCurrentSession,
        beforeDispatch: async () => {
            const current: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
            if (current.shiftAttachmentKnown !== true || current.channelId !== register.channelId
                || !isSameText(current.terminalId, register.terminalId) || current.shiftId !== register.shiftId
                || !isSameText(current.shiftTerminalId || current.terminalId, register.shiftTerminalId || register.terminalId)) {
                throw new Error("The POS shift attachment changed. Review the shift before closing.");
            }
        }
    });
    const closeResult: any = raw?.closeResult ?? raw?.CloseResult;
    const warnings: unknown = raw?.warnings ?? raw?.Warnings;
    const result: string = readText(raw?.result ?? raw?.Result) ?? StringExtensions.EMPTY;
    const status: string = shiftStatusName(raw?.shiftStatus ?? raw?.ShiftStatus ?? closeResult?.shiftStatus ?? closeResult?.ShiftStatus);
    if ((result !== "closed" && result !== "blindClosed" && result !== "alreadyClosed")
        || status !== (result === "blindClosed" ? "BlindClosed" : "Closed")
        || (phase === "close" && result === "blindClosed")
        || !isSameText(readText(raw?.terminalId ?? raw?.TerminalId) ?? terminalId, terminalId)
        || (readNumber(raw?.shiftId ?? raw?.ShiftId) ?? shiftId) !== shiftId) {
        throw new Error("Commerce did not confirm the requested shift's close outcome. Refresh its status before trying again.");
    }

    const outcome: IAgentCloseShiftOutcome = {
        result: result,
        terminalId: readText(raw?.terminalId ?? raw?.TerminalId) ?? terminalId,
        shiftId: readNumber(raw?.shiftId ?? raw?.ShiftId) ?? shiftId,
        status: status,
        transactionId: readText(closeResult?.transactionId ?? closeResult?.TransactionId),
        warnings: Array.isArray(warnings)
            ? warnings.map((warning: unknown) => readText(warning)).filter((warning: string | undefined): warning is string => warning !== undefined)
            : [],
        closedCurrentShift: closesCurrentShift,
        canRefresh: !closesCurrentShift
    };
    if (outcome.closedCurrentShift) {
        let signedOut: boolean = false;
        const closedMessage: string = status === "BlindClosed" ? "The shift is blind closed" : "The shift is closed";
        try {
            assertCurrentSession();
            const currentStaffId: string | undefined = await readLoggedOnStaffIdAsync(context, correlationId);
            const currentRegister: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
            assertCurrentSession();
            if (currentRegister.shiftAttachmentKnown !== true) {
                outcome.warnings = outcome.warnings.concat(`${closedMessage}. POS could not verify the attached shift, so automatic sign-out was skipped. Sign out of POS before continuing.`);
            } else if (!isRegisterShift(outcome, currentRegister) || currentRegister.channelId !== register.channelId
                || !isSameText(currentRegister.terminalId, register.terminalId) || !isSameText(currentStaffId, staffId)) {
                outcome.warnings = outcome.warnings.concat(`${closedMessage}. The POS session changed, so automatic sign-out was skipped.`);
            } else {
                const response: ClientEntities.ICancelableDataResult<LogOffOperationResponse> =
                    await context.runtime.executeAsync(new LogOffOperationRequest<LogOffOperationResponse>(correlationId));
                signedOut = !response.canceled;
                if (response.canceled) {
                    outcome.warnings = outcome.warnings.concat(`${closedMessage}, but sign-out was canceled. Sign out of POS before continuing.`);
                }
            }
        } catch (error: unknown) {
            context.logger.logError(`ShiftCashHelper: the shift closed, but POS sign-out failed. ${String(error)}`, correlationId);
            outcome.warnings = outcome.warnings.concat(`${closedMessage}, but POS could not sign you out. Sign out of POS before continuing; do not retry this close.`);
        }
        outcome.signedOut = signedOut;
        if (!signedOut) {
            try {
                assertCurrentSession();
                const currentStaffId: string | undefined = await readLoggedOnStaffIdAsync(context, correlationId);
                const currentRegister: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
                assertCurrentSession();
                outcome.canRefresh = currentRegister.shiftAttachmentKnown === true
                    && currentRegister.channelId === register.channelId
                    && isSameText(currentRegister.terminalId, register.terminalId)
                    && isSameText(currentStaffId, staffId);
            } catch (error: unknown) {
                context.logger.logError(`ShiftCashHelper: the confirmed close could not verify a surviving POS session. ${String(error)}`, correlationId);
                outcome.warnings = outcome.warnings.concat(`${closedMessage}. POS could not verify a session for refreshing the views. Sign in and refresh before continuing.`);
            }
        }
    }
    return outcome;
}

/**
 * Builds the closing steps card: the steps the agent built from the store's closing guidelines, or
 * sample steps when it had none, above the shift's current data read by POS. The shift's data decides
 * the reconcile and close steps' state, so the card and the Shifts view agree whoever built the steps.
 * @param context The POS extension context.
 * @param details The action details: closingSteps, and terminalId and shiftId for another shift.
 * @param correlationId The correlation identifier for logging.
 * @returns The card.
 */
export async function showClosingStepsAsync(
    context: IExtensionContext,
    details: IAgentActionDetails | undefined,
    correlationId?: string,
    assertActive?: () => void
): Promise<IShiftCardResult<IAgentClosingStepsReceipt>> {
    const assertCurrentSession: () => void = capturePosSession();
    const assertPreviewActive: () => void = (): void => {
        assertCurrentSession();
        assertActive?.();
    };
    assertPreviewActive();
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    assertPreviewActive();
    const key: IAgentShiftKey | undefined = await resolveShiftKeyAsync(context, details, register, correlationId, assertPreviewActive);
    assertPreviewActive();
    const facts: IAgentClosingFact[] = [];
    let pendingCount: number | undefined;
    let closeReceipt: IAgentCloseShiftReceipt | undefined;

    if (key) {
        closeReceipt = await readClosePreviewAsync(context, register, key, undefined, correlationId, assertPreviewActive);
        assertPreviewActive();
        pendingCount = closeReceipt.unreconciledLineCount;

        facts.push({ label: "Shift", value: formatShiftKey(key.terminalId, key.shiftId) });
        if (closeReceipt) {
            facts.push({ label: "Status", value: closeReceipt.status, tone: closeReceipt.status === "Open" ? "neutral" : "warning" });
            if (closeReceipt.openedAt) {
                facts.push({ label: "Opened", value: new Date(closeReceipt.openedAt).toLocaleString() });
            }

            if (closeReceipt.voidCount !== undefined) {
                facts.push({ label: "Voids so far", value: String(closeReceipt.voidCount) });
            }

            if (closeReceipt.hasPendingOfflineTransactions !== undefined) {
                facts.push({
                    label: "Offline transactions",
                    value: closeReceipt.hasPendingOfflineTransactions ? "Waiting to sync" : "None",
                    tone: closeReceipt.hasPendingOfflineTransactions ? "warning" : "success"
                });
            }
        }

        if (pendingCount !== undefined) {
            facts.push({
                label: "Cash lines to reconcile",
                value: String(pendingCount),
                tone: pendingCount > 0 ? "warning" : "success"
            });
        }
    }

    const agentSteps: IAgentClosingStep[] = sanitizeClosingSteps(details?.closingSteps?.steps);
    const steps: IAgentClosingStep[] = (agentSteps.length > 0
        ? agentSteps
        : DEFAULT_CLOSING_STEPS.map((step: IAgentClosingStep): IAgentClosingStep => ({ ...step })))
        .map(withClosingStepAction)
        .map((step: IAgentClosingStep): IAgentClosingStep => {
            // The shift's data decides these steps' state, whatever the agent's steps say.
            if (step.action === "reconcile") {
                return {
                    ...step,
                    status: pendingCount === 0 ? "done" : "attention",
                    detail: pendingCount === undefined
                        ? "Cash reconciliation could not be verified. Refresh before closing this shift."
                        : step.detail,
                    prompt: key
                        ? `Show cash lines to reconcile for shift ${key.shiftId} on terminal ${key.terminalId}`
                        : step.prompt
                };
            }

            if (step.action === "close" && closeReceipt) {
                return closeReceipt.blockedReason
                    ? { ...step, status: "blocked", detail: closeReceipt.blockedReason }
                    : step.status === "blocked" ? { ...step, status: "todo" } : step;
            }

            return step;
        });
    const source: string | undefined = boundedText(details?.closingSteps?.source, 120);
    const headline: string | undefined = boundedText(details?.closingSteps?.headline, 120)
        ?? (key ? `Closing shift ${formatShiftKey(key.terminalId, key.shiftId)}` : "This register has no open shift");
    const attention: number = steps.filter((step: IAgentClosingStep) => step.status === "attention").length;
    const blocked: boolean = steps.some((step: IAgentClosingStep) => step.status === "blocked");

    return {
        summary: (key ? `Showed ${steps.length} closing step(s) for shift ${formatShiftKey(key.terminalId, key.shiftId)}` : "This register has no open shift; showed the closing steps only")
            + (agentSteps.length > 0 ? ` from ${source ? `"${source}"` : "the store's guidelines"}` : " (sample steps: no store guidelines were sent)")
            + (attention > 0 ? `, ${attention} needing attention` : StringExtensions.EMPTY)
            + (pendingCount !== undefined ? `. ${pendingCount} cash line(s) are waiting to be reconciled.` : ".")
            + (blocked && closeReceipt?.blockedReason ? ` ${closeReceipt.blockedReason}` : StringExtensions.EMPTY),
        receipt: {
            headline: headline,
            terminalId: key?.terminalId,
            shiftId: key?.shiftId,
            facts: facts,
            steps: steps,
            source: source,
            closeShift: closeReceipt
        },
        prompts: key
            ? [
                `Show cash lines to reconcile for shift ${key.shiftId} on terminal ${key.terminalId}`,
                `Declare tender for shift ${key.shiftId} on terminal ${key.terminalId}`,
                `Show the X report for shift ${key.shiftId} on terminal ${key.terminalId}`,
                "Show safe balances"
            ]
            : ["Show cash lines to reconcile", "Declare tender for my shift", "Show my shift's X report", "Show safe balances"]
    };
}

/**
 * Keeps the reminder and alert rules the agent read from the store's guidelines that are valid, and
 * fills the rest from the sample defaults.
 * @param rules The agent's rules.
 * @returns The rules to use.
 */
export function sanitizeShiftAlertRules(rules: unknown): IAgentShiftAlertRules {
    const raw: any = rules || {};
    const time: string | undefined = readText(raw.closeReminderTime);
    const timeMatch: RegExpExecArray | null = time ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time) : null;
    const threshold: number | undefined = readNumber(raw.voidCountThreshold);

    return {
        closeReminderTime: timeMatch ? `${timeMatch[1].length === 1 ? "0" : ""}${timeMatch[1]}:${timeMatch[2]}` : DEFAULT_SHIFT_ALERT_RULES.closeReminderTime,
        closeReminderMessage: boundedText(raw.closeReminderMessage, 240) ?? DEFAULT_SHIFT_ALERT_RULES.closeReminderMessage,
        voidCountThreshold: threshold !== undefined && Math.floor(threshold) === threshold && threshold >= 1 && threshold <= 1000
            ? threshold
            : DEFAULT_SHIFT_ALERT_RULES.voidCountThreshold,
        voidMessage: boundedText(raw.voidMessage, 240) ?? DEFAULT_SHIFT_ALERT_RULES.voidMessage,
        source: boundedText(raw.source, 120) ?? (rules ? undefined : DEFAULT_SHIFT_ALERT_RULES.source)
    };
}

/**
 * Makes the operations the shift and cash cards run when the associate submits them.
 * @param context The POS extension context.
 * @returns The operations.
 */
export function createShiftOperations(context: IExtensionContext): IAgentShiftOperations {
    const assertCurrentSession: () => void = capturePosSession();
    return {
        prepareStartingAmountsAsync: async (snapshot, shifts) => {
            assertCurrentSession();
            return prepareStartingAmountsAsync(context, snapshot, shifts);
        },
        recordStartingAmountsAsync: async (receipt, submissions, isActive) => {
            assertCurrentSession();
            try {
                return await recordStartingAmountsAsync(context, receipt, submissions, isActive);
            } finally {
                notifyShiftDataChanged();
            }
        },
        reviewShiftSnapshotAsync: async (snapshot, includeClosed, filters) => {
            assertCurrentSession();
            return reviewShiftSnapshotAsync(context, snapshot, includeClosed, filters);
        },
        reviewShiftCloseWorkflowAsync: async (workflow) => {
            assertCurrentSession();
            return reviewShiftCloseWorkflowAsync(context, workflow);
        },
        prepareCloseShiftAsync: async (shift, phase) => {
            assertCurrentSession();
            return (await showCloseShiftAsync(context, { terminalId: shift.terminalId, shiftId: shift.shiftId, closePhase: phase })).receipt;
        },
        reviewCashLinesAsync: async (shifts) => {
            assertCurrentSession();
            return reviewCashLinesAsync(context, shifts, "pending");
        },
        reconcileCashLinesAsync: async (shifts: ReadonlyArray<IAgentShiftKey>, lineIds: ReadonlyArray<string>, description: string): Promise<IAgentCashReconciliationOutcome> => {
            assertCurrentSession();
            try {
                return await reconcileCashLinesAsync(context, shifts, lineIds, description);
            } finally {
                notifyShiftDataChanged();
            }
        },
        undoCashReconciliationAsync: async (shifts: ReadonlyArray<IAgentShiftKey>, lineIds: ReadonlyArray<string>): Promise<IAgentCashReconciliationOutcome> => {
            assertCurrentSession();
            try {
                return await undoCashReconciliationAsync(context, shifts, lineIds);
            } finally {
                notifyShiftDataChanged();
            }
        },
        recordCashMovementAsync: async (submission: IAgentCashMovementSubmission): Promise<IAgentCashMovementOutcome> => {
            assertCurrentSession();
            try {
                return await recordCashMovementAsync(context, submission);
            } finally {
                notifyShiftDataChanged();
            }
        },
        closeShiftAsync: async (shift: IAgentShiftKey, phase: AgentClosePhase): Promise<IAgentCloseShiftOutcome> => {
            assertCurrentSession();
            let outcome: IAgentCloseShiftOutcome | undefined;
            try {
                outcome = await closeShiftAsync(context, shift, phase);
                return outcome;
            } finally {
                if (!outcome?.closedCurrentShift || outcome.signedOut === false) {
                    notifyShiftDataChanged(outcome);
                }
            }
        }
    };
}
