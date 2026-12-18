/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * The Shifts view: the store's shifts as one table, what blocks the registers, the closing assistant
 * for a shift, the safes and the day's shift tasks, on a POS page beside the side chat.
 *
 * Pure presentation. POS reads everything shown here through the store's MCP tools. Reports, cash
 * movements and reconciliation are sent to the side chat as requests, so they open there as cards;
 * only the closing assistant's own steps run on this page.
 */

import * as React from "react";
import {
    Button,
    FluentProvider,
    IdPrefixProvider,
    Spinner,
    makeStyles,
    mergeClasses,
    shorthands,
    tokens,
    webLightTheme
} from "@fluentui/react-components";
import {
    ArrowSyncRegular,
    DismissRegular,
    DocumentRegular,
    ErrorCircleRegular,
    SparkleRegular,
    WarningRegular
} from "@fluentui/react-icons";
import {
    IAgentCashReconciliationReceipt,
    IAgentClosingStepsReceipt,
    IAgentSafeBalance,
    IAgentSafeSnapshotReceipt,
    IAgentShiftKey,
    IAgentShiftMetrics,
    IAgentShiftOperations,
    IAgentShiftSnapshotReceipt,
    IAgentShiftSummary
} from "../agentContracts";
import { PANEL_WIDTH, getIsOpen, subscribe } from "../panelState";
import {
    ClosingStepsCard,
    Note,
    ShiftStatusPill,
    formatAmount,
    formatMoney,
    sameText,
    shiftBlockerText
} from "../ShiftCards";

/** What the Shifts view needs to render. */
export interface IShiftsViewProps {
    /** Set only after POS verifies the signed-in employee has manager privileges. */
    canReviewShiftWarnings?: boolean;
    /** The store's shifts, with their figures when POS read them. */
    snapshot?: IAgentShiftSnapshotReceipt;
    /** The store's safes. */
    safes?: IAgentSafeSnapshotReceipt;
    /** The cash lines on the store's non-closed shifts. */
    reconciliation?: IAgentCashReconciliationReceipt;
    /** The closing assistant's steps for one shift, when the associate asked for them. */
    closingSteps?: IAgentClosingStepsReceipt;
    isLoading?: boolean;
    /** Set when POS could not read the shifts. */
    errorMessage?: string;
    /** What else POS could not read, such as the safes, one sentence each. */
    notes?: ReadonlyArray<string>;
    /** Runs the closing assistant's close step. Without it the step sends its request instead. */
    operations?: IAgentShiftOperations;
    /** The store's currency formatter. */
    formatCurrency?: (amount: number) => string;
    /** Sends a request to the side chat as if the associate had typed it. */
    onPrompt: (prompt: string) => void;
    /** Reads everything again. */
    onRefresh?: () => void;
    /** Shows or hides closed shifts opened in the last two days. */
    onIncludeClosedChange?: (includeClosed: boolean) => void;
    /** Shows the closing assistant for a shift, or for this register's shift when none is given. */
    onShowClosingAssistant?: (shift?: IAgentShiftKey) => void;
    /** Hides the closing assistant. */
    onHideClosingAssistant?: () => void;
}

/** The table's column count, for rows that span it. */
const COLUMN_COUNT: number = 11;

/** Shown for a figure POS did not read. */
const DASH: string = "\u2014";

/** Voided transactions on a shift that require the manager's review. */
const HIGH_VOID_COUNT_THRESHOLD: number = 5;

/**
 * POS sets `body { font-size: 4px }`, which every descendant inherits, so the root resets it before
 * Fluent's em-based sizing lands.
 */
const BASE_FONT_SIZE: string = "14px";

const useStyles = makeStyles({
    root: {
        height: "100%",
        overflowY: "auto",
        boxSizing: "border-box",
        fontSize: BASE_FONT_SIZE,
        lineHeight: tokens.lineHeightBase300,
        color: tokens.colorNeutralForeground1,
        backgroundColor: tokens.colorNeutralBackground2,
        ...shorthands.padding("12px", "20px", "24px", "20px")
    },

    /* The chat panel sits over this view rather than reflowing it, so its width is reserved while it
       is open. */
    rootWithPanel: {
        paddingRight: `calc(${PANEL_WIDTH} + 20px)`
    },

    page: {
        display: "flex",
        flexDirection: "column",
        rowGap: "16px",
        backgroundColor: tokens.colorNeutralBackground1,
        boxShadow: tokens.shadow4,
        ...shorthands.borderRadius(tokens.borderRadiusXLarge),
        ...shorthands.padding("16px", "20px", "20px", "20px")
    },

    header: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        columnGap: "12px",
        rowGap: "8px"
    },

    title: {
        fontSize: tokens.fontSizeBase500,
        lineHeight: tokens.lineHeightBase500,
        fontWeight: tokens.fontWeightSemibold
    },

    dateChip: {
        color: tokens.colorNeutralForeground2,
        backgroundColor: tokens.colorNeutralBackground3,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        ...shorthands.borderRadius(tokens.borderRadiusCircular),
        ...shorthands.padding("2px", "10px")
    },

    subtitle: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200
    },

    headerActions: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        columnGap: "8px",
        rowGap: "6px",
        marginLeft: "auto"
    },

    blockers: {
        backgroundColor: tokens.colorPaletteRedBackground1,
        ...shorthands.border("1px", "solid", tokens.colorPaletteRedBorder1),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        ...shorthands.padding("12px")
    },

    blockersIcon: {
        verticalAlign: "middle",
        fontSize: "16px",
        marginRight: "8px"
    },

    blockersTitle: {
        cursor: "pointer",
        color: tokens.colorPaletteRedForeground1,
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: tokens.lineHeightBase400
    },

    blockerList: {
        display: "flex",
        flexDirection: "column",
        rowGap: "10px",
        listStyleType: "none",
        ...shorthands.margin("12px", "0", "0"),
        ...shorthands.padding("0")
    },

    blockerItem: {
        display: "flex",
        flexDirection: "column",
        rowGap: "6px",
        overflowWrap: "anywhere",
        backgroundColor: tokens.colorNeutralBackground1,
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        ...shorthands.padding("12px")
    },

    shiftAlert: {
        display: "flex",
        flexDirection: "column",
        rowGap: "8px",
        backgroundColor: tokens.colorPaletteYellowBackground1,
        ...shorthands.border("1px", "solid", tokens.colorPaletteYellowBorder1),
        ...shorthands.borderRadius(tokens.borderRadiusLarge),
        ...shorthands.padding("12px")
    },

    shiftAlertTitle: {
        display: "flex",
        alignItems: "center",
        columnGap: "8px",
        fontWeight: tokens.fontWeightSemibold
    },

    shiftAlertList: {
        display: "flex",
        flexDirection: "column",
        rowGap: "8px",
        ...shorthands.margin("0"),
        paddingLeft: "20px"
    },

    shiftAlertRow: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        columnGap: "12px",
        rowGap: "4px"
    },

    tableWrap: {
        overflowX: "auto"
    },

    table: {
        width: "100%",
        borderCollapse: "collapse",
        fontVariantNumeric: "tabular-nums"
    },

    th: {
        textAlign: "left",
        whiteSpace: "nowrap",
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightSemibold,
        ...shorthands.borderBottom("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.padding("6px", "8px")
    },

    td: {
        verticalAlign: "middle",
        whiteSpace: "nowrap",
        ...shorthands.borderBottom("1px", "solid", tokens.colorNeutralStroke3),
        ...shorthands.padding("8px")
    },

    number: {
        textAlign: "right"
    },

    currentRow: {
        backgroundColor: tokens.colorBrandBackground2
    },

    register: {
        display: "flex",
        flexDirection: "column"
    },

    registerName: {
        fontWeight: tokens.fontWeightSemibold
    },

    registerMeta: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200
    },

    thisRegister: {
        color: tokens.colorBrandForeground1,
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightSemibold
    },

    attention: {
        color: tokens.colorPaletteRedForeground1,
        fontWeight: tokens.fontWeightSemibold
    },

    muted: {
        color: tokens.colorNeutralForeground3
    },

    linkButton: {
        minWidth: 0,
        fontWeight: tokens.fontWeightRegular,
        ...shorthands.padding("0", "4px")
    },

    footnote: {
        display: "flex",
        alignItems: "center",
        columnGap: "6px",
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200
    },

    section: {
        display: "flex",
        flexDirection: "column",
        rowGap: "10px",
        ...shorthands.borderTop("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.padding("16px", "0", "0", "0")
    },

    sectionHeader: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        columnGap: "10px",
        rowGap: "6px"
    },

    sectionTitle: {
        fontSize: tokens.fontSizeBase400,
        lineHeight: tokens.lineHeightBase400,
        fontWeight: tokens.fontWeightSemibold
    },

    pushRight: {
        marginLeft: "auto"
    },

    pendingChip: {
        minWidth: 0,
        fontWeight: tokens.fontWeightSemibold,
        color: tokens.colorPaletteYellowForeground2,
        backgroundColor: tokens.colorPaletteYellowBackground1,
        ...shorthands.borderColor(tokens.colorPaletteYellowBorder1),
        ...shorthands.borderRadius(tokens.borderRadiusCircular)
    },

    clearChip: {
        color: tokens.colorPaletteGreenForeground1,
        backgroundColor: tokens.colorPaletteGreenBackground1,
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightSemibold,
        ...shorthands.borderRadius(tokens.borderRadiusCircular),
        ...shorthands.padding("2px", "10px")
    },

    tiles: {
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))",
        gridGap: "10px"
    },

    tile: {
        display: "flex",
        flexDirection: "column",
        rowGap: "2px",
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusLarge),
        ...shorthands.padding("10px", "12px")
    },

    tileLabel: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200
    },

    tileValue: {
        fontSize: tokens.fontSizeBase500,
        lineHeight: tokens.lineHeightBase500,
        fontWeight: tokens.fontWeightSemibold,
        fontVariantNumeric: "tabular-nums"
    },

    loading: {
        display: "flex",
        alignItems: "center",
        columnGap: "8px",
        ...shorthands.padding("24px", "0")
    }
});

/**
 * Formats a time as a 24-hour clock, for example "07:30".
 * @param date The time.
 * @returns The text.
 */
function clockText(date: Date): string {
    const pad: (part: number) => string = (part: number): string => (part < 10 ? "0" : "") + part;
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Formats a snapshot timestamp, for example "Nov 12, 2026 · 07:30".
 * @param value The ISO date.
 * @returns The text, or undefined when the date is missing or invalid.
 */
function dateTimeText(value: string | undefined): string | undefined {
    const date: Date = new Date(value || "");
    if (!value || isNaN(date.getTime())) {
        return undefined;
    }

    return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} \u00b7 ${clockText(date)}`;
}

/**
 * Says whether POS found an available close action for this employee and shift.
 * @param shift The shift.
 * @returns True when it can be closed.
 */
function canClose(shift: IAgentShiftSummary): boolean {
    return !!shift.allowedClosePhases?.length && (sameText(shift.status, "open") || sameText(shift.status, "blindclosed"));
}

/**
 * Orders the table by register, then by when each shift opened.
 * @param left One shift.
 * @param right The other shift.
 * @returns The sort order.
 */
function compareShifts(left: IAgentShiftSummary, right: IAgentShiftSummary): number {
    return (left.terminalId || "").localeCompare(right.terminalId || "")
        || (left.openedAt || "").localeCompare(right.openedAt || "")
        || left.shiftId - right.shiftId;
}

/**
 * The store's shifts on a POS page: one table row per shift with its figures, the blockers above it,
 * the closing assistant below it, then cash and safes.
 * @param props The data and what the page's buttons do.
 * @returns The page.
 */
export const ShiftsViewApp: React.FC<IShiftsViewProps> = (props: IShiftsViewProps) => {
    const styles = useStyles();
    const [isPanelOpen, setIsPanelOpen] = React.useState<boolean>(getIsOpen());
    React.useEffect(() => subscribe(setIsPanelOpen), []);

    const viewRef = React.useRef<HTMLDivElement>(null);
    const closingAssistantRef = React.useRef<HTMLDivElement>(null);
    const hasClosingAssistant: boolean = !!props.closingSteps;
    const closingTerminalId: string | undefined = props.closingSteps?.terminalId;
    const closingShiftId: number | undefined = props.closingSteps?.shiftId;
    React.useEffect(() => {
        const view: HTMLDivElement | null = viewRef.current;
        const assistant: HTMLDivElement | null = closingAssistantRef.current;
        if (hasClosingAssistant && view && assistant) {
            // Scroll only this page, not the POS shell or the side chat.
            view.scrollTop += assistant.getBoundingClientRect().top - view.getBoundingClientRect().top;
            assistant.focus({ preventScroll: true });
        }
    }, [hasClosingAssistant, closingTerminalId, closingShiftId]);

    const snapshot: IAgentShiftSnapshotReceipt | undefined = props.snapshot;
    const shifts: IAgentShiftSummary[] = (snapshot?.shifts || []).slice().sort(compareShifts);
    const canReviewShiftWarnings: boolean = props.canReviewShiftWarnings === true && !props.isLoading;
    const highVoidShifts: IAgentShiftSummary[] = canReviewShiftWarnings
        ? shifts.filter((shift: IAgentShiftSummary) =>
            !sameText(shift.status, "none") && typeof shift.metrics?.voidCount === "number" && isFinite(shift.metrics.voidCount)
            && shift.metrics.voidCount >= HIGH_VOID_COUNT_THRESHOLD)
        : [];
    const uncheckedShifts: number = canReviewShiftWarnings
        ? shifts.filter((shift: IAgentShiftSummary) => !sameText(shift.status, "none")
            && (typeof shift.metrics?.voidCount !== "number" || !isFinite(shift.metrics.voidCount))).length
        : 0;
    const today: Date = new Date();
    const startOfToday: number = today.setHours(0, 0, 0, 0);
    const olderShifts: IAgentShiftSummary[] = canReviewShiftWarnings
        ? shifts.filter((shift: IAgentShiftSummary) => {
            const openedAt: number = new Date(shift.openedAt || "").getTime();
            return !sameText(shift.status, "none") && !sameText(shift.status, "closed")
                && isFinite(openedAt) && openedAt < startOfToday;
        })
        : [];
    const blockers: Array<{ shift: IAgentShiftSummary; reason: string }> = shifts
        .map((shift: IAgentShiftSummary) => {
            const text: string | undefined = shiftBlockerText(shift);
            return text ? { shift, reason: text } : undefined;
        })
        .filter((blocker): blocker is { shift: IAgentShiftSummary; reason: string } => blocker !== undefined);
    const dateText: string | undefined = dateTimeText(snapshot?.readAt);
    const hasCurrentShift: boolean = snapshot?.currentShiftId !== undefined;
    const pendingLines: number | undefined = props.reconciliation?.pendingLines.length;
    const safes: ReadonlyArray<IAgentSafeBalance> = props.safes?.safes || [];

    const isCurrent: (shift: IAgentShiftSummary) => boolean = (shift: IAgentShiftSummary): boolean =>
        snapshot?.currentShiftId !== undefined
        && shift.shiftId === snapshot.currentShiftId
        && sameText(shift.terminalId, snapshot.currentShiftTerminalId || snapshot.terminalId);
    const money: (amount: number | undefined) => string = (amount: number | undefined): string =>
        amount === undefined ? DASH : formatAmount(amount, props.formatCurrency);
    const count: (value: number | undefined) => string = (value: number | undefined): string =>
        value === undefined ? DASH : String(value);
    const showClosingAssistant = (shift: IAgentShiftSummary): void => {
        const blindOnly: boolean = shift.allowedClosePhases?.length === 1 && shift.allowedClosePhases[0] === "blindClose";
        if (blindOnly) {
            props.onPrompt(`Blind close shift ${shift.shiftId} on terminal ${shift.terminalId}`);
        } else if (props.onShowClosingAssistant) {
            props.onShowClosingAssistant({ terminalId: shift.terminalId, shiftId: shift.shiftId });
        } else {
            props.onPrompt(`Close shift ${shift.shiftId} on terminal ${shift.terminalId}`);
        }
    };

    const renderRow: (shift: IAgentShiftSummary) => JSX.Element = (shift: IAgentShiftSummary): JSX.Element => {
        const key: string = `${shift.terminalId}/${shift.shiftId}`;
        if (sameText(shift.status, "none")) {
            return (
                <tr key={key}>
                    <td className={styles.td}><span className={styles.registerName}>{shift.terminalId}</span></td>
                    <td className={mergeClasses(styles.td, styles.muted)} colSpan={COLUMN_COUNT - 1}>No shift</td>
                </tr>
            );
        }

        const isClosed: boolean = sameText(shift.status, "closed");
        const where: string = `shift ${shift.shiftId} on terminal ${shift.terminalId}`;
        const report: string = isClosed ? "Z" : "X";
        const metrics: IAgentShiftMetrics | undefined = shift.metrics;
        const unreconciled: number | undefined = metrics?.unreconciledLineCount;
        const current: boolean = isCurrent(shift);
        const blindOnly: boolean = shift.allowedClosePhases?.length === 1 && shift.allowedClosePhases[0] === "blindClose";

        return (
            <tr key={key} className={current ? styles.currentRow : undefined} aria-current={current ? "true" : undefined}>
                <td className={styles.td}>
                    <span className={styles.register}>
                        <span className={styles.registerName}>{shift.terminalId}</span>
                        {current && <span className={styles.thisRegister}>This register</span>}
                        {!current && shift.cashDrawer && <span className={styles.registerMeta}>{shift.cashDrawer}</span>}
                    </span>
                </td>
                <td className={styles.td}>{shift.shiftId}</td>
                <td className={styles.td}>{shift.staffId || DASH}</td>
                <td className={styles.td}><ShiftStatusPill status={shift.status} /></td>
                <td className={styles.td}>{dateTimeText(shift.openedAt) || DASH}</td>
                <td className={mergeClasses(styles.td, styles.number)}>{money(metrics?.salesTotal)}</td>
                <td className={mergeClasses(styles.td, styles.number)}>{money(metrics?.returnsTotal)}</td>
                <td className={mergeClasses(styles.td, styles.number)}>{`${count(metrics?.saleCount)} / ${count(metrics?.voidCount)}`}</td>
                <td className={mergeClasses(styles.td, styles.number, unreconciled !== undefined && unreconciled > 0 && styles.attention)}>
                    {count(unreconciled)}
                </td>
                <td className={styles.td}>
                    {shift.canReadReport ? <Button
                        className={styles.linkButton}
                        appearance="transparent"
                        size="small"
                        icon={<DocumentRegular />}
                        aria-label={`View the ${report} report for ${where}`}
                        disabled={props.isLoading}
                        onClick={() => props.onPrompt(`Show the ${report} report for ${where}`)}
                    >
                        View report
                    </Button> : <span className={styles.muted}>{DASH}</span>}
                </td>
                <td className={styles.td}>
                    {canClose(shift) ? (
                        <Button
                            size="small"
                            appearance="outline"
                            aria-label={`${blindOnly ? "Blind close" : "Close"} ${where}`}
                            disabled={props.isLoading}
                            onClick={() => showClosingAssistant(shift)}
                        >
                            {blindOnly ? "Blind close" : "Close shift"}
                        </Button>
                    ) : (
                        <span className={styles.muted} title={shift.closePermissionNote || shiftBlockerText(shift)}>{DASH}</span>
                    )}
                </td>
            </tr>
        );
    };

    const renderBody: () => JSX.Element = (): JSX.Element => (
        <>
            {props.isLoading && (
                <div className={styles.footnote} role="status"><Spinner size="extra-tiny" />Refreshing{"\u2026"}</div>
            )}
            {props.errorMessage && <Note tone="warning">{props.errorMessage}</Note>}
            {(props.notes || []).map((note: string) => <Note key={note} tone="warning">{note}</Note>)}

            {highVoidShifts.length > 0 && (
                <section className={styles.shiftAlert} role="alert" aria-label="High void counts">
                    <div className={styles.shiftAlertTitle}>
                        <WarningRegular aria-hidden="true" />
                        <span>Manager review: high void counts</span>
                    </div>
                    <span>
                        These shifts have {HIGH_VOID_COUNT_THRESHOLD} or more voided transactions.
                        {" "}Review the activity; a high count alone does not establish fraud.
                    </span>
                    <ul className={styles.shiftAlertList}>
                        {highVoidShifts.map((shift: IAgentShiftSummary) => (
                            <li key={`${shift.terminalId}/${shift.shiftId}`}>
                                <div className={styles.shiftAlertRow}>
                                    <span>
                                        {shift.terminalId}{" \u00b7 "}Shift {shift.shiftId}
                                        {shift.staffId ? ` \u00b7 Staff ${shift.staffId}` : ""}
                                        {" \u00b7 "}{shift.metrics?.voidCount} voided transactions
                                    </span>
                                    <Button
                                        size="small"
                                        appearance="secondary"
                                        aria-label={`Review voids for shift ${shift.shiftId} on terminal ${shift.terminalId}`}
                                        onClick={() => props.onPrompt(
                                            `Show the ${sameText(shift.status, "closed") ? "Z" : "X"} report for shift `
                                            + `${shift.shiftId} on terminal ${shift.terminalId} and help me review its voided transactions`)}
                                    >
                                        Review voids
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {uncheckedShifts > 0 && (
                <Note tone="warning">
                    Void counts are unavailable for {uncheckedShifts} shift{uncheckedShifts === 1 ? "" : "s"};
                    {" "}those shifts have not been checked for high void counts.
                </Note>
            )}

            {olderShifts.length > 0 && (
                <section className={styles.shiftAlert} role="alert" aria-label="Shifts opened before today">
                    <div className={styles.shiftAlertTitle}>
                        <WarningRegular aria-hidden="true" />
                        <span>Manager review: shifts opened before today</span>
                    </div>
                    <span>These shifts opened on an earlier date and have not been fully closed.</span>
                    <ul className={styles.shiftAlertList}>
                        {olderShifts.map((shift: IAgentShiftSummary) => (
                            <li key={`${shift.terminalId}/${shift.shiftId}`}>
                                <div className={styles.shiftAlertRow}>
                                    <span>
                                        {shift.terminalId}{" \u00b7 "}Shift {shift.shiftId}
                                        {shift.staffId ? ` \u00b7 Staff ${shift.staffId}` : ""}
                                        {" \u00b7 "}Opened {dateTimeText(shift.openedAt)}
                                    </span>
                                    <ShiftStatusPill status={shift.status} />
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {blockers.length > 0 && (
                <details className={styles.blockers}>
                    <summary className={styles.blockersTitle}>
                        <ErrorCircleRegular className={styles.blockersIcon} aria-hidden="true" />
                        {blockers.length} blocker{blockers.length === 1 ? "" : "s"} to resolve
                        {" \u2014 "}View affected shifts
                    </summary>
                    <ul className={styles.blockerList} aria-label="Shifts with blockers">
                        {blockers.map(({ shift, reason }) => (
                            <li key={`${shift.terminalId}/${shift.shiftId}`} className={styles.blockerItem}>
                                <div className={styles.sectionHeader}>
                                    <strong>{shift.terminalId}{" \u00b7 "}Shift {shift.shiftId}</strong>
                                    <ShiftStatusPill status={shift.status} />
                                    {canClose(shift) && (
                                        <Button
                                            className={styles.pushRight}
                                            size="small"
                                            disabled={props.isLoading}
                                            aria-label={`Open closing assistant for shift ${shift.shiftId} on terminal ${shift.terminalId}`}
                                            onClick={() => showClosingAssistant(shift)}
                                        >
                                            Closing assistant
                                        </Button>
                                    )}
                                </div>
                                <span>{reason}</span>
                            </li>
                        ))}
                    </ul>
                </details>
            )}

            {shifts.length === 0 ? (
                <Note>
                    {snapshot?.includeClosed
                        ? "The store has no current shifts or closed shifts opened in the last 2 days."
                        : "The store has no open, blind closed or suspended shifts."}
                </Note>
            ) : (
                <div className={styles.tableWrap}>
                    <table className={styles.table} aria-label="Store shifts">
                        <thead>
                            <tr>
                                <th className={styles.th} scope="col">Register</th>
                                <th className={styles.th} scope="col">Shift</th>
                                <th className={styles.th} scope="col">Staff</th>
                                <th className={styles.th} scope="col">Status</th>
                                <th className={styles.th} scope="col">Start</th>
                                <th className={mergeClasses(styles.th, styles.number)} scope="col">Sales</th>
                                <th className={mergeClasses(styles.th, styles.number)} scope="col">Returns</th>
                                <th className={mergeClasses(styles.th, styles.number)} scope="col" title="Sale transactions / voided transactions">
                                    Txns / voids
                                </th>
                                <th className={mergeClasses(styles.th, styles.number)} scope="col" title="Cash lines waiting to be reconciled">
                                    Unrec.
                                </th>
                                <th className={styles.th} scope="col">Report</th>
                                <th className={styles.th} scope="col">Close shift</th>
                            </tr>
                        </thead>
                        <tbody>{shifts.map(renderRow)}</tbody>
                    </table>
                </div>
            )}
            {snapshot?.totalsIncluded && shifts.length > 0 && (
                <span className={styles.footnote}>
                    Open shifts' figures come from their X reports, and each read is logged as a printed X report.
                </span>
            )}

            {props.closingSteps && (
                <div
                    ref={closingAssistantRef}
                    className={styles.section}
                    role="region"
                    aria-label={`Closing assistant${closingTerminalId && closingShiftId !== undefined
                        ? ` for shift ${closingShiftId} on terminal ${closingTerminalId}` : ""}`}
                    tabIndex={-1}
                >
                    {props.onHideClosingAssistant && (
                        <div className={styles.sectionHeader}>
                            <Button
                                className={styles.pushRight}
                                size="small"
                                appearance="subtle"
                                icon={<DismissRegular />}
                                disabled={props.isLoading}
                                onClick={() => props.onHideClosingAssistant!()}
                            >
                                Hide closing assistant
                            </Button>
                        </div>
                    )}
                    <ClosingStepsCard
                        key={`${props.closingSteps.terminalId || ""}/${props.closingSteps.shiftId ?? ""}`}
                        layout="page"
                        receipt={props.closingSteps}
                        operations={props.operations}
                        onPrompt={props.onPrompt}
                        disabled={props.isLoading}
                    />
                </div>
            )}

            <div className={styles.section}>
                <div className={styles.sectionHeader}>
                    <span className={styles.sectionTitle}>Cash &amp; safes</span>
                    {pendingLines !== undefined && pendingLines > 0 && (
                        <Button
                            className={styles.pendingChip}
                            size="small"
                            appearance="outline"
                            disabled={props.isLoading}
                            onClick={() => props.onPrompt("Show cash lines to reconcile")}
                        >
                            {pendingLines} line{pendingLines === 1 ? "" : "s"} pending reconciliation
                        </Button>
                    )}
                    {pendingLines === 0 && <span className={styles.clearChip}>No lines pending reconciliation</span>}
                </div>
                <div className={styles.tiles}>
                    {safes.map((safe: IAgentSafeBalance) => (
                        <div key={safe.safeNumber} className={styles.tile}>
                            <span className={styles.tileLabel}>{safe.name || safe.safeNumber}</span>
                            <span className={styles.tileValue}>{formatMoney(safe.balance, props.safes?.currency, props.formatCurrency)}</span>
                        </div>
                    ))}
                    {props.safes && safes.length === 0 && (
                        <div className={styles.tile}>
                            <span className={styles.tileLabel}>Safes</span>
                            <span className={styles.tileValue}>None</span>
                        </div>
                    )}
                    {props.reconciliation && (
                        <div className={styles.tile}>
                            <span className={styles.tileLabel}>Reconciled groups</span>
                            <span className={styles.tileValue}>{props.reconciliation.reconciledGroups.length}</span>
                        </div>
                    )}
                </div>
            </div>

        </>
    );

    return (
        <div ref={viewRef} className={mergeClasses(styles.root, isPanelOpen && styles.rootWithPanel)} aria-busy={props.isLoading === true}>
            <div className={styles.page}>
                <div className={styles.header}>
                    <span className={styles.title}>Store shifts snapshot</span>
                    {dateText && <span className={styles.dateChip}>{dateText}</span>}
                    {snapshot?.storeNumber && (
                        <span className={styles.subtitle}>
                            Store {snapshot.storeNumber}{snapshot.terminalId ? ` \u00b7 register ${snapshot.terminalId}` : ""}
                        </span>
                    )}
                    <span className={styles.headerActions}>
                        {props.onIncludeClosedChange && snapshot && (
                            <Button
                                size="small"
                                appearance="subtle"
                                disabled={props.isLoading}
                                title="Closed shifts opened in the last 2 days"
                                onClick={() => props.onIncludeClosedChange!(!snapshot.includeClosed)}
                            >
                                {snapshot.includeClosed ? "Hide closed shifts" : "Include closed shifts"}
                            </Button>
                        )}
                        {props.onShowClosingAssistant && !props.closingSteps && hasCurrentShift && (
                            <Button
                                size="small"
                                appearance="outline"
                                icon={<SparkleRegular />}
                                disabled={props.isLoading}
                                onClick={() => props.onShowClosingAssistant!()}
                            >
                                Closing assistant
                            </Button>
                        )}
                        {props.onRefresh && (
                            <Button
                                size="small"
                                appearance="subtle"
                                icon={<ArrowSyncRegular />}
                                disabled={props.isLoading}
                                onClick={() => props.onRefresh!()}
                            >
                                Refresh
                            </Button>
                        )}
                    </span>
                </div>

                {props.isLoading && !snapshot ? (
                    <div className={styles.loading} role="status">
                        <Spinner size="tiny" />
                        <span>Reading the store's shifts{"\u2026"}</span>
                    </div>
                ) : props.errorMessage && !snapshot ? (
                    <Note tone="warning">{props.errorMessage}</Note>
                ) : renderBody()}
            </div>
        </div>
    );
};

/**
 * Prefix for every id Fluent generates for this app. It differs from the side panel's and the product
 * results' prefixes, because apps sharing a prefix share Fluent's theme `<style>` element.
 * @see https://aka.ms/fluentui-conflicting-ids
 */
export const SHIFTS_VIEW_ID_PREFIX: string = "contoso-shifts-view-";

/**
 * The themed root, so the host only has to render one element.
 * @param props The view's data.
 * @returns The rendered app.
 */
export const ShiftsViewRoot: React.FC<IShiftsViewProps> = (props: IShiftsViewProps) => {
    return (
        <IdPrefixProvider value={SHIFTS_VIEW_ID_PREFIX}>
            <FluentProvider theme={webLightTheme} style={{ height: "100%" }}>
                <ShiftsViewApp {...props} />
            </FluentProvider>
        </IdPrefixProvider>
    );
};
