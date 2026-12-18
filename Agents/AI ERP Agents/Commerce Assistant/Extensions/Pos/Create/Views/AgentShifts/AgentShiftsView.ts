/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * AgentShiftsView — the store's shifts on one POS page, beside the side chat.
 *
 * The side chat shows shifts, reports and cash as cards in the conversation; this view is the page a
 * store manager keeps open while running the day: every register's shift with its sales and voids, what
 * blocks closing, the closing assistant for one shift, the safes and the cash lines still to reconcile.
 *
 * POS reads everything here through the store's MCP tools, with the same helpers the cards use, so the
 * page and the chat always agree. Nothing on the page changes the store except the closing assistant's
 * close step, which asks the associate to review and confirm first. Reports, cash movements and
 * reconciliation are sent to the side chat as requests and open there as cards.
 */

import * as Views from "PosApi/Create/Views";
import * as SideChat from "ContosoSideChat";
import { CurrencyFormatter } from "PosApi/Consume/Formatters";
import { GetLoggedOnEmployeeClientRequest, GetLoggedOnEmployeeClientResponse } from "PosApi/Consume/Employees";
import {
    IShiftCardResult,
    createShiftOperations,
    showCashReconciliationAsync,
    showClosingStepsAsync,
    showSafeBalancesAsync,
    showShiftSnapshotAsync
} from "../../../Extend/Agent/ShiftCashHelper";
import { showSideChatPanel } from "../../../Extend/Triggers/SideChatPanelHost";

/** The view's title. */
const TITLE: string = "Shifts";

/** The POS role that grants manager privileges, not merely permission to use a shared shift. */
const MANAGER_PRIVILEGES: string = "MANAGERPRIVILEGES";

/** What one load read. A read that failed is undefined, with a note saying so. */
interface ILoadedShifts {
    snapshot: SideChat.IAgentShiftSnapshotReceipt | undefined;
    safes: SideChat.IAgentSafeSnapshotReceipt | undefined;
    reconciliation: SideChat.IAgentCashReconciliationReceipt | undefined;
    closingSteps: SideChat.IAgentClosingStepsReceipt | undefined;
    canReviewShiftWarnings: boolean;
    errorMessage: string | undefined;
    notes: string[];
}

/**
 * The controller for AgentShiftsView.
 */
export default class AgentShiftsView extends Views.CustomViewControllerBase {
    /** Held so the React root can be torn down in dispose. */
    private _hostElement: HTMLElement | null;

    /** The store operations the closing assistant's close step runs. */
    private readonly _operations: SideChat.IAgentShiftOperations;

    /** What the page shows. */
    private _includeClosed: boolean;
    private _showClosingAssistant: boolean;
    private _closingShift: SideChat.IAgentShiftKey | undefined;

    /** The closing steps the agent built from the store's guidelines, when the side chat opened the view. */
    private readonly _closingRequest: SideChat.IAgentClosingStepsRequest | undefined;

    /** What the last load read. */
    private _snapshot: SideChat.IAgentShiftSnapshotReceipt | undefined;
    private _safes: SideChat.IAgentSafeSnapshotReceipt | undefined;
    private _reconciliation: SideChat.IAgentCashReconciliationReceipt | undefined;
    private _closingSteps: SideChat.IAgentClosingStepsReceipt | undefined;
    private _canReviewShiftWarnings: boolean;
    private _isLoading: boolean;
    private _errorMessage: string | undefined;
    private _notes: string[];

    /** Counts loads, so a slow load that finishes after a newer one is dropped. */
    private _loadVersion: number;

    /** Async work outlives navigation, so results are dropped once the view is gone. */
    private _isDisposed: boolean;
    private _unsubscribeShiftData: (() => void) | undefined;

    /**
     * Initializes a new instance of the AgentShiftsView class.
     * @param {Views.ICustomViewControllerContext} context The view controller context.
     * @param {SideChat.IShiftsViewOpenOptions} options Whether to show the closing assistant, for which shift, and the agent's closing steps.
     */
    constructor(context: Views.ICustomViewControllerContext, options?: SideChat.IShiftsViewOpenOptions) {
        const config: Views.ICustomViewControllerConfiguration = {
            title: TITLE,
            commandBar: { commands: [] }
        };

        super(context, config);

        const opened: SideChat.IShiftsViewOpenOptions = options ?? {};
        this._hostElement = null;
        this._operations = createShiftOperations(context);
        this._includeClosed = false;
        this._showClosingAssistant = opened.showClosingAssistant === true;
        this._closingShift = getShiftKey(opened.terminalId, opened.shiftId);
        this._closingRequest = opened.closingSteps;
        this._snapshot = undefined;
        this._safes = undefined;
        this._reconciliation = undefined;
        this._closingSteps = undefined;
        this._canReviewShiftWarnings = false;
        this._isLoading = true;
        this._errorMessage = undefined;
        this._notes = [];
        this._loadVersion = 0;
        this._isDisposed = false;
        this._unsubscribeShiftData = undefined;
    }

    /**
     * Renders the page once the view element is available.
     * @param {HTMLElement} element The DOM element for the view.
     */
    public onReady(element: HTMLElement): void {
        // No ko.applyBindings: the whole view is React, and applying Knockout over a React-owned
        // subtree would give two libraries write access to the same DOM.
        this._hostElement = element;
        if (!this._unsubscribeShiftData) {
            this._unsubscribeShiftData = SideChat.subscribeToShiftDataChanges((outcome?: SideChat.IAgentCloseShiftOutcome): void => {
                if (!this._isDisposed) {
                    const steps: SideChat.IAgentClosingStepsReceipt | undefined = this._closingSteps;
                    if (outcome && this._snapshot) {
                        this._snapshot = { ...this._snapshot, shifts: this._snapshot.shifts.map(shift =>
                            shift.shiftId === outcome.shiftId && shift.terminalId.toLowerCase() === outcome.terminalId.toLowerCase()
                                ? { ...shift, status: outcome.status } : shift) };
                    }
                    // A confirmed close is authoritative even after the shift leaves the active list.
                    if (outcome?.status === "Closed" && steps?.closeShift
                        && steps.shiftId === outcome.shiftId
                        && steps.terminalId?.toLowerCase() === outcome.terminalId.toLowerCase()) {
                        this._closingSteps = {
                            ...steps,
                            steps: [],
                            facts: [],
                            closeShift: {
                                ...steps.closeShift, status: "Closed", allowedPhases: [],
                                defaultPhase: undefined, blockedReason: "This shift is already closed."
                            }
                        };
                    }
                    if (outcome?.canRefresh === false) {
                        this._loadVersion++;
                        this._finishLoad();
                    } else {
                        this._load();
                    }
                }
            });
        }
        this._render();
        this._load();
    }

    /**
     * Tears down the React root so it does not outlive the view.
     */
    public dispose(): void {
        this._isDisposed = true;
        if (this._unsubscribeShiftData) {
            this._unsubscribeShiftData();
            this._unsubscribeShiftData = undefined;
        }

        if (this._hostElement) {
            SideChat.unmountShiftsView(this._hostElement);
            this._hostElement = null;
        }
    }

    /**
     * Reads the shifts, safes and cash lines, and the closing steps when they are shown, then renders.
     */
    private _load(): void {
        if (this._isDisposed) {
            return;
        }

        const version: number = ++this._loadVersion;
        this._canReviewShiftWarnings = false;
        // The page owns loading feedback; the shell loader would later restore focus over the assistant.
        this._isLoading = true;
        this._render();

        this._readAsync((): void => {
            if (this._isDisposed || version !== this._loadVersion) {
                throw new Error("This shift view load is no longer active.");
            }
        })
            .then((loaded: ILoadedShifts) => {
                if (this._isDisposed || version !== this._loadVersion) {
                    return;
                }

                this._snapshot = loaded.snapshot;
                this._safes = loaded.safes;
                this._reconciliation = loaded.reconciliation;
                this._closingSteps = loaded.closingSteps;
                this._canReviewShiftWarnings = loaded.canReviewShiftWarnings;
                this._errorMessage = loaded.errorMessage;
                this._notes = loaded.notes;
                this._finishLoad();
            })
            .catch((error: unknown) => {
                if (this._isDisposed || version !== this._loadVersion) {
                    return;
                }

                this.context.logger.logError(`AgentShiftsView could not load the shifts: ${JSON.stringify(error)}`);
                this._errorMessage = "The store's shifts could not be read.";
                this._finishLoad();
            });
    }

    /**
     * Ends a load and renders what it read.
     */
    private _finishLoad(): void {
        this._isLoading = false;
        this._render();
    }

    /**
     * Reads everything the page shows, in parallel. Each read that fails becomes a note, so one tool
     * failing doesn't hide what the others read. Nothing is assigned here, so the caller can drop a
     * load that finishes after the view is gone.
     * @returns {Promise<ILoadedShifts>} What was read.
     */
    private async _readAsync(assertActive: () => void): Promise<ILoadedShifts> {
        const notes: string[] = [];
        let errorMessage: string | undefined;
        const shift: SideChat.IAgentShiftKey | undefined = this._closingShift;

        const reads: any[] = await Promise.all([
            showShiftSnapshotAsync(this.context, { includeClosed: this._includeClosed }, undefined, undefined, false, assertActive)
                .then((result: IShiftCardResult<SideChat.IAgentShiftSnapshotReceipt>) => result.receipt)
                .catch((error: Error): undefined => {
                    this._logReadFailure("shifts", error);
                    errorMessage = "The store's shifts could not be read.";
                    return undefined;
                }),
            showSafeBalancesAsync(this.context, undefined)
                .then((result: IShiftCardResult<SideChat.IAgentSafeSnapshotReceipt>) => result.receipt)
                .catch((error: Error): undefined => {
                    this._logReadFailure("safes", error);
                    notes.push("The safes could not be read.");
                    return undefined;
                }),
            showCashReconciliationAsync(this.context, undefined)
                .then((result: IShiftCardResult<SideChat.IAgentCashReconciliationReceipt>) => result.receipt)
                .catch((error: Error): undefined => {
                    this._logReadFailure("cash lines", error);
                    notes.push("The cash lines to reconcile could not be read.");
                    return undefined;
                }),
            this._showClosingAssistant
                ? this._closingSteps?.closeShift?.status === "Closed"
                    ? Promise.resolve(this._closingSteps)
                    : showClosingStepsAsync(this.context, {
                    terminalId: shift?.terminalId,
                    shiftId: shift?.shiftId,
                    closingSteps: this._closingRequest
                }, undefined, assertActive)
                    .then((result: IShiftCardResult<SideChat.IAgentClosingStepsReceipt>) => result.receipt)
                    .catch((error: Error): undefined => {
                        this._logReadFailure("closing steps", error);
                        notes.push("The closing assistant could not read the shift.");
                        return undefined;
                    })
                : Promise.resolve(undefined),
            this._readManagerPermissionAsync()
        ]);

        return {
            snapshot: reads[0],
            safes: reads[1],
            reconciliation: reads[2],
            closingSteps: reads[3],
            canReviewShiftWarnings: reads[4] === true,
            errorMessage: errorMessage,
            notes: notes
        };
    }

    /**
     * Checks the signed-in employee's manager role without prompting for elevated credentials.
     * @returns True only when POS confirms manager privileges.
     */
    private async _readManagerPermissionAsync(): Promise<boolean> {
        try {
            const response = await this.context.runtime.executeAsync(
                new GetLoggedOnEmployeeClientRequest<GetLoggedOnEmployeeClientResponse>());
            const roles: string[] | undefined = response.data?.result?.Permissions?.Roles;
            if (response.canceled || !Array.isArray(roles)) {
                throw new Error("Signed-in employee permissions are unavailable.");
            }

            return roles.indexOf(MANAGER_PRIVILEGES) >= 0;
        } catch (error: unknown) {
            this.context.logger.logWarning(
                `AgentShiftsView could not verify manager permissions. ${error instanceof Error ? error.message : String(error)}`);
            return false;
        }
    }

    /**
     * Logs a read that failed, with its message only.
     * @param {string} what What could not be read.
     * @param {Error} error The failure.
     */
    private _logReadFailure(what: string, error: Error): void {
        this.context.logger.logWarning(`AgentShiftsView could not read the ${what}. ${error?.message}`);
    }

    /**
     * Renders the React app into the view element.
     */
    private _render(): void {
        if (!this._hostElement) {
            return;
        }

        SideChat.mountShiftsView(this._hostElement, {
            snapshot: this._snapshot,
            safes: this._safes,
            reconciliation: this._reconciliation,
            closingSteps: this._showClosingAssistant ? this._closingSteps : undefined,
            canReviewShiftWarnings: this._canReviewShiftWarnings,
            isLoading: this._isLoading,
            errorMessage: this._errorMessage,
            notes: this._notes,
            operations: this._operations,
            formatCurrency: (amount: number): string => {
                return CurrencyFormatter.toCurrency(amount);
            },
            onPrompt: (prompt: string): void => {
                showSideChatPanel(this.context);
                SideChat.sendShiftPrompt(prompt);
            },
            onRefresh: (): void => {
                this._load();
            },
            onIncludeClosedChange: (includeClosed: boolean): void => {
                this._includeClosed = includeClosed;
                this._load();
            },
            onShowClosingAssistant: (shift?: SideChat.IAgentShiftKey): void => {
                this._showClosingAssistant = true;
                this._closingShift = shift;
                this._closingSteps = undefined;
                this._load();
            },
            onHideClosingAssistant: (): void => {
                this._showClosingAssistant = false;
                this._closingShift = undefined;
                this._closingSteps = undefined;
                this._render();
            }
        });
    }
}

/**
 * Gets a shift's key when both of its parts were given.
 * @param {string | undefined} terminalId The shift's terminal.
 * @param {number | undefined} shiftId The shift's identifier.
 * @returns {SideChat.IAgentShiftKey | undefined} The key, or undefined for this register's shift.
 */
function getShiftKey(terminalId: string | undefined, shiftId: number | undefined): SideChat.IAgentShiftKey | undefined {
    return typeof terminalId === "string" && terminalId.length > 0 && typeof shiftId === "number" && isFinite(shiftId)
        ? { terminalId: terminalId, shiftId: shiftId }
        : undefined;
}
