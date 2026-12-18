/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

import { IAgentShiftFilters, IAgentShiftSummary } from "./agentContracts";

/** Validates a calendar date without normalizing impossible days into another month. */
export function isFilterDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) === "0000") {
        return false;
    }
    const date: Date = new Date(`${value}T00:00:00Z`);
    return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Uses the same local calendar as the opening time displayed by POS. */
export function localOpeningDay(value: string | undefined): string | undefined {
    if (!value) {
        return undefined;
    }
    const date: Date = new Date(value);
    if (isNaN(date.getTime()) || date.getFullYear() < 1 || date.getFullYear() > 9999) {
        return undefined;
    }
    return `${("0000" + date.getFullYear()).slice(-4)}-${("0" + (date.getMonth() + 1)).slice(-2)}-${("0" + date.getDate()).slice(-2)}`;
}

/** Matches original opening terminals and inclusive local days; unknown dates cannot match a date constraint. */
export function matchesShiftCardFilters(shift: IAgentShiftSummary, filters: IAgentShiftFilters): boolean {
    if (filters.terminalId && shift.terminalId.trim().toLowerCase() !== filters.terminalId.trim().toLowerCase()) {
        return false;
    }
    if (!filters.openedFrom && !filters.openedThrough) {
        return true;
    }
    const day: string | undefined = localOpeningDay(shift.openedAt);
    return day !== undefined && (!filters.openedFrom || day >= filters.openedFrom)
        && (!filters.openedThrough || day <= filters.openedThrough);
}

/** Rejects malformed requested criteria instead of turning them into an unfiltered query. */
export function readShiftFilters(value: unknown): IAgentShiftFilters | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Provide an opening filter object with a terminal or opening dates.");
    }
    const input: Record<string, unknown> = value as Record<string, unknown>;
    if (Object.keys(input).some((key: string) => ["terminalId", "openedFrom", "openedThrough"].indexOf(key) < 0)) {
        throw new Error("The opening filters contain an unsupported field.");
    }
    const filters: IAgentShiftFilters = {};
    const today: string | undefined = localOpeningDay(new Date().toISOString());
    if (input.terminalId !== undefined) {
        if (typeof input.terminalId !== "string" || !input.terminalId.trim() || input.terminalId.length > 50) {
            throw new Error("Provide an opening terminal identifier of 1 to 50 characters.");
        }
        filters.terminalId = input.terminalId.trim();
    }
    for (const field of ["openedFrom", "openedThrough"] as const) {
        const date: unknown = input[field] === "today" ? today : input[field];
        if (input[field] !== undefined) {
            if (typeof date !== "string" || !isFilterDate(date)) {
                throw new Error("Provide a valid opening date in YYYY-MM-DD format or use today.");
            }
            filters[field] = date;
        }
    }
    if (filters.openedFrom && filters.openedThrough && filters.openedFrom > filters.openedThrough) {
        throw new Error("Opened from must be on or before Opened through.");
    }
    if (Object.keys(filters).length === 0) {
        throw new Error("Provide at least one opening filter.");
    }
    return filters;
}
