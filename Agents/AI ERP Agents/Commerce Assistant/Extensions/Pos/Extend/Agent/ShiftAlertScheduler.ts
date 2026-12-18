/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Reminds the associate to close the shift at the time the store's closing checklist gives
 * (9:00 PM by default), once per shift per day. High-void warnings belong only in the manager's
 * store shifts snapshot, never in a cashier-facing toast.
 *
 * The rules come from the store's guidelines: once a day per store, POS asks the agent to read them with
 * the readShiftAlertRules action, checks every value, and uses the sample defaults for anything missing
 * or invalid, or when the agent can't be reached. The time is read from the register's clock, which is
 * taken to be store-local time.
 */

import { IExtensionContext } from "PosApi/Framework/ExtensionContext";
import {
    IAgentPosAction,
    IAgentRequestEnvelope,
    IAgentShiftAlertRules,
    IAgentStoreContext,
    IShiftAlert,
    ISideChatReply
} from "ContosoSideChat";
import CsuAgentSideChatClient from "./CsuAgentSideChatClient";
import { getCurrentStoreAsync } from "./CurrentStoreHelper";
import { READ_SHIFT_ALERT_RULES_ACTION } from "./posActionCatalogue";
import { DEFAULT_SHIFT_ALERT_RULES, sanitizeShiftAlertRules } from "./ShiftCashHelper";
import { getCurrentRegisterAsync, IStoreRegister } from "./StoreMcpClient";

/** How often the close reminder checks the clock. */
const TICK_MILLISECONDS: number = 60 * 1000;

/** How soon after sign-in the close reminder first checks, so a late sign-in is reminded straight away. */
const FIRST_TICK_MILLISECONDS: number = 5 * 1000;

/** How long to wait before asking the agent for the rules again after it could not be reached. */
const RULES_RETRY_MILLISECONDS: number = 30 * 60 * 1000;

/** The most shifts whose reminders are remembered. */
const MAX_REMEMBERED_SHIFTS: number = 50;

/** The view name the agent sees on the rules request, which no associate typed. */
const SHIFT_ALERTS_VIEW_NAME: string = "ShiftAlerts";

/** What POS asks the agent when it reads the rules. */
const READ_RULES_REQUEST_TEXT: string = "Read this store's shift closing reminder from its closing checklist, "
    + "and return it with the readShiftAlertRules action. Leave out anything the "
    + "guidelines don't state.";

/** Receives each alert to show. */
export type ShiftAlertPublisher = (alert: IShiftAlert) => void;

/** The rules read for one store on one day. */
interface ICachedRules {
    day: string;
    rules: IAgentShiftAlertRules;
    /** When set, the agent could not be reached and is asked again after this time. */
    retryAt?: number;
}

/** Checks the clock for the close reminder. */
let tickTimer: number | undefined;

/** The first check after sign-in. */
let firstTickTimer: number | undefined;

/** Shows the alerts, while the scheduler runs. */
let publisher: ShiftAlertPublisher | undefined;

/** Changes on every stop, so a check started before a sign-out never publishes after it. */
let generation: number = 0;

/** The rules by store number. Not operator data, so they are kept across sign-ins for the day. */
const rulesByStore: { [store: string]: ICachedRules } = {};

/** Rules requests in flight by store number, so concurrent checks ask the agent once. */
const rulesRequests: { [store: string]: Promise<IAgentShiftAlertRules> } = {};

/** The shifts already reminded, by shift and day, oldest first. */
let remindedShifts: string[] = [];

/**
 * Starts the close reminder for the signed-in associate. Safe to call repeatedly; it runs once.
 * @param context The POS extension context.
 * @param publish Shows each alert.
 */
export function startShiftAlerts(context: IExtensionContext, publish: ShiftAlertPublisher): void {
    publisher = publish;
    if (tickTimer !== undefined) {
        return;
    }

    const scheduledGeneration: number = generation;
    const tick = (): void => {
        checkCloseReminderAsync(context, scheduledGeneration).catch((error: unknown): void => {
            context.logger.logInformational(`ShiftAlertScheduler: the close reminder could not be checked. ${describeError(error)}`);
        });
    };

    firstTickTimer = window.setTimeout((): void => {
        firstTickTimer = undefined;
        tick();
    }, FIRST_TICK_MILLISECONDS);
    tickTimer = window.setInterval(tick, TICK_MILLISECONDS);
}

/**
 * Stops every check. Called when the associate signs out or locks the terminal, so no alert about one
 * associate's shift is raised for the next. Which shifts were already reminded is kept, so
 * signing back in to the same shift doesn't repeat them.
 */
export function stopShiftAlerts(): void {
    generation += 1;
    publisher = undefined;

    if (tickTimer !== undefined) {
        window.clearInterval(tickTimer);
        tickTimer = undefined;
    }

    if (firstTickTimer !== undefined) {
        window.clearTimeout(firstTickTimer);
        firstTickTimer = undefined;
    }
    Object.keys(rulesRequests).forEach((storeKey: string): void => {
        delete rulesRequests[storeKey];
    });
}

/**
 * Reminds the associate to close their shift once the store's reminder time has passed.
 * @param context The POS extension context.
 * @param scheduledGeneration The generation the check belongs to.
 */
async function checkCloseReminderAsync(context: IExtensionContext, scheduledGeneration: number): Promise<void> {
    const correlationId: string = context.logger.getNewCorrelationId();
    const register: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    if (register.shiftId === undefined || scheduledGeneration !== generation) {
        return;
    }

    const rules: IAgentShiftAlertRules = await getShiftAlertRulesAsync(context, register, correlationId, scheduledGeneration);
    const now: Date = new Date();
    const reminderMinutes: number = readMinutes(rules.closeReminderTime || DEFAULT_SHIFT_ALERT_RULES.closeReminderTime);
    if (scheduledGeneration !== generation || now.getHours() * 60 + now.getMinutes() < reminderMinutes) {
        return;
    }

    const current: IStoreRegister = await getCurrentRegisterAsync(context, correlationId);
    if (scheduledGeneration !== generation || current.shiftId !== register.shiftId
        || (current.shiftTerminalId || current.terminalId).toLowerCase()
            !== (register.shiftTerminalId || register.terminalId).toLowerCase()) {
        return;
    }

    const shiftKey: string = `${getShiftKey(register)}|${formatDay(now)}`;
    if (remindedShifts.indexOf(shiftKey) >= 0) {
        return;
    }

    remindedShifts.push(shiftKey);
    if (remindedShifts.length > MAX_REMEMBERED_SHIFTS) {
        remindedShifts = remindedShifts.slice(remindedShifts.length - MAX_REMEMBERED_SHIFTS);
    }

    publish({
        id: `closeReminder|${shiftKey}`,
        kind: "closeReminder",
        title: "Time to close your shift",
        message: `${rules.closeReminderMessage || DEFAULT_SHIFT_ALERT_RULES.closeReminderMessage} Shift ${register.shiftId} on terminal ${register.shiftTerminalId || register.terminalId}.`,
        intent: "info",
        source: rules.source,
        actions: [
            { id: "close", label: "Help me close", prompt: `Help me close shift ${register.shiftId} on terminal ${register.shiftTerminalId || register.terminalId}` },
            { id: "later", label: "Not now" }
        ]
    }, scheduledGeneration);
}

/**
 * Shows an alert, unless the associate signed out since the check started.
 * @param alert The alert.
 * @param scheduledGeneration The generation the check belongs to.
 */
function publish(alert: IShiftAlert, scheduledGeneration: number): void {
    if (scheduledGeneration === generation && publisher !== undefined) {
        publisher(alert);
    }
}

/**
 * Reads the store's rules: today's, once read, or the agent's reading of the store's guidelines.
 * Agent failures use sample defaults; canceled scheduler work rejects without caching.
 * @param context The POS extension context.
 * @param register The register.
 * @param correlationId The correlation identifier for logging.
 * @returns The rules.
 */
function getShiftAlertRulesAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    correlationId: string,
    scheduledGeneration: number
): Promise<IAgentShiftAlertRules> {
    const day: string = formatDay(new Date());
    const storeKey: string = register.storeNumber || String(register.channelId);
    const cached: ICachedRules | undefined = rulesByStore[storeKey];
    if (cached && cached.day === day && (cached.retryAt === undefined || Date.now() < cached.retryAt)) {
        return Promise.resolve(cached.rules);
    }

    const pending: Promise<IAgentShiftAlertRules> | undefined = rulesRequests[storeKey];
    if (pending) {
        return pending;
    }

    const request: Promise<IAgentShiftAlertRules> = readShiftAlertRulesAsync(context, register, correlationId, scheduledGeneration).then(
        (rules: IAgentShiftAlertRules): IAgentShiftAlertRules => {
            if (scheduledGeneration !== generation) {
                throw new Error("Shift alert rules request was canceled.");
            }
            delete rulesRequests[storeKey];
            rulesByStore[storeKey] = { day: day, rules: rules };
            context.logger.logInformational(
                `ShiftAlertScheduler: read the shift alert rules for store ${storeKey} from ${rules.source || "the agent"}.`,
                correlationId);
            return rules;
        },
        (error: unknown): IAgentShiftAlertRules => {
            if (scheduledGeneration !== generation) {
                throw error;
            }
            delete rulesRequests[storeKey];
            const rules: IAgentShiftAlertRules = cached && cached.day === day ? cached.rules : { ...DEFAULT_SHIFT_ALERT_RULES };
            rulesByStore[storeKey] = { day: day, rules: rules, retryAt: Date.now() + RULES_RETRY_MILLISECONDS };
            context.logger.logInformational(
                `ShiftAlertScheduler: using ${rules.source || "earlier"} shift alert rules; the agent could not read the store's. `
                + describeError(error), correlationId);
            return rules;
        });

    rulesRequests[storeKey] = request;
    return request;
}

/**
 * Asks the agent to read the store's rules from its guidelines, in a request of its own that leaves the
 * side panel's conversation as it is.
 * @param context The POS extension context.
 * @param register The register.
 * @param correlationId The correlation identifier for logging.
 * @param scheduledGeneration The scheduler lifetime that owns the request.
 * @returns The rules, checked, with the sample defaults for anything the guidelines don't state.
 */
async function readShiftAlertRulesAsync(
    context: IExtensionContext,
    register: IStoreRegister,
    correlationId: string,
    scheduledGeneration: number
): Promise<IAgentShiftAlertRules> {
    const envelope: IAgentRequestEnvelope = {
        text: READ_RULES_REQUEST_TEXT,
        conversationId: "",
        cartId: "",
        currentView: SHIFT_ALERTS_VIEW_NAME,
        supportedActions: [READ_SHIFT_ALERT_RULES_ACTION],
        register: {
            terminalId: register.terminalId,
            shiftId: register.shiftId,
            shiftTerminalId: register.shiftTerminalId
        }
    };

    // Guidelines can differ by store, so the agent is told which one it is reading for.
    const store: IAgentStoreContext | undefined = await getCurrentStoreAsync(context, correlationId);
    if (scheduledGeneration !== generation) {
        throw new Error("Shift alert rules request was canceled.");
    }
    if (store) {
        envelope.store = store;
    }

    const reply: ISideChatReply = await CsuAgentSideChatClient.askOnceAsync(context, envelope, undefined, correlationId);
    const actions: IAgentPosAction[] = reply && Array.isArray(reply.posActions) ? reply.posActions : [];
    for (const action of actions) {
        const name: string = action && typeof action.action === "string" ? action.action.trim().toLowerCase() : "";
        if (name === READ_SHIFT_ALERT_RULES_ACTION.toLowerCase() && action.details && action.details.shiftAlertRules) {
            return sanitizeShiftAlertRules(action.details.shiftAlertRules);
        }
    }

    // The agent found no rules in the guidelines, so the defaults stand for the day.
    return sanitizeShiftAlertRules(undefined);
}

/**
 * Identifies a register's open shift.
 * @param register The register.
 * @returns The key.
 */
function getShiftKey(register: IStoreRegister): string {
    return `${register.channelId}|${(register.shiftTerminalId || register.terminalId).toUpperCase()}|${register.shiftId}`;
}

/**
 * Reads an HH:mm time as minutes after midnight.
 * @param time The time.
 * @returns The minutes, or the default reminder time's when the time is not valid.
 */
function readMinutes(time: string | undefined): number {
    const match: RegExpExecArray | null = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time || "");
    if (!match) {
        return time === DEFAULT_SHIFT_ALERT_RULES.closeReminderTime ? 21 * 60 : readMinutes(DEFAULT_SHIFT_ALERT_RULES.closeReminderTime);
    }

    return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Formats the register's local date as yyyy-mm-dd.
 * @param date The date.
 * @returns The day.
 */
function formatDay(date: Date): string {
    const month: number = date.getMonth() + 1;
    const day: number = date.getDate();
    return `${date.getFullYear()}-${month < 10 ? "0" : ""}${month}-${day < 10 ? "0" : ""}${day}`;
}

/**
 * Describes a failure for the log.
 * @param error The failure.
 * @returns The description.
 */
function describeError(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }

    try {
        return JSON.stringify(error);
    } catch {
        return String(error);
    }
}
