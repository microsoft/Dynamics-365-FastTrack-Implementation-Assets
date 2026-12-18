/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Carries shift alerts from POS to the toasts the panel shows, and the requests a toast sends to the panel.
 *
 * POS raises alerts from a timer outside React, and toasts show whether or not the panel is open, so the
 * alerts cannot be component state. An alert with the same identifier replaces the earlier one, which
 * lets POS refresh a reminder without stacking copies.
 */

/** A button on a shift alert. */
export interface IShiftAlertAction {
    id: string;
    label: string;
    /** When present, the panel opens and sends this request to the agent. */
    prompt?: string;
}

/** A proactive notice about the associate's shift, shown as a toast. */
export interface IShiftAlert {
    /** Identifies the alert; publishing the same identifier again replaces it. */
    id: string;
    /** What raised it, for example "closeReminder" or "highVoids". */
    kind: string;
    title: string;
    message: string;
    intent?: "info" | "warning";
    /** The guideline the alert came from, for example "Closing checklist". */
    source?: string;
    actions?: IShiftAlertAction[];
    /** Called with the action the associate chose, before the alert is dismissed. */
    onAction?: (actionId: string) => void;
}

type Listener = () => void;

let alerts: IShiftAlert[] = [];
let pendingPrompt: string | null = null;
const listeners = new Set<Listener>();

function notify(): void {
    listeners.forEach((listener) => listener());
}

/**
 * Shows an alert, replacing any alert with the same identifier.
 * @param alert The alert.
 */
export function publishShiftAlert(alert: IShiftAlert): void {
    alerts = alerts.filter((existing) => existing.id !== alert.id).concat([{ ...alert }]);
    notify();
}

/**
 * Hides one alert.
 * @param id The alert's identifier.
 */
export function dismissShiftAlert(id: string): void {
    const remaining: IShiftAlert[] = alerts.filter((existing) => existing.id !== id);
    if (remaining.length !== alerts.length) {
        alerts = remaining;
        notify();
    }
}

/** Hides every alert and forgets any request waiting for the panel. */
export function clearShiftAlerts(): void {
    alerts = [];
    pendingPrompt = null;
    notify();
}

/** @returns The alerts to show, oldest first. */
export function getShiftAlerts(): ReadonlyArray<IShiftAlert> {
    return alerts;
}

/**
 * Asks the panel to send a request to the agent, as if the associate had typed it.
 * @param prompt The request.
 */
export function requestShiftPrompt(prompt: string): void {
    pendingPrompt = prompt;
    notify();
}

/**
 * Takes the waiting request, if there is one, so it is sent only once.
 * @returns The request, or null.
 */
export function takeShiftPromptRequest(): string | null {
    const prompt: string | null = pendingPrompt;
    pendingPrompt = null;
    return prompt;
}

/** @returns True when a request is waiting for the panel. */
export function hasShiftPromptRequest(): boolean {
    return pendingPrompt !== null;
}

/**
 * Subscribes to alerts and requests changing.
 * @param listener Called whenever they change.
 * @returns A function that removes the subscription.
 */
export function subscribeToShiftAlerts(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
