/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * ShiftCards — the cards the panel shows for shift and cash requests, and the toasts that remind the
 * associate about their shift.
 *
 * Each card shows what POS read from the store tools for one request: the store's shifts, one shift's
 * X or Z report, the cash lines to reconcile, the safes, a cash movement form, or the steps to close a
 * shift. A card changes store data only when the associate submits it, through the operations POS
 * supplies; without them the cards are read-only. Shift-list filters, refreshes and close confirmations
 * run locally. Other prompt chips and row actions send a request to the agent as if the associate typed it.
 */

import * as React from "react";
import {
    Button,
    Checkbox,
    Dialog,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Field,
    FluentProvider,
    IdPrefixProvider,
    Input,
    Radio,
    RadioGroup,
    Select,
    Spinner,
    Tab,
    TabList,
    Textarea,
    makeStyles,
    mergeClasses,
    shorthands,
    tokens,
    webLightTheme
} from "@fluentui/react-components";
import {
    ArrowSyncRegular,
    CheckmarkCircleFilled,
    ChevronDownRegular,
    ChevronRightRegular,
    ClockAlarmRegular,
    DismissRegular,
    DocumentRegular,
    ErrorCircleRegular,
    InfoRegular,
    OpenRegular,
    SparkleRegular,
    WarningRegular
} from "@fluentui/react-icons";
import {
    AgentClosePhase,
    AgentReconciliationStatus,
    IAgentCashLine,
    IAgentCashMovementAmount,
    IAgentCashMovementFormReceipt,
    IAgentCashMovementOutcome,
    IAgentCashMovementSubmission,
    IAgentCashRecount,
    IAgentCashReconciliationGroup,
    IAgentCashReconciliationOutcome,
    IAgentCashReconciliationReceipt,
    IAgentClosingFact,
    IAgentClosingStep,
    IAgentClosingStepsReceipt,
    IAgentClosingStepsRequest,
    IAgentCloseShiftOutcome,
    IAgentCloseShiftReceipt,
    IAgentReportSection,
    IAgentSafeBalance,
    IAgentSafeSnapshotReceipt,
    IAgentShiftCloseWorkflow,
    IAgentShiftFilters,
    IAgentShiftKey,
    IAgentShiftMetrics,
    IAgentShiftOperations,
    IAgentShiftReportReceipt,
    IAgentShiftReportTotals,
    IAgentShiftSnapshotReceipt,
    IAgentShiftSummary,
    IAgentShiftTenderTotal,
    IAgentStartingAmountResult
} from "./agentContracts";
import { PANEL_WIDTH, getIsOpen, setIsOpen, subscribe } from "./panelState";
import {
    IShiftAlert,
    IShiftAlertAction,
    dismissShiftAlert,
    getShiftAlerts,
    requestShiftPrompt,
    subscribeToShiftAlerts
} from "./shiftAlertState";
import { canOpenShiftsView, openShiftsView, subscribeToShiftDataChanges } from "./shiftsViewState";
import { isFilterDate, localOpeningDay, matchesShiftCardFilters } from "./shiftFilters";

/**
 * The panel's layer: above view content but below the POS app bar (1008), dialogs (1020/1022) and the
 * header search overlays (1040/1050), so a toast never covers a modal or the command bar.
 */
const TOAST_Z_INDEX: number = 1007;

/** Keeps the toasts' Fluent identifiers apart from the panel's, which renders in the same document. */
const TOAST_FLUENT_ID_PREFIX: string = "contoso-shift-toasts-";

/** POS sets a tiny body font size, so the toasts set their own, as the panel does. */
const BASE_FONT_SIZE: string = "14px";

/** The most prompt chips shown under one card. */
const MAX_PROMPT_CHIPS: number = 6;

/** The longest bank bag number the store tools accept. */
const MAX_BAG_NUMBER_LENGTH: number = 30;

/** What the associate reads for each cash movement. */
const MOVEMENT_TITLES: { [movementType: string]: string } = {
    startingAmount: "Starting amount",
    floatEntry: "Float entry",
    tenderRemoval: "Tender removal",
    safeDrop: "Safe drop",
    bankDrop: "Bank drop",
    tenderDeclaration: "Tender declaration"
};

/** Orders shifts so the ones still in use come first. */
const SHIFT_STATUS_ORDER: ReadonlyArray<string> = ["open", "blindclosed", "suspended", "none", "invalid", "closed"];

const useStyles = makeStyles({
    card: {
        alignSelf: "stretch",
        display: "flex",
        flexDirection: "column",
        rowGap: "10px",
        ...shorthands.padding("12px"),
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusLarge),
        backgroundColor: tokens.colorNeutralBackground1,
        boxShadow: tokens.shadow4
    },

    header: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: "8px",
        rowGap: "4px",
        // Pulled out to the card edges so the divider under the header spans the whole card.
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

    rows: {
        display: "grid",
        gridTemplateColumns: "88px minmax(0, 1fr)",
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

    pageCard: {
        boxShadow: "none",
        ...shorthands.padding("16px", "16px", "12px"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium)
    },

    pageHeader: {
        marginLeft: 0,
        marginRight: 0,
        ...shorthands.padding("0"),
        ...shorthands.borderBottom("0", "none", "transparent")
    },

    pageTitle: {
        fontSize: tokens.fontSizeBase500,
        lineHeight: tokens.lineHeightBase500
    },

    progressLabel: {
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        fontWeight: tokens.fontWeightSemibold
    },

    stepRowPage: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) auto",
        columnGap: "12px",
        ...shorthands.padding("12px", "0")
    },

    stepAside: {
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
        rowGap: "6px"
    },

    stepPill: {
        fontSize: tokens.fontSizeBase100,
        lineHeight: tokens.lineHeightBase100
    },

    stepCitation: {
        display: "inline-flex",
        alignItems: "flex-start",
        columnGap: "4px",
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },

    stepCitationIcon: {
        flexShrink: 0,
        marginTop: "1px",
        fontSize: "14px"
    },

    shiftBlock: {
        display: "flex",
        flexDirection: "column",
        rowGap: "4px",
        ...shorthands.padding("12px"),
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground1
    },

    shiftBlockHeader: {
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        columnGap: "8px"
    },

    shiftBlockTitle: {
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase400,
        lineHeight: tokens.lineHeightBase400,
        fontWeight: tokens.fontWeightSemibold
    },

    shiftRows: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) auto",
        columnGap: "8px",
        rowGap: "2px",
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        color: tokens.colorNeutralForeground3
    },

    shiftRowValue: {
        color: tokens.colorNeutralForeground1,
        fontWeight: tokens.fontWeightSemibold,
        textAlign: "right"
    },

    blockerText: {
        color: tokens.colorPaletteRedForeground1,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },

    dialogBody: {
        display: "flex",
        flexDirection: "column",
        rowGap: "10px"
    },

    /* The dialog renders outside the view, under POS's tiny body font size, so it sets its own. */
    dialogSurface: {
        fontSize: BASE_FONT_SIZE,
        maxWidth: "520px"
    },

    progressBarSuccess: {
        backgroundColor: tokens.colorPaletteGreenBackground3
    },

    note: {
        display: "flex",
        alignItems: "flex-start",
        columnGap: "6px",
        ...shorthands.padding("8px", "10px"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground3,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },

    noteWarning: {
        backgroundColor: tokens.colorStatusWarningBackground1,
        color: tokens.colorNeutralForeground1
    },

    noteSuccess: {
        backgroundColor: tokens.colorStatusSuccessBackground1,
        color: tokens.colorNeutralForeground1
    },

    noteIcon: {
        flexShrink: 0,
        marginTop: "1px",
        fontSize: "16px"
    },

    noteIconWarning: {
        color: tokens.colorStatusWarningForeground3
    },

    noteIconSuccess: {
        color: tokens.colorStatusSuccessForeground1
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

    listItemHighlight: {
        backgroundColor: tokens.colorStatusSuccessBackground1
    },

    itemMain: {
        flexGrow: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        rowGap: "2px"
    },

    itemTitle: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: "6px",
        rowGap: "2px",
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        fontWeight: tokens.fontWeightSemibold
    },

    itemMeta: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        overflowWrap: "anywhere"
    },

    itemAmount: {
        flexShrink: 0,
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        fontWeight: tokens.fontWeightSemibold,
        fontVariantNumeric: "tabular-nums"
    },

    itemActions: {
        display: "flex",
        flexWrap: "wrap",
        columnGap: "4px",
        rowGap: "4px",
        marginTop: "4px"
    },

    smallButton: {
        minWidth: 0,
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightRegular
    },

    sectionTitle: {
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        fontWeight: tokens.fontWeightSemibold,
        textTransform: "uppercase",
        letterSpacing: "0.04em"
    },

    totalsGrid: {
        display: "grid",
        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        columnGap: "16px",
        rowGap: "6px",
        fontSize: tokens.fontSizeBase200
    },

    totalCell: {
        display: "flex",
        justifyContent: "space-between",
        columnGap: "8px",
        minWidth: 0
    },

    table: {
        width: "100%",
        borderCollapse: "collapse",
        fontSize: tokens.fontSizeBase200,
        fontVariantNumeric: "tabular-nums",
        "& th": {
            ...shorthands.padding("4px", "0"),
            color: tokens.colorNeutralForeground3,
            fontWeight: tokens.fontWeightRegular,
            textAlign: "left"
        },
        "& td": {
            ...shorthands.padding("4px", "0"),
            ...shorthands.borderTop("1px", "solid", tokens.colorNeutralStroke2),
            color: tokens.colorNeutralForeground1
        },
        "& th + th, & td + td": {
            paddingLeft: "8px",
            textAlign: "right"
        }
    },

    over: {
        color: tokens.colorStatusSuccessForeground1
    },

    short: {
        color: tokens.colorStatusDangerForeground1
    },

    preformatted: {
        ...shorthands.margin("0"),
        ...shorthands.padding("10px"),
        maxHeight: "320px",
        ...shorthands.overflow("auto"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground2,
        color: tokens.colorNeutralForeground1,
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: "12px",
        lineHeight: "1.35",
        whiteSpace: "pre"
    },

    toggle: {
        alignSelf: "flex-start",
        minWidth: 0,
        paddingLeft: "0",
        fontSize: tokens.fontSizeBase200
    },

    footer: {
        display: "flex",
        flexDirection: "column",
        rowGap: "8px",
        ...shorthands.padding("10px", "0", "2px"),
        ...shorthands.borderTop("1px", "solid", tokens.colorNeutralStroke2)
    },

    footerTotals: {
        display: "flex",
        alignItems: "baseline",
        justifyContent: "space-between",
        columnGap: "8px",
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300
    },

    footerTotal: {
        flexShrink: 0,
        color: tokens.colorNeutralForeground1,
        fontWeight: tokens.fontWeightSemibold,
        textAlign: "right"
    },

    footerButtons: {
        display: "flex",
        columnGap: "8px"
    },

    primaryButton: {
        flexGrow: 1,
        minWidth: 0
    },

    error: {
        color: tokens.colorStatusDangerForeground1,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200
    },

    selectAll: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: "8px"
    },

    form: {
        display: "flex",
        flexDirection: "column",
        rowGap: "10px"
    },

    filterDates: {
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(9rem, 1fr))",
        gap: tokens.spacingHorizontalS
    },

    filterDateInput: {
        minWidth: 0,
        width: "100%"
    },

    tenderRow: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) 132px",
        columnGap: "8px",
        alignItems: "center",
        fontSize: tokens.fontSizeBase200
    },

    currencyCode: {
        whiteSpace: "nowrap",
        flexShrink: 0
    },

    recountTender: {
        color: tokens.colorStatusWarningForeground3,
        fontWeight: tokens.fontWeightSemibold
    },

    chips: {
        alignSelf: "stretch",
        display: "flex",
        flexWrap: "wrap",
        columnGap: "6px",
        rowGap: "6px"
    },

    chip: {
        minWidth: 0,
        maxWidth: "100%",
        height: "auto",
        minHeight: "28px",
        ...shorthands.padding("4px", "10px"),
        ...shorthands.borderRadius(tokens.borderRadiusCircular),
        ...shorthands.borderColor(tokens.colorNeutralStroke2),
        backgroundColor: tokens.colorNeutralBackground1,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        fontWeight: tokens.fontWeightRegular,
        textAlign: "left",
        whiteSpace: "normal"
    },

    facts: {
        display: "flex",
        flexWrap: "wrap",
        columnGap: "6px",
        rowGap: "6px"
    },

    fact: {
        display: "flex",
        flexDirection: "column",
        minWidth: "96px",
        ...shorthands.padding("6px", "10px"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground2
    },

    factSuccess: {
        backgroundColor: tokens.colorStatusSuccessBackground1
    },

    factWarning: {
        backgroundColor: tokens.colorStatusWarningBackground1
    },

    factLabel: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase100,
        lineHeight: tokens.lineHeightBase100
    },

    factValue: {
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        fontWeight: tokens.fontWeightSemibold,
        overflowWrap: "anywhere"
    },

    stepIcon: {
        flexShrink: 0,
        marginTop: "2px",
        fontSize: "18px",
        color: tokens.colorNeutralForeground3
    },

    stepDone: {
        color: tokens.colorStatusSuccessForeground1
    },

    stepAttention: {
        color: tokens.colorStatusWarningForeground3
    },

    stepInfo: {
        color: tokens.colorBrandForeground1
    },

    stepDoneTitle: {
        color: tokens.colorNeutralForeground3,
        textDecorationLine: "line-through"
    },

    stepBlocked: {
        color: tokens.colorStatusDangerForeground1
    },

    stepSource: {
        color: tokens.colorNeutralForeground4,
        fontSize: tokens.fontSizeBase100,
        lineHeight: tokens.lineHeightBase100,
        fontStyle: "italic"
    },

    progressTrack: {
        height: "4px",
        ...shorthands.borderRadius(tokens.borderRadiusCircular),
        backgroundColor: tokens.colorNeutralBackground3,
        ...shorthands.overflow("hidden")
    },

    progressBar: {
        height: "100%",
        backgroundColor: tokens.colorBrandBackground
    },

    metrics: {
        display: "grid",
        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
        columnGap: "6px",
        rowGap: "6px",
        marginTop: "6px"
    },

    metric: {
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        ...shorthands.padding("4px", "8px"),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground2
    },

    metricWarning: {
        backgroundColor: tokens.colorStatusWarningBackground1
    },

    sectionRows: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) auto",
        columnGap: "12px",
        rowGap: "4px",
        fontSize: tokens.fontSizeBase200,
        fontVariantNumeric: "tabular-nums",
        "& > span:nth-child(even)": {
            textAlign: "right"
        }
    },

    sectionBlock: {
        display: "flex",
        flexDirection: "column",
        rowGap: "6px",
        ...shorthands.padding("8px", "0", "0"),
        ...shorthands.borderTop("1px", "solid", tokens.colorNeutralStroke2)
    },

    embedded: {
        display: "flex",
        flexDirection: "column",
        rowGap: "10px",
        ...shorthands.padding("10px"),
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        backgroundColor: tokens.colorNeutralBackground2
    },

    toastSource: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase100,
        lineHeight: tokens.lineHeightBase100,
        fontStyle: "italic"
    },

    toastStack: {
        position: "fixed",
        bottom: "16px",
        zIndex: TOAST_Z_INDEX,
        display: "flex",
        flexDirection: "column",
        rowGap: "8px",
        width: "min(360px, calc(100vw - 32px))",
        // Only the toasts take taps; the space between them leaves POS usable.
        pointerEvents: "none",
        backgroundColor: "transparent",
        fontSize: BASE_FONT_SIZE,
        lineHeight: tokens.lineHeightBase300
    },

    toast: {
        pointerEvents: "auto",
        display: "flex",
        alignItems: "flex-start",
        columnGap: "10px",
        ...shorthands.padding("12px", "8px", "12px", "12px"),
        ...shorthands.borderRadius(tokens.borderRadiusLarge),
        ...shorthands.borderLeft("4px", "solid", tokens.colorBrandStroke1),
        backgroundColor: tokens.colorNeutralBackground1,
        boxShadow: tokens.shadow16
    },

    toastWarning: {
        ...shorthands.borderLeft("4px", "solid", tokens.colorStatusWarningBorderActive)
    },

    toastIcon: {
        flexShrink: 0,
        marginTop: "2px",
        fontSize: "20px",
        color: tokens.colorBrandForeground1
    },

    toastIconWarning: {
        color: tokens.colorStatusWarningForeground3
    },

    toastBody: {
        flexGrow: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        rowGap: "4px"
    },

    toastTitle: {
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase300,
        fontWeight: tokens.fontWeightSemibold
    },

    toastMessage: {
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        overflowWrap: "anywhere"
    },

    toastActions: {
        display: "flex",
        flexWrap: "wrap",
        columnGap: "6px",
        rowGap: "6px",
        marginTop: "4px"
    }
});

/**
 * Formats an amount in the store's currency, falling back to two decimals.
 * @param amount The amount.
 * @param formatCurrency The store's formatter, when POS supplied one.
 * @returns The text.
 */
export function formatAmount(amount: number, formatCurrency?: (amount: number) => string): string {
    if (formatCurrency) {
        try {
            return formatCurrency(amount);
        } catch {
            // Falls through to the plain format.
        }
    }

    return amount.toFixed(2);
}

/**
 * Formats an amount in a named currency, or in the store's currency when none is named.
 * @param amount The amount.
 * @param currency The ISO currency code, when known.
 * @param formatCurrency The store's formatter, when POS supplied one.
 * @param storeCurrency The store's currency, which the store formatter is used for.
 * @returns The text.
 */
export function formatMoney(amount: number, currency: string | undefined, formatCurrency?: (amount: number) => string, storeCurrency?: string): string {
    if (!currency || (storeCurrency && sameText(currency, storeCurrency) && formatCurrency)) {
        return formatAmount(amount, formatCurrency);
    }

    try {
        return new Intl.NumberFormat(undefined, { style: "currency", currency: currency }).format(amount);
    } catch {
        return `${amount.toFixed(2)} ${currency}`;
    }
}

/**
 * Formats a date and time from the store tools for the associate.
 * @param value The ISO date.
 * @param includeYear Whether to include the year when comparing opening dates.
 * @returns The text, or undefined when there is no date.
 */
export function formatDateTime(value: string | undefined, includeYear?: boolean): string | undefined {
    if (!value) {
        return undefined;
    }

    const date: Date = new Date(value);
    if (isNaN(date.getTime())) {
        return value;
    }

    return date.toLocaleString(undefined, {
        year: includeYear ? "numeric" : undefined, month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
    });
}

/**
 * Compares two codes without regard to case.
 * @param left One code.
 * @param right The other.
 * @returns True when they match.
 */
export function sameText(left: string | undefined, right: string | undefined): boolean {
    return left !== undefined && right !== undefined && left.toLowerCase() === right.toLowerCase();
}

/**
 * Turns a shift status from the store tools into words.
 * @param status The status, for example BlindClosed.
 * @returns The text, for example Blind closed.
 */
export function statusText(status: string): string {
    const words: string = status.replace(/([a-z])([A-Z])/g, "$1 $2");
    return words.charAt(0).toUpperCase() + words.substring(1).toLowerCase();
}

/**
 * Names one shift the way the associate reads it.
 * @param terminalId The terminal the shift was opened on.
 * @param shiftId The shift.
 * @returns The text.
 */
export function shiftName(terminalId: string | undefined, shiftId: number | string | undefined): string {
    return `${terminalId || "?"}/${shiftId === undefined ? "?" : shiftId}`;
}

/**
 * Formats a reading time as "Read at ...".
 * @param readAt The ISO time.
 * @returns The text.
 */
export function readAtText(readAt: string | undefined): string {
    const time: string | undefined = formatDateTime(readAt);
    return time ? `Read ${time}` : "Read just now";
}

/** Sentences for Commerce runtime errors the store tools return as codes. */
const RUNTIME_ERROR_TEXT: { [code: string]: string } = {
    CashMovementCurrencyUnsupported: "This tender and currency combination is not supported by the store. Reopen the form to load current settings, then enter amounts only for the currencies shown.",
    ShiftHasUnreconciledLines: "This store requires every cash line on the shift to be reconciled before the shift closes. Reconcile the cash lines, then close again.",
    ShiftCloseStatusNotSupported: "Only an open or blind closed shift can be closed.",
    CashDrawerHasAnOpenShift: "This cash drawer already has an open shift."
};

/**
 * Turns an error into a sentence for the associate.
 * @param error The error.
 * @returns The text.
 */
export function errorText(error: unknown): string {
    const message: string | undefined = (error as Error)?.message;
    if (!message || message.length === 0) {
        return "Something went wrong. Try again.";
    }

    const known: string[] = Object.keys(RUNTIME_ERROR_TEXT).filter((code: string) => message.indexOf(code) >= 0);
    return known.length > 0 ? known.map((code: string) => RUNTIME_ERROR_TEXT[code]).join(" ") : message;
}

/** The tones a note can have. */
export type NoteTone = "info" | "warning" | "success";

/**
 * A short note inside a card.
 * @param props The tone and text.
 * @returns The note.
 */
export function Note(props: { tone?: NoteTone; children: React.ReactNode }): JSX.Element {
    const styles = useStyles();
    const tone: NoteTone = props.tone || "info";
    return (
        <div
            className={mergeClasses(styles.note, tone === "warning" && styles.noteWarning, tone === "success" && styles.noteSuccess)}
            role={tone === "warning" ? "alert" : undefined}
        >
            {tone === "warning"
                ? <WarningRegular className={mergeClasses(styles.noteIcon, styles.noteIconWarning)} aria-hidden="true" />
                : tone === "success"
                    ? <CheckmarkCircleFilled className={mergeClasses(styles.noteIcon, styles.noteIconSuccess)} aria-hidden="true" />
                    : <InfoRegular className={styles.noteIcon} aria-hidden="true" />}
            <span>{props.children}</span>
        </div>
    );
}

/** What the prompt chips need. */
export interface IPromptChipsProps {
    prompts?: ReadonlyArray<string>;
    /** Sends a prompt as if the associate had typed it. */
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
}

/**
 * Follow-up requests the associate can tap instead of typing.
 * @param props The prompts.
 * @returns The chips, or nothing when there are none.
 */
export function PromptChips(props: IPromptChipsProps): JSX.Element | null {
    const styles = useStyles();
    const prompts: string[] = (props.prompts || [])
        .filter((prompt: string, index: number, all: ReadonlyArray<string>) => !!prompt && all.indexOf(prompt) === index)
        .slice(0, MAX_PROMPT_CHIPS);
    if (prompts.length === 0) {
        return null;
    }

    return (
        <div className={styles.chips} role="group" aria-label="Suggested requests">
            {prompts.map((prompt: string) => (
                <Button
                    key={prompt}
                    className={styles.chip}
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
    );
}

/**
 * Picks the pill style for a shift status.
 * @param styles The card styles.
 * @param status The status.
 * @returns The class.
 */
function statusPillClass(styles: ReturnType<typeof useStyles>, status: string): string {
    const key: string = status.toLowerCase();
    return mergeClasses(
        styles.pill,
        key === "open" && styles.pillSuccess,
        key === "suspended" && styles.pillWarning,
        (key === "blindclosed" || key === "invalid") && styles.pillDanger);
}

/**
 * A shift's status as a coloured pill.
 * @param props The status, for example BlindClosed.
 * @returns The pill.
 */
export function ShiftStatusPill(props: { status: string }): JSX.Element {
    const styles = useStyles();
    return <span className={statusPillClass(styles, props.status)}>{statusText(props.status)}</span>;
}

/** What the shift snapshot card needs. */
export interface IShiftSnapshotCardProps {
    receipt: IAgentShiftSnapshotReceipt;
    formatCurrency?: (amount: number) => string;
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
    /** Opens an in-place preview within an explicit closing workflow. */
    onClose?: (shift: IAgentShiftKey, phase: AgentClosePhase) => void;
    /** Drops the outer frame when hosted inside the workflow card. */
    embedded?: boolean;
    /** Loads recent closed history in place, retaining the host card's filters. */
    onIncludeClosed?: () => void;
    /** Explains an empty locally filtered selection without claiming the whole store is clear. */
    emptyMessage?: string;
}

/**
 * Says why a shift needs the associate's attention before the store can close for the day.
 * @param shift The shift.
 * @returns The reason, or undefined when nothing is in the way.
 */
export function shiftBlockerText(shift: IAgentShiftSummary): string | undefined {
    switch (shift.status.toLowerCase()) {
        case "suspended":
            return "Suspended, so it still holds the drawer. Resume it on a register to close it.";
        case "invalid":
            return "Invalid. Resolve it in Manage shifts on the POS terminal before the register can open a new shift.";
        default:
            break;
    }

    if (shift.metrics?.hasPendingOfflineTransactions) {
        return "Has offline transactions that have not synced. Sync POS before closing.";
    }

    if (sameText(shift.status, "blindclosed")) {
        return shift.closePermissionNote ? `Blind closed. ${shift.closePermissionNote}` : "Blind closed. Close it fully to finish the shift.";
    }

    return undefined;
}

/**
 * Builds the primary and additional metadata rows shown directly on one shift.
 * @param shift The shift.
 * @param formatCurrency The store's formatter, when POS supplied one.
 * @returns The rows.
 */
function shiftRows(
    shift: IAgentShiftSummary,
    formatCurrency?: (amount: number) => string
): { main: Array<[string, string, boolean?]>; more: Array<[string, string, boolean?]> } {
    const main: Array<[string, string, boolean?]> = [];
    const more: Array<[string, string, boolean?]> = [];
    const metrics: IAgentShiftMetrics | undefined = shift.metrics;
    const status: string = shift.status.toLowerCase();

    if (shift.staffId) {
        main.push(["Operator", shift.staffId]);
    }
    const opened: string | undefined = formatDateTime(shift.openedAt, true);
    if (opened) {
        main.push(["Opened", opened]);
    }
    if (metrics?.salesTotal !== undefined) {
        main.push(["Sales", formatAmount(metrics.salesTotal, formatCurrency)]);
    }
    if (metrics?.voidCount !== undefined || metrics?.returnsTotal !== undefined) {
        main.push([
            "Voids / returns",
            `${metrics?.voidCount === undefined ? "\u2014" : metrics.voidCount} / ${metrics?.returnsTotal === undefined ? "\u2014" : formatAmount(metrics.returnsTotal, formatCurrency)}`
        ]);
    }
    if (metrics?.unreconciledLineCount !== undefined && metrics.unreconciledLineCount > 0) {
        main.push(["Unreconciled lines", String(metrics.unreconciledLineCount), true]);
    }

    if (shift.currentStaffId && !sameText(shift.currentStaffId, shift.staffId)) {
        more.push(["Now used by", shift.currentStaffId]);
    }
    if (shift.currentTerminalId && !sameText(shift.currentTerminalId, shift.terminalId)) {
        more.push(["In use on", shift.currentTerminalId]);
    }
    if (shift.isShared) {
        more.push(["Shared", "Yes"]);
    }
    if (metrics?.saleCount !== undefined) {
        more.push(["Sales count", String(metrics.saleCount)]);
    }
    if (metrics?.unreconciledLineCount === 0) {
        more.push(["Unreconciled lines", "0"]);
    }
    if (metrics?.hasPendingOfflineTransactions !== undefined) {
        more.push(["Offline transactions", metrics.hasPendingOfflineTransactions ? "Waiting to sync" : "None", metrics.hasPendingOfflineTransactions]);
    }
    const closedAt: string | undefined = formatDateTime(shift.closedAt || (status === "closed" ? shift.statusChangedAt : undefined), true);
    if (closedAt) {
        more.push(["Closed", closedAt]);
    } else if (shift.statusChangedAt && status !== "open") {
        more.push(["Status changed", formatDateTime(shift.statusChangedAt, true) || shift.statusChangedAt]);
    }

    return { main: main, more: more };
}

/**
 * The store's shifts, one block per register with this register's shift first: who opened it and
 * when, its sales and voids, what blocks closing it, and the actions its status allows.
 * @param props The shifts.
 * @returns The card.
 */
export function ShiftSnapshotCard(props: IShiftSnapshotCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentShiftSnapshotReceipt = props.receipt;
    const isCurrent = (shift: IAgentShiftSummary): boolean =>
        receipt.currentShiftId !== undefined && shift.shiftId === receipt.currentShiftId
        && sameText(shift.terminalId, receipt.currentShiftTerminalId || receipt.terminalId);
    const rank = (shift: IAgentShiftSummary): number => {
        const index: number = SHIFT_STATUS_ORDER.indexOf(shift.status.toLowerCase());
        return isCurrent(shift) ? -1 : index < 0 ? SHIFT_STATUS_ORDER.length : index;
    };
    const shifts: IAgentShiftSummary[] = receipt.shifts.slice().sort((left: IAgentShiftSummary, right: IAgentShiftSummary) =>
        rank(left) - rank(right) || (right.openedAt || "").localeCompare(left.openedAt || ""));
    const terminals: string[] = receipt.shifts
        .map((shift: IAgentShiftSummary) => (shift.terminalId || "").toLowerCase())
        .filter((terminal: string, index: number, all: string[]) => all.indexOf(terminal) === index);
    const selling: string[] = receipt.shifts
        .filter((shift: IAgentShiftSummary) => sameText(shift.status, "open"))
        .map((shift: IAgentShiftSummary) => (shift.terminalId || "").toLowerCase())
        .filter((terminal: string, index: number, all: string[]) => all.indexOf(terminal) === index);
    const blockerCount: number = receipt.shifts.filter((shift: IAgentShiftSummary) => shiftBlockerText(shift) !== undefined).length;
    const headline: string = `${selling.length} of ${terminals.length} register${terminals.length === 1 ? "" : "s"} selling`
        + (blockerCount > 0 ? ` \u00b7 ${blockerCount} blocker${blockerCount === 1 ? "" : "s"} to clear.` : ".");
    const button = (label: string, prompt: string, primary?: boolean, icon?: JSX.Element, onClick?: () => void): JSX.Element => (
        <Button
            key={label}
            className={styles.smallButton}
            size="small"
            appearance={primary ? "primary" : "outline"}
            icon={icon}
            disabled={props.disabled}
            onClick={onClick || (() => props.onPrompt(prompt))}
        >
            {label}
        </Button>
    );

    return (
        <div className={props.embedded ? undefined : styles.card} data-message-card="">
            <div className={styles.header}>
                <span className={styles.headerTitle}>
                    {receipt.closeWorkflow
                        ? `${shifts.length} shift${shifts.length === 1 ? "" : "s"} remaining to ${receipt.closeWorkflow.phase === "blindClose" ? "blind close" : "close"}`
                        : shifts.length > 0 ? headline : "Store shifts"}
                    <span className={styles.subtitle}>
                        {receipt.storeNumber ? `Store ${receipt.storeNumber} \u00b7 ` : ""}{readAtText(receipt.readAt)}
                    </span>
                </span>
            </div>
            {shifts.length === 0 ? (
                <Note>
                    {props.emptyMessage || (receipt.closeWorkflow ? "No remaining shifts from this request."
                        : "No shifts match this list's original selection and filters.")}
                </Note>
            ) : (
                <div className={styles.list} role="list">
                    {shifts.map((shift: IAgentShiftSummary) => {
                        const key: string = `${shift.terminalId}/${shift.shiftId}`;
                        const status: string = shift.status.toLowerCase();
                        const where: string = `shift ${shift.shiftId} on terminal ${shift.terminalId}`;
                        const rows = shiftRows(shift, props.formatCurrency);
                        const blocker: string | undefined = shiftBlockerText(shift);
                        const offline: boolean = !!shift.metrics?.hasPendingOfflineTransactions;
                        const reportIcon: JSX.Element = <DocumentRegular />;
                        const actions: JSX.Element[] = [];
                        const closeButton = (phase: AgentClosePhase, primary?: boolean): JSX.Element => button(
                            phase === "blindClose" ? "Blind close" : "Full close", "", primary, undefined, () => {
                                if (props.onClose) {
                                    props.onClose(shift, phase);
                                }
                            });
                        switch (status) {
                            case "open":
                                if (!receipt.closeWorkflow && shift.canReadReport) {
                                    actions.push(button("X report", `Show the X report for ${where}`, false, reportIcon));
                                }
                                if (props.onClose && shift.allowedClosePhases?.includes("blindClose")) {
                                    actions.push(closeButton("blindClose"));
                                }
                                if (props.onClose && shift.allowedClosePhases?.includes("close") && receipt.closeWorkflow?.phase !== "blindClose") {
                                    actions.push(closeButton("close", !offline));
                                }
                                if (!receipt.closeWorkflow) {
                                    actions.push(button("Reconcile", `Show cash lines to reconcile for ${where}`));
                                }
                                break;
                            case "blindclosed":
                                if (!receipt.closeWorkflow) {
                                    if (shift.canReadReport) {
                                        actions.push(button("X report", `Show the X report for ${where}`, false, reportIcon));
                                    }
                                    actions.push(button("Reconcile", `Show cash lines to reconcile for ${where}`));
                                }
                                if (props.onClose && shift.allowedClosePhases?.includes("close")) {
                                    actions.push(closeButton("close", true));
                                }
                                break;
                            case "closed":
                                if (shift.canReadReport) {
                                    actions.push(button("Z report", `Show the Z report for ${where}`, false, reportIcon));
                                }
                                actions.push(button("Reconcile", `Show cash lines to reconcile for ${where}`));
                                break;
                            case "suspended":
                            case "invalid":
                                if (!receipt.closeWorkflow && shift.canReadReport) {
                                    actions.push(button("X report", `Show the X report for ${where}`, false, reportIcon));
                                }
                                break;
                            default:
                                break;
                        }
                        if (!receipt.closeWorkflow && isCurrent(shift) && status === "open") {
                            actions.push(button("Closing steps", "Help me close my shift"));
                        }

                        const renderRows = (values: Array<[string, string, boolean?]>): JSX.Element => (
                            <div className={styles.shiftRows}>
                                {values.map((row: [string, string, boolean?]) => (
                                    <React.Fragment key={row[0]}>
                                        <span>{row[0]}</span>
                                        <span className={mergeClasses(styles.shiftRowValue, row[2] && styles.blockerText)}>{row[1]}</span>
                                    </React.Fragment>
                                ))}
                            </div>
                        );

                        return (
                            <div key={key} className={styles.shiftBlock} role="listitem" aria-label={`Shift ${shiftName(shift.terminalId, shift.shiftId)}`}>
                                <div className={styles.shiftBlockHeader}>
                                    <span className={styles.headerTitle}>
                                        <span className={styles.shiftBlockTitle}>{shift.terminalId || "Unknown register"}</span>
                                        <span className={styles.subtitle}>
                                            Shift {shift.shiftId}{shift.cashDrawer ? ` \u00b7 ${shift.cashDrawer}` : ""}
                                        </span>
                                    </span>
                                    <span className={styles.itemActions}>
                                        {isCurrent(shift) && <span className={mergeClasses(styles.pill, styles.pillBrand)}>This register</span>}
                                        <span className={statusPillClass(styles, shift.status)}>{statusText(shift.status)}</span>
                                    </span>
                                </div>
                                {rows.main.length > 0 && renderRows(rows.main)}
                                {blocker && <span className={styles.blockerText} role="note">{blocker}</span>}
                                {status === "open" && shift.closePermissionNote && <span className={styles.itemMeta} role="note">{shift.closePermissionNote}</span>}
                                {status === "open" && shift.allowedClosePhases?.length === 1 && shift.allowedClosePhases[0] === "blindClose"
                                    && <span className={styles.itemMeta}>Full close requires an employee with full-close permission.</span>}
                                {rows.more.length > 0 && renderRows(rows.more)}
                                {actions.length > 0 && <div className={styles.itemActions}>{actions}</div>}
                                {status === "invalid" && <span className={styles.itemMeta}>Must be resolved on the POS terminal.</span>}
                            </div>
                        );
                    })}
                </div>
            )}
            {receipt.totalsIncluded && (
                <span className={styles.itemMeta}>
                    Open shifts' figures come from their X reports.
                </span>
            )}
            {!receipt.closeWorkflow && <div className={styles.itemActions}>
                {!receipt.includeClosed && (
                    <Button
                        className={styles.toggle}
                        size="small"
                        appearance="transparent"
                        disabled={props.disabled}
                        title="Closed shifts opened in the last 2 days"
                        onClick={props.onIncludeClosed || (() => props.onPrompt(`Show ${receipt.listScope?.employeeScope === "mine" ? "my" : "the store's"} shifts, including closed shifts opened in the last 2 days`))}
                    >
                        Include closed shifts
                    </Button>
                )}
                {canOpenShiftsView() && (
                    <Button
                        className={styles.toggle}
                        size="small"
                        appearance="transparent"
                        icon={<OpenRegular />}
                        onClick={() => openShiftsView({})}
                    >
                        Open in Shifts view
                    </Button>
                )}
            </div>}
        </div>
    );
}

/** Local filters only narrow the shifts loaded into a card. Dates are inclusive POS-local days. */
interface IShiftCardFilters {
    terminalId: string;
    openedFrom: string;
    openedThrough: string;
}

/** One bounded interactive list for browsing and closing, without another model turn. */
export function ShiftListCard(props: IShiftSnapshotCardProps & {
    operations?: IAgentShiftOperations;
    onContentExpanded?: (element: HTMLElement) => void;
}): JSX.Element {
    const styles = useStyles();
    const [snapshot, setSnapshot] = React.useState<IAgentShiftSnapshotReceipt | undefined>(props.receipt);
    const [preview, setPreview] = React.useState<IAgentCloseShiftReceipt | undefined>();
    const [cashForm, setCashForm] = React.useState<IAgentCashMovementFormReceipt | undefined>();
    const [outcome, setOutcome] = React.useState<IAgentCloseShiftOutcome | undefined>();
    const [error, setError] = React.useState<string | undefined>();
    const [busy, setBusy] = React.useState<boolean>(false);
    const [filters, setFilters] = React.useState<IShiftCardFilters>(() => ({
        terminalId: props.receipt.listScope?.shiftFilters?.terminalId || "",
        openedFrom: props.receipt.listScope?.shiftFilters?.openedFrom || "",
        openedThrough: props.receipt.listScope?.shiftFilters?.openedThrough || ""
    }));
    const [invalidDates, setInvalidDates] = React.useState({ openedFrom: false, openedThrough: false });
    const [dateInputVersion, setDateInputVersion] = React.useState<number>(0);
    const [filterLoading, setFilterLoading] = React.useState<boolean>(false);
    const filterReadVersion = React.useRef<number>(0);
    const appliedFilters = React.useRef<string | undefined>(JSON.stringify(filters));
    const refreshSource = React.useRef<IAgentShiftSnapshotReceipt>(props.receipt);
    const historyRequested = React.useRef<boolean>(false);
    const mounted = React.useRef<boolean>(true);
    const pending = React.useRef<boolean>(false);
    const interacted = React.useRef<boolean>(false);
    const initialClosePreviewHandled = React.useRef<boolean>(false);
    const container = React.useRef<HTMLDivElement>(null);
    const workflow: IAgentShiftCloseWorkflow | undefined = props.receipt.closeWorkflow;
    const hasScope: boolean = !!props.receipt.listScope;
    const operations: IAgentShiftOperations | undefined = props.operations;
    const fromInvalid: boolean = invalidDates.openedFrom || (!!filters.openedFrom && !isFilterDate(filters.openedFrom));
    const throughInvalid: boolean = invalidDates.openedThrough || (!!filters.openedThrough && !isFilterDate(filters.openedThrough));
    const rangeInvalid: boolean = !!filters.openedFrom && !!filters.openedThrough && filters.openedFrom > filters.openedThrough;
    const filterError: string | undefined = fromInvalid || throughInvalid ? "Enter valid opening dates."
        : rangeInvalid ? "Opened from must be on or before Opened through." : undefined;
    const hasFilters: boolean = !!filters.terminalId || !!filters.openedFrom || !!filters.openedThrough || fromInvalid || throughInvalid;
    const filtersDisabled: boolean = !!props.disabled || busy || !!preview || !!cashForm;
    const filterKey: string = JSON.stringify(filters);
    const filtersChanged: boolean = filterKey !== appliedFilters.current;
    const queryFilters: IAgentShiftFilters = {
        ...(filters.terminalId ? { terminalId: filters.terminalId } : {}),
        ...(filters.openedFrom ? { openedFrom: filters.openedFrom } : {}),
        ...(filters.openedThrough ? { openedThrough: filters.openedThrough } : {})
    };
    const visibleShifts: ReadonlyArray<IAgentShiftSummary> = filterError ? []
        : (snapshot?.shifts || []).filter(shift => matchesShiftCardFilters(shift, filters));
    const unknownDates: number = filters.openedFrom || filters.openedThrough
        ? (snapshot?.shifts || []).filter(shift => (!filters.terminalId || sameText(shift.terminalId, filters.terminalId))
            && localOpeningDay(shift.openedAt) === undefined).length : 0;
    const terminals: string[] = props.receipt.shifts.concat(snapshot?.shifts || [])
        .map(shift => sameText(shift.terminalId, filters.terminalId) ? filters.terminalId : shift.terminalId).concat(filters.terminalId)
        .filter((terminal, index, all) => !!terminal && all.findIndex(value => sameText(value, terminal)) === index)
        .sort((left, right) => left.localeCompare(right));
    React.useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    React.useEffect(() => {
        if (interacted.current && !busy && container.current) {
            container.current.focus({ preventScroll: true });
            props.onContentExpanded?.(container.current);
        }
    }, [snapshot, preview, cashForm, busy, error, props.onContentExpanded]);

    React.useEffect(() => {
        if (!operations || !hasScope || workflow || !filtersChanged || filterError || filtersDisabled) {
            setFilterLoading(false);
            return;
        }
        const version: number = ++filterReadVersion.current;
        setFilterLoading(true);
        // Keep date editors mounted while coalescing native input/change events.
        const timer = setTimeout(() => {
            setError(undefined);
            void operations.reviewShiftSnapshotAsync(refreshSource.current, historyRequested.current || undefined, queryFilters)
                .then(next => {
                    if (mounted.current && version === filterReadVersion.current) {
                        refreshSource.current = next;
                        historyRequested.current = false;
                        appliedFilters.current = filterKey;
                        setSnapshot(next);
                    }
                })
                .catch((readError: unknown) => {
                    if (mounted.current && version === filterReadVersion.current) {
                        appliedFilters.current = undefined;
                        setSnapshot(undefined);
                        setError(`Shifts could not be refreshed: ${errorText(readError)}.`);
                    }
                })
                .finally(() => {
                    if (mounted.current && version === filterReadVersion.current) {
                        setFilterLoading(false);
                    }
                });
        }, 300);
        return () => {
            clearTimeout(timer);
            ++filterReadVersion.current;
        };
    }, [operations, hasScope, workflow, filterKey, filterError, filtersDisabled]);

    const refresh = async (
        result?: IAgentCloseShiftOutcome,
        closeError?: unknown,
        includeClosed?: boolean,
        applyCloseFilters: boolean = false
    ): Promise<void> => {
        if (result?.canRefresh === false) {
            const source: IAgentShiftSnapshotReceipt = refreshSource.current;
            const updated: IAgentShiftSnapshotReceipt = {
                ...source, shifts: source.shifts.map(shift => shift.shiftId === result.shiftId
                    && sameText(shift.terminalId, result.terminalId) ? { ...shift, status: result.status } : shift)
            };
            refreshSource.current = updated;
            setSnapshot(updated);
            setPreview(undefined);
            setOutcome(result);
            return;
        }
        if (!operations || !hasScope || pending.current || filterError) {
            return;
        }

        ++filterReadVersion.current;
        setFilterLoading(false);
        pending.current = true;
        interacted.current = true;
        if (includeClosed) {
            historyRequested.current = true;
        }
        setBusy(true);
        setPreview(undefined);
        setSnapshot(undefined);
        if (result) {
            setOutcome(result);
        }
        const failure: string | undefined = closeError === undefined ? undefined
            : `The close could not be confirmed: ${errorText(closeError)}. Review the refreshed status before trying again.`;
        setError(failure);
        const filtersToApply: IAgentShiftFilters | undefined = workflow
            ? applyCloseFilters && filtersChanged ? queryFilters : undefined
            : result || closeError !== undefined || historyRequested.current ? undefined : queryFilters;
        const filtersApplied: boolean = filtersToApply !== undefined;
        try {
            const remaining: IAgentShiftSnapshotReceipt = await operations.reviewShiftSnapshotAsync(
                refreshSource.current, historyRequested.current || undefined,
                filtersToApply);
            if (mounted.current) {
                refreshSource.current = remaining;
                historyRequested.current = false;
                appliedFilters.current = filtersApplied ? filterKey : JSON.stringify({
                    terminalId: remaining.listScope?.shiftFilters?.terminalId || "",
                    openedFrom: remaining.listScope?.shiftFilters?.openedFrom || "",
                    openedThrough: remaining.listScope?.shiftFilters?.openedThrough || ""
                });
                setSnapshot(remaining);
            }
        } catch (readError) {
            if (mounted.current) {
                setError(`${failure ? failure + " " : ""}${workflow ? "Remaining shifts" : "Shifts"} could not be refreshed: ${errorText(readError)}.`);
            }
        } finally {
            pending.current = false;
            if (mounted.current) {
                setBusy(false);
            }
        }
    };

    const prepare = React.useCallback(async (shift: IAgentShiftKey, phase: AgentClosePhase): Promise<void> => {
        if (!operations || !hasScope || props.disabled || pending.current || filterError || filtersChanged || filterLoading
            || !snapshot?.shifts.some(candidate => candidate.shiftId === shift.shiftId
                && sameText(candidate.terminalId, shift.terminalId) && matchesShiftCardFilters(candidate, filters))) {
            return;
        }

        pending.current = true;
        interacted.current = true;
        setBusy(true);
        setError(undefined);
        setOutcome(undefined);
        try {
            const next: IAgentCloseShiftReceipt = await operations.prepareCloseShiftAsync(shift, phase);
            if (mounted.current) {
                setPreview(next);
            }
        } catch (readError) {
            if (mounted.current) {
                setError(`The close preview could not be loaded: ${errorText(readError)}.`);
            }
        } finally {
            pending.current = false;
            if (mounted.current) {
                setBusy(false);
            }
        }
    }, [operations, hasScope, props.disabled, filterError, snapshot, filters, filtersChanged, filterLoading]);

    React.useEffect(() => {
        if (initialClosePreviewHandled.current || !operations || !hasScope || props.disabled) {
            return;
        }
        // Resolve the original request once; cancellation or narrowing a list must not reopen a preview.
        initialClosePreviewHandled.current = true;
        if (!interacted.current && workflow && props.receipt.listScope?.shiftFilters?.terminalId
            && props.receipt.shifts.length === 1) {
            const target: IAgentShiftSummary = props.receipt.shifts[0];
            if (target.allowedClosePhases?.includes(workflow.phase)) {
                void prepare(target, workflow.phase);
            }
        }
    }, [operations, hasScope, props.disabled, props.receipt, workflow, prepare]);

    const prepareStartingAmounts = async (): Promise<void> => {
        const targets: IAgentShiftSummary[] = visibleShifts.filter(shift => sameText(shift.status, "Open"));
        if (!operations || !snapshot || !hasScope || workflow || filtersDisabled || filtersChanged || filterLoading
            || pending.current || targets.length === 0) {
            return;
        }
        pending.current = true;
        interacted.current = true;
        setBusy(true);
        setError(undefined);
        setOutcome(undefined);
        try {
            const next: IAgentCashMovementFormReceipt = await operations.prepareStartingAmountsAsync(snapshot,
                targets.map(shift => ({ terminalId: shift.terminalId, shiftId: shift.shiftId })));
            if (mounted.current) {
                setCashForm(next);
            }
        } catch (readError) {
            if (mounted.current) {
                setError(`Starting amounts could not be prepared: ${errorText(readError)}`);
            }
        } finally {
            pending.current = false;
            if (mounted.current) {
                setBusy(false);
            }
        }
    };

    const changeFilter = (field: keyof IShiftCardFilters, value: string, invalid: boolean = false): void => {
        if (pending.current || preview || cashForm || props.disabled) {
            return;
        }
        interacted.current = false;
        setFilters(current => ({ ...current, [field]: value }));
        if (field !== "terminalId") {
            setInvalidDates(current => ({ ...current, [field]: invalid }));
        }
        setOutcome(undefined);
    };

    return (
        <div className={styles.card} data-message-card="" ref={container} tabIndex={-1} role="region" aria-label={workflow ? "Closing requested shifts" : "Store shifts"}>
            {!preview && !busy && <div className={styles.form} role="group" aria-label="Filter shifts">
                <Field label="Opening terminal" hint="The terminal where the shift was opened.">
                    <Select aria-label="Opening terminal" value={filters.terminalId} disabled={filtersDisabled}
                        onChange={(_event, data) => changeFilter("terminalId", data.value)}>
                        <option value="">All loaded terminals</option>
                        {terminals.map(terminal => <option key={terminal} value={terminal}>{terminal}</option>)}
                    </Select>
                </Field>
                <div className={styles.filterDates}>
                    {/* Native input events also catch incomplete dates whose value remains empty. */}
                    <Field label="Opened from" validationState={fromInvalid || rangeInvalid ? "error" : "none"}>
                        <Input key={`from-${dateInputVersion}`} className={styles.filterDateInput} type="date" aria-label="Opened from"
                            value={filters.openedFrom} min="0001-01-01" max={filters.openedThrough || "9999-12-31"}
                            disabled={filtersDisabled}
                            input={{ onInput: event => changeFilter("openedFrom", event.currentTarget.value, event.currentTarget.validity.badInput) }}
                            onChange={(event, data) => changeFilter("openedFrom", data.value, event.currentTarget?.validity?.badInput)} />
                    </Field>
                    <Field label="Opened through" validationState={throughInvalid || rangeInvalid ? "error" : "none"}>
                        <Input key={`through-${dateInputVersion}`} className={styles.filterDateInput} type="date" aria-label="Opened through"
                            value={filters.openedThrough} min={filters.openedFrom || "0001-01-01"} max="9999-12-31"
                            disabled={filtersDisabled}
                            input={{ onInput: event => changeFilter("openedThrough", event.currentTarget.value, event.currentTarget.validity.badInput) }}
                            onChange={(event, data) => changeFilter("openedThrough", data.value, event.currentTarget?.validity?.badInput)} />
                    </Field>
                </div>
                <span className={styles.itemMeta}>{workflow
                    ? "Dates include both days in this POS device's local time. Refresh shifts applies edited filters to eligible closing shifts; each close still needs confirmation."
                    : "Dates include both days and use this POS device's local time. Browsing filters refresh automatically; they do not retrieve older closed history."}</span>
                <div className={styles.itemActions}>
                    <Button size="small" appearance="secondary" disabled={filtersDisabled || !hasFilters}
                        onClick={() => {
                            if (!pending.current && !preview && !cashForm) {
                                interacted.current = false;
                                setFilters({ terminalId: "", openedFrom: "", openedThrough: "" });
                                setInvalidDates({ openedFrom: false, openedThrough: false });
                                // Remount the native editors to clear partial dates whose value is already empty.
                                setDateInputVersion(version => version + 1);
                                setOutcome(undefined);
                            }
                        }}>Clear filters</Button>
                    {operations && hasScope && <Button size="small" appearance="secondary" icon={<ArrowSyncRegular />}
                        disabled={filtersDisabled || filterLoading || !!filterError}
                        onClick={() => { void refresh(undefined, undefined, undefined, true); }}>Refresh shifts</Button>}
                    {!workflow && operations?.prepareStartingAmountsAsync && hasScope && (
                        <Button size="small" appearance="secondary"
                            disabled={filtersDisabled || filtersChanged || filterLoading || !visibleShifts.some(shift => sameText(shift.status, "Open"))}
                            onClick={() => { void prepareStartingAmounts(); }}>Declare starting balances</Button>
                    )}
                </div>
                {!busy && !preview && <span className={styles.itemMeta} role="status" aria-live="polite">
                    {filterError ? "No shifts shown. Correct the filters to continue."
                        : filterLoading ? "Refreshing shifts for the selected filters."
                        : snapshot ? `Showing ${visibleShifts.length} of ${snapshot.shifts.length} loaded shifts.`
                            : "Refresh the list before showing shifts."}
                </span>}
                {snapshot?.includeClosed && <Note>Closed history includes only shifts opened in the loaded 2-day window. These filters cannot extend that window.</Note>}
            </div>}
            {outcome && <div role="status">
                <Note tone="success">{`Shift ${shiftName(outcome.terminalId, outcome.shiftId)}: ${closeOutcomeText(outcome)}`}</Note>
                {outcome.warnings.map((warning: string, index: number) => <Note key={index}>{warning}</Note>)}
            </div>}
            {error && <div role="alert"><Note tone="warning">{error}</Note></div>}
            {busy || filterLoading ? <Spinner size="small" label={busy && snapshot ? "Loading shift details" : "Refreshing shifts"} />
                : preview ? (
                    <CloseShiftCard
                        key={`${preview.terminalId}/${preview.shiftId}/${preview.defaultPhase}`}
                        receipt={preview}
                        operations={operations}
                        onPrompt={props.onPrompt}
                        disabled={props.disabled}
                        embedded={true}
                        inDialog={true}
                        onCancel={() => { void refresh(); }}
                        onClosed={(result) => { void refresh(result); }}
                        onCloseFailed={(failure) => { void refresh(undefined, failure); }}
                    />
                ) : cashForm ? (
                    <CashMovementFormCard key={cashForm.startingAmountBatch?.id} receipt={cashForm} operations={operations}
                        formatCurrency={props.formatCurrency} disabled={props.disabled} onCancel={() => setCashForm(undefined)} />
                ) : filterError ? <Note tone="warning">{filterError}</Note> : snapshot ? (
                    <>
                        {unknownDates > 0 && <Note>{unknownDates} shift{unknownDates === 1 ? " has" : "s have"} no valid opening date and {unknownDates === 1 ? "is" : "are"} excluded from the date filters.</Note>}
                        <ShiftSnapshotCard
                            {...props}
                            receipt={{ ...snapshot, shifts: visibleShifts }}
                            embedded={true}
                            emptyMessage={snapshot.listScope?.shiftFilters && visibleShifts.length === 0
                                ? "No shifts in this request match the current filters."
                                : hasFilters ? "No loaded shifts match these filters. Change or clear the filters to see other shifts." : undefined}
                            disabled={props.disabled || !operations || !hasScope || filtersChanged}
                            onClose={(shift, phase) => { void prepare(shift, phase); }}
                            onIncludeClosed={() => { void refresh(undefined, undefined, true); }}
                        />
                    </>
                ) : (
                    <Button disabled={props.disabled || !operations || !hasScope}
                        onClick={() => { void refresh(undefined, undefined, undefined, !!workflow && filtersChanged); }}>
                        {workflow ? "Retry remaining shifts" : "Retry shifts"}
                    </Button>
                )}
            {(!operations || !hasScope) && <Note>This list is read-only here. Request a fresh list in POS to close shifts.</Note>}
        </div>
    );
}

/** What the shift report card needs. */
export interface IShiftReportCardProps {
    receipt: IAgentShiftReportReceipt;
    formatCurrency?: (amount: number) => string;
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
}

/**
 * One shift's X or Z report: its totals, tenders, and the report as it prints.
 * @param props The report.
 * @returns The card.
 */
export function ShiftReportCard(props: IShiftReportCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentShiftReportReceipt = props.receipt;
    const sections: ReadonlyArray<IAgentReportSection> = receipt.sections || [];
    // An open shift's stored totals are zero until it closes, so its printed report is the useful part.
    // When POS split that report into sections, the sections show it and the text stays folded.
    const [showText, setShowText] = React.useState<boolean>(receipt.totalsPending && sections.length === 0);
    const money = (amount: number): string => formatAmount(amount, props.formatCurrency);
    const totals: IAgentShiftReportTotals = receipt.totals || {};
    const totalRows: Array<[string, string]> = [];
    const addTotal = (label: string, value: number | undefined, isMoney: boolean): void => {
        if (value !== undefined && value !== null) {
            totalRows.push([label, isMoney ? money(value) : String(value)]);
        }
    };
    addTotal("Sales", totals.salesTotal, true);
    addTotal("Returns", totals.returnsTotal, true);
    addTotal("Tax", totals.taxTotal, true);
    addTotal("Discounts", totals.discountTotal, true);
    addTotal("Transactions", totals.transactionCount, false);
    addTotal("Sales transactions", totals.saleTransactionCount, false);
    addTotal("Customers", totals.customerCount, false);
    addTotal("Voided transactions", totals.voidTransactionCount, false);
    addTotal("Voided sales", totals.voidedSalesTotal, true);
    addTotal("Suspended", totals.suspendedTransactionCount, false);
    addTotal("No sale", totals.noSaleTransactionCount, false);
    const where: string = `shift ${receipt.shiftId} on terminal ${receipt.terminalId}`;
    const opened: string | undefined = formatDateTime(receipt.openedAt);
    const closed: string | undefined = formatDateTime(receipt.closedAt);

    return (
        <div className={styles.card} data-message-card="">
            <div className={styles.header}>
                <span className={styles.headerTitle}>
                    {receipt.reportTitle || `${receipt.reportType} report`}
                    <span className={styles.subtitle}>Shift {shiftName(receipt.terminalId, receipt.shiftId)}</span>
                </span>
                <span className={statusPillClass(styles, receipt.status)}>{statusText(receipt.status)}</span>
            </div>
            <div className={styles.rows}>
                {receipt.staffId && <><span className={styles.label}>Staff</span><span className={styles.value}>{receipt.staffId}</span></>}
                {receipt.cashDrawer && <><span className={styles.label}>Drawer</span><span className={styles.value}>{receipt.cashDrawer}</span></>}
                {opened && <><span className={styles.label}>Opened</span><span className={styles.value}>{opened}</span></>}
                {closed && <><span className={styles.label}>Closed</span><span className={styles.value}>{closed}</span></>}
            </div>
            {receipt.totalsPending ? (
                <Note>
                    This shift is still {statusText(receipt.status).toLowerCase()}, so its stored totals stay at zero until it closes.
                    The report below shows the live figures.
                    {receipt.liveVoidCount !== undefined ? ` Voided sales so far: ${receipt.liveVoidCount}.` : ""}
                </Note>
            ) : totalRows.length > 0 && (
                <>
                    <span className={styles.sectionTitle}>Totals</span>
                    <div className={styles.totalsGrid}>
                        {totalRows.map((row: [string, string]) => (
                            <span key={row[0]} className={styles.totalCell}>
                                <span className={styles.label}>{row[0]}</span>
                                <span className={styles.value}>{row[1]}</span>
                            </span>
                        ))}
                    </div>
                </>
            )}
            {(receipt.unreconciledLineCount || 0) > 0 && (
                <Note tone="warning">
                    {receipt.unreconciledLineCount} cash line{receipt.unreconciledLineCount === 1 ? " is" : "s are"} not reconciled on this shift.
                    {" "}
                    <Button
                        className={styles.smallButton}
                        size="small"
                        appearance="secondary"
                        disabled={props.disabled}
                        onClick={() => props.onPrompt(`Show cash lines to reconcile for ${where}`)}
                    >
                        Review cash lines
                    </Button>
                </Note>
            )}
            {receipt.hasPendingOfflineTransactions && (
                <Note tone="warning">
                    Some of this shift's transactions are still offline. Its totals change once POS syncs them.
                </Note>
            )}
            {sections.map((section: IAgentReportSection, sectionIndex: number) => (
                <div key={`${section.title}-${sectionIndex}`} className={styles.sectionBlock}>
                    <span className={styles.sectionTitle}>{section.title}</span>
                    <div className={styles.sectionRows}>
                        {section.rows.map((row: { label: string; value: string }, index: number) => (
                            <React.Fragment key={`${row.label}-${index}`}>
                                <span className={styles.label}>{row.label}</span>
                                <span className={styles.value}>{row.value}</span>
                            </React.Fragment>
                        ))}
                    </div>
                </div>
            ))}
            {receipt.tenders.length > 0 && (
                <>
                    <span className={styles.sectionTitle}>Tenders</span>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                <th scope="col">Tender</th>
                                <th scope="col">Expected</th>
                                <th scope="col">Declared</th>
                                <th scope="col">Over/short</th>
                            </tr>
                        </thead>
                        <tbody>
                            {receipt.tenders.map((tender: IAgentShiftTenderTotal) => (
                                <tr key={tender.tenderTypeId}>
                                    <td>{tender.name}</td>
                                    <td>{tender.expectedAmount !== undefined ? money(tender.expectedAmount) : "\u2013"}</td>
                                    <td>{tender.declaredAmount !== undefined ? money(tender.declaredAmount) : "\u2013"}</td>
                                    <td
                                        className={tender.overShortAmount === undefined || tender.overShortAmount === 0
                                            ? undefined
                                            : tender.overShortAmount > 0 ? styles.over : styles.short}
                                    >
                                        {tender.overShortAmount !== undefined ? money(tender.overShortAmount) : "\u2013"}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </>
            )}
            {sections.length === 0 && (receipt.reportText ? (
                <>
                    <Button
                        className={styles.toggle}
                        size="small"
                        appearance="transparent"
                        icon={showText ? <ChevronDownRegular /> : <ChevronRightRegular />}
                        aria-expanded={showText}
                        onClick={() => setShowText(!showText)}
                    >
                        {showText ? "Hide report details" : "Show report details"}
                    </Button>
                    {showText && <pre className={styles.preformatted} tabIndex={0} aria-label={`${receipt.reportType} report text`}>{receipt.reportText}</pre>}
                </>
            ) : receipt.reportLimitation && <Note>{receipt.reportLimitation}</Note>)}
        </div>
    );
}

/** What the safe balances card needs. */
export interface ISafeBalancesCardProps {
    receipt: IAgentSafeSnapshotReceipt;
    formatCurrency?: (amount: number) => string;
}

/**
 * The store's safes and what each holds.
 * @param props The safes.
 * @returns The card.
 */
export function SafeBalancesCard(props: ISafeBalancesCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentSafeSnapshotReceipt = props.receipt;
    const total: number = receipt.safes.reduce((sum: number, safe: IAgentSafeBalance) => sum + safe.balance, 0);

    return (
        <div className={styles.card} data-message-card="">
            <div className={styles.header}>
                <span className={styles.headerTitle}>
                    Safe balances
                    <span className={styles.subtitle}>{readAtText(receipt.readAt)}</span>
                </span>
                <span className={styles.pill}>{receipt.safes.length} safe{receipt.safes.length === 1 ? "" : "s"}</span>
            </div>
            {receipt.safes.length === 0 ? (
                <Note>The store has no safes.</Note>
            ) : (
                <ul className={styles.list}>
                    {receipt.safes.map((safe: IAgentSafeBalance) => {
                        const updated: string | undefined = formatDateTime(safe.lastUpdatedTime);
                        return (
                            <li key={safe.safeNumber} className={styles.listItem}>
                                <div className={styles.itemMain}>
                                    <span className={styles.itemTitle}>{safe.name || `Safe ${safe.safeNumber}`}</span>
                                    <span className={styles.itemMeta}>
                                        {safe.name ? `Safe ${safe.safeNumber}` : ""}{safe.name && updated ? " \u00b7 " : ""}{updated ? `Updated ${updated}` : ""}
                                    </span>
                                </div>
                                <span className={styles.itemAmount}>{formatMoney(safe.balance, receipt.currency, props.formatCurrency, receipt.currency)}</span>
                            </li>
                        );
                    })}
                </ul>
            )}
            {receipt.safes.length > 1 && (
                <div className={styles.footerTotals}>
                    <span>Total in safes</span>
                    <span className={styles.footerTotal}>{formatMoney(total, receipt.currency, props.formatCurrency, receipt.currency)}</span>
                </div>
            )}
        </div>
    );
}

/**
 * Adds up amounts per currency, for the totals of the selected cash lines.
 * @param lines The lines.
 * @param formatCurrency The store's formatter, when POS supplied one.
 * @param storeCurrency The currency the store formatter handles.
 * @returns The totals, for example "120.00 USD · 10.00 EUR".
 */
function totalsText(
    lines: ReadonlyArray<Pick<IAgentCashLine, "amount" | "currencyCode">>,
    formatCurrency?: (amount: number) => string,
    storeCurrency?: string
): string {
    const codes: string[] = [];
    const sums: { [code: string]: number } = {};
    lines.forEach((line) => {
        const code: string = (line.currencyCode || "").toUpperCase();
        if (codes.indexOf(code) < 0) {
            codes.push(code);
            sums[code] = 0;
        }
        sums[code] += line.amount;
    });

    return codes.length === 0
        ? formatAmount(0, formatCurrency)
        : codes.map((code: string) => formatMoney(sums[code], code || undefined, formatCurrency, storeCurrency)).join(" \u00b7 ");
}

/**
 * Describes where a cash line came from and went to.
 * @param line The line.
 * @returns The text, or undefined when neither is known.
 */
function routeText(line: IAgentCashLine): string | undefined {
    if (line.source && line.destination) {
        return `${line.source} \u2192 ${line.destination}`;
    }

    return line.source ? `From ${line.source}` : line.destination ? `To ${line.destination}` : undefined;
}

/** What the reconciliation card needs. */
export interface ICashReconciliationCardProps {
    receipt: IAgentCashReconciliationReceipt;
    /** Runs the reconciliation; without it the card is read-only. */
    operations?: IAgentShiftOperations;
    formatCurrency?: (amount: number) => string;
}

/** A message the card shows after the associate submits it. */
interface ICardMessage {
    tone: NoteTone;
    text: string;
}

/**
 * The cash lines waiting to be reconciled and the groups already reconciled. The associate ticks the
 * lines, reviews the total, enters a reason and reconciles them as one group, or undoes groups. The
 * lists are read again after every change, so the card always shows what the store holds.
 * @param props The cash lines and the operations.
 * @returns The card.
 */
export function CashReconciliationCard(props: ICashReconciliationCardProps): JSX.Element {
    const styles = useStyles();
    const [data, setData] = React.useState<IAgentCashReconciliationReceipt>(props.receipt);
    const [tab, setTab] = React.useState<AgentReconciliationStatus>(props.receipt.initialTab === "reconciled" ? "reconciled" : "pending");
    const [selectedLines, setSelectedLines] = React.useState<ReadonlyArray<string>>([]);
    const [selectedGroups, setSelectedGroups] = React.useState<ReadonlyArray<string>>([]);
    const [reason, setReason] = React.useState<string>("");
    const [busy, setBusy] = React.useState<"reconcile" | "undo" | "refresh" | undefined>(undefined);
    const [confirmUndo, setConfirmUndo] = React.useState<boolean>(false);
    const [message, setMessage] = React.useState<ICardMessage | undefined>(undefined);
    const [highlighted, setHighlighted] = React.useState<ReadonlyArray<string>>([]);
    const [requiresRefresh, setRequiresRefresh] = React.useState<boolean>(false);
    const mountedRef = React.useRef<boolean>(true);
    React.useEffect(() => () => { mountedRef.current = false; }, []);

    const operations: IAgentShiftOperations | undefined = props.operations;
    const maxReason: number = data.maxDescriptionLength > 0 ? data.maxDescriptionLength : 150;
    const pending: ReadonlyArray<IAgentCashLine> = data.pendingLines;
    const groups: ReadonlyArray<IAgentCashReconciliationGroup> = data.reconciledGroups;
    const scopeTooLarge: boolean = data.shifts.length > 50;
    const chosenLines: IAgentCashLine[] = pending.filter((line: IAgentCashLine) => selectedLines.indexOf(line.lineId) >= 0);
    const chosenGroups: IAgentCashReconciliationGroup[] = groups.filter((group: IAgentCashReconciliationGroup) => selectedGroups.indexOf(group.groupId) >= 0);
    const allSelected: boolean = pending.length > 0 && chosenLines.length === pending.length;
    const trimmedReason: string = reason.trim();

    /**
     * Reads the cash lines again and shows them.
     * @param nextTab The tab to show afterwards.
     * @returns The lines read, or undefined when they could not be read.
     */
    const refreshAsync = async (nextTab?: AgentReconciliationStatus): Promise<IAgentCashReconciliationReceipt | undefined> => {
        if (!operations || !mountedRef.current) {
            return undefined;
        }

        try {
            const next: IAgentCashReconciliationReceipt = await operations.reviewCashLinesAsync(data.shifts);
            if (mountedRef.current) {
                setData(next);
                setSelectedLines([]);
                setSelectedGroups([]);
                setRequiresRefresh(false);
                if (nextTab) {
                    setTab(nextTab);
                }
            }

            return next;
        } catch (error) {
            if (mountedRef.current) {
                setSelectedLines([]);
                setSelectedGroups([]);
                setRequiresRefresh(true);
                setMessage({ tone: "warning", text: `The cash lines could not be read again: ${errorText(error)}. Refresh before making another change.` });
            }

            return undefined;
        }
    };

    const onRefresh = async (): Promise<void> => {
        setBusy("refresh");
        setMessage(undefined);
        setHighlighted([]);
        await refreshAsync();
        if (mountedRef.current) {
            setBusy(undefined);
        }
    };

    const onReconcile = async (): Promise<void> => {
        if (!operations || requiresRefresh || scopeTooLarge || chosenLines.length === 0 || trimmedReason.length === 0) {
            return;
        }

        setBusy("reconcile");
        setMessage(undefined);
        try {
            const outcome: IAgentCashReconciliationOutcome = await operations.reconcileCashLinesAsync(
                data.shifts,
                chosenLines.map((line: IAgentCashLine) => line.lineId),
                trimmedReason);
            if (outcome.result !== "reconciled" || !Array.isArray(outcome.affectedGroupIds)
                || !outcome.affectedGroupIds.length
                || outcome.affectedGroupIds.some(id => typeof id !== "string" || !id.trim()) || outcome.failureReason) {
                throw new Error("Commerce did not confirm the selected reconciliation.");
            }
            const count: number = chosenLines.length;
            const total: string = totalsText(chosenLines, props.formatCurrency);
            const next: IAgentCashReconciliationReceipt | undefined = await refreshAsync("reconciled");
            if (next && chosenLines.some(line => next.pendingLines.some(pendingLine => pendingLine.lineId === line.lineId)
                || !next.reconciledGroups.some(group => outcome.affectedGroupIds.indexOf(group.groupId) >= 0
                    && group.lines.some(groupLine => groupLine.lineId === line.lineId)))) {
                throw new Error("The refreshed cash lists do not confirm the selected reconciliation.");
            }
            if (mountedRef.current) {
                setReason("");
                setHighlighted(outcome.affectedGroupIds);
                const remaining: string = next
                    ? ` ${next.pendingLines.length === 0 ? "No lines are" : `${next.pendingLines.length} line${next.pendingLines.length === 1 ? " is" : "s are"}`} still unreconciled.`
                    : "";
                setMessage(!next
                    ? { tone: "warning", text: "The reconciliation was submitted, but the cash lines could not be refreshed. Refresh before making another change." }
                    : { tone: "success", text: `Reconciled ${count} line${count === 1 ? "" : "s"} (${total}) as one group. Reason: "${trimmedReason}".${remaining}` });
            }
        } catch (error) {
            if (mountedRef.current) {
                setSelectedLines([]);
                setSelectedGroups([]);
                setRequiresRefresh(true);
                setMessage({ tone: "warning", text: `The reconciliation outcome is unknown: ${errorText(error)}. Refresh and check the cash lines before trying again.` });
            }
        } finally {
            if (mountedRef.current) {
                setBusy(undefined);
            }
        }
    };

    const onUndo = async (): Promise<void> => {
        if (!operations || requiresRefresh || scopeTooLarge || chosenGroups.length === 0) {
            return;
        }

        setBusy("undo");
        setConfirmUndo(false);
        setMessage(undefined);
        try {
            const lineIds: string[] = [];
            chosenGroups.forEach((group: IAgentCashReconciliationGroup) =>
                group.lines.forEach((line: IAgentCashLine) => lineIds.push(line.lineId)));
            const outcome: IAgentCashReconciliationOutcome = await operations.undoCashReconciliationAsync(data.shifts, lineIds);
            if (outcome.result !== "undone" || !Array.isArray(outcome.affectedGroupIds)
                || !outcome.affectedGroupIds.length
                || outcome.affectedGroupIds.some(id => typeof id !== "string" || !id.trim()) || outcome.failureReason
                || chosenGroups.some(group => outcome.affectedGroupIds.indexOf(group.groupId) < 0)
                || outcome.affectedGroupIds.some(id => !chosenGroups.some(group => group.groupId === id))) {
                throw new Error("Commerce did not confirm the selected undo.");
            }
            const count: number = outcome.affectedGroupIds.length;
            const next: IAgentCashReconciliationReceipt | undefined = await refreshAsync("pending");
            if (next && (next.reconciledGroups.some(group => outcome.affectedGroupIds.indexOf(group.groupId) >= 0)
                || lineIds.some(id => !next.pendingLines.some(line => line.lineId === id)))) {
                throw new Error("The refreshed cash lists do not confirm the selected undo.");
            }
            if (mountedRef.current) {
                setHighlighted([]);
                setMessage(!next
                    ? { tone: "warning", text: "The undo was submitted, but the cash lines could not be refreshed. Refresh before making another change." }
                    : { tone: "success", text: `Undid ${count} group${count === 1 ? "" : "s"}. Their lines are back under Unreconciled.` });
            }
        } catch (error) {
            if (mountedRef.current) {
                setSelectedLines([]);
                setSelectedGroups([]);
                setRequiresRefresh(true);
                setMessage({ tone: "warning", text: `The undo outcome is unknown: ${errorText(error)}. Refresh and check the cash lines before trying again.` });
            }
        } finally {
            if (mountedRef.current) {
                setBusy(undefined);
            }
        }
    };

    const toggleLine = (lineId: string, checked: boolean): void => {
        setSelectedLines(checked
            ? selectedLines.concat([lineId])
            : selectedLines.filter((id: string) => id !== lineId));
    };

    const toggleGroup = (groupId: string, checked: boolean): void => {
        setConfirmUndo(false);
        setSelectedGroups(checked
            ? selectedGroups.concat([groupId])
            : selectedGroups.filter((id: string) => id !== groupId));
    };

    const renderLineMain = (line: IAgentCashLine): JSX.Element => {
        const meta: string[] = [];
        const route: string | undefined = routeText(line);
        if (route) {
            meta.push(route);
        }
        if (line.staffId) {
            meta.push(`Staff ${line.staffId}`);
        }
        const created: string | undefined = formatDateTime(line.createdDateTime);
        if (created) {
            meta.push(created);
        }

        return (
            <div className={styles.itemMain}>
                <span className={styles.itemTitle}>
                    {statusText(line.transactionType)}
                    {line.tenderType && <span className={styles.pill}>{line.tenderType}</span>}
                </span>
                {meta.length > 0 && <span className={styles.itemMeta}>{meta.join(" \u00b7 ")}</span>}
                {line.description && <span className={styles.itemMeta}>{line.description}</span>}
            </div>
        );
    };

    /**
     * Says why a reconciled group cannot be undone here, matching the store tool's rules.
     * @param group The group.
     * @returns The reason, or undefined when it can be undone.
     */
    const undoBlockedText = (group: IAgentCashReconciliationGroup): string | undefined => {
        if ((group.closedMemberCount || 0) > 0) {
            return "Includes lines on a closed shift, so it cannot be undone.";
        }

        return group.isComplete === false
            ? `Only ${group.lines.length} of its ${group.memberCount || "?"} lines are on these shifts. Review all its shifts to undo it.`
            : undefined;
    };

    const isBusy: boolean = busy !== undefined;
    const subtitle: string = data.shifts.length === 1
        ? `Shift ${shiftName(data.shifts[0].terminalId, data.shifts[0].shiftId)} \u00b7 ${readAtText(data.readAt)}`
        : data.shifts.length > 1
            ? `${data.shifts.length} shifts \u00b7 ${readAtText(data.readAt)}`
            : readAtText(data.readAt);
    const reasonTooLong: boolean = reason.length > maxReason;

    return (
        <div className={styles.card} data-message-card="">
            <div className={styles.header}>
                <span className={styles.headerTitle}>
                    Cash reconciliation
                    <span className={styles.subtitle}>{subtitle}</span>
                </span>
                {operations && (
                    <Button
                        size="small"
                        appearance="subtle"
                        icon={busy === "refresh" ? <Spinner size="extra-tiny" /> : <ArrowSyncRegular />}
                        aria-label="Read the cash lines again"
                        title="Refresh"
                        disabled={isBusy}
                        onClick={() => { void onRefresh(); }}
                    />
                )}
            </div>
            <TabList
                size="small"
                selectedValue={tab}
                onTabSelect={(_event, tabData) => {
                    setTab(tabData.value === "reconciled" ? "reconciled" : "pending");
                    setConfirmUndo(false);
                }}
            >
                <Tab value="pending">Unreconciled ({pending.length})</Tab>
                <Tab value="reconciled">Reconciled ({groups.length})</Tab>
            </TabList>
            {message && <Note tone={message.tone}>{message.text}</Note>}
            {!operations && <Note>This card is read-only here. Reconcile from the side chat in POS.</Note>}
            {scopeTooLarge && <Note>More than 50 shifts were found. Open reconciliation for 50 shifts or fewer to make changes.</Note>}
            {tab === "pending" ? (
                pending.length === 0 ? (
                    <Note tone="success">No cash lines are waiting to be reconciled on {data.shifts.length === 1 ? "this shift" : "these shifts"}.</Note>
                ) : (
                    <>
                        {operations && (
                            <div className={styles.selectAll}>
                                <Checkbox
                                    label={`Select all (${pending.length})`}
                                    checked={allSelected ? true : chosenLines.length > 0 ? "mixed" : false}
                                    disabled={isBusy || requiresRefresh || scopeTooLarge}
                                    onChange={() => setSelectedLines(allSelected ? [] : pending.map((line: IAgentCashLine) => line.lineId))}
                                />
                                <span className={styles.itemMeta}>{chosenLines.length} selected</span>
                            </div>
                        )}
                        <ul className={styles.list} aria-label="Unreconciled cash lines">
                            {pending.map((line: IAgentCashLine) => {
                                const amount: string = formatMoney(line.amount, line.currencyCode, props.formatCurrency);
                                return (
                                    <li key={line.lineId} className={styles.listItem}>
                                        {operations && (
                                            <Checkbox
                                                checked={selectedLines.indexOf(line.lineId) >= 0}
                                                disabled={isBusy || requiresRefresh || scopeTooLarge}
                                                aria-label={`Select ${statusText(line.transactionType)} ${amount}`}
                                                onChange={(_event, checkData) => toggleLine(line.lineId, checkData.checked === true)}
                                            />
                                        )}
                                        {renderLineMain(line)}
                                        <span className={styles.itemAmount}>{amount}</span>
                                    </li>
                                );
                            })}
                        </ul>
                        {operations && (
                            <div className={styles.footer}>
                                <div className={styles.footerTotals}>
                                    <span>
                                        {chosenLines.length === 0
                                            ? "Select the lines to reconcile"
                                            : `${chosenLines.length} line${chosenLines.length === 1 ? "" : "s"} selected`}
                                    </span>
                                    <span className={styles.footerTotal}>{totalsText(chosenLines, props.formatCurrency)}</span>
                                </div>
                                <Field
                                    label="Reason"
                                    required={true}
                                    hint={`${reason.length}/${maxReason}`}
                                    validationState={reasonTooLong ? "error" : "none"}
                                    validationMessage={reasonTooLong ? `Use ${maxReason} characters or fewer.` : undefined}
                                >
                                    <Textarea
                                        value={reason}
                                        resize="vertical"
                                        disabled={isBusy}
                                        placeholder="For example: Counted and matched the safe log"
                                        onChange={(_event, textData) => setReason(textData.value.substring(0, maxReason))}
                                    />
                                </Field>
                                <div className={styles.footerButtons}>
                                    <Button
                                        className={styles.primaryButton}
                                        appearance="primary"
                                        icon={busy === "reconcile" ? <Spinner size="tiny" /> : undefined}
                                        disabled={isBusy || requiresRefresh || scopeTooLarge || chosenLines.length === 0 || trimmedReason.length === 0 || reasonTooLong}
                                        onClick={() => { void onReconcile(); }}
                                    >
                                        {busy === "reconcile" ? "Reconciling\u2026" : "Reconcile selected"}
                                    </Button>
                                </div>
                            </div>
                        )}
                    </>
                )
            ) : groups.length === 0 ? (
                <Note>No cash lines have been reconciled on {data.shifts.length === 1 ? "this shift" : "these shifts"} yet.</Note>
            ) : (
                <>
                    <ul className={styles.list} aria-label="Reconciled groups">
                        {groups.map((group: IAgentCashReconciliationGroup) => {
                            const blocked: string | undefined = undoBlockedText(group);
                            const fresh: boolean = highlighted.indexOf(group.groupId) >= 0;
                            return (
                                <li key={group.groupId} className={mergeClasses(styles.listItem, fresh && styles.listItemHighlight)}>
                                    {operations && (
                                        <Checkbox
                                            checked={selectedGroups.indexOf(group.groupId) >= 0}
                                            disabled={isBusy || requiresRefresh || scopeTooLarge || blocked !== undefined}
                                            aria-label={`Select group ${group.description || group.groupId}`}
                                            onChange={(_event, checkData) => toggleGroup(group.groupId, checkData.checked === true)}
                                        />
                                    )}
                                    <div className={styles.itemMain}>
                                        <span className={styles.itemTitle}>
                                            {group.description || `Group ${group.groupId}`}
                                            {fresh && <span className={mergeClasses(styles.pill, styles.pillSuccess)}>Just reconciled</span>}
                                        </span>
                                        {group.lines.map((line: IAgentCashLine) => (
                                            <span key={line.lineId} className={styles.itemMeta}>
                                                {statusText(line.transactionType)}
                                                {line.tenderType ? ` \u00b7 ${line.tenderType}` : ""}
                                                {routeText(line) ? ` \u00b7 ${routeText(line)}` : ""}
                                                {` \u00b7 ${formatMoney(line.amount, line.currencyCode, props.formatCurrency)}`}
                                            </span>
                                        ))}
                                        {blocked && <span className={styles.itemMeta}>{blocked}</span>}
                                    </div>
                                    <span className={styles.itemAmount}>{totalsText(group.lines, props.formatCurrency)}</span>
                                </li>
                            );
                        })}
                    </ul>
                    {operations && (
                        <div className={styles.footer}>
                            <div className={styles.footerTotals}>
                                <span>
                                    {chosenGroups.length === 0
                                        ? "Select the groups to undo"
                                        : `${chosenGroups.length} group${chosenGroups.length === 1 ? "" : "s"} selected`}
                                </span>
                            </div>
                            {confirmUndo ? (
                                <>
                                    <Note tone="warning">
                                        Undo {chosenGroups.length} group{chosenGroups.length === 1 ? "" : "s"}? Every line in {chosenGroups.length === 1 ? "it" : "them"} goes back to Unreconciled.
                                    </Note>
                                    <div className={styles.footerButtons}>
                                        <Button className={styles.primaryButton} appearance="primary" disabled={isBusy || requiresRefresh || scopeTooLarge} onClick={() => { void onUndo(); }}>
                                            Yes, undo
                                        </Button>
                                        <Button className={styles.primaryButton} disabled={isBusy} onClick={() => setConfirmUndo(false)}>
                                            Keep
                                        </Button>
                                    </div>
                                </>
                            ) : (
                                <div className={styles.footerButtons}>
                                    <Button
                                        className={styles.primaryButton}
                                        icon={busy === "undo" ? <Spinner size="tiny" /> : undefined}
                                        disabled={isBusy || requiresRefresh || scopeTooLarge || chosenGroups.length === 0}
                                        onClick={() => setConfirmUndo(true)}
                                    >
                                        {busy === "undo" ? "Undoing\u2026" : "Undo selected"}
                                    </Button>
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

/** What the cash movement form needs. */
export interface ICashMovementFormCardProps {
    receipt: IAgentCashMovementFormReceipt;
    /** Records the movement; without it the form is read-only. */
    operations?: IAgentShiftOperations;
    formatCurrency?: (amount: number) => string;
    onPrompt?: (prompt: string) => void;
    disabled?: boolean;
    /** Returns from an embedded multi-shift review without submitting more transactions. */
    onCancel?: () => void;
}

/** An amount the associate typed, read as a number. */
interface IParsedAmount {
    value?: number;
    invalid: boolean;
}

/**
 * Reads an amount the associate typed. A lone comma is read as the decimal point.
 * @param text The text.
 * @returns The amount, nothing when the text is empty, or invalid.
 */
function parseAmount(text: string): IParsedAmount {
    const trimmed: string = text.trim();
    if (trimmed.length === 0) {
        return { invalid: false };
    }

    const normalized: string = trimmed.indexOf(".") < 0 && trimmed.split(",").length === 2 ? trimmed.replace(",", ".") : trimmed;
    const value: number = /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
    return isFinite(value) ? { value: value, invalid: false } : { invalid: true };
}

/**
 * Says what amounts a movement accepts, matching the store tool's rules.
 * @param movementType The movement.
 * @returns The lowest amount and whether it may be equal to it.
 */
function amountRule(movementType: string): { min?: number; inclusive: boolean; text: string } {
    switch (movementType) {
        case "startingAmount":
            return { min: 0, inclusive: true, text: "Enter zero or more." };
        case "tenderDeclaration":
            return { inclusive: true, text: "Enter the counted amount." };
        default:
            return { min: 0, inclusive: false, text: "Enter an amount greater than zero." };
    }
}

/**
 * Checks one typed amount against a movement's rule.
 * @param amount The typed amount.
 * @param movementType The movement.
 * @returns The problem, or undefined when the amount is fine.
 */
function amountProblem(amount: IParsedAmount, movementType: string): string | undefined {
    if (amount.invalid) {
        return "Enter a number, for example 125.50.";
    }

    const rule = amountRule(movementType);
    if (amount.value === undefined || rule.min === undefined) {
        return undefined;
    }

    return (rule.inclusive ? amount.value < rule.min : amount.value <= rule.min) ? rule.text : undefined;
}

/**
 * Keys a shift for a select box.
 * @param shift The shift.
 * @returns The key.
 */
function shiftValue(shift: IAgentShiftKey): string {
    return `${shift.terminalId}|${shift.shiftId}`;
}

/** Keeps separate amounts for each currency counted under the same tender. */
function cashAmountKey(tenderTypeId: string, currency: string): string {
    return JSON.stringify([tenderTypeId, currency]);
}

/**
 * A prefilled form for one cash movement on one shift. Nothing is recorded until the associate reviews
 * the amounts and submits. When a declared tender is outside the store's allowed counting difference,
 * the form asks for a recount of that tender and the next submit sends the recount; it never retries
 * on its own.
 * @param props The form and the operations.
 * @returns The card.
 */
export function CashMovementFormCard(props: ICashMovementFormCardProps): JSX.Element {
    return props.receipt.startingAmountBatch
        ? <StartingAmountsCard key={props.receipt.startingAmountBatch.id} {...props} />
        : <SingleCashMovementFormCard {...props} />;
}

/** Reviews a fixed set of starting amounts before one explicit, sequential submission. */
function StartingAmountsCard(props: ICashMovementFormCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentCashMovementFormReceipt = props.receipt;
    const targets: ReadonlyArray<IAgentShiftKey> = receipt.startingAmountBatch?.shifts || [];
    const [selected, setSelected] = React.useState<string[]>(() => targets.map(shiftValue));
    const [amounts, setAmounts] = React.useState<Record<string, string>>(() => Object.fromEntries(
        targets.map(shift => [shiftValue(shift), receipt.defaults.amount === undefined ? "" : String(receipt.defaults.amount)])));
    const [currency, setCurrency] = React.useState<string>(receipt.defaults.currency || receipt.channelCurrency);
    const [safeId, setSafeId] = React.useState<string>(receipt.defaults.safeId || (receipt.safes.length === 1 ? receipt.safes[0].safeNumber : ""));
    const [review, setReview] = React.useState<ReadonlyArray<IAgentCashMovementSubmission> | undefined>();
    const [results, setResults] = React.useState<ReadonlyArray<IAgentStartingAmountResult> | undefined>();
    const [error, setError] = React.useState<string | undefined>();
    const [attempted, setAttempted] = React.useState<boolean>(false);
    const [busy, setBusy] = React.useState<boolean>(false);
    const submitted = React.useRef<boolean>(false);
    const mounted = React.useRef<boolean>(true);
    const container = React.useRef<HTMLDivElement>(null);
    const disabled = React.useRef<boolean>(!!props.disabled);
    disabled.current = !!props.disabled;
    React.useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    React.useEffect(() => {
        if (review || results || error) {
            container.current?.focus({ preventScroll: true });
        }
    }, [review, results, error]);

    const chosen: ReadonlyArray<IAgentShiftKey> = targets.filter(shift => selected.includes(shiftValue(shift)));
    const blocked: string | undefined = receipt.useAdvancedCashManagement && receipt.safes.length === 0
        ? "The store has no available source safes. Reopen this review after the cash management setup is corrected."
        : receipt.currencies.length === 0 ? "No supported currency is available. Reopen this review after the cash management setup is corrected."
            : undefined;
    const problemFor = (shift: IAgentShiftKey): string | undefined => {
        const parsed: IParsedAmount = parseAmount(amounts[shiftValue(shift)] || "");
        return parsed.value === undefined && !parsed.invalid ? "Enter an amount." : amountProblem(parsed, "startingAmount");
    };
    const invalid: boolean = chosen.length === 0 || chosen.some(shift => !!problemFor(shift))
        || !receipt.currencies.includes(currency)
        || (receipt.useAdvancedCashManagement && !receipt.safes.some(safe => safe.safeNumber === safeId));
    const locked: boolean = !!props.disabled || busy || submitted.current;
    const sourceSafe = receipt.safes.find(safe => safe.safeNumber === (review?.[0]?.safeId || safeId));
    const preview = (): void => {
        if (locked || blocked) {
            return;
        }
        setAttempted(true);
        if (invalid) {
            setError("Select shifts, enter each starting amount, and choose the currency and required source safe.");
            return;
        }
        setError(undefined);
        const prepared: IAgentCashMovementSubmission[] = [];
        for (const shift of chosen) {
            const value: number | undefined = parseAmount(amounts[shiftValue(shift)]).value;
            if (value === undefined) {
                setError("Enter a starting amount for each selected shift.");
                return;
            }
            prepared.push({ ...shift, movementType: "startingAmount", amounts: [{ currency, amount: value }],
                safeId: receipt.useAdvancedCashManagement ? safeId : undefined });
        }
        setReview(prepared);
    };
    const record = async (): Promise<void> => {
        if (!review || !props.operations || locked || submitted.current) {
            return;
        }
        submitted.current = true;
        setBusy(true);
        setError(undefined);
        try {
            const next = await props.operations.recordStartingAmountsAsync(receipt, review, () => mounted.current && !disabled.current);
            if (mounted.current) {
                setResults(next);
            }
        } catch (failure) {
            if (mounted.current) {
                setError(`Starting balances could not be confirmed: ${errorText(failure)} Check shift reports before opening a new review.`);
            }
        } finally {
            if (mounted.current) {
                setBusy(false);
            }
        }
    };
    const recorded: number = results?.filter(result => result.status === "recorded").length || 0;
    return (
        <div className={styles.card} data-message-card="" role="region" aria-label="Starting balances" ref={container} tabIndex={-1}>
            <div className={styles.header}>
                <span className={styles.headerTitle}>Starting balances
                    <span className={styles.subtitle}>{review ? `${review.length} selected shifts` : `${targets.length} open shifts available`}</span>
                </span>
            </div>
            {!props.operations && <Note>This form is read-only here. Reopen it in POS to record starting amounts.</Note>}
            {blocked && <Note tone="warning">{blocked}</Note>}
            {error && <div role="alert"><Note tone="warning">{error}</Note></div>}
            {receipt.prefillWarning && <Note tone="warning">{receipt.prefillWarning}</Note>}
            {results && <div role="status"><Note tone={recorded === results.length ? "success" : "warning"}>
                {recorded} of {results.length} starting balances confirmed. {recorded !== results.length
                    ? results.some(result => result.status === "unknown")
                        ? "The sequence stopped. Check unknown results in shift reports before any new attempt. Do not repeat confirmed entries."
                        : "The sequence stopped. Review unattempted shifts separately; do not repeat confirmed entries."
                    : ""}
            </Note></div>}
            {!review ? (
                <div className={styles.form}>
                    <Note>Enter a new starting amount for each selected shift. Existing declarations follow the store's starting amount calculation settings.</Note>
                    <Field label="Currency" required>
                        <Select aria-label="Starting amount currency" value={currency} disabled={locked}
                            onChange={(_event, data) => setCurrency(data.value)}>
                            {receipt.currencies.map(code => <option key={code} value={code}>{code}</option>)}
                        </Select>
                    </Field>
                    {receipt.useAdvancedCashManagement && <Field label="Source safe" required>
                        <Select aria-label="Starting amount source safe" value={safeId} disabled={locked}
                            onChange={(_event, data) => setSafeId(data.value)}>
                            <option value="">Choose a safe</option>
                            {receipt.safes.map(safe => <option key={safe.safeNumber} value={safe.safeNumber}>{safe.name || safe.safeNumber} ({safe.safeNumber})</option>)}
                        </Select>
                    </Field>}
                    {targets.map(shift => {
                        const key: string = shiftValue(shift);
                        const checked: boolean = selected.includes(key);
                        const problem: string | undefined = attempted && checked ? problemFor(shift) : undefined;
                        return <div key={key} className={styles.tenderRow}>
                            <Checkbox label={`Shift ${shiftName(shift.terminalId, shift.shiftId)}`} checked={checked} disabled={locked}
                                aria-label={`Select starting balance ${shiftName(shift.terminalId, shift.shiftId)}`}
                                onChange={(_event, data) => setSelected(current => data.checked === true
                                    ? current.includes(key) ? current : current.concat(key) : current.filter(value => value !== key))} />
                            <Field validationState={problem ? "error" : "none"} validationMessage={problem}>
                                <Input aria-label={`Starting amount ${shiftName(shift.terminalId, shift.shiftId)}`}
                                    value={amounts[key] || ""} inputMode="decimal" disabled={locked || !checked}
                                    contentAfter={<span className={styles.currencyCode}>{currency}</span>}
                                    onChange={(_event, data) => setAmounts(current => ({ ...current, [key]: data.value }))} />
                            </Field>
                        </div>;
                    })}
                    <Button appearance="primary" disabled={locked || !!blocked || !props.operations} onClick={preview}>Review starting balances</Button>
                </div>
            ) : (
                <>
                    {receipt.useAdvancedCashManagement && <span>Source safe: {sourceSafe?.name || sourceSafe?.safeNumber} ({review[0]?.safeId})</span>}
                    <table className={styles.table} aria-label="Reviewed starting balances">
                        <thead><tr><th scope="col">Shift</th><th scope="col">Amount</th><th scope="col">Result</th></tr></thead>
                        <tbody>{review.map((submission, index) => {
                            const result = results?.[index];
                            return <tr key={shiftValue(submission)}>
                                <td>{shiftName(submission.terminalId, submission.shiftId)}</td>
                                <td>{formatMoney(submission.amounts[0].amount, submission.amounts[0].currency, props.formatCurrency, receipt.channelCurrency)} {submission.amounts[0].currency}</td>
                                <td>{result ? result.status === "recorded" ? `Recorded: ${result.transactionId}`
                                    : `${result.status === "unknown" ? "Outcome unknown" : "Not attempted"}${result.message ? `: ${result.message}` : ""}`
                                    : busy ? "Processing" : "Not submitted"}</td>
                            </tr>;
                        })}</tbody>
                    </table>
                    {!submitted.current && <>
                        <Note>Confirm {review.length} separate starting amount transactions. Completed entries cannot be rolled back together. No failed or uncertain entry will be retried automatically.</Note>
                        <div className={styles.footerButtons}>
                            <Button appearance="primary" disabled={locked || !props.operations} onClick={() => { void record(); }}>Confirm starting balances</Button>
                            <Button disabled={locked} onClick={() => setReview(undefined)}>Edit starting balances</Button>
                        </div>
                    </>}
                </>
            )}
            {busy && <Spinner size="small" label="Recording starting balances" />}
            {props.onCancel && <Button disabled={busy || props.disabled} onClick={props.onCancel}>Back to shifts</Button>}
        </div>
    );
}

/** Records one movement, preserving the existing single-shift and tender recount flow. */
function SingleCashMovementFormCard(props: ICashMovementFormCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentCashMovementFormReceipt = props.receipt;
    const defaults = receipt.defaults || { movementType: receipt.movementType };
    const operations: IAgentShiftOperations | undefined = props.operations;
    const movementType: string = receipt.movementType;
    const title: string = MOVEMENT_TITLES[movementType] || statusText(movementType);
    const needsTender: boolean = movementType === "safeDrop" || movementType === "bankDrop" || movementType === "tenderDeclaration";
    const tenders = receipt.tenders || [];
    const safes: ReadonlyArray<IAgentSafeBalance> = receipt.safes || [];
    const counterpartyShifts: ReadonlyArray<IAgentShiftKey> = receipt.counterpartyShifts || [];
    const supportedCurrencies: ReadonlyArray<string> = receipt.currencies && receipt.currencies.length > 0
        ? receipt.currencies
        : receipt.channelCurrency ? [receipt.channelCurrency] : [];
    const tenderRows = tenders.flatMap(option => (option.currencies || []).map(code => ({
        tenderTypeId: option.tenderTypeId,
        name: option.name,
        currency: code,
        key: cashAmountKey(option.tenderTypeId, code)
    })));
    const currencies: ReadonlyArray<string> = needsTender
        ? supportedCurrencies.filter(code => tenderRows.some(row => sameText(row.currency, code)))
        : supportedCurrencies;
    const defaultAmountText: string = defaults.amount !== undefined && defaults.amount !== null ? String(defaults.amount) : "";

    const [currency, setCurrency] = React.useState<string>(
        currencies.find(code => sameText(code, defaults.currency))
        || currencies.find(code => sameText(code, receipt.channelCurrency)) || currencies[0] || "");
    const availableTenders = tenders.filter(option => option.currencies?.some(code => sameText(code, currency)));
    const [tenderAmounts, setTenderAmounts] = React.useState<{ [key: string]: string }>(() => {
        const initial: { [key: string]: string } = {};
        if (receipt.perTender && defaults.tenderTypeId && defaultAmountText) {
            const row = tenderRows.find(item => sameText(item.tenderTypeId, defaults.tenderTypeId)
                && sameText(item.currency, defaults.currency || receipt.channelCurrency));
            if (row) {
                initial[row.key] = defaultAmountText;
            }
        }

        return initial;
    });
    const [amount, setAmount] = React.useState<string>(
        !receipt.perTender && sameText(currency, defaults.currency || receipt.channelCurrency) ? defaultAmountText : "");
    const [tender, setTender] = React.useState<string>(
        availableTenders.find(option => sameText(option.tenderTypeId, defaults.tenderTypeId))?.tenderTypeId
        || (availableTenders.length === 1 ? availableTenders[0].tenderTypeId : ""));
    const [safeId, setSafeId] = React.useState<string>(defaults.safeId || (safes.length === 1 ? safes[0].safeNumber : ""));
    const [counterpartyShift, setCounterpartyShift] = React.useState<string>(counterpartyShifts.length === 1 ? shiftValue(counterpartyShifts[0]) : "");
    const [bagNumber, setBagNumber] = React.useState<string>(defaults.bagNumber || "");
    const [recounts, setRecounts] = React.useState<{ [tenderTypeId: string]: number }>({});
    const [recountTender, setRecountTender] = React.useState<string | undefined>(undefined);
    const [busy, setBusy] = React.useState<boolean>(false);
    const [outcome, setOutcome] = React.useState<IAgentCashMovementOutcome | undefined>(undefined);
    const [message, setMessage] = React.useState<ICardMessage | undefined>(undefined);
    const [currencyProblem, setCurrencyProblem] = React.useState<{ key: string; message: string } | undefined>(undefined);
    const [requiresVerification, setRequiresVerification] = React.useState<boolean>(false);
    const [attempted, setAttempted] = React.useState<boolean>(false);
    const submittingRef = React.useRef<boolean>(false);
    const mountedRef = React.useRef<boolean>(true);
    React.useEffect(() => () => { mountedRef.current = false; }, []);

    const tenderName = (tenderTypeId: string | undefined): string => {
        const match = tenders.filter((option) => sameText(option.tenderTypeId, tenderTypeId))[0];
        return match ? match.name : tenderTypeId || "Cash";
    };

    const blocked: string | undefined = receipt.counterparty === "safe" && safes.length === 0
        ? "The store has no safes, so this movement cannot be recorded here."
        : receipt.counterparty === "shift" && counterpartyShifts.length === 0
            ? "There is no other open shift to receive the cash, so this movement cannot be recorded here."
            : needsTender && tenderRows.length === 0
                ? `No supported tender and currency combination is set up for a ${title.toLowerCase()}.`
                : undefined;

    // Builds the amount lines and the problems the associate must fix before submitting.
    const lines: IAgentCashMovementAmount[] = [];
    const lineProblems: { [key: string]: string } = {};
    if (receipt.perTender) {
        tenderRows.forEach((option) => {
            const parsed: IParsedAmount = parseAmount(tenderAmounts[option.key] || "");
            const problem: string | undefined = amountProblem(parsed, movementType);
            if (problem) {
                lineProblems[option.key] = problem;
            } else if (parsed.value !== undefined) {
                lines.push({ tenderTypeId: option.tenderTypeId, currency: option.currency, amount: parsed.value });
            }
        });
    } else {
        const parsed: IParsedAmount = parseAmount(amount);
        const problem: string | undefined = parsed.value === undefined && !parsed.invalid
            ? "Enter an amount."
            : amountProblem(parsed, movementType);
        if (problem) {
            lineProblems.single = problem;
        } else if (parsed.value !== undefined) {
            lines.push({ tenderTypeId: needsTender ? tender || undefined : undefined, currency: currency, amount: parsed.value });
        }
    }

    const formProblems: string[] = [];
    if (Object.keys(lineProblems).length > 0) {
        formProblems.push("Fix the highlighted amounts.");
    } else if (lines.length === 0) {
        formProblems.push(receipt.perTender ? "Enter an amount for at least one tender." : "Enter an amount.");
    }
    if (!receipt.perTender && !currency) {
        formProblems.push("Choose a currency.");
    }
    if (needsTender && !receipt.perTender && !availableTenders.some(option => sameText(option.tenderTypeId, tender))) {
        formProblems.push("Choose a tender available in the selected currency.");
    }
    if (receipt.counterparty === "safe" && !safeId) {
        formProblems.push("Choose a safe.");
    }
    if (receipt.counterparty === "shift" && !counterpartyShift) {
        formProblems.push("Choose the shift that receives the cash.");
    }
    const trimmedBag: string = bagNumber.trim();
    if (receipt.requiresBagNumber && (trimmedBag.length === 0 || trimmedBag.length > MAX_BAG_NUMBER_LENGTH)) {
        formProblems.push(`Enter a bank bag number of 1 to ${MAX_BAG_NUMBER_LENGTH} characters.`);
    }

    const onSubmit = async (): Promise<void> => {
        setAttempted(true);
        if (!operations || blocked || requiresVerification || formProblems.length > 0 || busy || submittingRef.current) {
            return;
        }

        const submission: IAgentCashMovementSubmission = {
            movementType: receipt.movementType,
            terminalId: receipt.terminalId,
            shiftId: receipt.shiftId,
            amounts: lines
        };
        if (receipt.counterparty === "safe" && safeId) {
            submission.safeId = safeId;
        }
        if (receipt.counterparty === "shift") {
            const chosen: IAgentShiftKey | undefined = counterpartyShifts.filter((shift: IAgentShiftKey) => shiftValue(shift) === counterpartyShift)[0];
            if (chosen) {
                submission.counterpartyShift = { terminalId: chosen.terminalId, shiftId: chosen.shiftId };
            }
        }
        if (receipt.requiresBagNumber) {
            submission.bagNumber = trimmedBag;
        }
        if (movementType === "tenderDeclaration") {
            const sent: IAgentCashRecount[] = Object.keys(recounts)
                .filter((tenderTypeId: string) => recounts[tenderTypeId] > 0
                    && lines.some((line: IAgentCashMovementAmount) => sameText(line.tenderTypeId, tenderTypeId)))
                .map((tenderTypeId: string) => ({ tenderTypeId: tenderTypeId, count: recounts[tenderTypeId] }));
            if (sent.length > 0) {
                submission.recounts = sent;
            }
        }

        submittingRef.current = true;
        setBusy(true);
        setMessage(undefined);
        setCurrencyProblem(undefined);
        try {
            const result: IAgentCashMovementOutcome = await operations.recordCashMovementAsync(submission);
            if (!mountedRef.current) {
                return;
            }

            if (result.result === "recountRequired") {
                const recountId: string | undefined = result.recountTenderTypeId;
                if (recountId) {
                    const next: { [tenderTypeId: string]: number } = { ...recounts };
                    next[recountId] = (next[recountId] || 0) + 1;
                    setRecounts(next);
                }
                setRecountTender(recountId);
                setMessage({
                    tone: "warning",
                    text: result.message || "A tender's count is outside the allowed difference. Count it again and submit the declaration again."
                });
                return;
            }

            setOutcome(result);
            setRecountTender(undefined);
        } catch (error) {
            if (mountedRef.current) {
                const rawMessage: string = (error as Error)?.message || "";
                const currencyFailure: boolean = rawMessage.includes("CashMovementCurrencyUnsupported");
                if (!currencyFailure) {
                    setRequiresVerification(true);
                }
                const index: RegExpExecArray | null = currencyFailure ? /amounts\[(\d+)\]/.exec(rawMessage) : null;
                const line: IAgentCashMovementAmount | undefined = index ? lines[Number(index[1])] : undefined;
                if (line?.tenderTypeId) {
                    setCurrencyProblem({
                        key: receipt.perTender ? cashAmountKey(line.tenderTypeId, line.currency) : "single",
                        message: errorText(error)
                    });
                }
                setMessage({
                    tone: "warning",
                    text: currencyFailure
                        ? `${line ? `${tenderName(line.tenderTypeId)} (${line.currency}): ` : ""}${errorText(error)}`
                        : `Nothing was confirmed as recorded: ${errorText(error)} Check the shift's X report or the safe balances, then open a new form before trying again.`
                });
            }
        } finally {
            submittingRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
            }
        }
    };

    const subtitle: string = `Shift ${shiftName(receipt.terminalId, receipt.shiftId)}`
        + (receipt.useAdvancedCashManagement ? " \u00b7 Advanced cash management" : "");

    if (outcome) {
        const recorded = outcome.amounts && outcome.amounts.length > 0 ? outcome.amounts : undefined;
        const channelCurrency: string = outcome.channelCurrency || receipt.channelCurrency;
        return (
            <div className={styles.card} data-message-card="">
                <div className={styles.header}>
                    <span className={styles.headerTitle}>
                        {title}
                        <span className={styles.subtitle}>{subtitle}</span>
                    </span>
                    <span className={mergeClasses(styles.pill, styles.pillSuccess)}>Recorded</span>
                </div>
                <Note tone="success">
                    {title} recorded{outcome.transactionId ? ` as transaction ${outcome.transactionId}` : ""}.
                </Note>
                {recorded && (
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                <th scope="col">Tender</th>
                                <th scope="col">Amount</th>
                                <th scope="col">In {channelCurrency || "store currency"}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {recorded.map((line, index: number) => (
                                <tr key={`${line.tenderTypeId || "cash"}-${line.currency}-${index}`}>
                                    <td>{tenderName(line.tenderTypeId)}</td>
                                    <td>{formatMoney(line.amount, line.currency, props.formatCurrency, channelCurrency)}</td>
                                    <td>{formatMoney(line.channelAmount, channelCurrency || undefined, props.formatCurrency, channelCurrency)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        );
    }

    const showProblems: boolean = attempted || Object.keys(lineProblems).some((key: string) => key !== "single");
    const rule = amountRule(movementType);
    const singleProblem: string | undefined = attempted || (amount.trim().length > 0) ? lineProblems.single : undefined;

    return (
        <div className={styles.card} data-message-card="">
            <div className={styles.header}>
                <span className={styles.headerTitle}>
                    {title}
                    <span className={styles.subtitle}>{subtitle}</span>
                </span>
                <span className={mergeClasses(styles.pill, styles.pillBrand)}>Review</span>
            </div>
            {blocked && <Note tone="warning">{blocked}</Note>}
            {!operations && <Note>This form is read-only here. Record cash from the side chat in POS.</Note>}
            {message && <Note tone={message.tone}>{message.text}</Note>}
            {receipt.prefillWarning && <Note tone="warning">{receipt.prefillWarning}</Note>}
            {movementType === "tenderDeclaration" && <Note>Enter the counted amount for each tender and currency. Blank rows are recorded as zero.</Note>}
            <div className={styles.form}>
                {!receipt.perTender && currencies.length > 1 && (
                    <Field label="Currency" required={true}>
                        <Select value={currency} disabled={busy} onChange={(_event, data) => {
                            setCurrency(data.value);
                            if (!tenders.some(option => sameText(option.tenderTypeId, tender)
                                && option.currencies.some(code => sameText(code, data.value)))) {
                                setTender("");
                            }
                            setCurrencyProblem(undefined);
                        }}>
                            {currencies.map((code: string) => <option key={code} value={code}>{code}</option>)}
                        </Select>
                    </Field>
                )}
                {receipt.perTender ? (
                    tenderRows.map((option) => {
                        const recounting: boolean = sameText(option.tenderTypeId, recountTender);
                        const problem: string | undefined = currencyProblem?.key === option.key
                            ? currencyProblem.message : showProblems ? lineProblems[option.key] : undefined;
                        const count: number = recounts[option.tenderTypeId] || 0;
                        return (
                            <div key={option.key} className={mergeClasses(styles.tenderRow, recounting && styles.recountTender)}>
                                <span className={styles.itemMain}>
                                    <span className={styles.itemTitle}>{option.name}</span>
                                    {count > 0 && <span className={styles.itemMeta}>Recount {count}</span>}
                                </span>
                                <Field
                                    validationState={problem ? "error" : "none"}
                                    validationMessage={problem}
                                >
                                    <Input
                                        value={tenderAmounts[option.key] || ""}
                                        inputMode="decimal"
                                        disabled={busy || !!blocked}
                                        aria-label={`${option.name} amount in ${option.currency}`}
                                        placeholder={movementType === "tenderDeclaration" ? "Counted" : "0.00"}
                                        contentAfter={<span className={mergeClasses(styles.itemMeta, styles.currencyCode)}>{option.currency}</span>}
                                        onChange={(_event, data) => {
                                            setTenderAmounts(current => ({ ...current, [option.key]: data.value }));
                                            if (currencyProblem?.key === option.key) {
                                                setCurrencyProblem(undefined);
                                            }
                                        }}
                                    />
                                </Field>
                            </div>
                        );
                    })
                ) : (
                    <>
                        {needsTender && (
                            <Field label="Tender" required={true}>
                                <Select value={tender} disabled={busy || !!blocked} onChange={(_event, data) => setTender(data.value)}>
                                    <option value="">Choose a tender</option>
                                    {availableTenders.map((option) => <option key={option.tenderTypeId} value={option.tenderTypeId}>{option.name}</option>)}
                                </Select>
                            </Field>
                        )}
                        <Field
                            label="Amount"
                            required={true}
                            hint={singleProblem ? undefined : rule.text}
                            validationState={singleProblem || currencyProblem ? "error" : "none"}
                            validationMessage={currencyProblem?.message || singleProblem}
                        >
                            <Input
                                value={amount}
                                inputMode="decimal"
                                disabled={busy || !!blocked}
                                placeholder="0.00"
                                contentAfter={currency ? <span className={mergeClasses(styles.itemMeta, styles.currencyCode)}>{currency}</span> : undefined}
                                onChange={(_event, data) => setAmount(data.value)}
                            />
                        </Field>
                    </>
                )}
                {receipt.counterparty === "safe" && safes.length > 0 && (
                    <Field label={movementType === "safeDrop" ? "To safe" : "From safe"} required={true}>
                        <Select value={safeId} disabled={busy} onChange={(_event, data) => setSafeId(data.value)}>
                            <option value="">Choose a safe</option>
                            {safes.map((safe: IAgentSafeBalance) => (
                                <option key={safe.safeNumber} value={safe.safeNumber}>
                                    {`${safe.name || safe.safeNumber} \u00b7 ${formatAmount(safe.balance, props.formatCurrency)}`}
                                </option>
                            ))}
                        </Select>
                    </Field>
                )}
                {receipt.counterparty === "shift" && counterpartyShifts.length > 0 && (
                    <Field label="To shift" required={true}>
                        <Select value={counterpartyShift} disabled={busy} onChange={(_event, data) => setCounterpartyShift(data.value)}>
                            <option value="">Choose a shift</option>
                            {counterpartyShifts.map((shift: IAgentShiftKey) => (
                                <option key={shiftValue(shift)} value={shiftValue(shift)}>{`Shift ${shiftName(shift.terminalId, shift.shiftId)}`}</option>
                            ))}
                        </Select>
                    </Field>
                )}
                {receipt.requiresBagNumber && (
                    <Field
                        label="Bank bag number"
                        required={true}
                        hint={`${bagNumber.length}/${MAX_BAG_NUMBER_LENGTH}`}
                        validationState={attempted && (trimmedBag.length === 0) ? "error" : "none"}
                        validationMessage={attempted && trimmedBag.length === 0 ? "Enter the bag number." : undefined}
                    >
                        <Input
                            value={bagNumber}
                            disabled={busy}
                            onChange={(_event, data) => setBagNumber(data.value.substring(0, MAX_BAG_NUMBER_LENGTH))}
                        />
                    </Field>
                )}
            </div>
            {operations && (
                <div className={styles.footer}>
                    <div className={styles.footerTotals}>
                        <span>{lines.length === 0 ? "Nothing entered yet" : `${lines.length} line${lines.length === 1 ? "" : "s"}`}</span>
                        <span className={styles.footerTotal}>{lines.length > 0
                            ? totalsText(lines.map(line => ({ amount: line.amount, currencyCode: line.currency })), props.formatCurrency, receipt.channelCurrency)
                            : ""}</span>
                    </div>
                    {attempted && formProblems.length > 0 && <span className={styles.error} role="alert">{formProblems.join(" ")}</span>}
                    <div className={styles.footerButtons}>
                        <Button
                            className={styles.primaryButton}
                            appearance="primary"
                            icon={busy ? <Spinner size="tiny" /> : undefined}
                            disabled={busy || !!blocked || requiresVerification}
                            onClick={() => { void onSubmit(); }}
                        >
                            {busy ? "Recording\u2026" : recountTender ? "Submit the recount" : `Record ${title.toLowerCase()}`}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}

/** What the close shift card needs. */
export interface ICloseShiftCardProps {
    receipt: IAgentCloseShiftReceipt;
    /** Closes the shift. Without it the card is read-only. */
    operations?: IAgentShiftOperations;
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
    /** True when the card sits inside another card, so it drops its own frame. */
    embedded?: boolean;
    /** Tells the card holding it what closing did. */
    onClosed?: (outcome: IAgentCloseShiftOutcome) => void;
    /** Lets a workflow reread authoritative status after an uncertain close without replaying it. */
    onCloseFailed?: (error: unknown) => void;
    /** Hides the close form, for the card holding it. */
    onCancel?: () => void;
    /**
     * True when the card is the body of a Review and close dialog. The dialog is the confirmation, so
     * Confirm close closes the shift without asking again.
     */
    inDialog?: boolean;
}

/**
 * Says what closing a shift did, in the associate's words.
 * @param outcome What closing did.
 * @returns The text.
 */
function closeOutcomeText(outcome: IAgentCloseShiftOutcome): string {
    switch (outcome.result) {
        case "blindClosed":
            return "Shift blind closed. An authorized employee can fully close it later.";
        case "alreadyClosed":
            return "This shift was already closed. Nothing changed.";
        default:
            return "Shift closed.";
    }
}

/**
 * Confirms closing one shift: what to check first, full or blind close, and what closing did. It closes
 * with the shift operations POS supplied, so it does not depend on the agent once it is shown.
 * @param props The shift.
 * @returns The card.
 */
export function CloseShiftCard(props: ICloseShiftCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentCloseShiftReceipt = props.receipt;
    const allowed: ReadonlyArray<AgentClosePhase> = receipt.allowedPhases || [];
    const [phase, setPhase] = React.useState<AgentClosePhase>(
        receipt.defaultPhase && allowed.indexOf(receipt.defaultPhase) >= 0 ? receipt.defaultPhase : allowed[0] || "close");
    const [confirming, setConfirming] = React.useState<boolean>(false);
    const [busy, setBusy] = React.useState<boolean>(false);
    const [outcome, setOutcome] = React.useState<IAgentCloseShiftOutcome | undefined>(undefined);
    const [error, setError] = React.useState<string | undefined>(undefined);
    const [requiresRefresh, setRequiresRefresh] = React.useState<boolean>(false);
    const mountedRef = React.useRef<boolean>(true);
    React.useEffect(() => () => { mountedRef.current = false; }, []);

    const operations: IAgentShiftOperations | undefined = props.operations;
    const where: string = `shift ${receipt.shiftId} on terminal ${receipt.terminalId}`;
    const closingRef = React.useRef<boolean>(false);
    const blocked: string | undefined = (requiresRefresh
        ? `${error || "The close outcome is unknown."} Refresh and reopen this shift before another close attempt.`
        : undefined)
        || receipt.blockedReason
        || (allowed.length === 0 ? `A ${statusText(receipt.status).toLowerCase()} shift cannot be closed here.`
            : allowed.indexOf(phase) < 0 ? "This close option is no longer available. Refresh the card." : undefined);
    const phaseText: string = phase === "blindClose" ? "blind close" : "full close";
    const opened: string | undefined = formatDateTime(receipt.openedAt);
    const meta: string[] = [];
    if (receipt.staffId) {
        meta.push(`Staff ${receipt.staffId}`);
    }
    if (receipt.cashDrawer) {
        meta.push(receipt.cashDrawer);
    }
    if (opened) {
        meta.push(`Opened ${opened}`);
    }

    const onClose = async (): Promise<void> => {
        if (!operations || blocked || props.disabled || closingRef.current) {
            return;
        }

        closingRef.current = true;
        setBusy(true);
        setError(undefined);
        try {
            const result: IAgentCloseShiftOutcome = await operations.closeShiftAsync({ terminalId: receipt.terminalId, shiftId: receipt.shiftId }, phase);
            if (mountedRef.current) {
                setOutcome(result);
                if (!result.closedCurrentShift || result.signedOut === false) {
                    props.onClosed?.(result);
                }
            }
        } catch (closeError) {
            if (mountedRef.current) {
                setRequiresRefresh(true);
                setError(`The close could not be confirmed: ${errorText(closeError)}. Check the refreshed shift status before trying again.`);
                props.onCloseFailed?.(closeError);
            }
        } finally {
            closingRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
                setConfirming(false);
            }
        }
    };

    const unverifiedChecks: string[] = [];
    if (receipt.voidCount === undefined) {
        unverifiedChecks.push("void totals");
    }
    if (receipt.unreconciledLineCount === undefined) {
        unverifiedChecks.push("cash reconciliation");
    }
    if (receipt.hasPendingOfflineTransactions === undefined) {
        unverifiedChecks.push("offline transactions");
    }
    const checks: IAgentClosingFact[] = [];
    if (receipt.voidCount !== undefined) {
        checks.push({ label: "Voided sales", value: String(receipt.voidCount), tone: "neutral" });
    }
    if (receipt.unreconciledLineCount !== undefined) {
        checks.push({
            label: "Unreconciled cash lines",
            value: String(receipt.unreconciledLineCount),
            tone: receipt.unreconciledLineCount > 0 ? "warning" : "success"
        });
    }
    if (receipt.hasPendingOfflineTransactions !== undefined) {
        checks.push({
            label: "Offline transactions",
            value: receipt.hasPendingOfflineTransactions ? "Pending" : "None",
            tone: receipt.hasPendingOfflineTransactions ? "warning" : "success"
        });
    }

    const body: JSX.Element = (
        <>
            {props.inDialog ? (
                <span className={styles.itemMeta}>
                    {`Target: shift ${shiftName(receipt.terminalId, receipt.shiftId)}${meta.length > 0 ? ` \u00b7 ${meta.join(" \u00b7 ")}` : ""} \u00b7 `}
                    {statusText(outcome ? outcome.status : receipt.status)}
                </span>
            ) : (
                <div className={styles.header}>
                    <span className={styles.headerTitle}>
                        {outcome ? "Shift closed" : "Close shift"}
                        <span className={styles.subtitle}>
                            Shift {shiftName(receipt.terminalId, receipt.shiftId)}{meta.length > 0 ? ` \u00b7 ${meta.join(" \u00b7 ")}` : ""}
                        </span>
                    </span>
                    <span className={statusPillClass(styles, outcome ? outcome.status : receipt.status)}>
                        {statusText(outcome ? outcome.status : receipt.status)}
                    </span>
                </div>
            )}
            {outcome ? (
                <>
                    <Note tone={outcome.result === "alreadyClosed" ? "info" : "success"}>{closeOutcomeText(outcome)}</Note>
                    <div className={styles.rows}>
                        <span className={styles.label}>Result</span>
                        <span className={styles.value}>{statusText(outcome.result)}</span>
                        <span className={styles.label}>Shift status</span>
                        <span className={styles.value}>{statusText(outcome.status)}</span>
                        {outcome.transactionId && (
                            <>
                                <span className={styles.label}>Transaction</span>
                                <span className={styles.value}>{outcome.transactionId}</span>
                            </>
                        )}
                    </div>
                    {outcome.warnings.map((warning: string, index: number) => (
                        <Note key={`${index}-${warning}`}>{warning}</Note>
                    ))}
                    {props.inDialog && props.onCancel && !outcome.closedCurrentShift && (
                        <div className={styles.footerButtons}>
                            <Button className={styles.primaryButton} appearance="primary" onClick={props.onCancel}>Done</Button>
                        </div>
                    )}
                </>
            ) : (
                <>
                    {checks.length > 0 && (
                        <div className={styles.facts}>
                            {checks.map((check: IAgentClosingFact) => (
                                <div
                                    key={check.label}
                                    className={mergeClasses(styles.fact, check.tone === "success" && styles.factSuccess, check.tone === "warning" && styles.factWarning)}
                                >
                                    <span className={styles.factLabel}>{check.label}</span>
                                    <span className={styles.factValue}>{check.value}</span>
                                </div>
                            ))}
                        </div>
                    )}
                    {blocked ? (
                        <>
                            <Note tone="warning">{blocked}</Note>
                            {props.onCancel && <Button onClick={props.onCancel}>Back to shifts</Button>}
                        </>
                    ) : (
                        <>
                            {receipt.signOutOnClose && <Note>Closing this shift will sign you out of POS.</Note>}
                            {receipt.reportWarning && <Note tone="warning">{receipt.reportWarning}</Note>}
                            {unverifiedChecks.length > 0 && (
                                <span className={styles.itemMeta} role="note">Not verified: {unverifiedChecks.join(", ")}.</span>
                            )}
                            {(receipt.unreconciledLineCount || 0) > 0 && (
                                <Note tone="warning">
                                    Reconcile the open cash lines first if your store requires it.
                                    {" "}
                                    <Button
                                        className={styles.smallButton}
                                        size="small"
                                        appearance="secondary"
                                        disabled={props.disabled || busy}
                                        onClick={() => props.onPrompt(`Show cash lines to reconcile for ${where}`)}
                                    >
                                        Review cash lines
                                    </Button>
                                </Note>
                            )}
                            {receipt.hasPendingOfflineTransactions && (
                                <Note tone="warning">Sync POS so its offline transactions reach Commerce before you close.</Note>
                            )}
                            {allowed.length > 1 ? (
                                <Field label="How to close">
                                    <RadioGroup
                                        value={phase}
                                        disabled={busy || !operations}
                                        onChange={(_event, radioData) => setPhase(radioData.value === "blindClose" ? "blindClose" : "close")}
                                    >
                                        <Radio value="close" label="Full close: end the shift" />
                                        <Radio value="blindClose" label="Blind close: free the register and finish closing later" />
                                    </RadioGroup>
                                </Field>
                            ) : (
                                <span className={styles.itemMeta}>
                                    {receipt.status.toLowerCase() === "blindclosed"
                                        ? "This shift was blind closed, so it can only be fully closed now."
                                        : `This shift can be closed with a ${phaseText}.`}
                                </span>
                            )}
                            {phase === "close" && (
                                <Note>
                                    Closing does not record a tender declaration. Declare tender first if your store's checklist asks for it.
                                    {" "}
                                    <Button
                                        className={styles.smallButton}
                                        size="small"
                                        appearance="secondary"
                                        disabled={props.disabled || busy}
                                        onClick={() => props.onPrompt(`Declare tender for ${where}`)}
                                    >
                                        Declare tender
                                    </Button>
                                </Note>
                            )}
                            {error && <Note tone="warning">{error}</Note>}
                            {props.inDialog && receipt.unreconciledLineCount === 0 && receipt.hasPendingOfflineTransactions === false && (
                                <span className={styles.itemMeta}>Outstanding issues: none.</span>
                            )}
                            {!operations ? (
                                <Note>This card is read-only here. Close the shift from the side chat in POS.</Note>
                            ) : props.inDialog ? (
                                <>
                                    <Note>
                                        {"Closing ends this shift on the register. It doesn't post the store statement. "}
                                        {phase === "blindClose"
                                            ? "A blind closed shift can be fully closed later."
                                            : "A closed shift cannot be reopened."}
                                    </Note>
                                    <div className={styles.footerButtons}>
                                        {props.onCancel && (
                                            <Button className={styles.primaryButton} disabled={busy} onClick={props.onCancel}>
                                                Cancel
                                            </Button>
                                        )}
                                        <Button
                                            className={styles.primaryButton}
                                            appearance="primary"
                                            icon={busy ? <Spinner size="tiny" /> : undefined}
                                            disabled={props.disabled || busy}
                                            onClick={() => { void onClose(); }}
                                        >
                                            {busy ? "Closing\u2026" : phase === "blindClose" ? "Confirm blind close" : "Confirm close"}
                                        </Button>
                                    </div>
                                </>
                            ) : confirming ? (
                                <>
                                    <Note tone="warning">
                                        {`Close shift ${shiftName(receipt.terminalId, receipt.shiftId)} with a ${phaseText}? `}
                                        {phase === "blindClose" ? "It will remain blind closed until it is fully closed." : "It cannot be reopened."}
                                    </Note>
                                    <div className={styles.footerButtons}>
                                        <Button
                                            className={styles.primaryButton}
                                            appearance="primary"
                                            icon={busy ? <Spinner size="tiny" /> : undefined}
                                            disabled={busy || props.disabled}
                                            onClick={() => { void onClose(); }}
                                        >
                                            {busy ? "Closing\u2026" : "Yes, close it"}
                                        </Button>
                                        <Button className={styles.primaryButton} disabled={busy} onClick={() => setConfirming(false)}>
                                            Not yet
                                        </Button>
                                    </div>
                                </>
                            ) : (
                                <div className={styles.footerButtons}>
                                    <Button
                                        className={styles.primaryButton}
                                        appearance="primary"
                                        disabled={props.disabled || busy}
                                        onClick={() => setConfirming(true)}
                                    >
                                        {phase === "blindClose" ? "Blind close shift" : "Close shift"}
                                    </Button>
                                    {props.onCancel && (
                                        <Button className={styles.primaryButton} disabled={busy} onClick={props.onCancel}>
                                            Cancel
                                        </Button>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </>
            )}
        </>
    );

    return props.inDialog
        ? <div className={styles.dialogBody}>{body}</div>
        : props.embedded
            ? <div className={styles.embedded}>{body}</div>
            : <div className={styles.card} data-message-card="">{body}</div>;
}

/** What the closing steps card needs. */
export interface IClosingStepsCardProps {
    receipt: IAgentClosingStepsReceipt;
    /** Runs the close step. Without it the close step sends its request instead. */
    operations?: IAgentShiftOperations;
    /** Sends a step's request as if the associate had typed it. */
    onPrompt: (prompt: string) => void;
    disabled?: boolean;
    /**
     * Where the card is shown. In the side chat (the default) it is a message card and the close step
     * opens below the steps; on the Shifts view page it is a section and the close step opens a dialog.
     */
    layout?: "chat" | "page";
    /** Tells the page holding the card that the shift was closed, so it can read the shifts again. */
    onClosed?: (outcome: IAgentCloseShiftOutcome) => void;
}

/** The button a closing step's action shows, unless the step names its own. */
const STEP_ACTION_LABELS: { [action: string]: string } = {
    confirm: "Mark done",
    declareTender: "Enter count",
    reconcile: "Reconcile",
    close: "Review and close"
};

/** The state chip a closing step shows. */
interface IStepState {
    text: string;
    tone: "neutral" | "success" | "warning" | "danger" | "brand";
}

/**
 * Gets the steps a closing steps card shows as the agent's request, so the Shifts view shows the same
 * steps. What POS added from the shift's data, the close step's blocked reason and the default headline,
 * is left out because the view reads the shift again.
 * @param receipt The card's receipt.
 * @returns The request.
 */
function toClosingStepsRequest(receipt: IAgentClosingStepsReceipt): IAgentClosingStepsRequest {
    const blockedReason: string | undefined = receipt.closeShift?.blockedReason;
    return {
        headline: receipt.headline && !/^closing shift\b/i.test(receipt.headline) ? receipt.headline : undefined,
        source: receipt.source,
        steps: (receipt.steps || []).map((step: IAgentClosingStep): IAgentClosingStep =>
            step.action === "close" && step.status === "blocked" && blockedReason !== undefined && step.detail === blockedReason
                ? { ...step, status: "todo", detail: undefined }
                : { ...step })
    };
}

/**
 * The steps to close one shift, built by the agent from the store's closing guidelines and the shift's
 * current data. Manual checks are confirmed on the card, tender and cash steps open their own cards,
 * and the close step opens the close confirmation once the steps before it are done.
 * @param props The steps.
 * @returns The card.
 */
export function ClosingStepsCard(props: IClosingStepsCardProps): JSX.Element {
    const styles = useStyles();
    const receipt: IAgentClosingStepsReceipt = props.receipt;
    const isPage: boolean = props.layout === "page";
    // Steps the associate confirmed or started on this card, by index.
    const [confirmed, setConfirmed] = React.useState<ReadonlyArray<number>>([]);
    const [started, setStarted] = React.useState<ReadonlyArray<number>>([]);
    const [showClose, setShowClose] = React.useState<boolean>(false);
    const [closeOutcome, setCloseOutcome] = React.useState<IAgentCloseShiftOutcome | undefined>(undefined);
    const isClosed: boolean = receipt.closeShift?.status === "Closed" || closeOutcome?.status === "Closed";
    const [verification, setVerification] = React.useState<{ pending: boolean; count?: number; error?: string } | undefined>(undefined);
    const refreshVerification = React.useRef<() => void>(() => {});
    React.useEffect(() => {
        const operations: IAgentShiftOperations | undefined = props.operations;
        if (isPage || isClosed || !operations || !receipt.terminalId || receipt.shiftId === undefined) {
            return;
        }
        let version: number = 0;
        let active: boolean = true;
        const key: IAgentShiftKey = { terminalId: receipt.terminalId, shiftId: receipt.shiftId };
        refreshVerification.current = () => {
            const current: number = ++version;
            setVerification({ pending: true });
            operations.reviewCashLinesAsync([key]).then(result => {
                if (active && current === version) {
                    setVerification({ pending: false, count: result.pendingLines.length });
                }
            }).catch((error: unknown) => {
                if (active && current === version) {
                    setVerification({ pending: false, error: errorText(error) });
                }
            });
        };
        const unsubscribe = subscribeToShiftDataChanges((outcome?: IAgentCloseShiftOutcome) => {
            if (outcome?.status === "Closed" && key.shiftId === outcome.shiftId
                && sameText(key.terminalId, outcome.terminalId)) {
                setCloseOutcome(outcome);
            } else if (outcome?.canRefresh !== false) {
                refreshVerification.current();
            }
        });
        if (verification?.pending) {
            refreshVerification.current();
        }
        return () => { active = false; unsubscribe(); refreshVerification.current = () => {}; };
    }, [isPage, isClosed, props.operations, receipt.terminalId, receipt.shiftId]);
    const steps: ReadonlyArray<IAgentClosingStep> = (receipt.steps || []).map(step =>
        step.action === "reconcile" && verification
            ? { ...step, status: verification.count === 0 && !verification.pending && !verification.error ? "done" : "attention",
                detail: verification.pending ? "Checking cash lines." : verification.error
                    ? "Cash reconciliation could not be verified. Refresh before closing this shift."
                    : step.detail === "Cash reconciliation could not be verified. Refresh before closing this shift." ? undefined : step.detail }
            : step);
    const facts: ReadonlyArray<IAgentClosingFact> = (receipt.facts || []).filter(fact =>
        !verification || fact.label !== "Cash lines to reconcile").concat(
        verification && !verification.pending && verification.count !== undefined
            ? [{ label: "Cash lines to reconcile", value: String(verification.count), tone: verification.count > 0 ? "warning" : "success" }]
            : []);
    const checking: boolean = !!verification && (verification.pending || !!verification.error);
    const verificationError: string | undefined = verification?.error
        || (!verification && receipt.closeShift?.unreconciledLineCount === undefined
            && steps.some(step => step.action === "reconcile" && step.status === "attention")
            ? "Cash reconciliation could not be verified" : undefined);

    const isDone = (step: IAgentClosingStep, index: number): boolean =>
        step.action === "reconcile"
            ? !props.disabled && step.status === "done"
            : step.status === "done" || confirmed.indexOf(index) >= 0 || (step.action === "close" && closeOutcome !== undefined);
    const counts = (step: IAgentClosingStep): boolean => step.status !== "info";
    const actionable: number = steps.filter(counts).length;
    const doneCount: number = steps.filter((step: IAgentClosingStep, index: number) => counts(step) && isDone(step, index)).length;
    const remaining: number = actionable - doneCount;
    const waitingOn = (closeIndex: number): number[] => steps
        .map((step: IAgentClosingStep, index: number) => ({ step: step, index: index }))
        .filter((entry: { step: IAgentClosingStep; index: number }) =>
            entry.index !== closeIndex && counts(entry.step) && entry.step.action !== "close" && !isDone(entry.step, entry.index))
        .map((entry: { step: IAgentClosingStep; index: number }) => entry.index + 1);
    const where: string | undefined = receipt.terminalId && receipt.shiftId !== undefined
        ? `shift ${receipt.shiftId} on terminal ${receipt.terminalId}`
        : undefined;
    // Keep templates in the receipt so copied checklists bind to the shift currently being reviewed.
    const stepPrompt = (step: IAgentClosingStep): string | undefined =>
        step.prompt?.replace(/\{shift\}/g, () => where || "my shift");
    const subtitle: string[] = [];
    if (receipt.terminalId) {
        subtitle.push(receipt.terminalId);
    }
    if (receipt.closeShift?.staffId) {
        subtitle.push(`Staff ${receipt.closeShift.staffId}`);
    }
    if (receipt.shiftId !== undefined) {
        subtitle.push(`shift ${receipt.shiftId}`);
    }
    if (receipt.closeShift) {
        subtitle.push(statusText(closeOutcome ? closeOutcome.status : receipt.closeShift.status));
        const opened: string | undefined = formatDateTime(receipt.closeShift.openedAt);
        if (opened) {
            subtitle.push(`opened ${opened}`);
        }
    }
    // The agent's own headline, when it says more than which shift this is.
    const headline: string | undefined = receipt.headline && !/^closing shift\b/i.test(receipt.headline) ? receipt.headline : undefined;
    const anyStepSource: boolean = steps.some((step: IAgentClosingStep) => !!step.source);

    const stepState = (step: IAgentClosingStep, index: number): IStepState => {
        if (step.action === "reconcile" && props.disabled) {
            return { text: "Checking cash lines", tone: "neutral" };
        }
        if (step.action === "close" && closeOutcome) {
            return { text: statusText(closeOutcome.status), tone: "success" };
        }
        if (step.status === "done") {
            return { text: step.action === "reconcile" ? "No pending lines for this shift" : "System verified", tone: "success" };
        }
        if (step.action !== "reconcile" && confirmed.indexOf(index) >= 0) {
            return { text: "Confirmed by worker", tone: "success" };
        }
        if (step.status === "blocked") {
            return { text: "Blocked", tone: "danger" };
        }
        if (started.indexOf(index) >= 0 || (step.action === "close" && showClose)) {
            return { text: "In progress", tone: "brand" };
        }
        if (step.status === "attention") {
            return { text: "Needs attention", tone: "warning" };
        }
        if (step.status === "info") {
            return { text: "For information", tone: "neutral" };
        }
        return { text: "Not started", tone: "neutral" };
    };

    const renderChip = (state: IStepState): JSX.Element => (
        <span
            className={mergeClasses(
                styles.pill,
                styles.stepPill,
                state.tone === "success" && styles.pillSuccess,
                state.tone === "warning" && styles.pillWarning,
                state.tone === "danger" && styles.pillDanger,
                state.tone === "brand" && styles.pillBrand)}
        >
            {state.text}
        </span>
    );

    const renderIcon = (step: IAgentClosingStep, index: number): JSX.Element | null => {
        if (isDone(step, index)) {
            return <CheckmarkCircleFilled className={mergeClasses(styles.stepIcon, styles.stepDone)} aria-label="Done" />;
        }

        switch (step.status) {
            case "attention":
                return <WarningRegular className={mergeClasses(styles.stepIcon, styles.stepAttention)} aria-label="Needs attention" />;
            case "blocked":
                return <ErrorCircleRegular className={mergeClasses(styles.stepIcon, styles.stepBlocked)} aria-label="Blocked" />;
            case "info":
                return <InfoRegular className={mergeClasses(styles.stepIcon, styles.stepInfo)} aria-label="For information" />;
            default:
                return null;
        }
    };

    const startStep = (step: IAgentClosingStep, index: number): void => {
        if (step.action === "confirm") {
            setConfirmed(confirmed.concat([index]));
            return;
        }

        if (step.action === "close") {
            if (receipt.closeShift && props.operations) {
                setShowClose(true);
            } else if (stepPrompt(step) || where) {
                props.onPrompt(stepPrompt(step) || `Close ${where}`);
            }
            return;
        }

        const fallback: string | undefined = step.action === "declareTender"
            ? `Declare tender for ${where || "my shift"}`
            : step.action === "reconcile"
                ? `Show cash lines to reconcile for ${where || "my shift"}`
                : undefined;
        const prompt: string | undefined = fallback || stepPrompt(step);
        if (prompt) {
            setStarted(started.indexOf(index) >= 0 ? started : started.concat([index]));
            props.onPrompt(prompt);
        }
    };

    const renderActions = (step: IAgentClosingStep, index: number): JSX.Element | null => {
        if (isDone(step, index) || step.status === "info" || step.status === "blocked") {
            return null;
        }

        const hasStarted: boolean = started.indexOf(index) >= 0;
        const label: string = hasStarted
            ? step.repeatActionLabel || (step.action === "declareTender" ? "Declare again" : "Review again")
            : step.actionLabel || (step.action ? STEP_ACTION_LABELS[step.action] : "Start");
        const waiting: number[] = step.action === "close" ? waitingOn(index) : [];
        const canStart: boolean = !!step.action || !!step.prompt;
        const unbound: boolean = !!where && !!step.prompt && !step.prompt.includes("{shift}")
            && step.action !== "declareTender" && step.action !== "reconcile"
            && step.action !== "confirm" && step.action !== "close";
        if (!canStart) {
            return null;
        }

        return (
            <div className={styles.itemActions}>
                <Button
                    className={styles.smallButton}
                    size="small"
                    appearance={step.status === "attention" || step.action === "close" ? "primary" : "secondary"}
                    disabled={props.disabled || unbound || waiting.length > 0 || (step.action === "close" && (showClose || checking))}
                    title={unbound ? "This guideline does not identify the selected shift. Start the action separately." : stepPrompt(step)}
                    onClick={() => startStep(step, index)}
                >
                    {label}
                </Button>
                {unbound && <span className={styles.itemMeta}>This guideline does not identify the selected shift. Start the action separately.</span>}
                {hasStarted && step.action !== "close" && step.action !== "reconcile" && (
                    <Button
                        className={styles.smallButton}
                        size="small"
                        appearance="subtle"
                        disabled={props.disabled}
                        onClick={() => setConfirmed(confirmed.concat([index]))}
                    >
                        Mark done
                    </Button>
                )}
            </div>
        );
    };

    const closeForm: JSX.Element | null = !isClosed && showClose && receipt.closeShift
        ? (
            <CloseShiftCard
                receipt={verification ? { ...receipt.closeShift, unreconciledLineCount: verification.count } : receipt.closeShift}
                operations={props.operations}
                onPrompt={props.onPrompt}
                disabled={props.disabled || checking || steps.some((step, index) =>
                    counts(step) && step.action !== "close" && !isDone(step, index))}
                embedded={!isPage}
                inDialog={isPage}
                onClosed={(outcome: IAgentCloseShiftOutcome) => {
                    setCloseOutcome(outcome.result === "blindClosed" ? undefined : outcome);
                    if (props.onClosed) {
                        props.onClosed(outcome);
                    }
                }}
                onCancel={() => setShowClose(false)}
            />
        )
        : null;

    return (
        <div className={mergeClasses(styles.card, isPage && styles.pageCard)} data-message-card={isPage ? undefined : ""}>
            <div className={mergeClasses(styles.header, isPage && styles.pageHeader)}>
                <span className={styles.headerTitle}>
                    <span className={isPage ? styles.pageTitle : undefined}>Closing assistant</span>
                    <span className={styles.subtitle}>{subtitle.length > 0 ? subtitle.join(" \u00b7 ") : receipt.headline}</span>
                </span>
                <span className={mergeClasses(styles.pill, remaining === 0 || isClosed ? styles.pillSuccess : styles.pillWarning)}>
                    {isClosed
                        ? "Closed"
                        : remaining === 0 ? "Ready to close" : `${remaining} action${remaining === 1 ? "" : "s"} remaining`}
                </span>
            </div>
            {headline && subtitle.length > 0 && <span className={styles.itemMeta}>{headline}</span>}
            {!isPage && !isClosed && props.operations && receipt.terminalId && receipt.shiftId !== undefined && verificationError && (
                <Note tone="warning">
                    {`Cash lines could not be refreshed: ${verificationError}. `}
                    <Button size="small" disabled={props.disabled} onClick={() => refreshVerification.current()}>Refresh cash lines</Button>
                </Note>
            )}
            {!isClosed && actionable > 0 && (
                <>
                    <span className={styles.progressLabel}>Closing checklist progress</span>
                    <div
                        className={styles.progressTrack}
                        role="progressbar"
                        aria-label="Closing checklist progress"
                        aria-valuemin={0}
                        aria-valuemax={actionable}
                        aria-valuenow={doneCount}
                    >
                        <div
                            className={mergeClasses(styles.progressBar, styles.progressBarSuccess)}
                            style={{ width: `${Math.round((doneCount / actionable) * 100)}%` }}
                        />
                    </div>
                </>
            )}
            {!isPage && facts.length > 0 && (
                <div className={styles.facts}>
                    {facts.map((fact: IAgentClosingFact, index: number) => (
                        <div
                            key={`${fact.label}-${index}`}
                            className={mergeClasses(styles.fact, fact.tone === "success" && styles.factSuccess, fact.tone === "warning" && styles.factWarning)}
                        >
                            <span className={styles.factLabel}>{fact.label}</span>
                            <span className={styles.factValue}>{fact.value}</span>
                        </div>
                    ))}
                </div>
            )}
            {isClosed ? (
                <Note tone="success">This shift is closed. No further closing actions are needed.</Note>
            ) : steps.length === 0 ? (
                <Note>The store's guidelines list no closing steps for this shift.</Note>
            ) : (
                <ol className={styles.list} aria-label="Closing steps">
                    {steps.map((step: IAgentClosingStep, index: number) => {
                        const waiting: number[] = step.action === "close" && !isDone(step, index) ? waitingOn(index) : [];
                        const citation: string | undefined = step.source
                            || (!anyStepSource && receipt.source ? `${receipt.source} \u00b7 ${index + 1}. ${step.title}` : undefined);
                        const state: IStepState = stepState(step, index);
                        const actions: JSX.Element | null = renderActions(step, index);
                        return (
                            <li key={`${step.title}-${index}`} className={mergeClasses(styles.listItem, isPage && styles.stepRowPage)}>
                                <div className={styles.itemMain}>
                                    <span className={mergeClasses(styles.itemTitle, isDone(step, index) && styles.stepDoneTitle)}>
                                        {renderIcon(step, index)}
                                        {isPage ? step.title : `${index + 1}. ${step.title}`}
                                        {!isPage && renderChip(state)}
                                    </span>
                                    {step.detail && <span className={styles.itemMeta}>{step.detail}</span>}
                                    {waiting.length > 0 && step.status !== "blocked" && (
                                        <span className={styles.itemMeta}>{`Waiting on step${waiting.length === 1 ? "" : "s"} ${waiting.join(", ")}.`}</span>
                                    )}
                                    {citation && (
                                        <span className={styles.stepCitation}>
                                            <DocumentRegular className={styles.stepCitationIcon} aria-hidden="true" />
                                            {citation}
                                        </span>
                                    )}
                                    {!isPage && actions}
                                </div>
                                {isPage && (
                                    <div className={styles.stepAside}>
                                        {renderChip(state)}
                                        {actions}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ol>
            )}
            {isPage ? (
                <Dialog open={!!closeForm} onOpenChange={(_event, data) => { if (!data.open) { setShowClose(false); } }}>
                    <DialogSurface className={styles.dialogSurface}>
                        <DialogBody>
                            <DialogTitle>Review and close</DialogTitle>
                            <DialogContent>{closeForm}</DialogContent>
                        </DialogBody>
                    </DialogSurface>
                </Dialog>
            ) : closeForm}
            {!isPage && canOpenShiftsView() && (
                <div className={styles.footerButtons}>
                    <Button
                        className={styles.smallButton}
                        size="small"
                        appearance="transparent"
                        icon={<OpenRegular />}
                        disabled={props.disabled}
                        onClick={() => openShiftsView({
                            showClosingAssistant: true,
                            terminalId: receipt.terminalId,
                            shiftId: receipt.shiftId,
                            closingSteps: toClosingStepsRequest(receipt)
                        })}
                    >
                        Open in Shifts view
                    </Button>
                </div>
            )}
        </div>
    );
}
/**
 * The shift alerts POS raised, such as the close reminder or unusually many voids, shown at the bottom of
 * the screen beside the panel whether or not the panel is open. An action that carries a request opens
 * the panel and sends it to the agent.
 * @returns The toasts, or nothing when there are none.
 */
export function ShiftAlertToasts(): JSX.Element | null {
    const alerts: ReadonlyArray<IShiftAlert> = React.useSyncExternalStore(subscribeToShiftAlerts, getShiftAlerts);
    const isOpen: boolean = React.useSyncExternalStore(subscribe, getIsOpen);
    if (alerts.length === 0) {
        return null;
    }

    return (
        <IdPrefixProvider value={TOAST_FLUENT_ID_PREFIX}>
            <FluentProvider theme={webLightTheme} style={{ backgroundColor: "transparent" }}>
                <ShiftAlertStack alerts={alerts} isOpen={isOpen} />
            </FluentProvider>
        </IdPrefixProvider>
    );
}

/**
 * Lays out the toasts; it is separate so the styles resolve inside the toasts' Fluent provider.
 * @param props The alerts and whether the panel is open.
 * @returns The stack.
 */
function ShiftAlertStack(props: { alerts: ReadonlyArray<IShiftAlert>; isOpen: boolean }): JSX.Element {
    const styles = useStyles();

    const onAction = (alert: IShiftAlert, action: IShiftAlertAction): void => {
        try {
            if (alert.onAction) {
                alert.onAction(action.id);
            }
        } finally {
            if (action.prompt) {
                requestShiftPrompt(action.prompt);
                setIsOpen(true);
            }

            dismissShiftAlert(alert.id);
        }
    };

    return (
        <div
            className={styles.toastStack}
            style={{ right: props.isOpen ? `calc(${PANEL_WIDTH} + 16px)` : "16px" }}
            aria-live="polite"
        >
            {props.alerts.map((alert: IShiftAlert) => {
                const warning: boolean = alert.intent === "warning";
                const Icon = alert.kind === "closeReminder" ? ClockAlarmRegular : warning ? WarningRegular : InfoRegular;
                return (
                    <div
                        key={alert.id}
                        className={mergeClasses(styles.toast, warning && styles.toastWarning)}
                        role={warning ? "alert" : "status"}
                    >
                        <Icon className={mergeClasses(styles.toastIcon, warning && styles.toastIconWarning)} aria-hidden="true" />
                        <div className={styles.toastBody}>
                            <span className={styles.toastTitle}>{alert.title}</span>
                            <span className={styles.toastMessage}>{alert.message}</span>
                            {alert.source && <span className={styles.toastSource}>{`From ${alert.source}`}</span>}
                            {alert.actions && alert.actions.length > 0 && (
                                <div className={styles.toastActions}>
                                    {alert.actions.map((action: IShiftAlertAction, index: number) => (
                                        <Button
                                            key={action.id}
                                            size="small"
                                            appearance={index === 0 ? "primary" : "secondary"}
                                            onClick={() => onAction(alert, action)}
                                        >
                                            {action.label}
                                        </Button>
                                    ))}
                                </div>
                            )}
                        </div>
                        <Button
                            size="small"
                            appearance="subtle"
                            icon={<DismissRegular />}
                            aria-label={`Dismiss ${alert.title}`}
                            onClick={() => dismissShiftAlert(alert.id)}
                        />
                    </div>
                );
            })}
        </div>
    );
}