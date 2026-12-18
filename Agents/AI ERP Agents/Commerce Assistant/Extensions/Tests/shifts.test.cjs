const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const sampleRoot = path.resolve(__dirname, "..");
const panelRoot = path.join(sampleRoot, "Pos", "Create", "SideChatPanel");
const ts = require(require.resolve("typescript", { paths: [panelRoot] }));
const agentRoot = path.join(sampleRoot, "Pos", "Extend", "Agent");

function loadAgentModule(fileName, dependencies, root = agentRoot) {
    const source = fs.readFileSync(path.join(root, fileName), "utf8");
    const compiled = ts.transpileModule(source, {
        fileName,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, jsx: ts.JsxEmit.React }
    });
    const loaded = { exports: {} };
    const requireDependency = (name) => {
        if (name === "./shiftFilters") {
            return shiftFilters;
        }
        assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency: ${name}`);
        return dependencies[name];
    };
    new Function("require", "module", "exports", compiled.outputText)(
        requireDependency, loaded, loaded.exports);
    return loaded.exports;
}

const shiftFilters = loadAgentModule("shiftFilters.ts", {}, panelRoot);
const shiftsViewState = loadAgentModule("shiftsViewState.ts", {}, panelRoot);

function createShiftTools(responses, register = {}, access = {}) {
    const calls = [];
    const nativeCalls = [];
    const transaction = loadAgentModule("PosSession.ts", {});
    let correlationSequence = 0;
    const rolesByOperation = { 1055: "ALLOWCLOSESHIFT", 1053: "ALLOWBLINDCLOSE", 1056: "ALLOWXREPORTPRINTING", 1057: "ALLOWZREPORTPRINTING" };
    const entities = { ProxyEntities: {
        RetailOperation: { CloseShift: 1055, BlindCloseShift: 1053, PrintX: 1056, PrintZ: 1057 },
        OperationPermissionClass: class {}
    } };
    const requests = loadAgentModule("OobRetailServerRequests.ts", {
        "PosApi/Entities": entities,
        "PosApi/Consume/DataService": { DataServiceRequest: class {}, DataServiceResponse: class {} }
    });
    class GetLoggedOnEmployeeClientRequest {}
    class LogOffOperationRequest {
        constructor(correlationId) { this.correlationId = correlationId; }
    }
    const context = {
        logger: { logWarning() {}, logError() {}, getNewCorrelationId: () => `permission-test-${++correlationSequence}` },
        runtime: { executeAsync: async request => {
            nativeCalls.push(request);
            if (request instanceof LogOffOperationRequest) {
                if (access.logOffError) { throw access.logOffError; }
                return { canceled: access.logOffCanceled === true, data: {} };
            }
            if (request instanceof GetLoggedOnEmployeeClientRequest || request.constructor.name === "GetLoggedOnEmployeeClientRequest") {
                if (access.beforeEmployee) { await access.beforeEmployee(); }
                if (access.employeeError) { throw access.employeeError; }
                return { canceled: false, data: { result: {
                    StaffId: access.staffId || "007",
                    Permissions: { Roles: access.roles || ["MANAGERPRIVILEGES"], AllowManageSharedShift: access.manageShared === true }
                } } };
            }
            assert.equal(request._method, "GetOperationPermissionById");
            assert.equal(request._isAction, true);
            assert.equal(request._isReturnTypeCollection, false);
            assert.equal(request._entitySet, undefined);
            const operationId = request._parameters.operationId;
            const rule = Object.hasOwn(access.rules || {}, operationId) ? access.rules[operationId]
                : { OperationId: operationId, CheckUserAccess: true, Permissions: [rolesByOperation[operationId]] };
            if (rule instanceof Error) { throw rule; }
            return { canceled: false, data: { result: rule } };
        } }
    };
    const helpers = loadAgentModule("ShiftCashHelper.ts", {
        "PosApi/TypeExtensions": { StringExtensions: { EMPTY: "" } },
        "PosApi/Consume/Employees": { GetLoggedOnEmployeeClientRequest },
        "PosApi/Consume/Authentication": { LogOffOperationRequest },
        "PosApi/Entities": entities,
        "./OobRetailServerRequests": requests,
        "./PosSession": transaction,
        ContosoSideChat: { ...shiftsViewState, ...shiftFilters },
        "./StoreMcpClient": {
            getCurrentRegisterAsync: async () => {
                if (access.beforeRegister) { await access.beforeRegister(); }
                return {
                    channelId: 123, storeNumber: "STORE", terminalId: "T1",
                    shiftId: 1, shiftTerminalId: "ORIGINAL", shiftAttachmentKnown: true, ...register
                };
            },
            callStoreToolAsync: access.callStoreToolAsync || (async (ctx, name, args, correlationId, { assertCurrentSession, beforeDispatch } = {}) => {
                if (access.beforeDispatch) { await access.beforeDispatch(name, args); }
                if (beforeDispatch) { await beforeDispatch(); }
                assertCurrentSession?.();
                assert.equal(ctx, context);
                calls.push({ name, args, correlationId });
                assert.ok(Object.hasOwn(responses, name), `Unexpected tool: ${name}`);
                const response = responses[name];
                if (response instanceof Error) { throw response; }
                return typeof response === "function" ? response(args) : structuredClone(response);
            })
        }
    });
    return { helpers, context, calls, nativeCalls, transaction };
}

test("interactive chat dispatches a shift preview alongside returns and stops a batch on session change", async () => {
    const { helpers, context, calls, transaction } = createShiftTools({
        get_store_shifts: { shifts: [{ terminalId: "ORIGINAL", shiftId: 1, status: "Open" }] },
        get_shift_report: shiftReport("ORIGINAL", 1),
        manage_cash_reconciliation: { pendingLines: [] }
    });
    const catalogue = loadAgentModule("posActionCatalogue.ts", {
        "PosApi/Entities": {}, "./CustomerOrderHelper": {}, "./ShipCartHelper": {},
        "./CartPlanHelper": {}, "./CustomerOrderLookup": {}, "./ProductDetailsNavigation": {},
        "./ShiftCashHelper": helpers,
        "./ReturnsHelper": { showReturnPurchaseAsync: async () => {
            transaction.resetPosSession();
            return { receipt: {}, prompts: [] };
        } }
    });
    const { executePosActionsAsync } = loadAgentModule("PosActionExecutor.ts", {
        "./posActionCatalogue": catalogue, "./PosSession": transaction, "./ProductCardResolver": {},
        "./ProductInventory": {}, "./ProductFacetResolver": {}, "./CurrentStoreHelper": {}
    });
    const close = { action: "showCloseShift", details: {} };
    assert.ok(catalogue.getSupportedActionNames().includes(close.action));
    assert.ok(!catalogue.getCartSuggestionActionNames().includes(close.action));
    const [preview] = await executePosActionsAsync([close], context);
    assert.equal(preview.closeShift.terminalId, "ORIGINAL");
    assert.equal(preview.closeShift.shiftId, 1);
    assert.ok(!calls.some(call => call.name === "close_shift"));
    calls.length = 0;
    await assert.rejects(executePosActionsAsync([
        { action: "showReturnPurchase", details: { orderReference: "R1" } }, close
    ], context), /session changed/i);
    assert.deepEqual(calls, []);
});

test("shift cards from a previous login cannot dispatch new cash operations", async () => {
    const { helpers, context, transaction, calls, nativeCalls } = createShiftTools({});
    const operations = helpers.createShiftOperations(context);
    const key = { terminalId: "ORIGINAL", shiftId: 1 };
    transaction.resetPosSession();
    await assert.rejects(operations.closeShiftAsync(key, "close"), /session changed/i);
    await assert.rejects(operations.reconcileCashLinesAsync([key], ["1"], "Counted"), /session changed/i);
    await assert.rejects(operations.recordCashMovementAsync({ ...key, movementType: "safeDrop" }), /session changed/i);
    assert.deepEqual(calls, []);
    assert.deepEqual(nativeCalls, []);
});

test("the shared Store MCP client rechecks the operator after asynchronous shift verification", async () => {
    const session = loadAgentModule("PosSession.ts", {});
    const store = loadAgentModule("StoreMcpClient.ts", {
        "./PosSession": session,
        "PosApi/Consume/Device": { GetAuthenticationTokenClientRequest: class {} },
        "PosApi/Consume/Shifts": {},
        "PosApi/TypeExtensions": { StringExtensions: { EMPTY: "", isNullOrWhitespace: value => !value?.trim() } }
    });
    const previousWindow = global.window;
    const previousFetch = global.fetch;
    const phases = [];
    global.window = { Commerce: {} };
    global.fetch = async () => { phases.push("dispatch"); };
    store.setStoreMcpEndpoint("https://retail.example.com/mcp/store");
    try {
        await assert.rejects(store.callStoreToolAsync({
            logger: { logError() {} },
            runtime: { executeAsync: async () => {
                phases.push("authenticate");
                return { data: { result: { token: "test" } } };
            } }
        }, "close_shift", { channelId: 123 }, "test", {
            assertCurrentSession: session.capturePosSession(),
            beforeDispatch: async () => {
                await Promise.resolve();
                phases.push("verify");
                session.resetPosSession();
            }
        }), /session changed/i);
        assert.deepEqual(phases, ["authenticate", "verify"]);
    } finally {
        global.window = previousWindow;
        global.fetch = previousFetch;
    }
});

test("reconciliation reviews all shifts in bounded batches but does not mutate an oversized scope", async () => {
    const shifts = Array.from({ length: 51 }, (_, index) => ({ terminalId: `T${index}`, shiftId: index + 1 }));
    const f = createShiftTools({
        manage_cash_reconciliation: args => args.status === "pending"
            ? { pendingLines: [{ lineId: `pending-${args.shifts[0].terminalId}`, amount: 0 }] }
            : { reconciledGroups: [{ groupId: "shared", memberCount: 2, isComplete: false,
                lines: [{ lineId: `group-${args.shifts[0].terminalId}`, amount: 0 }] }] }
    });
    const receipt = await f.helpers.reviewCashLinesAsync(f.context, shifts, "pending");
    assert.equal(receipt.shifts.length, 51);
    assert.deepEqual(f.calls.map(call => call.args.shifts.length), [50, 50, 1, 1]);
    assert.equal(receipt.pendingLines.length, 2);
    assert.equal(receipt.reconciledGroups.length, 1);
    assert.equal(receipt.reconciledGroups[0].lines.length, 2);
    await assert.rejects(f.helpers.reconcileCashLinesAsync(f.context, shifts, ["pending-T0"], "counted"), /50 shifts/);
    await assert.rejects(f.helpers.undoCashReconciliationAsync(f.context, shifts, ["group-T0"]), /50 shifts/);
    assert.equal(f.calls.length, 4);
});

test("reconciliation does not expose a partial store-wide result when a batch fails", async () => {
    const shifts = Array.from({ length: 51 }, (_, index) => ({ terminalId: `T${index}`, shiftId: index + 1 }));
    const f = createShiftTools({
        manage_cash_reconciliation: args => {
            if (args.shifts.length === 1) { throw new Error("second batch unavailable"); }
            return args.status === "pending" ? { pendingLines: [] } : { reconciledGroups: [] };
        }
    });
    await assert.rejects(f.helpers.reviewCashLinesAsync(f.context, shifts, "pending"), /second batch unavailable/);
});

test("cash writes and close do not dispatch after the operator session changes during register lookup", async () => {
    for (const operation of ["record", "reconcile", "undo", "close"]) {
        let release;
        const pendingRegister = new Promise(resolve => { release = resolve; });
        const f = createShiftTools({}, {}, { beforeRegister: () => pendingRegister });
        const shift = { terminalId: "T2", shiftId: 9 };
        const request = operation === "record"
            ? f.helpers.recordCashMovementAsync(f.context, { ...shift, movementType: "safeDrop", amounts: [{ currency: "USD", amount: 50 }] })
            : operation === "reconcile"
                ? f.helpers.reconcileCashLinesAsync(f.context, [shift], ["line"], "Counted")
                : operation === "undo"
                    ? f.helpers.undoCashReconciliationAsync(f.context, [shift], ["line"])
                    : f.helpers.closeShiftAsync(f.context, shift, "close");
        f.transaction.resetPosSession();
        release();
        await assert.rejects(request, /session changed/i, operation);
        assert.deepEqual(f.calls, [], operation);
    }
});

test("current-shift lookup failures stay unknown and prevent an explicit close before dispatch", async () => {
    class GetDeviceConfigurationClientRequest {}
    class GetCurrentShiftClientRequest {}
    const store = loadAgentModule("StoreMcpClient.ts", {
        "PosApi/Entities": {},
        "PosApi/Consume/Device": { GetDeviceConfigurationClientRequest },
        "PosApi/Consume/Shifts": { GetCurrentShiftClientRequest },
        "./PosSession": loadAgentModule("PosSession.ts", {}),
        "PosApi/TypeExtensions": {
            StringExtensions: { EMPTY: "", isNullOrWhitespace: value => typeof value !== "string" || !value.trim() }
        }
    });
    const responses = [
        [new Error("Attachment lookup unavailable"), true],
        [{ canceled: true }, true], [{ canceled: false }, true], [{ canceled: false, data: {} }, true],
        [{ canceled: false, data: { result: {} } }, true],
        [{ canceled: false, data: { result: { ShiftId: 7 } } }, true],
        [{ canceled: false, data: { result: { ShiftId: NaN, TerminalId: "T1" } } }, true],
        [{ canceled: false, data: { result: null } }, false],
        [{ canceled: false, data: { result: { ShiftId: 0 } } }, false],
        [{ canceled: false, data: { result: { ShiftId: 7, TerminalId: "T1" } } }, false]
    ];
    for (const [response, unknown] of responses) {
        const register = await store.getCurrentRegisterAsync({
            logger: { logWarning() {} },
            runtime: { executeAsync: async request => {
                if (request instanceof GetDeviceConfigurationClientRequest) {
                    return { canceled: false, data: { result: { TerminalId: "T1", StoreNumber: "STORE", ChannelId: 123 } } };
                }
                assert.ok(request instanceof GetCurrentShiftClientRequest);
                if (response instanceof Error) { throw response; }
                return response;
            } }
        }, "attachment-test");
        assert.equal(register.shiftAttachmentKnown, !unknown);
        const f = createShiftTools({
            close_shift: { terminalId: "T1", shiftId: 7, result: "closed", shiftStatus: "Closed" }
        }, { ...register, shiftId: register.shiftId, shiftTerminalId: register.shiftTerminalId });
        const close = f.helpers.closeShiftAsync(f.context, { terminalId: "T1", shiftId: 7 }, "close");
        if (unknown) {
            await assert.rejects(close, /attached shift.*Refresh/);
            assert.deepEqual(f.calls, []);
            assert.deepEqual(f.nativeCalls, []);
        } else {
            const outcome = await close;
            const attached = register.shiftId === 7;
            assert.equal(outcome.closedCurrentShift, attached);
            assert.equal(f.calls.length, 1);
            assert.equal(f.nativeCalls.filter(request => request.constructor.name === "LogOffOperationRequest").length, attached ? 1 : 0);
        }
    }
});

test("same-login attachment changes stop close dispatch or preserve a confirmed close without logoff", async () => {
    for (const beforeClose of [false, true]) {
        let closed = false;
        const register = { terminalId: "T1", shiftId: 7, shiftTerminalId: "T1" };
        const access = {
            beforeDispatch: name => { if (beforeClose && name === "close_shift") { register.shiftId = 8; } },
            beforeEmployee: () => { if (closed) { register.shiftId = 8; } }
        };
        const f = createShiftTools({ close_shift: args => {
            closed = true;
            return { ...args, result: "closed", shiftStatus: "Closed" };
        } }, register, access);
        const request = f.helpers.closeShiftAsync(f.context, { terminalId: "T1", shiftId: 7 }, "close");
        if (beforeClose) {
            await assert.rejects(request, /attachment changed/);
            assert.equal(f.calls.length, 0);
        } else {
            const outcome = await request;
            assert.equal(outcome.result, "closed");
            assert.match(outcome.warnings.join(" "), /automatic sign-out was skipped/);
            assert.equal(f.calls.length, 1);
        }
        assert.equal(f.nativeCalls.filter(request => request.constructor.name === "LogOffOperationRequest").length, 0);
    }
});

const React = require(require.resolve("react", { paths: [panelRoot] }));
const { renderToStaticMarkup } = require(require.resolve("react-dom/server", { paths: [panelRoot] }));
const shiftCards = loadAgentModule("ShiftCards.tsx", {
    react: React,
    "@fluentui/react-components": require(require.resolve("@fluentui/react-components", { paths: [panelRoot] })),
    "@fluentui/react-icons": require(require.resolve("@fluentui/react-icons", { paths: [panelRoot] })),
    "./panelState": loadAgentModule("panelState.ts", {}, panelRoot),
    "./shiftAlertState": loadAgentModule("shiftAlertState.ts", {}, panelRoot),
    "./shiftsViewState": shiftsViewState
}, panelRoot);

const { ShiftsViewApp } = loadAgentModule("ShiftsViewApp.tsx", {
    react: React,
    "@fluentui/react-components": require(require.resolve("@fluentui/react-components", { paths: [panelRoot] })),
    "@fluentui/react-icons": require(require.resolve("@fluentui/react-icons", { paths: [panelRoot] })),
    "../panelState": loadAgentModule("panelState.ts", {}, panelRoot),
    "../ShiftCards": shiftCards
}, path.join(panelRoot, "shiftsView"));

function shiftReport(terminalId, shiftId, statusValue = 1) {
    return {
        identityAndLifecycle: { terminalId, shiftId, statusValue },
        salesAndTransactions: { salesTotal: 0, voidTransactionCount: 0 },
        operationalConditions: { numberOfUnreconciledLines: 0, hasPendingOfflineTransactions: 0 },
        reportContent: {
            header: "X report\n----------\nShift: " + shiftId,
            body: "Total amounts\n----------\nSales: $123.50\nStatistics\n----------\nSales: 3\nVoided sales: 2"
        }
    };
}

test("snapshot unreconciled cells use live pending counts by owning shift, including a confirmed zero", async () => {
    const shifts = [
        { terminalId: "HOUSTON-16", shiftId: 9, status: "Open" },
        { terminalId: "HOUSTON-18", shiftId: 15, status: "BlindClosed" },
        { terminalId: "HOUSTON-19", shiftId: 15, status: "Open" },
        { terminalId: "HOUSTON-20", shiftId: 1, status: "Closed" },
        { terminalId: "HOUSTON-21", shiftId: 0, status: "None" }
    ];
    const { helpers, context, calls } = createShiftTools({
        get_store_shifts: { shifts },
        get_shift_report: args => {
            const closed = args.terminalId === "HOUSTON-20";
            const report = shiftReport(args.terminalId, args.shiftId, closed ? 2 : 1);
            report.operationalConditions = closed ? { numberOfUnreconciledLines: 4 } : null;
            return report;
        },
        manage_cash_reconciliation: args => {
            assert.equal(args.action, "review");
            assert.equal(args.status, "pending");
            assert.deepEqual(args.shifts.map(shift => `${shift.terminalId}/${shift.shiftId}`).sort(),
                ["HOUSTON-16/9", "HOUSTON-18/15", "HOUSTON-19/15"]);
            return { pendingLines: [
                { lineId: "a", terminalId: "HOUSTON-19", shiftTerminalId: "houston-16", shiftId: "9" },
                { lineId: "b", terminalId: "HOUSTON-19", shiftTerminalId: "HOUSTON-18", shiftId: "15" },
                { lineId: "c", terminalId: "HOUSTON-19", shiftTerminalId: "HOUSTON-18", shiftId: "15" }
            ] };
        }
    }, { terminalId: "HOUSTON-19", shiftTerminalId: "HOUSTON-19", shiftId: 15 });
    const { receipt } = await helpers.showShiftSnapshotAsync(context, { includeClosed: true }, "snapshot-counts");
    assert.equal(receipt.shifts.find(shift => shift.terminalId === "HOUSTON-16").metrics.salesTotal, 123.50);
    const reviews = calls.filter(call => call.name === "manage_cash_reconciliation");
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].correlationId, "snapshot-counts");
    const markup = renderToStaticMarkup(React.createElement(ShiftsViewApp, { snapshot: receipt, onPrompt() {} }));
    const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(markup);
    assert.ok(body, "The snapshot must render the shifts table.");
    const cells = Array.from(body[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g), ([, row]) =>
        Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)));
    assert.deepEqual(cells.filter(row => row.length > 2).map(row => row[8][1]), ["1", "2", "0", "4"]);
});

test("all-shift report loading still respects X and Z permissions and skips no-shift rows", async () => {
    const shifts = [
        { terminalId: "OPEN", shiftId: 1, status: "Open" },
        { terminalId: "BLIND", shiftId: 1, status: "BlindClosed" },
        { terminalId: "CLOSED", shiftId: 1, status: "Closed" },
        { terminalId: "EMPTY", shiftId: 0, status: "None" }
    ];
    for (const [roles, expected] of [
        [["ALLOWXREPORTPRINTING"], ["OPEN", "BLIND"]],
        [["ALLOWZREPORTPRINTING"], ["CLOSED"]],
        [[], []]
    ]) {
        const { helpers, context, calls } = createShiftTools({
            get_store_shifts: { shifts },
            get_shift_report: args => shiftReport(args.terminalId, args.shiftId, args.terminalId === "CLOSED" ? 2 : 1),
            manage_cash_reconciliation: { pendingLines: [] }
        }, {}, { roles });
        await helpers.showShiftSnapshotAsync(context, { includeClosed: true });
        assert.deepEqual(calls.filter(call => call.name === "get_shift_report").map(call => call.args.terminalId), expected);
    }
});

function loadShiftsViewController(helpers, rendered, state = {}, chat = {}) {
    return loadAgentModule("AgentShiftsView.ts", {
        "PosApi/Create/Views": {
            CustomViewControllerBase: class {
                constructor(viewContext) { this.context = viewContext; this.state = state; }
            }
        },
        "PosApi/Consume/Employees": { GetLoggedOnEmployeeClientRequest: class {} },
        "PosApi/Consume/Formatters": { CurrencyFormatter: { toCurrency: String } },
        ContosoSideChat: {
            ...shiftsViewState,
            mountShiftsView: (_element, props) => rendered.push(props),
            unmountShiftsView() {},
            sendShiftPrompt: chat.sendShiftPrompt
        },
        "../../../Extend/Triggers/SideChatPanelHost": { showSideChatPanel: chat.showSideChatPanel || (() => {}) },
        "../../../Extend/Agent/ShiftCashHelper": helpers
    }, path.join(sampleRoot, "Pos", "Create", "Views", "AgentShifts")).default;
}

test("Shifts page initializes the shared chat host before forwarding page-originated prompts", async () => {
    const rendered = [];
    const calls = [];
    let mounted = false;
    const context = {
        logger: { logError() {}, logWarning() {} },
        runtime: { executeAsync: async () => ({ data: { result: { Permissions: { Roles: [] } } } }) }
    };
    const View = loadShiftsViewController({
        createShiftOperations: () => ({}),
        showShiftSnapshotAsync: async () => ({ receipt: { shifts: [] } }),
        showSafeBalancesAsync: async () => ({ receipt: { safes: [] } }),
        showCashReconciliationAsync: async () => ({ receipt: { pendingLines: [], reconciledGroups: [] } })
    }, rendered, {}, {
        showSideChatPanel: viewContext => { assert.equal(viewContext, context); mounted = true; calls.push("mount"); },
        sendShiftPrompt: prompt => { assert.equal(mounted, true); calls.push(prompt); }
    });
    const view = new View(context);
    try {
        view.onReady({});
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(calls, [], "Direct page reads do not need a chat host.");
        for (const prompt of ["Show shift T1/1 report", "Reconcile shift T1/1", "Blind close shift T1/1"]) {
            mounted = false;
            rendered.at(-1).onPrompt(prompt);
            assert.deepEqual(calls.splice(0), ["mount", prompt]);
        }
    } finally {
        view.dispose();
    }
});

test("cashier high-void trigger is unregistered while daily closing reminders still work", async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(sampleRoot, "Pos", "manifest.json"), "utf8"));
    assert.ok(!manifest.components.extend.triggers.some(trigger => trigger.name === "ShiftAlertsPostVoidTransactionTrigger"));
    const { helpers } = createShiftTools({});
    const callbacks = new Map();
    let timer = 0;
    const savedWindow = globalThis.window;
    globalThis.window = {
        setTimeout: callback => { callbacks.set(++timer, callback); return timer; },
        setInterval: callback => { callbacks.set(++timer, callback); return timer; },
        clearTimeout: id => callbacks.delete(id),
        clearInterval: id => callbacks.delete(id)
    };
    const published = [];
    let racingShift = false;
    let reads = 0;
    const scheduler = loadAgentModule("ShiftAlertScheduler.ts", {
        "./CsuAgentSideChatClient": { default: { askOnceAsync: async () => ({ posActions: [{
            action: "readShiftAlertRules", details: { shiftAlertRules: { closeReminderTime: "00:00" } }
        }] }) } },
        "./CurrentStoreHelper": { getCurrentStoreAsync: async () => undefined },
        "./posActionCatalogue": { READ_SHIFT_ALERT_RULES_ACTION: "readShiftAlertRules" },
        "./ShiftCashHelper": helpers,
        "./StoreMcpClient": { getCurrentRegisterAsync: async () => ({
            channelId: 123, storeNumber: "STORE", terminalId: "T1",
            shiftId: racingShift ? (++reads === 1 ? 16 : 17) : 15
        }) }
    });
    try {
        const context = { logger: { getNewCorrelationId: () => "reminder", logInformational() {} } };
        scheduler.startShiftAlerts(context, alert => published.push(alert));
        const first = callbacks.get(1);
        callbacks.delete(1);
        first();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(published.map(alert => alert.kind), ["closeReminder"]);
        assert.equal(published[0].actions[0].prompt, "Help me close shift 15 on terminal T1");
        callbacks.get(2)();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(published.length, 1, "The same shift must not receive repeated daily reminders.");
        racingShift = true;
        callbacks.get(2)();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(published.length, 1, "A reminder must not publish after the active shift changes.");
        scheduler.stopShiftAlerts();
        assert.equal(callbacks.size, 0);
    } finally {
        scheduler.stopShiftAlerts();
        if (savedWindow === undefined) { delete globalThis.window; } else { globalThis.window = savedWindow; }
    }
});

test("manual closing completion remains available while reconciliation is pending or being verified", async () => {
    for (const layout of ["page", "chat"]) {
        for (const verificationState of layout === "page" ? ["pending lines"] : ["pending lines", "checking", "failed"]) {
            let finish;
            const prompts = [];
            const props = {
                receipt: {
                    terminalId: "ORIGINAL", shiftId: 7,
                    closeShift: { terminalId: "ORIGINAL", shiftId: 7, status: "Open", unreconciledLineCount: 1 },
                    steps: [
                        { title: "Review voids", prompt: "Review voids for {shift}", status: "todo" },
                        { title: "Cash", action: "reconcile", status: "attention" },
                        { title: "Close", action: "close", status: "todo" }
                    ]
                },
                layout, disabled: false, onPrompt: prompt => prompts.push(prompt),
                operations: { reviewCashLinesAsync: () => new Promise((resolve, reject) => { finish = { resolve, reject }; }) }
            };
            const ui = closingWorkflowHarness(props, "ClosingStepsCard");
            try {
                ui.render();
                ui.click("Start");
                if (layout === "chat" && verificationState !== "pending lines") {
                    shiftsViewState.notifyShiftDataChanged();
                    await new Promise(resolve => setTimeout(resolve, 10));
                    if (verificationState === "failed") {
                        finish.reject(new Error("Cash review unavailable"));
                        await new Promise(resolve => setImmediate(resolve));
                    }
                }
                ui.render();
                assert.equal(ui.getButtons().find(button => button.children === "Mark done").disabled, false);
                assert.ok(ui.getButtons().find(button => button.children === "Review and close").disabled);
                assert.equal(ui.getButtons().filter(button => button.children === "Mark done").length, 1,
                    "Reconciliation must not offer a manual completion button.");
                props.disabled = true;
                ui.render();
                assert.ok(ui.getButtons().find(button => button.children === "Mark done").disabled);
                props.disabled = false;
                ui.render();
                ui.click("Mark done");
                const confirmed = ui.render();
                assert.match(confirmed, /Confirmed by worker/);
                assert.match(confirmed, /aria-valuenow="1"/);
                assert.ok(ui.getButtons().find(button => button.children === "Review and close").disabled);
                assert.deepEqual(prompts, ["Review voids for shift 7 on terminal ORIGINAL"]);
            } finally {
                ui.dispose();
            }
        }
    }
});

test("closing reconciliation verification uses fresh data for the selected shift and fails closed", async () => {
    for (const pending of [[], [{ lineId: "pending", amount: 0 }], new Error("Cash review unavailable")]) {
        const { helpers, context, calls } = createShiftTools({
            get_store_shifts: { shifts: [{ terminalId: "HOUSTON-19", shiftId: 15, status: "Open" }] },
            get_shift_report: shiftReport("HOUSTON-19", 15),
            manage_cash_reconciliation: args => {
                assert.deepEqual(args.shifts, [{ terminalId: "HOUSTON-19", shiftId: 15 }]);
                if (pending instanceof Error) { throw pending; }
                return { pendingLines: pending };
            }
        });
        const { receipt } = await helpers.showClosingStepsAsync(context, {
            terminalId: "HOUSTON-19", shiftId: 15,
            closingSteps: { steps: [{ title: "Reconcile cash", action: "reconcile", status: "done", prompt: "Show all cash lines" }] }
        });
        assert.equal(receipt.steps[0].status, Array.isArray(pending) && pending.length === 0 ? "done" : "attention");
        assert.equal(receipt.steps[0].prompt, "Show cash lines to reconcile for shift 15 on terminal HOUSTON-19");
        if (pending instanceof Error) {
            assert.match(receipt.steps[0].detail, /could not be verified/);
            assert.equal(receipt.closeShift.unreconciledLineCount, undefined);
        }
        assert.equal(calls.filter(call => call.name === "manage_cash_reconciliation").length, 1);
    }
});

test("incomplete or invalid explicit close targets never fall back to this register", async () => {
    for (const details of [
        { terminalId: "OTHER" }, { terminalId: "" }, { terminalId: " ", shiftId: 1 },
        { shiftId: 0 }, { shiftId: -1 }, { shiftId: 1.5 }, { shiftId: NaN }, { shiftId: null }
    ]) {
        const { helpers, context, calls } = createShiftTools({});
        await assert.rejects(helpers.showCloseShiftAsync(context, details), /incomplete target/);
        assert.equal(calls.length, 0, "An invalid explicit target must not produce a current-shift preview or write.");
    }
});

test("lastClosed never bypasses validation of an invalid explicit report target", async () => {
    for (const target of [
        { terminalId: "ONLY-REQUESTED" }, { terminalId: "" }, { terminalId: " ", shiftId: 1 },
        { shiftId: 0 }, { shiftId: -1 }, { shiftId: 1.5 }, { shiftId: "invalid" }, { shiftId: null }
    ]) {
        const { helpers, context, calls } = createShiftTools({
            get_store_shifts: { shifts: [
                { terminalId: "UNREQUESTED", shiftId: 9, status: "Closed", closedAt: "2026-11-18T09:00:00Z" }
            ] },
            get_shift_report: shiftReport("UNREQUESTED", 9, 2)
        });
        await assert.rejects(helpers.showShiftReportAsync(context, { ...target, lastClosed: true }), /incomplete target/);
        assert.equal(calls.length, 0, "Invalid explicit report targets must not select or print another register's report.");
    }
});

test("close card only reads; explicit close submits the shared shift's original identity once", async () => {
    const { helpers, context, calls } = createShiftTools({
        get_store_shifts: { shifts: [{ terminalId: "ORIGINAL", shiftId: 1, status: "Open", isShared: true }] },
        get_shift_report: shiftReport("ORIGINAL", 1),
        manage_cash_reconciliation: { pendingLines: [] },
        close_shift: { result: "closed", shiftStatus: "Closed", terminalId: "ORIGINAL", shiftId: 1 }
    });
    const { receipt } = await helpers.showCloseShiftAsync(context, undefined, "shift-test");
    assert.deepEqual(receipt.allowedPhases, ["close", "blindClose"]);
    assert.deepEqual(calls.map(call => call.name).sort(), ["get_shift_report", "get_store_shifts", "manage_cash_reconciliation"]);
    const result = await helpers.closeShiftAsync(context, receipt, "close");
    assert.equal(result.status, "Closed");
    assert.deepEqual(calls.at(-1).args, {
        channelId: 123, terminalId: "ORIGINAL", shiftId: 1, phase: "close"
    });
    assert.equal(calls.filter(call => call.name === "close_shift").length, 1);
});

test("blind-close-only cashiers can preview and confirm without X-report, full-close or cash-review permission", async () => {
    const warnings = [];
    const { helpers, context, calls } = createShiftTools({
        get_store_shifts: { shifts: [
            { terminalId: "T1", shiftId: 1, status: "Open", workerId: "other" },
            { terminalId: "ORIGINAL", currentTerminalId: "T1", shiftId: 1, status: "Open", workerId: "cashier" }
        ] },
        get_shift_report: new Error("X-report permission denied"),
        manage_cash_reconciliation: new Error("Cash-review permission denied"),
        close_shift: args => {
            if (args.phase !== "blindClose") {
                throw new Error("Full-close permission denied");
            }
            return { result: "blindClosed", shiftStatus: "BlindClosed", terminalId: "ORIGINAL", shiftId: 1 };
        }
    });
    context.logger.logWarning = (...args) => warnings.push(args);
    const { receipt } = await helpers.showCloseShiftAsync(context, { closePhase: "blindClose" }, "blind-test");
    assert.equal(receipt.terminalId, "ORIGINAL");
    assert.equal(receipt.staffId, "cashier");
    assert.deepEqual(receipt.allowedPhases, ["blindClose"]);
    assert.equal(receipt.defaultPhase, "blindClose");
    assert.equal(receipt.voidCount, undefined);
    assert.equal(receipt.unreconciledLineCount, undefined);
    assert.equal(receipt.hasPendingOfflineTransactions, undefined);
    assert.equal(receipt.blockedReason, undefined);
    assert.deepEqual(calls.map(call => call.name), ["get_store_shifts", "manage_cash_reconciliation"]);
    assert.ok(calls.every(call => call.correlationId === "blind-test"));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0][0], /Cash-review permission denied/);
    assert.equal(warnings[0][1], "blind-test");

    const result = await helpers.closeShiftAsync(context, receipt, "blindClose");
    assert.equal(result.status, "BlindClosed");
    assert.deepEqual(calls.at(-1).args, {
        channelId: 123, terminalId: "ORIGINAL", shiftId: 1, phase: "blindClose"
    });
    await assert.rejects(helpers.closeShiftAsync(context, receipt, "close"), /Full-close permission denied/);
    assert.deepEqual(calls.filter(call => call.name === "close_shift").map(call => call.args.phase), ["blindClose", "close"]);
    assert.ok(calls.every(call => call.name !== "get_shift_report"));
});

function closingWorkflowHarness(props, cardName = "ShiftListCard") {
    const components = new Map();
    let current;
    let buttons = [];
    let inputs = [];
    let textareas = [];
    let selects = [];
    let checkboxes = [];
    let rendered = new Set();
    let effects = [];
    const recordFor = key => {
        rendered.add(key);
        if (!components.has(key)) { components.set(key, { slots: [], index: 0 }); }
        const record = components.get(key);
        record.index = 0;
        return record;
    };
    const mockReact = {
        ...React,
        useState: initial => {
            const record = current;
            const index = record.index++;
            if (!(index in record.slots)) {
                record.slots[index] = typeof initial === "function" ? initial() : initial;
            }
            return [record.slots[index], next => {
                record.slots[index] = typeof next === "function" ? next(record.slots[index]) : next;
            }];
        },
        useRef: initial => {
            const index = current.index++;
            return current.slots[index] ??= { current: initial };
        },
        useEffect: (effect, deps) => {
            const record = current;
            const index = record.index++;
            const previous = record.slots[index];
            if (!previous || deps.some((dep, offset) => dep !== previous.deps[offset])) {
                effects.push(() => {
                    previous?.cleanup?.();
                    record.slots[index] = { deps, cleanup: effect() };
                });
            }
        },
        createElement: (type, elementProps, ...children) => {
            if (typeof type === "function" && ["CloseShiftCard", "ShiftSnapshotCard", "CashMovementFormCard",
                "SingleCashMovementFormCard", "StartingAmountsCard"].includes(type.name)) {
                const original = type;
                const key = `${type.name}:${elementProps?.key || ""}`;
                type = childProps => {
                    const parent = current;
                    current = recordFor(key);
                    try { return original(childProps); } finally { current = parent; }
                };
            }
            return React.createElement(type, elementProps, ...children);
        }
    };
    const fluent = require(require.resolve("@fluentui/react-components", { paths: [panelRoot] }));
    const cards = loadAgentModule("ShiftCards.tsx", {
        react: mockReact,
        "@fluentui/react-components": { ...fluent, Button: button => {
            buttons.push(button);
            return React.createElement(fluent.Button, button);
        }, Input: input => {
            inputs.push(input);
            return React.createElement(fluent.Input, input);
        }, Textarea: input => {
            textareas.push(input);
            return React.createElement(fluent.Textarea, input);
        }, Select: select => {
            selects.push(select);
            return React.createElement(fluent.Select, select);
        }, Checkbox: checkbox => {
            checkboxes.push(checkbox);
            return React.createElement(fluent.Checkbox, checkbox);
        } },
        "@fluentui/react-icons": require(require.resolve("@fluentui/react-icons", { paths: [panelRoot] })),
        "./panelState": loadAgentModule("panelState.ts", {}, panelRoot),
        "./shiftAlertState": loadAgentModule("shiftAlertState.ts", {}, panelRoot),
        "./shiftsViewState": shiftsViewState
    }, panelRoot);
    return {
        render() {
            buttons = [];
            inputs = [];
            textareas = [];
            selects = [];
            checkboxes = [];
            rendered = new Set();
            effects = [];
            current = recordFor("workflow");
            const markup = renderToStaticMarkup(React.createElement(cards[cardName], props));
            for (const [key, record] of components) {
                if (!rendered.has(key)) {
                    record.slots.forEach(slot => slot?.cleanup?.());
                    components.delete(key);
                }
            }
            effects.forEach(effect => effect());
            return markup;
        },
        click(label, index = 0) {
            const button = buttons.filter(button => button.children === label)[index];
            assert.ok(button, `Missing button: ${label}`);
            assert.ok(!button.disabled, `Disabled button: ${label}`);
            return button.onClick();
        },
        getButtons: () => buttons,
        getInputs: () => inputs,
        getTextareas: () => textareas,
        getSelects: () => selects,
        getCheckboxes: () => checkboxes,
        enter(label, value) {
            const input = inputs.find(item => item["aria-label"] === label);
            assert.ok(input, `Missing input: ${label}`);
            assert.ok(!input.disabled, `Disabled input: ${label}`);
            input.onChange({}, { value });
        },
        dispose() {
            components.forEach(record => record.slots.forEach(slot => slot?.cleanup?.()));
        }
    };
}

test("reconciliation requires selected lines and a reason and sends only the reviewed selection", async () => {
    const { helpers, context, calls } = createShiftTools({
        manage_cash_reconciliation: { result: "reconciled", affectedGroupIds: ["group-1"] }
    });
    const shifts = [{ terminalId: "ORIGINAL", shiftId: 1 }];
    await assert.rejects(helpers.reconcileCashLinesAsync(context, shifts, ["line-1"], " "), /reason/);
    await assert.rejects(helpers.reconcileCashLinesAsync(context, shifts, [], "Count checked"), /Select at least/);
    assert.equal(calls.length, 0);
    const result = await helpers.reconcileCashLinesAsync(context, shifts, ["line-1"], " Count checked ", "shift-test");
    assert.deepEqual(result.affectedGroupIds, ["group-1"]);
    assert.deepEqual(calls[0].args, {
        channelId: 123, shifts, action: "reconcile", lineIds: ["line-1"], description: "Count checked"
    });
});

test("reconciliation and undo require an explicit successful result and affected groups", async () => {
    for (const action of ["reconcile", "undo"]) {
        const result = action === "reconcile" ? "reconciled" : "undone";
        for (const response of [{}, { result: "failed", affectedGroupIds: ["group-1"] },
            { result: action === "reconcile" ? "undone" : "reconciled", affectedGroupIds: ["group-1"] },
            { result }, { result, affectedGroupIds: [] }, { result, affectedGroupIds: ["group-1", null] },
            { result, affectedGroupIds: [" "] }, { result, affectedGroupIds: ["group-1"], failureReason: "Not confirmed" }]) {
            const f = createShiftTools({ manage_cash_reconciliation: response });
            const write = action === "reconcile"
                ? f.helpers.reconcileCashLinesAsync(f.context, [{ terminalId: "ORIGINAL", shiftId: 1 }], ["line-1"], "Counted")
                : f.helpers.undoCashReconciliationAsync(f.context, [{ terminalId: "ORIGINAL", shiftId: 1 }], ["line-1"]);
            await assert.rejects(write, /did not confirm/);
            assert.equal(f.calls.length, 1, "Unconfirmed writes must not be retried.");
        }
        const valid = createShiftTools({ manage_cash_reconciliation: { result, affectedGroupIds: ["group-1"] } });
        const outcome = await (action === "reconcile"
            ? valid.helpers.reconcileCashLinesAsync(valid.context, [{ terminalId: "ORIGINAL", shiftId: 1 }], ["line-1"], "Counted")
            : valid.helpers.undoCashReconciliationAsync(valid.context, [{ terminalId: "ORIGINAL", shiftId: 1 }], ["line-1"]));
        assert.equal(outcome.result, result);
        assert.deepEqual(outcome.affectedGroupIds, ["group-1"]);
    }
});

test("safe snapshots preserve genuine zeros and empty arrays but reject unavailable balances", async () => {
    for (const safes of [[], [{ safeNumber: "MAIN", safeBalance: 0 }],
        [{ safeNumber: "MAIN", balance: "0" }]]) {
        const f = createShiftTools({ get_safe_snapshot: { safes } });
        const { receipt } = await f.helpers.showSafeBalancesAsync(f.context, {});
        assert.equal(receipt.safes.length, safes.length);
        if (safes.length) { assert.equal(receipt.safes[0].balance, 0); }
    }
    for (const response of [{}, { safes: null }, { safes: "unavailable" },
        { safes: [{ safeNumber: "MAIN" }] }, { safes: [{ safeNumber: "MAIN", safeBalance: "unavailable" }] },
        { safes: [{ safeNumber: "MAIN", safeBalance: null }] },
        { safes: [{ safeNumber: "MAIN", safeBalance: Infinity }] }]) {
        const f = createShiftTools({ get_safe_snapshot: response });
        await assert.rejects(f.helpers.showSafeBalancesAsync(f.context, {}), /readable (safe snapshot|balance)/);
    }
});

test("cash movement success requires confirmation of the submitted transaction", async () => {
    const submission = {
        movementType: "safeDrop", terminalId: "ORIGINAL", shiftId: 1, safeId: "SAFE",
        amounts: [{ currency: "USD", tenderTypeId: "1", amount: 20 }]
    };
    const valid = args => ({ ...recordedStartingAmount(args), destination: args.destination });
    for (const alter of [
        () => ({}),
        value => ({ ...value, result: "failed" }),
        value => ({ ...value, transactionId: "" }),
        value => ({ ...value, movementType: "bankDrop" }),
        value => ({ ...value, target: { type: "shift", terminalId: "OTHER", shiftId: 1 } }),
        value => ({ ...value, operatingShift: { terminalId: "OTHER", shiftId: 1 } }),
        value => ({ ...value, destination: { type: "safe", safeId: "OTHER" } }),
        value => ({ ...value, amounts: [{ tenderTypeId: "1", currency: "USD", amount: 21, channelAmount: 21 }] }),
        value => ({ ...value, amounts: [{ tenderTypeId: "1", currency: "USD", amount: 20 }] })
    ]) {
        const f = createShiftTools({ record_cash_movement: args => alter(valid(args)) });
        await assert.rejects(f.helpers.recordCashMovementAsync(f.context, submission), /outcome is unknown/);
        assert.equal(f.calls.length, 1, "An uncertain result must not be retried.");
    }
    const success = createShiftTools({ record_cash_movement: valid });
    const outcome = await success.helpers.recordCashMovementAsync(success.context, submission);
    assert.equal(outcome.result, "recorded");
    assert.equal(outcome.transactionId, "cash-ORIGINAL-1");

    const declaration = createShiftTools({ record_cash_movement: args => ({
        ...valid(args), amounts: [...valid(args).amounts, { tenderTypeId: "2", currency: "USD", amount: 0, channelAmount: 0 }]
    }) });
    assert.equal((await declaration.helpers.recordCashMovementAsync(declaration.context,
        { ...submission, movementType: "tenderDeclaration", safeId: undefined })).result, "recorded");
});

test("uncertain cash movement and close failures are surfaced without replaying writes", async () => {
    const { helpers, context, calls } = createShiftTools({
        record_cash_movement: new Error("Connection interrupted"),
        close_shift: new Error("Connection interrupted")
    });
    await assert.rejects(helpers.recordCashMovementAsync(context, {
        movementType: "safeDrop", terminalId: "ORIGINAL", shiftId: 1, safeId: "SAFE",
        amounts: [{ currency: "USD", tenderTypeId: "1", amount: 20 }]
    }, "shift-test"), /Connection interrupted/);
    await assert.rejects(helpers.closeShiftAsync(context, { terminalId: "ORIGINAL", shiftId: 1 }, "close"),
        /Connection interrupted/);
    assert.deepEqual(calls.map(call => call.name), ["record_cash_movement", "close_shift"]);
    assert.deepEqual(calls[0].args.destination, { type: "safe", safeId: "SAFE" });
});

async function cashFormFixture(movementType = "tenderDeclaration", options = {}, defaults = {}) {
    const fixture = createShiftTools({
        get_cash_management_options: {
            channelCurrency: "USD", supportedCurrencyCodes: ["USD", "CAD", "EUR"],
            tenders: [
                { tenderTypeId: "1", name: "Cash", paymentOperation: "PayCash", countingRequired: true, takenToSafe: true, takenToBank: true },
                { tenderTypeId: "2", name: "Check", paymentOperation: "PayCheck", countingRequired: true, takenToSafe: true, takenToBank: true },
                { tenderTypeId: "6", name: "Foreign currency", paymentOperation: "PayCurrency", countingRequired: true, takenToSafe: true, takenToBank: true }
            ],
            ...options
        },
        get_safe_snapshot: { safes: [{ safeNumber: "SAFE", name: "Main safe", balance: 0 }] }
    });
    const { receipt } = await fixture.helpers.showCashMovementFormAsync(fixture.context, {
        cashMovement: { movementType, ...defaults }
    });
    return { ...fixture, receipt };
}

test("an uncertain cash movement cannot be resubmitted from the same form", async () => {
    const { receipt } = await cashFormFixture("floatEntry", {}, { amount: 25, currency: "USD" });
    let writes = 0;
    const ui = closingWorkflowHarness({
        receipt, onPrompt() {}, operations: {
            async recordCashMovementAsync() { writes++; throw new Error("The outcome is unknown."); }
        }
    }, "CashMovementFormCard");
    try {
        ui.render();
        ui.click("Record float entry");
        await new Promise(resolve => setImmediate(resolve));
        assert.match(ui.render(), /open a new form before trying again/i);
        assert.equal(ui.getButtons().find(button => button.children === "Record float entry").disabled, true);
        assert.equal(writes, 1);
    } finally {
        ui.dispose();
    }
});

function recordedStartingAmount(args) {
    return {
        result: "recorded", transactionId: `cash-${args.terminalId}-${args.shiftId}`, movementType: args.movementType,
        target: { type: "shift", terminalId: args.terminalId, shiftId: args.shiftId },
        operatingShift: { terminalId: args.terminalId, shiftId: args.shiftId },
        channelCurrency: "USD", amounts: args.amounts.map(line => ({ ...line, channelAmount: line.amount })),
        source: args.source || null
    };
}

async function startingAmountsFixture(overrides = {}, register = {}, access = {}, details = {}) {
    const shifts = [
        { terminalId: "ORIGINAL", shiftId: 1, status: "Open", workerId: "007" },
        { terminalId: "T2", shiftId: 1, status: "Open", workerId: "008" },
        { terminalId: "T3", shiftId: 2, status: "Open", workerId: "007" }
    ];
    const fixture = createShiftTools({
        get_store_shifts: () => ({ shifts }),
        get_cash_management_options: {
            channelCurrency: "USD", supportedCurrencyCodes: ["USD", "EUR"], useAdvancedCashManagement: true, tenders: []
        },
        get_safe_snapshot: { safes: [{ safeNumber: "SAFE", name: "Main safe", safeBalance: 100 },
            { safeNumber: "OTHER", name: "Other safe", safeBalance: 20 }] },
        record_cash_movement: recordedStartingAmount,
        ...overrides
    }, register, access);
    const { receipt } = await fixture.helpers.showCashMovementFormAsync(fixture.context, {
        cashMovement: { movementType: "startingAmount" }, shiftScope: "store", ...details
    });
    const submissions = receipt.startingAmountBatch.shifts.map((shift, index) => ({
        ...shift, movementType: "startingAmount", amounts: [{ currency: "USD", amount: index * 10 }], safeId: "SAFE"
    }));
    return { ...fixture, receipt, submissions, shifts };
}

test("starting amount batches record exact targets sequentially once and never expand to new shifts", async () => {
    let active = 0;
    let peak = 0;
    const fixture = await startingAmountsFixture({
        record_cash_movement: async args => {
            active++;
            peak = Math.max(peak, active);
            await new Promise(resolve => setImmediate(resolve));
            active--;
            return recordedStartingAmount(args);
        }
    });
    const { helpers, context, receipt, submissions, shifts, calls } = fixture;
    shifts.push({ terminalId: "NEW", shiftId: 50, status: "Open" });
    const pending = helpers.recordStartingAmountsAsync(context, receipt, submissions, () => true);
    await assert.rejects(helpers.recordStartingAmountsAsync(context, receipt, submissions, () => true), /already submitted/);
    const results = await pending;
    assert.equal(peak, 1);
    assert.deepEqual(results.map(result => result.status), ["recorded", "recorded", "recorded"]);
    const writes = calls.filter(call => call.name === "record_cash_movement");
    assert.deepEqual(writes.map(call => [call.args.terminalId, call.args.shiftId, call.args.amounts[0].amount]),
        [["ORIGINAL", 1, 0], ["T2", 1, 10], ["T3", 2, 20]]);
    assert.ok(writes.every(call => call.args.source.safeId === "SAFE" && call.correlationId === receipt.startingAmountBatch.id));
});

test("starting amount dispatch rechecks attachment after transport preparation in the same login", async () => {
    for (const interruptedTerminal of ["ORIGINAL", "T2"]) {
        const register = {};
        const access = { beforeDispatch: name => {
            if (name === "record_cash_movement") {
                const expected = interruptedTerminal === "ORIGINAL" ? 1 : 2;
                if (++access.writes === expected) { register.shiftId = 2; }
            }
        }, writes: 0 };
        const { helpers, context, receipt, submissions, calls } = await startingAmountsFixture({}, register, access);
        const results = await helpers.recordStartingAmountsAsync(context, receipt, submissions, () => true);
        const completed = interruptedTerminal === "ORIGINAL" ? 0 : 1;
        assert.deepEqual(results.map(result => result.status), completed
            ? ["recorded", "notAttempted", "notAttempted"] : ["notAttempted", "notAttempted", "notAttempted"]);
        assert.match(results[completed].message, /attached shift changed/);
        assert.equal(calls.filter(call => call.name === "record_cash_movement").length, completed);
        await assert.rejects(helpers.recordStartingAmountsAsync(context, receipt, submissions, () => true), /already submitted/);
    }
});
