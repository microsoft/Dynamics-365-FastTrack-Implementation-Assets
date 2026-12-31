import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { getOrCreateSingleton, GuardState, ScreenLockSingleton } from "./ScreenLockEngine";

export class ScreenLockPresenceGuard implements ComponentFramework.StandardControl<IInputs, IOutputs> {
  private container!: HTMLDivElement;
  private engine!: ScreenLockSingleton;
  private unsubscribe: (() => void) | null = null;

  public init(
    _context: ComponentFramework.Context<IInputs>,
    _notifyOutputChanged: () => void,
    _state: ComponentFramework.Dictionary,
    container: HTMLDivElement
  ): void {
    this.container = container;
    this.engine = getOrCreateSingleton();
    this.unsubscribe = this.engine.subscribe((state) => this.render(state));
  }

  public updateView(_context: ComponentFramework.Context<IInputs>): void {
    this.render(this.engine.state);
  }

  public getOutputs(): IOutputs {
    return {};
  }

  public destroy(): void {
    // Unsubscribe pane UI only; window.top singleton intentionally persists across session switches
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private render(state: GuardState): void {
    if (!this.container) return;

    const statusColor =
      state.status === "armed"
        ? "#16a34a"
        : state.status === "grace_countdown"
        ? "#d97706"
        : state.status === "needs_gesture"
        ? "#d97706"
        : "#dc2626";

    const statusLabel =
      state.status === "armed"
        ? "Armed (Watching OS Lock)"
        : state.status === "grace_countdown"
        ? `Unlock Grace (${state.graceRemainingSec.toFixed(1)}s)`
        : state.status === "needs_gesture"
        ? "Permission Needed"
        : state.status === "initializing"
        ? "Initializing..."
        : "Inactive";

    this.container.innerHTML = "";
    const root = document.createElement("div");
    root.style.cssText =
      "font:13px 'Segoe UI',sans-serif;color:#242424;padding:12px;display:flex;flex-direction:column;gap:10px";

    // Header Status Card
    const card = document.createElement("div");
    card.style.cssText =
      "background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;padding:12px;box-shadow:0 1px 2px rgba(0,0,0,0.06)";

    const headerRow = document.createElement("div");
    headerRow.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:8px";

    const dot = document.createElement("span");
    dot.style.cssText = `width:10px;height:10px;border-radius:50%;background:${statusColor};flex-shrink:0`;

    const title = document.createElement("strong");
    title.style.fontSize = "13.5px";
    title.textContent = statusLabel;

    headerRow.appendChild(dot);
    headerRow.appendChild(title);
    card.appendChild(headerRow);

    const meta = document.createElement("div");
    meta.style.cssText = "font-size:12px;color:#5c5c5c;display:grid;gap:4px";
    meta.innerHTML = [
      `<div>Current Presence: <strong style="color:#242424">${this.escape(state.currentPresenceText)}</strong></div>`,
      `<div>Lock Target: <strong style="color:#242424">${this.escape(state.targetAwayText)}</strong></div>`,
      `<div>Unlock Grace: <strong style="color:#242424">${state.graceSeconds}s</strong> | Tab Role: <strong>${state.isLeaderTab ? "Primary" : "Standby"}</strong></div>`
    ].join("");
    card.appendChild(meta);

    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px;margin-top:10px;flex-wrap:wrap";

    if (state.status === "needs_gesture") {
      const armBtn = document.createElement("button");
      armBtn.type = "button";
      armBtn.textContent = "Enable OS Lock Detection";
      armBtn.style.cssText =
        "padding:6px 12px;border-radius:8px;border:none;background:#0f766e;color:#fff;font-size:12px;font-weight:600;cursor:pointer";
      armBtn.onclick = () => void this.engine.armDetector(true);
      btnRow.appendChild(armBtn);
    }

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.textContent = "Refresh Presence";
    refreshBtn.style.cssText =
      "padding:5px 10px;border-radius:8px;border:1px solid #d1d5db;background:#f9fafb;color:#242424;font-size:12px;cursor:pointer";
    refreshBtn.onclick = () => void this.engine.refreshLivePresence();
    btnRow.appendChild(refreshBtn);

    card.appendChild(btnRow);
    root.appendChild(card);

    // Recent Audit Log Card
    const logCard = document.createElement("div");
    logCard.style.cssText =
      "background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:10px";
    const logTitle = document.createElement("div");
    logTitle.style.cssText =
      "font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#5c5c5c;margin-bottom:6px";
    logTitle.textContent = "Session Activity Log";
    logCard.appendChild(logTitle);

    const logList = document.createElement("div");
    logList.style.cssText =
      "max-height:180px;overflow-y:auto;font:11.5px Consolas,monospace;display:grid;gap:4px";
    for (const entry of state.logs) {
      const line = document.createElement("div");
      line.style.cssText = "color:#374151;border-bottom:1px dashed #e5e7eb;padding-bottom:3px";
      line.textContent = `[${entry.time}] ${entry.tag}: ${entry.message}`;
      logList.appendChild(line);
    }
    logCard.appendChild(logList);
    root.appendChild(logCard);

    this.container.appendChild(root);
  }

  private escape(str: string): string {
    return str.replace(/[&<>"']/g, (c) =>
      c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;"
    );
  }
}
