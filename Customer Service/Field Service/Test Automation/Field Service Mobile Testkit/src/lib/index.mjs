

export {
  AndroidDeviceAdapter,
  DEFAULT_PKG,
  DEFAULT_FSM_ACTIVITY,
} from './device/android-device-adapter.mjs';
export { AppLifecycleController } from './app/app-lifecycle-controller.mjs';
export { CAPABILITY_STATUS, DeviceAdapter } from './device/device-adapter.mjs';
export {
  BUILT_IN_ADAPTER_FACTORIES,
  DEVICE_PLATFORM_ENV,
  createDeviceAdapter,
} from './device/device-adapter-factory.mjs';
export {
  CLIENT_FORM_FACTORS,
  normalizeClientFormFactor,
  readClientPresentation,
  readPresentationContext,
} from './core/presentation-context.mjs';
export {
  snapshotNetstats,
  parseNetstats,
  diffNetstats,
  startBracket,
  formatNetstatsDiff,
} from './device/data-transfer.mjs';
export {
  AndroidNetworkAdapter,
  WebViewNetworkAdapter,
} from './adapters/network/index.mjs';
export {
  AndroidPushNotificationAdapter,
  notificationEvidence,
  notificationMatches,
  parseNotificationRecords,
  parsePushPayloadLog,
} from './adapters/notifications/index.mjs';
export {
  AndroidDialogAdapter,
  classifyAndroidDialog,
  parseUiAutomatorNodes,
  routeForWebViewDialog,
  WebViewDialogAdapter,
} from './adapters/dialogs/index.mjs';
export { NetworkController } from './telemetry/network-controller.mjs';
export {
  bookingIdentityTokens,
  NotificationController,
} from './notifications/index.mjs';
export {
  triggerSyncViaDeepLink,
  triggerInitialSync,
  relaunchViaDeepLink,
  isSyncNotificationPresent,
  readSyncOverlay,
  waitForSyncIdle,
} from './handlers/sync/sync-trigger.mjs';
export {
  BUILT_IN_SYNC_HANDLERS,
  OfflineStatusHandler,
  SyncStatusHandler,
  classifyConnectivityStatus,
  createSyncHandlerRegistry,
  isConnectivityConnected,
  isConnectivityError,
  isConnectivityRefreshing,
  readClientOnlineMode,
  readSyncStatus,
  readWebSyncOverlay,
  renderSyncStatusMarkdown,
  setClientOnlineMode,
  waitForSyncReady,
} from './handlers/sync/index.mjs';
export {
  WebView,
  buildCaps,
  summariseRtts,
  detectAriaTransitions,
} from './device/web-view.mjs';
export {
  setConnectivity,
  goOffline,
  goOnline,
  runMicroDropPattern,
  applyClumsyProfile,
} from './device/network.mjs';
export {
  CdpClient,
  attachFsmCdp,
  applyCdpProfile,
  evalInFsm,
  findFsmWebViewSocketSuffix,
} from './device/cdp.mjs';
export { CdpEvalChannel } from './core/cdp-eval-channel.mjs';
export {
  CDP_LATENCY_PROFILES,
  CDP_BANDWIDTH_PROFILES,
  getProfile,
} from './device/profiles.mjs';
export {
  normalizeOrgUrl as normalizeDataverseOrgUrl,
  getDataverseAccessToken,
  getDataverseAccessTokenViaMsal,
  getDataverseAccessTokenViaAz,
  dataverseRequest,
  deleteDataverseRecordWithRetry,
  listOfflineProfiles,
  findOfflineProfileByName,
  findUserByDomainName,
  getUserOfflineProfile,
  setUserOfflineProfile,
  setUserOfflineProfileByName,
} from './discovery/offline-profile.mjs';
export {
  parseSelectedColumns,
  getOfflineProfileInventory,
  analyzeOfflineProfileInventory,
  buildOfflineProfileAdvisorReport,
} from './discovery/offline-profile-advisor.mjs';
export {
  resolveModelDrivenApp,
  getModelDrivenAppInventory,
  buildModelDrivenAppInventorySummary,
} from './discovery/model-driven-app-inventory.mjs';
export { buildAppDependencyGraph } from './discovery/app-dependency-graph.mjs';
export { analyzeOfflineFetchXml } from './discovery/offline-fetchxml-analyzer.mjs';
export {
  buildDependencyGraphSummary,
  buildOfflineUsageRecommendations,
} from './discovery/offline-usage-recommendations.mjs';
export {
  applyVolumeMeasurements,
  measureOfflineFilterVolumes,
} from './discovery/offline-volume-analysis.mjs';
export {
  OFFLINE_PROFILE_EXECUTION_MODES,
  buildOfflineProfileExecutionPlan,
  normalizeOfflineProfileExecutionMode,
} from './discovery/offline-profile-execution-modes.mjs';
export {
  addFetchRootAttribute,
  cloneOnlyMutation,
  inspectionLateMaterializeMutation,
  prepareOfflineProfileCandidate,
  verifyCandidateItems,
} from './discovery/offline-profile-candidate.mjs';
export {
  OFFLINE_PROFILE_BENCHMARK_SYNC_TYPES,
  createOfflineProfileSyncBenchmarkDriver,
  runOfflineProfileSyncBenchmark,
} from './benchmarking/offline-profile-sync-benchmark.mjs';
export { runFetchXmlBenchmarkWorkflow } from './benchmarking/offline-profile-benchmark-runner.mjs';
export { createDryRunBenchmarkFixtures } from './benchmarking/offline-profile-dry-run.mjs';
export {
  createDedicatedIdentityProfileSwitcher,
  createOfflineProfileDeviceHooks,
  createUserAssignmentProfileSwitcher,
} from './benchmarking/offline-profile-device-hooks.mjs';
export {
  arrangeBookingDispatch,
  deleteArrangedBooking,
} from './journeys/booking-dispatch-arrangement.mjs';
export {
  DEFAULT_INSPECTION_TEMPLATE_NAME,
  STRUCTURED_INSPECTION_TEMPLATE_NAME,
  BEHAVIOR_INSPECTION_TEMPLATE_NAME,
  LOCALIZED_INSPECTION_TEMPLATE_NAME,
  INSPECTION_STATE,
  INSPECTION_VERSION_STATE,
  buildBasicMobileInspectionDefinition,
  buildStructuredInspectionDefinition,
  buildInspectionBehaviorDefinition,
  buildLocalizedInspectionDefinition,
  decodeInspectionDefinition,
  encodeInspectionDefinition,
  ensureBasicMobileInspectionTemplate,
  ensureInspectionTemplate,
  ensureStructuredInspectionTemplate,
  ensureInspectionBehaviorTemplate,
  ensureLocalizedInspectionTemplate,
} from './journeys/inspection-template-fixture.mjs';
export {
  readDataverseLanguageContext,
  setDataverseUserLanguage,
} from './discovery/user-language.mjs';
export {
  arrangeInspectionDispatch,
  deleteArrangedInspectionDispatch,
} from './journeys/inspection-dispatch-arrangement.mjs';
export { CaptureSession } from './evidence/capture.mjs';
export { createWebViewConsoleRecorder } from './evidence/webview-console-capture.mjs';
export {
  buildFsmEvidenceModel,
  renderFsmInsightsHtml,
  writeFsmEvidenceArtifacts,
} from './evidence/fsm-evidence-model.mjs';
export {
  readBattery,
  readCurrentNow,
  summariseSeries,
  resetBatterystats,
  softUnplug,
  restoreBattery,
  dumpBatterystatsForApp,
  extractAppMah,
  startBatterySampler,
  assertMeasurable,
} from './device/battery.mjs';
export {
  APP_INSIGHTS_CLASSIC_TABLES,
  buildCorrelationKql,
  buildCustomDimensionInventoryKql,
  captureFsmTelemetryEnvelope,
  captureNetworkTelemetryHeaders,
  extractTelemetryHeadersFromNetworkEvents,
  buildMarkerTelemetryTableKql,
  extractPerformanceMarkers,
  correlateMarkersToTelemetry,
  renderMarkerCorrelationMarkdown,
  runAppInsightsQuery,
  firstTableRows,
  summarizeCorrelationRows,
  renderTelemetryMarkdown,
} from './telemetry/app-insights.mjs';
export {
  snapshotDeviceContext,
  diffDeviceContext,
  formatDeviceContextDiff,
  parsePs,
  parseMeminfo,
  parseCpuTime,
} from './device/device-context.mjs';
export {
  cleanupDirtyFormBeforeNavigation,
  dismissMobileNavigationOverlays,
  expectAndDiscardUnsavedChanges,
  navigateWithDirtyFormDiscard,
  readMobileFormDirtyState,
} from './core/playwright-mobile-overlays.mjs';
export {
  createExpectedDialogScope,
  createGuardedStep,
  DeviceTransportError,
  UnexpectedFsmDialogError,
} from './core/guarded-step.mjs';
export {
  SERVICE_TASK_VIEW_CONTROL,
  readServiceTaskViewControlState,
  toggleServiceTaskCompletionByCircle,
} from './handlers/field-service/service-task-view-control.mjs';
export {
  SERVICE_VIEW_CONTROL,
  changeServiceDurationFromExpandedDetails,
  readServiceViewControlState,
  toggleServiceUsageByCircle,
} from './handlers/field-service/service-view-control.mjs';
export {
  PRODUCT_VIEW_CONTROL,
  changeProductQuantityByButtons,
  readProductViewControlState,
  toggleProductUsageByCircle,
} from './handlers/field-service/product-view-control.mjs';
export {
  ADDRESS_INPUT_CONTROL,
  exerciseAddressInputPencilDialog,
  probeAddressInputControl,
  readAddressInputControlState,
  selectAddressInputSuggestion,
  tapAddressInputControl,
} from './handlers/field-service/address-input-control.mjs';
export {
  probeMapControl,
  probeNotToExceedControl,
  persistFormValues,
  readFirstPartyFieldControl,
  readFormValues,
  setFormValues,
} from './handlers/field-service/first-party-field-controls.mjs';
export {
  navigateInspectionPage,
  readInspectionQuestionState,
  readInspectionSurveyState,
  readInspectionValidationState,
  waitForInspectionSurveyState,
} from './handlers/field-service/inspection-survey-control.mjs';
export {
  BOOKING_STATUS,
  BookingLifecycleHandler,
  resolveBookingStatus,
} from './handlers/field-service/booking-lifecycle.mjs';
export { BookingJourneyHandler } from './handlers/field-service/booking-journey.mjs';
export {
  WorkOrderExecutionHandler,
  pickAndroidDocument,
} from './handlers/field-service/work-order-execution.mjs';
export {
  adapterMatches,
  findControlAdapter,
  loadCustomerControlAdapters,
  normalizeAdapters,
} from './adapters/registry.mjs';
export {
  createFieldControlRoot,
  defineFieldControlAdapter,
  TextControlHandler as TextFieldHandler,
} from './adapters/field-control-sdk.mjs';
export {
  createDatasetControlRoot,
  DatasetControlHandler,
  defineDatasetControlAdapter,
} from './adapters/dataset-control-sdk.mjs';
export { DatasetControlRouter } from './routers/dataset-control-router.mjs';
export {
  discoverPcfFromCatalog,
  parsePcfIdentity,
  scaffoldFieldPcf,
} from './adapters/scaffold.mjs';
export {
  classifyControlRoute,
  parseCustomControlType,
  readControlRouting,
  readDomControlIdentities,
  routeForControlType,
  routeForDomIdentity,
} from './routers/control-routing.mjs';
export {
  cleanupOpenOverlays,
  focusRepresentativeControls,
  readControlCapabilities,
  renderControlCapabilitiesMarkdown,
} from './discovery/control-capability.mjs';
export {
  BOOKING_SERVICE_TAB_GRIDS,
  applyGridSort,
  assertPowerAppsGridRoute,
  clearGridQuickFind,
  clearGridSelection,
  clickOpenMenuItem,
  deriveGridSearchQuery,
  discardCreateForm,
  enterGridQuickFindSearch,
  gridCommandMatches,
  fillRequiredCreateFields,
  openFirstGridRow,
  openGridMoreMenu,
  readCreateFormCapability,
  readGridCommandUiState,
  readGridInventory,
  readGridSelectionState,
  readGridSortCapability,
  readNavigationState,
  readOpenMenuItems,
  readRoutedGrid,
  renderGridInventoryMarkdown,
  saveCreateForm,
  selectFirstGridRow,
  setCreateLookupBySearch,
  setCreateTextField,
  waitForGridQuickFind,
} from './handlers/list/powerapps-grid-control.mjs';
export {
  FieldControlHandler,
  controlValueChanged,
} from './handlers/form/field-control-handler.mjs';
export { TextControlHandler } from './handlers/form/text-control.mjs';
export { MemoControlHandler } from './handlers/form/memo-control.mjs';
export { NumberControlHandler } from './handlers/form/number-control.mjs';
export { MoneyControlHandler } from './handlers/form/money-control.mjs';
export { BooleanControlHandler } from './handlers/form/boolean-control.mjs';
export { DateTimeControlHandler } from './handlers/form/datetime-control.mjs';
export { DurationControlHandler, formatDurationMinutes } from './handlers/form/duration-control.mjs';
export { ChoiceControlHandler } from './handlers/form/choice-control.mjs';
export { MultiSelectControlHandler } from './handlers/form/multiselect-control.mjs';
export { StandardLookupControlHandler } from './handlers/form/standard-lookup-control.mjs';
export { LookupControlHandler } from './handlers/form/lookup-control.mjs';
export { DrawerLookupControlHandler } from './handlers/form/drawer-lookup-control.mjs';
export { HandlerRegistry, registrationMatches } from './handlers/handler-registry.mjs';
export {
  BUILT_IN_FORM_HANDLERS,
  createFormHandlerRegistry,
} from './handlers/form/registry.mjs';
export {
  FormControlRouter,
  routeForAttributeType,
} from './routers/form-control-router.mjs';
export {
  runConcreteSpecialistControlCloseout,
} from './testing/specialist-control-closeout.mjs';
export {
  buildBookingByNamePrefixQuery,
  buildBookingNotesQuery,
  buildDataverseEntityPath,
  deleteDataverseRecord,
  escapeOData,
  findBookingByNamePrefix,
  findBookingNotes,
  getToken,
  normalizeOrgUrl,
  normalizeRecordId,
  parseTokenOutput,
  readBooking,
  readBookingStatus,
  readWorkOrderProduct,
  waitForBookingStatus,
  waitForMiles,
  waitForRelatedRecords,
} from './dataverse/oracle.mjs';
export {
  CONDITIONS,
  applyCondition,
  buildNetworkEmulationParams,
  normalizeNetworkCondition,
  radiosOn,
  restore,
  setRadios,
} from './telemetry/network-controller.mjs';
export {
  answerInspection,
  collectInspectionAnswerValues,
  inspectionComparable,
  matchesInspectionAnswers,
  normalizeId as normalizeInspectionId,
  openInspectionTask,
  parseInspectionResponseRecord,
  readInspectionAnswers,
  readInspectionResponseServer,
  readInspectionTaskServer,
  waitForInspectionResponse,
  waitForInspectionTaskContext,
} from './journeys/inspection-workflow.mjs';
export {
  captureDeviceScreenshot,
  monitor,
  shot,
  summarizeDeviceContextSnapshot,
} from './evidence/reporting.mjs';
export {
  readCommandInventory,
  targetCoverage,
} from './discovery/command-surface.mjs';
export {
  confirmOfflineBooking,
  findOpenableBookingIds,
  OOB_CORE_FIELD_KEYS,
  OOB_FIELD_COVERAGE_KEYS,
  candidateScore,
  coverageKind,
  escapeRegex,
  exerciseOobFieldControlsOnOpenForm,
  matchesCoverageKey,
  oobCoreCovered,
  openOobBookingForm,
  openOobEntityList,
  openOobRelatedWorkOrder,
  renderOobControlCoverageMarkdown,
  renderOobFieldCoverageMarkdown,
  safeOobArtifactName,
  summarizeOobControlTargets,
  summarizeOobFieldCoverage,
  textValueForField,
  waitForOobEntityForm,
  waitForOobFormContext,
} from './handlers/form/oob-field-coverage.mjs';
export {
  BOOKING_DISABLED_CLICKTHROUGH_CANDIDATES,
  RecordNavigator,
  WORK_ORDER_LOOKUP_CANDIDATES,
  createRecordNavigator,
  discoverRecordNavigationTarget,
  findRenderedLookupTarget,
  findRenderedLookupTargets,
  firstLookup,
  normalizeRecordNavigationResult,
  normalizeRecordNavigationTarget,
  openRecordById,
  probeLookupByDetectedControlType,
  queryOpenableRecordId,
  readRecordLookup,
  runRecordNavigation,
  waitForFormContext,
  waitForRecordContext,
} from './core/record-navigation.mjs';
export { attachJson } from './evidence/reporting.mjs';
export { ListViewRouter } from './routers/list-view-router.mjs';
export { CommandBarRouter } from './routers/command-bar-router.mjs';
export { AppChromeRouter } from './routers/app-chrome-router.mjs';
export { SyncRouter } from './routers/sync-router.mjs';
export {
  boundedDialogEvidence,
  DialogRouter,
  routeForAndroidDialog,
} from './routers/dialog-router.mjs';
export { FormComponentRouter } from './routers/form-component-router.mjs';
export { RelatedRouter } from './routers/related-router.mjs';
export { SitemapDispatcher } from './handlers/chrome/sitemap-dispatcher.mjs';
export {
  AgendaControlHandler,
  BookingCalendarControlHandler,
  BUILT_IN_LIST_HANDLERS,
  PowerAppsGridHandler,
  ReadOnlyGridHandler,
  createListHandlerRegistry,
  normalizeRenderer,
  readListSurface,
  switchListRenderer,
} from './handlers/list/index.mjs';
export {
  BUILT_IN_COMMAND_HANDLERS,
  CommandSurfaceHandler,
  FORM_COMMAND_TARGETS,
  FormCommandBarHandler,
  LIST_COMMAND_TARGETS,
  ListCommandBarHandler,
  SelectedCommandBarHandler,
  commandMatches,
  createCommandHandlerRegistry,
  readCommandSurface,
  renderCommandInventoryMarkdown,
} from './handlers/commands/index.mjs';
export {
  AppHeaderHandler,
  BUILT_IN_CHROME_HANDLERS,
  CHROME_SURFACES,
  GlobalSearchHandler,
  NavigationDrawerHandler,
  QuickCreateHandler,
  SitemapHandler,
  createChromeHandlerRegistry,
  readAppChrome,
  tapVisibleChrome,
} from './handlers/chrome/index.mjs';
export { FsmControls } from './core/fsm-controls.mjs';
export { FsmNativeControls } from './core/fsm-native-controls.mjs';
export { FsmField } from './core/fsm-field.mjs';
export { FsmForm } from './core/fsm-form.mjs';
export { FsmDialog } from './core/fsm-dialogs.mjs';
export { FsmBookingPage } from './core/fsm-booking-page.mjs';
export {
  connectFsm,
  forwardFsmWebView,
  probeConnectable,
} from './core/fsm-connect.mjs';
export { FsmTestkit } from './core/fsm-testkit.mjs';
export {
  classifyLifecyclePrompt,
  clickLifecyclePrompt,
  readLifecyclePrompt,
  settleFsmLifecyclePrompts,
} from './core/fsm-lifecycle-prompts.mjs';
export {
  DEFAULT_FSM_UI_POLICY,
  FsmUiPolicyMonitor,
  normalizeFsmUiPolicy,
} from './core/fsm-ui-policy.mjs';
export {
  DynamicAppModel,
  DynamicRecord,
  DynamicTable,
  createLogicalNameProxy,
} from './core/dynamic-app-model.mjs';
export {
  AppMetadataCatalog,
  normalizeLogicalName,
  normalizeManifest,
} from './discovery/app-metadata-catalog.mjs';
export { PlaywrightEvalChannel } from './core/playwright-eval-channel.mjs';
export {
  actionFailure,
  actionSuccess,
  assertResultOk,
  routerFailure,
  routerSuccess,
} from './core/result.mjs';
export {
  buildGapReport,
  enrichCatalog,
  readMobileControlCatalog,
  renderMobileControlCatalogMarkdown,
  summarizeControlTracker,
} from './discovery/mobile-control-catalog.mjs';
export {
  BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS,
  completeServiceTaskByCircle,
  createCurrentSpecialistFormRecord,
  ensureSpecialistFixture,
  exerciseProductViewRowControls,
  exerciseServiceViewExpandedDetails,
  findBookingWithSpecialistFixture,
  openBookingById,
  openFirstSpecialistControlRow,
  openSpecialistControlRowByText,
  openSpecialistNewCommand,
  readSpecialistControl,
  refreshSpecialistControl,
  renderSpecialistControlMarkdown,
  saveCurrentSpecialistFormRecord,
  scrollSpecialistControlIntoView,
  waitForSpecialistControlRowText,
} from './handlers/field-service/field-service-specialist-controls.mjs';
export {
  captureMobileScriptErrorDialog,
  readMobileScriptErrorDialog,
} from './handlers/dialogs/mobile-script-error.mjs';
export { persistSystemError } from './evidence/system-error-store.mjs';
export {
  deleteRuns,
  finalizeRunManifest,
  listRuns,
  resolveRunDir,
  runPath,
  searchRuns,
  selectRunsForDeletion,
} from './evidence/run-folder.mjs';
export { readPlaywrightReproduction } from './evidence/reproduction-steps.mjs';
export {
  availableActions,
  BUILT_IN_DIALOG_HANDLERS,
  createDialogHandlerRegistry,
  DialogSurfaceHandler,
  NativeDialogHandler,
  ProgressDialogHandler,
  ScriptErrorDialogHandler,
} from './handlers/dialogs/index.mjs';
export {
  BUILT_IN_FORM_COMPONENT_HANDLERS,
  createFormComponentHandlerRegistry,
  FormComponentChildHandler,
  FormComponentHandler,
  FormComponentListHandler,
  FORM_COMPONENT_ROUTES,
  readFormComponentSurfaces,
  selectFormComponentSurface,
  surfaceSummary,
} from './handlers/form-components/index.mjs';
export {
  openRelatedChoice,
  openRelatedMenu,
  readRelatedSurface,
  selectRelatedChoice,
} from './handlers/related/index.mjs';
export { resolveFixturePath, readFixtureConfig } from './core/fixture-config.mjs';
export { sleep, formatBytes, formatDuration } from './core/util.mjs';
