export interface PresenceRecord {
  id: string;
  text: string;
  base: number;
}

export interface GuardConfig {
  lockedPresenceText: string;
  unlockGraceSeconds: number;
  allowLockDuringAsyncChat: boolean;
  idleThresholdMs: number;
  snapshotTtlMs: number;
}

export interface GuardState {
  status: "initializing" | "armed" | "needs_gesture" | "grace_countdown" | "error";
  isLeaderTab: boolean;
  screenState: "unlocked" | "locked";
  currentPresenceText: string;
  targetAwayText: string;
  graceSeconds: number;
  allowAsyncChat: boolean;
  graceRemainingSec: number;
  lastEvent: string;
  logs: Array<{ time: string; tag: string; message: string }>;
}

interface LockSnapshot {
  id: string;
  text: string;
  base: number;
  appliedTargetId: string;
  appliedTargetText: string;
  lockedAt: number;
  expiresAt: number;
}

interface IdleDetectorInstance extends EventTarget {
  readonly userState: "active" | "idle" | null;
  readonly screenState: "locked" | "unlocked" | null;
  start(options?: { threshold?: number; signal?: AbortSignal }): Promise<void>;
}

interface IdleDetectorConstructor {
  new (): IdleDetectorInstance;
  requestPermission(): Promise<"granted" | "denied" | "default">;
}

export const BASE_STATUS = {
  AVAILABLE: 192360000,
  BUSY: 192360001,
  DND: 192360002,
  AWAY: 192360003,
  OFFLINE: 192360004
} as const;

const VOICE_CHANNEL_CODE = 192370000;

export class ScreenLockSingleton {
  private topWin: Window & typeof globalThis;
  private clientUrl = "";
  private userId = "";
  private orgId = "default";
  private tabId: string;
  private config: GuardConfig = {
    lockedPresenceText: "Away - Workstation Locked",
    unlockGraceSeconds: 10,
    allowLockDuringAsyncChat: false,
    idleThresholdMs: 60000,
    snapshotTtlMs: 4 * 3600 * 1000
  };

  private presCatalog: PresenceRecord[] = [];
  private targetAway: PresenceRecord | null = null;
  private abortCtrl: AbortController | null = null;
  private graceInterval: number | null = null;
  private graceEndsAt = 0;
  private broadcast: BroadcastChannel | null = null;
  private leaderHeartbeatTimer: number | null = null;
  private currentLeaderTabId = "";
  private lastLeaderSeenAt = 0;
  private subscribers = new Set<(s: GuardState) => void>();

  public state: GuardState = {
    status: "initializing",
    isLeaderTab: true,
    screenState: "unlocked",
    currentPresenceText: "Detecting...",
    targetAwayText: "Away - Workstation Locked",
    graceSeconds: 10,
    allowAsyncChat: false,
    graceRemainingSec: 0,
    lastEvent: "Bootstrapping...",
    logs: []
  };

  constructor(topWin: Window & typeof globalThis) {
    this.topWin = topWin;
    this.tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  public subscribe(listener: (s: GuardState) => void): () => void {
    this.subscribers.add(listener);
    try {
      listener(this.state);
    } catch {
      // Ignore subscriber error
    }
    return () => this.subscribers.delete(listener);
  }

  private emit(patch: Partial<GuardState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of [...this.subscribers]) {
      try {
        fn(this.state);
      } catch {
        this.subscribers.delete(fn);
      }
    }
  }

  private log(tag: string, message: string): void {
    const time = new Date().toTimeString().split(" ")[0];
    const nextLogs = [{ time, tag, message }, ...this.state.logs].slice(0, 20);
    this.emit({ lastEvent: `${message} (${time})`, logs: nextLogs });
  }

  private get storageKey(): string {
    return `ccg_screenlock_snapshot_${this.orgId}_${this.userId}`;
  }

  private readSnapshot(): LockSnapshot | null {
    try {
      const raw = this.topWin.localStorage.getItem(this.storageKey);
      if (!raw) return null;
      const snap = JSON.parse(raw) as LockSnapshot;
      if (!snap.expiresAt || Date.now() > snap.expiresAt) {
        this.topWin.localStorage.removeItem(this.storageKey);
        return null;
      }
      return snap;
    } catch {
      return null;
    }
  }

  private writeSnapshot(snap: LockSnapshot | null): void {
    try {
      if (!snap) this.topWin.localStorage.removeItem(this.storageKey);
      else this.topWin.localStorage.setItem(this.storageKey, JSON.stringify(snap));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  private async fetchWithRetry(url: string, init?: RequestInit, retries = 2): Promise<Response> {
    let attempt = 0;
    while (true) {
      const res = await this.topWin.fetch(url, init);
      if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < retries) {
        attempt++;
        const delayMs = 600 * Math.pow(2, attempt - 1);
        await new Promise((r) => this.topWin.setTimeout(r, delayMs));
        continue;
      }
      return res;
    }
  }

  private setupLeaderElection(): void {
    if (!("BroadcastChannel" in this.topWin)) {
      this.currentLeaderTabId = this.tabId;
      return;
    }

    const channelName = `ccg_screenlock_leader_${this.orgId}_${this.userId}`;
    this.broadcast = new this.topWin.BroadcastChannel(channelName);
    this.currentLeaderTabId = this.tabId;
    this.lastLeaderSeenAt = Date.now();

    this.broadcast.onmessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "HEARTBEAT" && typeof msg.tabId === "string") {
        // Deterministic tie-breaker: lexicographically smallest live tabId wins
        if (!this.currentLeaderTabId || msg.tabId < this.currentLeaderTabId || Date.now() - this.lastLeaderSeenAt > 12000) {
          this.currentLeaderTabId = msg.tabId;
        }
        if (msg.tabId === this.currentLeaderTabId) {
          this.lastLeaderSeenAt = Date.now();
        }
        this.emit({ isLeaderTab: this.currentLeaderTabId === this.tabId });
      }
    };

    const sendPulse = () => {
      if (Date.now() - this.lastLeaderSeenAt > 12000) {
        this.currentLeaderTabId = this.tabId;
        this.lastLeaderSeenAt = Date.now();
      }
      if (this.currentLeaderTabId === this.tabId) {
        this.lastLeaderSeenAt = Date.now();
      }
      this.broadcast?.postMessage({ type: "HEARTBEAT", tabId: this.tabId });
      this.emit({ isLeaderTab: this.currentLeaderTabId === this.tabId });
    };

    sendPulse();
    this.leaderHeartbeatTimer = this.topWin.setInterval(sendPulse, 5000);
    this.topWin.addEventListener("beforeunload", () => {
      if (this.leaderHeartbeatTimer) this.topWin.clearInterval(this.leaderHeartbeatTimer);
      this.broadcast?.close();
    });
  }

  private async resolveContext(): Promise<void> {
    const anyWin = this.topWin as unknown as Record<string, any>;
    const xrm = anyWin.Xrm;
    this.clientUrl = xrm?.Utility?.getGlobalContext?.()?.getClientUrl?.() || this.topWin.location.origin;

    const whoRes = await this.fetchWithRetry(`${this.clientUrl}/api/data/v9.2/WhoAmI`, {
      headers: { Accept: "application/json", "OData-Version": "4.0" }
    });
    if (!whoRes.ok) throw new Error(`WhoAmI HTTP ${whoRes.status}`);
    const who = await whoRes.json();
    this.userId = String(who.UserId || "").replace(/[{}]/g, "").toLowerCase();
    this.orgId = String(who.OrganizationId || "default").replace(/[{}]/g, "").toLowerCase();
  }

  private async loadEnvironmentVariables(): Promise<void> {
    try {
      const query =
        "$select=schemaname,defaultvalue&$expand=environmentvariabledefinition_environmentvariablevalue($select=value)&$filter=startswith(schemaname,'ccg_ScreenLock')";
      const res = await this.fetchWithRetry(
        `${this.clientUrl}/api/data/v9.2/environmentvariabledefinitions?${query}`,
        { headers: { Accept: "application/json", "OData-Version": "4.0" } }
      );
      if (!res.ok) return;
      const data = await res.json();
      for (const row of data.value || []) {
        const name = String(row.schemaname || "");
        const overrideVal = row.environmentvariabledefinition_environmentvariablevalue?.[0]?.value;
        const effective = overrideVal !== undefined && overrideVal !== null && overrideVal !== "" ? overrideVal : row.defaultvalue;
        if (effective === undefined || effective === null || effective === "") continue;

        if (name === "ccg_ScreenLockTargetPresence") {
          this.config.lockedPresenceText = String(effective).trim();
        } else if (name === "ccg_ScreenLockUnlockGraceSeconds") {
          const parsed = Number(effective);
          if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 120) {
            this.config.unlockGraceSeconds = parsed;
          }
        } else if (name === "ccg_ScreenLockAllowAsyncChat") {
          this.config.allowLockDuringAsyncChat = String(effective).toLowerCase() === "true" || effective === "1" || effective === "yes";
        }
      }
    } catch {
      // Fall back cleanly to built-in defaults
    }
  }

  private resolveClientSdks(): {
    ccaasPresence: {
      getPresence: () => Promise<any>;
      getPresenceOptions?: () => Promise<any[]>;
      setPresence: (presenceId: string) => Promise<void>;
    } | null;
    cif: {
      getPresence?: () => Promise<string>;
      setPresence?: (presenceText: string) => Promise<boolean>;
    } | null;
  } {
    const candidates: any[] = [this.topWin, window];
    try {
      if (window.parent && !candidates.includes(window.parent)) candidates.push(window.parent);
    } catch {
      // Ignore cross-origin parent
    }

    let ccaasPresence: any = null;
    let cif: any = null;

    for (const win of candidates) {
      try {
        const ms = win?.Microsoft;
        if (!ccaasPresence) {
          ccaasPresence =
            ms?.CCaaS?.StandaloneSDK?.presence ||
            ms?.CCaaS?.EmbedSDK?.presence ||
            null;
        }
        if (!cif && ms?.CIFramework) {
          cif = ms.CIFramework;
        }
      } catch {
        // Ignore cross-origin frame access
      }
    }
    return { ccaasPresence, cif };
  }

  private mapBaseStatusString(baseStr: string | number | undefined): number {
    if (typeof baseStr === "number") return baseStr;
    const norm = String(baseStr || "").toUpperCase();
    if (norm === "AVAILABLE") return BASE_STATUS.AVAILABLE;
    if (norm === "BUSY") return BASE_STATUS.BUSY;
    if (norm === "BUSY_DO_NOT_DISTURB" || norm === "DND") return BASE_STATUS.DND;
    if (norm === "AWAY") return BASE_STATUS.AWAY;
    if (norm === "OFFLINE") return BASE_STATUS.OFFLINE;
    return -1;
  }

  private async loadPresenceCatalog(): Promise<void> {
    const { ccaasPresence } = this.resolveClientSdks();
    if (ccaasPresence?.getPresenceOptions) {
      try {
        const opts = await ccaasPresence.getPresenceOptions();
        if (Array.isArray(opts) && opts.length > 0) {
          this.presCatalog = opts.map((o: any) => ({
            id: String(o.presenceId || "").toLowerCase(),
            text: String(o.presenceText || o.presenceName || ""),
            base: this.mapBaseStatusString(o.basePresenceStatus)
          }));
        }
      } catch {
        // Fall through to documented msdyn_presence OData query
      }
    }

    if (this.presCatalog.length === 0) {
      const res = await this.fetchWithRetry(
        `${this.clientUrl}/api/data/v9.2/msdyn_presences?$select=msdyn_presenceid,msdyn_name,msdyn_presencestatustext,msdyn_basepresencestatus&$filter=statecode eq 0`,
        { headers: { Accept: "application/json", "OData-Version": "4.0" } }
      );
      if (!res.ok) throw new Error(`msdyn_presences HTTP ${res.status}`);
      const data = await res.json();
      this.presCatalog = (data.value || []).map((r: any) => ({
        id: String(r.msdyn_presenceid).toLowerCase(),
        text: String(r.msdyn_presencestatustext || r.msdyn_name || ""),
        base: Number(r.msdyn_basepresencestatus)
      }));
    }

    this.targetAway =
      this.presCatalog.find((p) => p.text.toLowerCase() === this.config.lockedPresenceText.toLowerCase()) ||
      this.presCatalog.find((p) => p.text.toLowerCase() === "appear away") ||
      this.presCatalog.find((p) => p.base === BASE_STATUS.AWAY) ||
      null;

    this.emit({
      targetAwayText: this.targetAway?.text || "Appear away",
      graceSeconds: this.config.unlockGraceSeconds,
      allowAsyncChat: this.config.allowLockDuringAsyncChat
    });
  }

  public async refreshLivePresence(): Promise<{ cur: PresenceRecord; activeVoice: number; activeOther: number }> {
    const { ccaasPresence, cif } = this.resolveClientSdks();

    const workPromise = this.fetchWithRetry(
      `${this.clientUrl}/api/data/v9.2/msdyn_ocliveworkitems?$select=msdyn_ocliveworkitemid,msdyn_channel&$filter=_msdyn_activeagentid_value eq ${this.userId} and statecode eq 0`,
      { headers: { Accept: "application/json", "OData-Version": "4.0" } }
    );

    let cur: PresenceRecord | null = null;

    // 1. Official CCaaS StandaloneSDK / EmbedSDK (Public Preview)
    if (ccaasPresence?.getPresence) {
      try {
        const pInfo = await ccaasPresence.getPresence();
        if (pInfo) {
          const pid = String(pInfo.presenceId || "").toLowerCase();
          cur = this.presCatalog.find((p) => p.id === pid) || {
            id: pid,
            text: String(pInfo.presenceText || pInfo.presenceName || "Unknown"),
            base: this.mapBaseStatusString(pInfo.basePresenceStatus)
          };
        }
      } catch {
        // Fall back to CIF / documented Dataverse read
      }
    }

    // 2. Official CIF v2 getPresence (GA on Microsoft Learn)
    if (!cur && cif?.getPresence) {
      try {
        const text = await cif.getPresence();
        if (text && text !== "FAILED") {
          cur =
            this.presCatalog.find((p) => p.text.toLowerCase() === String(text).trim().toLowerCase()) || null;
        }
      } catch {
        // Fall back to documented Dataverse read
      }
    }

    // 3. Documented msdyn_agentstatus / CCaaS_GetPresence read fallback
    if (!cur) {
      const statusRes = await this.fetchWithRetry(
        `${this.clientUrl}/api/data/v9.2/msdyn_agentstatuses?$select=msdyn_agentstatusid&$expand=msdyn_currentpresenceid($select=msdyn_presenceid,msdyn_name,msdyn_presencestatustext,msdyn_basepresencestatus)&$filter=_msdyn_agentid_value eq ${this.userId}`,
        { headers: { Accept: "application/json", "OData-Version": "4.0" } }
      );
      if (statusRes.ok) {
        const row = (await statusRes.json()).value?.[0]?.msdyn_currentpresenceid;
        if (row?.msdyn_presenceid) {
          const pid = String(row.msdyn_presenceid).toLowerCase();
          cur = this.presCatalog.find((p) => p.id === pid) || {
            id: pid,
            text: String(row.msdyn_presencestatustext || row.msdyn_name || "Unknown"),
            base: Number(row.msdyn_basepresencestatus)
          };
        }
      }
    }

    const resolvedCur: PresenceRecord = cur || { id: "", text: "Unknown", base: -1 };
    const wRes = await workPromise;
    const items: any[] = wRes.ok ? (await wRes.json()).value || [] : [];
    const activeVoice = items.filter((i) => i.msdyn_channel === VOICE_CHANNEL_CODE).length;
    const activeOther = items.length - activeVoice;

    this.emit({ currentPresenceText: resolvedCur.text });
    return { cur: resolvedCur, activeVoice, activeOther };
  }

  private async setPresence(pres: PresenceRecord): Promise<void> {
    const { ccaasPresence, cif } = this.resolveClientSdks();

    // 1. Official CCaaS StandaloneSDK / EmbedSDK presence.setPresence(presenceId)
    if (ccaasPresence?.setPresence && pres.id) {
      await ccaasPresence.setPresence(pres.id);
      this.emit({ currentPresenceText: pres.text });
      return;
    }

    // 2. Official Channel Integration Framework v2 Microsoft.CIFramework.setPresence(presenceText)
    if (cif?.setPresence && pres.text) {
      const ok = await cif.setPresence(pres.text);
      if (!ok) throw new Error(`Microsoft.CIFramework.setPresence("${pres.text}") returned false`);
      this.emit({ currentPresenceText: pres.text });
      return;
    }

    throw new Error(
      "Public presence SDK unavailable (expected Microsoft.CCaaS.StandaloneSDK.presence or Microsoft.CIFramework)."
    );
  }

  private removeUnlockToast(): void {
    this.topWin.document.getElementById("ccg-unlock-grace-toast")?.remove();
  }

  private renderUnlockToast(targetText: string): void {
    this.removeUnlockToast();
    const doc = this.topWin.document;
    const toast = doc.createElement("div");
    toast.id = "ccg-unlock-grace-toast";
    toast.setAttribute("role", "status");
    toast.style.cssText = [
      "position:fixed",
      "top:58px",
      "right:18px",
      "z-index:999998",
      "width:340px",
      "background:#ffffff",
      "color:#242424",
      "border:1px solid #d1d5db",
      "border-left:4px solid #0f766e",
      "border-radius:10px",
      "padding:12px 14px",
      "box-shadow:0 10px 28px rgba(0,0,0,0.16)",
      "font:13px 'Segoe UI',sans-serif"
    ].join(";");

    const title = doc.createElement("div");
    title.style.cssText = "font-weight:600;margin-bottom:4px";
    title.textContent = "Workstation Unlocked — Restoring Presence";

    const sub = doc.createElement("div");
    sub.id = "ccg-toast-countdown";
    sub.style.cssText = "font-size:12px;color:#5c5c5c;margin-bottom:10px";
    sub.textContent = `Returning to "${targetText}"...`;

    const actions = doc.createElement("div");
    actions.style.cssText = "display:flex;gap:8px";

    const resumeBtn = doc.createElement("button");
    resumeBtn.type = "button";
    resumeBtn.textContent = "Resume Now";
    resumeBtn.style.cssText =
      "padding:5px 11px;border-radius:6px;border:none;background:#0f766e;color:#fff;font-size:12px;font-weight:600;cursor:pointer";
    resumeBtn.onclick = () => {
      void this.executeRestore("Agent clicked Resume Now");
    };

    const stayBtn = doc.createElement("button");
    stayBtn.type = "button";
    stayBtn.textContent = "Stay Away";
    stayBtn.style.cssText =
      "padding:5px 11px;border-radius:6px;border:1px solid #d1d5db;background:#f9fafb;color:#242424;font-size:12px;font-weight:600;cursor:pointer";
    stayBtn.onclick = () => {
      this.cancelGrace("Agent chose Stay Away");
      this.writeSnapshot(null);
      this.emit({ status: "armed" });
    };

    actions.appendChild(resumeBtn);
    actions.appendChild(stayBtn);
    toast.appendChild(title);
    toast.appendChild(sub);
    toast.appendChild(actions);
    doc.body.appendChild(toast);
  }

  private cancelGrace(reason?: string): void {
    if (this.graceInterval !== null) {
      this.topWin.clearInterval(this.graceInterval);
      this.graceInterval = null;
    }
    this.removeUnlockToast();
    this.emit({ graceRemainingSec: 0 });
    if (reason) this.log("GRACE", reason);
  }

  private async executeRestore(reason: string): Promise<void> {
    this.cancelGrace();
    const snap = this.readSnapshot();
    if (!snap) {
      this.emit({ status: "armed" });
      return;
    }

    try {
      const live = await this.refreshLivePresence();
      if (live.cur.id !== snap.appliedTargetId) {
        this.writeSnapshot(null);
        this.emit({ status: "armed" });
        this.log("GUARD", `External change to "${live.cur.text}" detected — skipped restore.`);
        return;
      }

      await this.setPresence({ id: snap.id, text: snap.text, base: snap.base });
      this.writeSnapshot(null);
      this.emit({ status: "armed" });
      this.log("RESTORE", `Restored "${snap.text}" (${reason}).`);
    } catch (err: any) {
      this.emit({ status: "armed" });
      this.log("ERR", `Restore failed: ${err?.message || String(err)}`);
    }
  }

  private async handleScreenLocked(): Promise<void> {
    this.emit({ screenState: "locked" });
    if (!this.state.isLeaderTab) return;

    if (this.graceInterval !== null) {
      this.cancelGrace("Re-locked during grace buffer — staying Away.");
      this.emit({ status: "armed" });
      return;
    }

    if (!this.targetAway) return;

    try {
      const live = await this.refreshLivePresence();
      if (live.activeVoice > 0) {
        this.log("GUARD", `Skipped Away — ${live.activeVoice} active voice call(s).`);
        return;
      }

      if (live.activeOther > 0 && !this.config.allowLockDuringAsyncChat) {
        this.log("GUARD", `Skipped Away — ${live.activeOther} active session(s).`);
        return;
      }

      const eligibleBases: number[] = this.config.allowLockDuringAsyncChat
        ? [BASE_STATUS.AVAILABLE, BASE_STATUS.BUSY]
        : [BASE_STATUS.AVAILABLE];

      if (!eligibleBases.includes(live.cur.base)) {
        this.writeSnapshot(null);
        this.log("GUARD", `Kept manual/non-available status "${live.cur.text}".`);
        return;
      }

      const snap: LockSnapshot = {
        id: live.cur.id,
        text: live.cur.text,
        base: live.cur.base,
        appliedTargetId: this.targetAway.id,
        appliedTargetText: this.targetAway.text,
        lockedAt: Date.now(),
        expiresAt: Date.now() + this.config.snapshotTtlMs
      };
      this.writeSnapshot(snap);
      await this.setPresence(this.targetAway);
      this.log("LOCK", `Set "${this.targetAway.text}" (saved "${snap.text}").`);
    } catch (err: any) {
      this.log("ERR", `Lock transition failed: ${err?.message || String(err)}`);
    }
  }

  private async handleScreenUnlocked(): Promise<void> {
    this.emit({ screenState: "unlocked" });
    if (!this.state.isLeaderTab) return;

    const snap = this.readSnapshot();
    if (!snap) return;

    try {
      const live = await this.refreshLivePresence();
      if (live.cur.id !== snap.appliedTargetId) {
        this.writeSnapshot(null);
        this.log("GUARD", `Status changed while locked ("${live.cur.text}") — cleared snapshot.`);
        return;
      }

      if (this.config.unlockGraceSeconds <= 0) {
        await this.executeRestore("0s grace");
        return;
      }

      this.graceEndsAt = Date.now() + this.config.unlockGraceSeconds * 1000;
      this.emit({ status: "grace_countdown", graceRemainingSec: this.config.unlockGraceSeconds });
      this.renderUnlockToast(snap.text);
      this.log("UNLOCK", `Unlocked — restoring "${snap.text}" in ${this.config.unlockGraceSeconds}s.`);

      this.graceInterval = this.topWin.setInterval(() => {
        const remMs = Math.max(0, this.graceEndsAt - Date.now());
        const remSec = Number((remMs / 1000).toFixed(1));
        this.emit({ graceRemainingSec: remSec });
        const subEl = this.topWin.document.getElementById("ccg-toast-countdown");
        if (subEl) {
          subEl.textContent = `Returning to "${snap.text}" in ${remSec.toFixed(1)}s...`;
        }
        if (remMs <= 0) {
          void this.executeRestore(`${this.config.unlockGraceSeconds}s grace elapsed`);
        }
      }, 150);
    } catch (err: any) {
      this.log("ERR", `Unlock check failed: ${err?.message || String(err)}`);
    }
  }

  public async armDetector(fromUserGesture: boolean): Promise<void> {
    const IdleCtor = (this.topWin as unknown as { IdleDetector?: IdleDetectorConstructor }).IdleDetector;
    if (!IdleCtor || !this.topWin.isSecureContext) {
      this.emit({ status: "error" });
      this.log("ERR", "Chromium IdleDetector requires Microsoft Edge / Chrome over HTTPS.");
      return;
    }

    try {
      if (fromUserGesture) {
        const perm = await IdleCtor.requestPermission();
        if (perm !== "granted") {
          this.emit({ status: "error" });
          this.log("PERM", `Idle detection permission "${perm}".`);
          return;
        }
      } else if (this.topWin.navigator.permissions?.query) {
        const permStatus = await this.topWin.navigator.permissions.query({
          name: "idle-detection" as PermissionName
        });
        if (permStatus.state !== "granted") {
          this.emit({ status: "needs_gesture" });
          this.log("PERM", "Waiting for one-time click or Edge policy IdleDetectionAllowedForUrls.");
          this.topWin.document.addEventListener("pointerdown", () => void this.armDetector(true), {
            once: true
          });
          return;
        }
      }

      this.abortCtrl?.abort();
      this.abortCtrl = new this.topWin.AbortController();
      const detector = new IdleCtor();
      let lastScreen: "locked" | "unlocked" | null = null;

      detector.addEventListener("change", () => {
        const nextScreen = detector.screenState || "unlocked";
        if (lastScreen === null || nextScreen === lastScreen) {
          lastScreen = nextScreen;
          return;
        }
        lastScreen = nextScreen;
        if (nextScreen === "locked") void this.handleScreenLocked();
        else void this.handleScreenUnlocked();
      });

      await detector.start({
        threshold: this.config.idleThresholdMs,
        signal: this.abortCtrl.signal
      });
      lastScreen = detector.screenState || "unlocked";
      this.emit({ status: "armed", screenState: lastScreen });
      this.log("ARMED", `Watching OS lock/unlock (target: "${this.targetAway?.text || "Appear away"}").`);
    } catch (err: any) {
      this.emit({ status: "needs_gesture" });
      this.log("PERM", `Click Enable once to grant IdleDetector (${err?.message || "gesture required"}).`);
    }
  }

  public async start(): Promise<void> {
    try {
      await this.resolveContext();
      this.setupLeaderElection();
      await this.loadEnvironmentVariables();
      await this.loadPresenceCatalog();
      await this.refreshLivePresence().catch(() => undefined);
      await this.armDetector(false);
    } catch (err: any) {
      this.emit({ status: "error" });
      this.log("ERR", `Initialization error: ${err?.message || String(err)}`);
    }
  }
}

export function getOrCreateSingleton(): ScreenLockSingleton {
  const topWin = (window.top || window) as Window & typeof globalThis & {
    __ccgScreenLockSingleton?: ScreenLockSingleton;
  };
  if (!topWin.__ccgScreenLockSingleton) {
    topWin.__ccgScreenLockSingleton = new ScreenLockSingleton(topWin);
    void topWin.__ccgScreenLockSingleton.start();
  }
  return topWin.__ccgScreenLockSingleton;
}
