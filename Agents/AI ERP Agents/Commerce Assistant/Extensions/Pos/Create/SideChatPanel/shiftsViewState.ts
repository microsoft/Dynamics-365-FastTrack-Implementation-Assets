/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Lets the side chat's cards open the Shifts view, the POS page that shows the store's shifts, the
 * closing assistant and the safes. POS registers how to navigate to the view when it mounts the panel;
 * without that the cards don't offer the link.
 */

import { IAgentCloseShiftOutcome, IAgentClosingStepsRequest } from "./agentContracts";

/** How to open the Shifts view. */
export interface IShiftsViewOpenOptions {
    /** Shows the closing assistant for the shift, under the shifts. */
    showClosingAssistant?: boolean;
    /** The terminal of the shift to show the closing assistant for. Leave it out for this register's shift. */
    terminalId?: string;
    /** The shift to show the closing assistant for. */
    shiftId?: number;
    /**
     * The closing steps the agent built from the store's guidelines, so the page shows the same steps as
     * the side chat. Without them the page shows the sample steps.
     */
    closingSteps?: IAgentClosingStepsRequest;
}

let opener: ((options: IShiftsViewOpenOptions) => void) | undefined;
const shiftDataListeners = new Set<(outcome?: IAgentCloseShiftOutcome) => void>();

/** Follows shift status and cash reconciliation changes made by the cards. */
export function subscribeToShiftDataChanges(listener: (outcome?: IAgentCloseShiftOutcome) => void): () => void {
    shiftDataListeners.add(listener);
    return () => { shiftDataListeners.delete(listener); };
}

/** Refreshes dependent views separately from the financial operation's completion. */
export function notifyShiftDataChanged(outcome?: IAgentCloseShiftOutcome): void {
    setTimeout(() => shiftDataListeners.forEach(listener => listener(outcome)), 0);
}

/**
 * Registers how POS opens the Shifts view, or removes it.
 * @param open Opens the view, or undefined when POS has no Shifts view.
 */
export function setShiftsViewOpener(open: ((options: IShiftsViewOpenOptions) => void) | undefined): void {
    opener = open;
}

/**
 * Says whether POS registered a Shifts view.
 * @returns True when the cards can open it.
 */
export function canOpenShiftsView(): boolean {
    return opener !== undefined;
}

/**
 * Opens the Shifts view.
 * @param options What the view shows.
 */
export function openShiftsView(options?: IShiftsViewOpenOptions): void {
    if (opener) {
        opener(options || {});
    }
}
