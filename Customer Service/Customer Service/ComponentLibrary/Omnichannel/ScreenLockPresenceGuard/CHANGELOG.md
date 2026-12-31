# Changelog

All notable changes to this project are documented in this file.

## [1.0.0] - 2026-12-05

### Added
- **PCF Productivity Pane Control (`ccg_ContactCenter.ScreenLockPresenceGuard`):** Native standard PCF component designed for Global Productivity Pane hosting across all Copilot Service workspace sessions.
- **Standalone HTML Web Resource (`ccg_screenlock_guard.html`):** Zero-PCF alternative for Dashboard or Sitemap hosting.
- **No-Code Dataverse Environment Variables:** `ccg_ScreenLockTargetPresence`, `ccg_ScreenLockUnlockGraceSeconds`, and `ccg_ScreenLockAllowAsyncChat`.
- **6 Contact Center Guardrails:**
  1. Active voice call protection (`msdyn_channel = 192370000`).
  2. Manual non-available status preservation (breaks, lunch, DND).
  3. Crash-resilient `localStorage` snapshot with 4-hour shift-boundary TTL.
  4. `BroadcastChannel` multi-tab leader election (prevents duplicate API calls).
  5. Mid-lock external/supervisor override check before restoring.
  6. Configurable headset-readiness unlock grace buffer with top-right *Resume Now* / *Stay Away* toast.
- **Enterprise Browser Policy Pack:** Ready-to-deploy Intune Settings Catalog JSON, `.reg`, and PowerShell scripts for `IdleDetectionAllowedForUrls` and `SleepingTabsBlockedForUrls`.
- **Interactive GitHub Pages Testbench (`docs/index.html`):** Live `Win+L` hardware test + scenario simulator.
