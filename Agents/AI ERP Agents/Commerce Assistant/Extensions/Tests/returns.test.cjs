const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const sampleRoot = path.resolve(__dirname, "..");
const panelRoot = path.join(sampleRoot, "Pos", "Create", "SideChatPanel");
const agentRoot = path.join(sampleRoot, "Pos", "Extend", "Agent");
const ts = require(require.resolve("typescript", { paths: [panelRoot] }));
const React = require(require.resolve("react", { paths: [panelRoot] }));
const { renderToStaticMarkup } = require(require.resolve("react-dom/server", { paths: [panelRoot] }));
const fluent = require(require.resolve("@fluentui/react-components", { paths: [panelRoot] }));
const icons = require(require.resolve("@fluentui/react-icons", { paths: [panelRoot] }));

function loadModule(fileName, dependencies, root = agentRoot) {
    const source = fs.readFileSync(path.join(root, fileName), "utf8");
    const compiled = ts.transpileModule(source, {
        fileName,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, jsx: ts.JsxEmit.React }
    });
    const loaded = { exports: {} };
    new Function("require", "module", "exports", compiled.outputText)((name) => {
        assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency: ${name}`);
        return dependencies[name];
    }, loaded, loaded.exports);
    return loaded.exports;
}

const stringExtensions = {
    EMPTY: "",
    isNullOrWhitespace: (value) => typeof value !== "string" || value.trim().length === 0
};
const posSession = loadModule("PosSession.ts", {});

/** POS's resume request, as the helper builds it. */
class ResumeSuspendedCartClientRequest {
    constructor(cartId, correlationId) { this.cartId = cartId; this.correlationId = correlationId; }
}

/** The Retail Server request for a sales order's invoices, as the helper builds it. */
class GetInvoicesBySalesIdRequest {
    constructor(correlationId, salesId) { this.correlationId = correlationId; this.salesId = salesId; }
}

/** The Retail Server search for a receipt's transactions, as the helper builds it. */
class SearchSalesTransactionsByReceiptIdRequest {
    constructor(correlationId, receiptId, top) { this.correlationId = correlationId; this.receiptId = receiptId; this.top = top; }
}

/** The Retail Server read of a transaction's details, as the helper builds it. */
class GetSalesOrderDetailsByTransactionIdRequest {
    constructor(correlationId, transactionId, searchLocation) {
        this.correlationId = correlationId; this.transactionId = transactionId; this.searchLocation = searchLocation;
    }
}

/**
 * Answers the Retail Server requests the multiple-invoice lookup makes.
 * @param {{ receipts?: object[] | Error, details?: object | Error, invoices?: object[] | Error }} answers What each request returns.
 * @param {object[]} requests Collects each request.
 */
function salesOrderLookup(answers, requests) {
    return async (request) => {
        requests.push(request);
        const answer = request instanceof SearchSalesTransactionsByReceiptIdRequest ? answers.receipts
            : request instanceof GetSalesOrderDetailsByTransactionIdRequest ? answers.details
                : request instanceof GetInvoicesBySalesIdRequest ? answers.invoices
                    : assert.fail(`Unexpected POS request: ${request.constructor.name}`);
        if (answer instanceof Error) { throw answer; }
        return { canceled: false, data: { result: answer } };
    };
}

/** POS's transaction screen parameters, as the helper builds them. */
class CartViewNavigationParameters {
    constructor(correlationId) { this.correlationId = correlationId; }
}

/** POS's request for a transaction's receipts, as the helper builds it. */
class GetReceiptsClientRequest {
    constructor(salesOrderId, retrievalCriteria, correlationId) {
        this.salesOrderId = salesOrderId; this.retrievalCriteria = retrievalCriteria; this.correlationId = correlationId;
    }
}

/** POS's request to print receipts, as the helper builds it. */
class PrinterPrintRequest {
    constructor(receipts, correlationId) { this.receipts = receipts; this.correlationId = correlationId; }
}

/** POS's request for the register's hardware profile, as the helper builds it. */
class GetHardwareProfileClientRequest {
    constructor(correlationId) { this.correlationId = correlationId; }
}

/** The POS enums the receipt helpers read. */
const proxyEntities = {
    ReceiptType: { Unknown: 0, GiftReceipt: 33 }, PrintBehavior: { Always: 0, Never: 1 }, SearchLocation: { Local: 1, All: 3 }
};

function createReturnTools(responses, pos = {}) {
    const calls = [];
    const context = {
        logger: { logError() {}, logWarning: pos.logWarning || (() => {}), getNewCorrelationId: () => "corr-1" },
        runtime: { executeAsync: pos.executeAsync || (async () => assert.fail("Unexpected POS request")) },
        navigator: { navigateToPOSView: pos.navigateToPOSView || (() => assert.fail("Unexpected navigation")) }
    };
    const helpers = loadModule("ReturnsHelper.ts", {
        "./PosSession": posSession,
        "PosApi/Consume/Cart": { ResumeSuspendedCartClientRequest },
        "PosApi/Consume/Device": { GetHardwareProfileClientRequest },
        "PosApi/Consume/Peripherals": { PrinterPrintRequest },
        "PosApi/Consume/SalesOrders": { GetReceiptsClientRequest },
        "PosApi/Entities": { ClientEntities: { CartViewNavigationParameters }, ProxyEntities: proxyEntities },
        "PosApi/TypeExtensions": { StringExtensions: stringExtensions },
        "./OobRetailServerRequests": {
            GetInvoicesBySalesIdRequest, SearchSalesTransactionsByReceiptIdRequest, GetSalesOrderDetailsByTransactionIdRequest
        },
        "./StoreMcpClient": {
            callStoreToolAsync: async (ctx, name, args, correlationId, options) => {
                assert.equal(ctx, context);
                calls.push({ name, args, options });
                assert.ok(Object.hasOwn(responses, name), `Unexpected tool: ${name}`);
                const response = responses[name];
                if (response instanceof Error) { throw response; }
                return typeof response === "function" ? response(args) : structuredClone(response);
            }
        }
    });
    return { helpers, context, calls };
}

const purchase = {
    lines: [
        {
            lineNumber: 1, name: "Running shoe", returnableQuantity: 2, totalAmount: 240,
            product: { productId: 11, itemId: "0001", dimensions: { Size: "9", Color: "Black" } }
        },
        { lineNumber: 2, name: "Socks", returnableQuantity: 0, totalAmount: 10, notReturnableReason: "Final sale" },
        { lineNumber: 3, name: "Water bottle", returnableQuantity: 1, totalAmount: 15 }
    ],
    reasonCodes: [
        { reasonCodeId: "DAMAGED", description: "Damaged", subReasonCodes: [{ subReasonCodeId: "BOX", description: "Box damaged" }] },
        { reasonCodeId: "OTHER", description: "Other", inputPrompt: "What happened?", subReasonCodes: [] },
        { reasonCodeId: "FIT", description: "Doesn't fit", subReasonCodes: [] }
    ]
};

const returnCart = {
    cartId: "CART-1", returnTransactionId: "T-100", currencyCode: "USD",
    lines: [{
        lineId: "L1", originalLineNumber: 1, productId: 11, itemId: "0001", name: "Running shoe",
        quantity: 1, unitPrice: 120, netAmountWithTax: 129.875, reasonCodeId: "FIT"
    }],
    subtotalAmount: 120, taxAmount: 9.875, refundDue: 129.875,
    refundToCards: [{ tenderTypeName: "Visa", cardTypeId: "VISA", cardLast4: "4242" }]
};

test("returns tools are called without a channelId, and the purchase keeps only proposals it allows", async () => {
    const { helpers, context, calls } = createReturnTools({ find_purchase_for_return: purchase });
    const { receipt, summary, prompts } = await helpers.showReturnPurchaseAsync(context, {
        orderReference: "  R-1001  ",
        returnLines: [
            { lineNumber: 1, quantity: 5, reasonCodeId: "fit" },
            { lineNumber: 1, quantity: 1 },
            { lineNumber: 2, quantity: 1 },
            { lineNumber: 9, quantity: 1 },
            { lineNumber: 3, quantity: 1, reasonCodeId: "NOPE" }
        ]
    });

    assert.deepEqual(calls, [{
        name: "find_purchase_for_return", args: { orderReference: "R-1001" }, options: { includeChannelId: false }
    }]);
    assert.equal(receipt.orderReference, "R-1001");
    assert.deepEqual(receipt.lines[0].dimensions, ["Size: 9", "Color: Black"]);
    assert.equal(receipt.lines[1].notReturnableReason, "Final sale");
    assert.deepEqual(receipt.proposedLines, [
        { lineNumber: 1, quantity: 2, reasonCodeId: "FIT" },
        { lineNumber: 3, quantity: 1 }
    ]);
    assert.deepEqual(receipt.proposalNotes, [
        "Only 2 of Running shoe can be returned.",
        "Socks can't be returned: Final sale",
        "Line 9 isn't on this purchase.",
        "Choose a return reason for Water bottle."
    ]);
    assert.match(summary, /2 of 3 lines can be returned, 2 preselected\. Nothing has been returned/);
    assert.ok(prompts.includes("Why can't some items be returned?"));
});

test("lines voided on the original sale are left out, and a proposal naming one says why", async () => {
    const voidedLine = { lineNumber: 4, name: "Gift bag", returnableQuantity: 0, totalAmount: 0, notReturnableReason: "Voided" };
    const { helpers, context } = createReturnTools({ find_purchase_for_return: { ...purchase, lines: [...purchase.lines, voidedLine] } });
    const { receipt, summary } = await helpers.showReturnPurchaseAsync(context, {
        orderReference: "R-1001",
        returnLines: [{ lineNumber: 4, quantity: 1 }, { lineNumber: 3, quantity: 1 }]
    });

    assert.deepEqual(receipt.lines.map((line) => line.lineNumber), [1, 2, 3], "Socks, which can't be returned for another reason, stays.");
    assert.equal(receipt.voidedLineCount, 1);
    assert.deepEqual(receipt.proposedLines, [{ lineNumber: 3, quantity: 1 }]);
    assert.deepEqual(receipt.proposalNotes, ["Gift bag was voided on the original sale, so it can't be returned."]);
    assert.match(summary, /2 of 3 lines can be returned, 1 preselected\. 1 voided line isn't shown\. Nothing has been returned/);
    assert.equal(helpers.buildReturnPurchaseReceipt("R-1001", purchase).voidedLineCount, undefined);
});

test("a sales order with more than one invoice lists its sales invoices to choose from", async () => {
    const requests = [];
    const { helpers, context, calls } = createReturnTools({
        find_purchase_for_return: new Error("find_purchase_for_return: Microsoft_Dynamics_Mcp_MultipleInvoicesForSalesOrder")
    }, {
        executeAsync: salesOrderLookup({
            receipts: [],
            invoices: [
                { Id: "CIV-012526", SalesType: "Sales", InvoiceDate: new Date("2026-12-02T00:00:00Z"), Amount: 55.83, CurrencyCode: "USD" },
                { Id: "CIV-012600", SalesType: "ReturnItem", InvoiceDate: new Date("2026-12-03T00:00:00Z"), Amount: -24.4 },
                { Id: "CIV-012525", SalesType: "Sales", InvoiceDate: "2026-12-02T00:00:00Z", Amount: 24.4, CurrencyCode: "USD" },
                { Id: "CIV-012599", SalesType: "Sales", InvoiceDate: new Date("1900-01-01T00:00:00Z") },
                { Id: " ", SalesType: "Sales" }
            ]
        }, requests)
    });

    const { receipt, summary, prompts } = await helpers.showReturnPurchaseAsync(context, {
        orderReference: "012827", returnLines: [{ lineNumber: 1, quantity: 1 }]
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(requests.map((request) => request.receiptId || request.salesId), ["012827", "012827"]);
    assert.ok(requests[0] instanceof SearchSalesTransactionsByReceiptIdRequest);
    assert.ok(requests[1] instanceof GetInvoicesBySalesIdRequest);
    assert.equal(receipt.orderReference, "012827");
    assert.equal("salesId" in receipt, false);
    assert.deepEqual(receipt.invoiceChoices, [
        { invoiceId: "CIV-012525", invoiceDate: "2026-12-02T00:00:00.000Z", amount: 24.4, currencyCode: "USD" },
        { invoiceId: "CIV-012526", invoiceDate: "2026-12-02T00:00:00.000Z", amount: 55.83, currencyCode: "USD" },
        { invoiceId: "CIV-012599", invoiceDate: undefined, amount: undefined, currencyCode: undefined }
    ]);
    assert.deepEqual(receipt.lines, []);
    assert.deepEqual(receipt.proposedLines, []);
    assert.equal(receipt.proposalNotes.length, 1);
    assert.match(summary, /Sales order 012827 has 3 invoices \(CIV-012525, CIV-012526, CIV-012599\).*Nothing has been returned/);
    assert.deepEqual(prompts, ["Start a return for another receipt"]);
});

test("a receipt of a sales order with more than one invoice lists that sales order's invoices", async () => {
    const multiple = () => new Error("find_purchase_for_return: Microsoft_Dynamics_Mcp_MultipleInvoicesForSalesOrder");
    const invoices = [
        { Id: "CIV-012525", SalesType: "Sales", Amount: 24.4, CurrencyCode: "USD" },
        { Id: "CIV-012526", SalesType: "Sales", Amount: 55.83, CurrencyCode: "USD" }
    ];

    const requests = [];
    const byHeader = createReturnTools({ find_purchase_for_return: multiple() }, {
        executeAsync: salesOrderLookup({ receipts: [{ Id: "T-1", SalesId: " 012827 " }], invoices }, requests)
    });
    const { receipt, summary } = await byHeader.helpers.showReturnPurchaseAsync(byHeader.context, { orderReference: "RCPT-77" });
    assert.equal(requests[0].receiptId, "RCPT-77");
    assert.equal(requests[0].top, 2);
    assert.equal(requests[1].salesId, "012827");
    assert.equal(requests.length, 2);
    assert.equal(receipt.orderReference, "RCPT-77");
    assert.equal(receipt.salesId, "012827");
    assert.deepEqual(receipt.invoiceChoices.map((choice) => choice.invoiceId), ["CIV-012525", "CIV-012526"]);
    assert.match(summary, /Sales order 012827 \(receipt RCPT-77\) has 2 invoices \(CIV-012525, CIV-012526\)/);

    const detailRequests = [];
    const byDetails = createReturnTools({ find_purchase_for_return: multiple() }, {
        executeAsync: salesOrderLookup({ receipts: [{ Id: "T-1" }], details: { Id: "T-1", SalesId: "012827" }, invoices }, detailRequests)
    });
    const fromDetails = await byDetails.helpers.findReturnPurchaseAsync(byDetails.context, "RCPT-77");
    assert.equal(detailRequests[1].transactionId, "T-1");
    assert.equal(detailRequests[1].searchLocation, proxyEntities.SearchLocation.All);
    assert.equal(detailRequests[2].salesId, "012827");
    assert.equal(fromDetails.salesId, "012827");
});

test("when a sales order's invoices can't be read, the tool's guidance is shown", async () => {
    const multiple = () => new Error("find_purchase_for_return: Microsoft_Dynamics_Mcp_MultipleInvoicesForSalesOrder");
    const rejectsWithGuidance = (promise) => assert.rejects(promise,
        (error) => error.code === "MultipleInvoicesForSalesOrder" && /Enter the invoice number/.test(error.message));

    const warnings = [];
    const failing = createReturnTools({ find_purchase_for_return: multiple() }, {
        executeAsync: salesOrderLookup({ receipts: [], invoices: new Error("Not authorized") }, []),
        logWarning: (message) => warnings.push(message)
    });
    await rejectsWithGuidance(failing.helpers.findReturnPurchaseAsync(failing.context, "012827"));
    assert.match(warnings[0], /couldn't read the invoices of sales order 012827/);

    const single = createReturnTools({ find_purchase_for_return: multiple() }, {
        executeAsync: salesOrderLookup({ receipts: [], invoices: [{ Id: "CIV-1", SalesType: "Sales" }] }, [])
    });
    await rejectsWithGuidance(single.helpers.findReturnPurchaseAsync(single.context, "012827"));

    const searchWarnings = [];
    const searchRequests = [];
    const searchFails = createReturnTools({ find_purchase_for_return: multiple() }, {
        executeAsync: salesOrderLookup({
            receipts: new Error("Not authorized"), invoices: [{ Id: "CIV-1", SalesType: "Sales" }, { Id: "CIV-2", SalesType: "Sales" }]
        }, searchRequests),
        logWarning: (message) => searchWarnings.push(message)
    });
    const fallback = await searchFails.helpers.findReturnPurchaseAsync(searchFails.context, "012827");
    assert.match(searchWarnings[0], /couldn't look up 012827 as a receipt/);
    assert.equal(searchRequests[1].salesId, "012827");
    assert.equal(fallback.invoiceChoices.length, 2);

    const detailWarnings = [];
    const invoiceReads = [];
    const detailsFail = createReturnTools({ find_purchase_for_return: multiple() }, {
        executeAsync: salesOrderLookup({ receipts: [{ Id: "T-1" }], details: new Error("Not found"), invoices: [] }, invoiceReads),
        logWarning: (message) => detailWarnings.push(message)
    });
    await rejectsWithGuidance(detailsFail.helpers.findReturnPurchaseAsync(detailsFail.context, "RCPT-77"));
    assert.match(detailWarnings[0], /couldn't read the sales order of receipt RCPT-77/);
    assert.equal(invoiceReads.some((request) => request instanceof GetInvoicesBySalesIdRequest), false);
});

test("bad references, lines and emails are rejected before any returns tool is called", async () => {
    const { helpers, context, calls } = createReturnTools({});
    const rejectsWith = (promise, code) => assert.rejects(promise, (error) => error.code === code);

    await rejectsWith(helpers.findReturnPurchaseAsync(context, "  "), "InvalidOrderReference");
    await rejectsWith(helpers.findReturnPurchaseAsync(context, "x".repeat(51)), "InvalidOrderReference");
    await rejectsWith(helpers.createReturnCartAsync(context, "R-1", []), "InvalidReturnLines");
    await rejectsWith(helpers.createReturnCartAsync(context, "R-1",
        [{ lineNumber: 1, quantity: 1 }, { lineNumber: 1, quantity: 1 }]), "InvalidReturnLines");
    await rejectsWith(helpers.createReturnCartAsync(context, "R-1", [{ lineNumber: 1, quantity: 0 }]), "InvalidQuantity");
    await rejectsWith(helpers.createReturnCartAsync(context, "R-1",
        [{ lineNumber: 1, quantity: 1, reasonCodeInput: "x".repeat(101) }]), "InvalidReasonCodeInput");
    await rejectsWith(helpers.processReturnRefundAsync(context, "CART-1", 0), "InvalidRefundAmount");
    await rejectsWith(helpers.processReturnRefundAsync(context, "CART-1", 10, "not-an-email"), "InvalidEmail");
    await rejectsWith(helpers.processReturnRefundAsync(context, "CART-1", 10, `${"a".repeat(75)}@x.com`), "InvalidEmail");
    await rejectsWith(helpers.suspendReturnCartAsync(context, " "), "InvalidCartId");
    assert.equal(calls.length, 0);
});

test("a return cart is created with the cleaned lines and maps Commerce's positive amounts", async () => {
    const { helpers, context, calls } = createReturnTools({ create_return_cart: returnCart });
    const cart = await helpers.createReturnCartAsync(context, "R-1001",
        [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT", subReasonCodeId: " ", reasonCodeInput: "" }]);

    assert.deepEqual(calls[0].args, { orderReference: "R-1001", lines: [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }] });
    assert.deepEqual(calls[0].options, { includeChannelId: false });
    assert.equal(cart.refundDue, 129.875);
    assert.deepEqual(cart.refundToCards, [{ tenderTypeName: "Visa", cardTypeId: "VISA", cardLast4: "4242" }]);

    await helpers.createReturnCartAsync(context, "R-1001", [{ lineNumber: 3, quantity: 1 }], "CART-1");
    assert.equal(calls[1].args.cartId, "CART-1");
});

test("the refund sends the cart's exact refund due and never throws once Commerce answered", async () => {
    const { helpers, context, calls } = createReturnTools({ process_return_refund: { cartId: "CART-1", refunds: "unexpected" } });
    const outcome = await helpers.processReturnRefundAsync(context, "CART-1", 129.875, " shopper@contoso.com ");

    assert.deepEqual(calls[0].args, { cartId: "CART-1", expectedRefundAmount: 129.875, receiptEmail: "shopper@contoso.com" });
    assert.deepEqual(calls[0].options, { includeChannelId: false });
    assert.equal(outcome.isCompleted, false);
    assert.deepEqual(outcome.refunds, []);
});

test("returns tool errors keep their code and read as guidance for the associate", async () => {
    const failures = {
        "process_return_refund: Microsoft_Dynamics_Mcp_RefundStatusUnknown: CART-1": ["RefundStatusUnknown", /Don't refund again/],
        "process_return_refund: Microsoft_Dynamics_Mcp_ReturnCheckoutFailedAfterRefund": ["ReturnCheckoutFailedAfterRefund", /Finish the return/],
        "process_return_refund: Microsoft_Dynamics_Mcp_DownstreamOperationFailed: Microsoft_Dynamics_Commerce_Runtime_X: Tax setup is missing.":
            ["DownstreamOperationFailed", /^Commerce reported: Tax setup is missing\.$/]
    };
    for (const [message, [code, text]] of Object.entries(failures)) {
        const { helpers, context } = createReturnTools({ process_return_refund: new Error(message) });
        await assert.rejects(helpers.processReturnRefundAsync(context, "CART-1", 10), (error) => {
            assert.equal(error.code, code);
            assert.match(error.message, text);
            return true;
        });
    }

    const { helpers, context } = createReturnTools({ process_return_refund: new Error("The store tools answered 502 Bad Gateway.") });
    await assert.rejects(helpers.processReturnRefundAsync(context, "CART-1", 10), (error) => {
        assert.equal(error.code, undefined);
        assert.match(error.message, /Don't refund again.*502 Bad Gateway/);
        return true;
    });
});

test("the store MCP client leaves channelId out when asked, without reading the register", async () => {
    class DeviceRequest {}
    const requests = [];
    const bodies = [];
    const client = loadModule("StoreMcpClient.ts", {
        "./PosSession": posSession,
        "PosApi/Entities": {},
        "PosApi/Consume/Device": { GetAuthenticationTokenClientRequest: class {}, GetDeviceConfigurationClientRequest: DeviceRequest },
        "PosApi/Consume/Shifts": { GetCurrentShiftClientRequest: class {} },
        "PosApi/TypeExtensions": { StringExtensions: stringExtensions }
    });
    const context = {
        logger: { getNewCorrelationId: () => "c", logError() {}, logInformational() {} },
        runtime: { executeAsync: async (request) => {
            requests.push(request);
            return request instanceof DeviceRequest
                ? { canceled: false, data: { result: { TerminalId: "T1", StoreNumber: "S1", ChannelId: 77 } } }
                : { canceled: false, data: { result: { token: "token", tokenType: "Bearer" } } };
        } }
    };
    const previousFetch = global.fetch;
    const previousWindow = global.window;
    global.window = {};
    global.fetch = async (url, init) => {
        bodies.push(JSON.parse(init.body).params.arguments);
        return { ok: true, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { ok: true } } }) };
    };
    client.setStoreMcpEndpoint("https://rs.contoso.com/mcp/store");
    try {
        await client.callStoreToolAsync(context, "find_purchase_for_return", { orderReference: "R-1" }, undefined, { includeChannelId: false });
        assert.deepEqual(bodies[0], { orderReference: "R-1" });
        assert.equal(requests.some((request) => request instanceof DeviceRequest), false);

        await client.callStoreToolAsync(context, "get_store_shifts", {});
        assert.deepEqual(bodies[1], { channelId: 77 });
    } finally {
        global.fetch = previousFetch;
        global.window = previousWindow;
    }
});

test("the catalogue offers showReturnPurchase with a required, bounded order reference", () => {
    const catalogue = loadModule("posActionCatalogue.ts", {
        "./ShiftCashHelper": {},
        "PosApi/Entities": {},
        "./CustomerOrderHelper": {},
        "./ShipCartHelper": {},
        "./CartPlanHelper": {},
        "./CustomerOrderLookup": {},
        "./ProductDetailsNavigation": {},
        "./ReturnsHelper": { MAX_ORDER_REFERENCE_LENGTH: 50, MAX_RETURN_LINES: 100, MAX_REASON_CODE_INPUT_LENGTH: 100 }
    });
    const definition = catalogue.findActionDefinition({ action: "showReturnPurchase", details: { orderReference: "R-1" } });
    assert.equal(definition.name, "showReturnPurchase");
    assert.ok(catalogue.getSupportedActionNames().includes("showReturnPurchase"));
    assert.deepEqual(definition.parametersSchema.required, ["orderReference"]);
    assert.equal(definition.parametersSchema.properties.orderReference.maxLength, 50);
    assert.deepEqual(definition.parametersSchema.properties.returnLines.items.required, ["lineNumber", "quantity"]);
    assert.match(definition.description, /never call create_return_cart, process_return_refund or suspend_return_cart yourself/);
});

test("return callbacks from a previous POS session cannot start store operations", async () => {
    const { helpers, context, calls } = createReturnTools({});
    const operations = helpers.createReturnOperations(context);
    posSession.resetPosSession();
    await assert.rejects(operations.findPurchaseAsync("R-1"), /POS session changed/);
    await assert.rejects(operations.createReturnCartAsync("R-1", [{ lineNumber: 1, quantity: 1 }]), /POS session changed/);
    await assert.rejects(operations.processReturnRefundAsync("CART-1", 10), /POS session changed/);
    await assert.rejects(operations.suspendReturnCartAsync("CART-1"), /POS session changed/);
    assert.deepEqual(calls, []);
});

test("a session change during store-tool authentication prevents sending the request", async () => {
    const client = loadModule("StoreMcpClient.ts", {
        "./PosSession": posSession,
        "PosApi/Consume/Device": { GetAuthenticationTokenClientRequest: class {} },
        "PosApi/Consume/Shifts": {},
        "PosApi/TypeExtensions": { StringExtensions: stringExtensions }
    });
    let resolveToken;
    const context = {
        logger: { getNewCorrelationId: () => "c", logError() {} },
        runtime: { executeAsync: () => new Promise(resolve => { resolveToken = resolve; }) }
    };
    const previousWindow = global.window;
    const previousFetch = global.fetch;
    let requests = 0;
    global.window = {};
    global.fetch = async () => { requests++; assert.fail("A stale session cannot send a store-tool request."); };
    client.setStoreMcpEndpoint("https://rs.contoso.com/mcp/store");
    try {
        const pending = client.callStoreToolAsync(context, "process_return_refund", {}, undefined, { includeChannelId: false });
        posSession.resetPosSession();
        resolveToken({ canceled: false, data: { result: { token: "token" } } });
        await assert.rejects(pending, /POS session changed/);
        assert.equal(requests, 0);
    } finally {
        global.window = previousWindow;
        global.fetch = previousFetch;
    }
});

test("a session change while a return is being resumed cannot navigate the next session", async () => {
    let resume;
    const navigations = [];
    const { helpers, context } = createReturnTools({}, {
        executeAsync: () => new Promise(resolve => { resume = resolve; }),
        navigateToPOSView: view => navigations.push(view)
    });
    const pending = helpers.openSuspendedReturnInPosAsync(context, "CART-1");
    posSession.resetPosSession();
    resume({ canceled: false, data: {} });
    await assert.rejects(pending, /POS session changed/);
    assert.deepEqual(navigations, []);
});

test("hiding the POS panel invalidates the signed-out operator's return callbacks", async () => {
    const { helpers, context, calls } = createReturnTools({});
    const operations = helpers.createReturnOperations(context);
    const host = loadModule("SideChatPanelHost.ts", {
        "ContosoSideChat": { clearPosError() {}, clearShiftAlerts() {} },
        "../Agent/ShiftCashHelper": {},
        "../Agent/ShiftAlertScheduler": { stopShiftAlerts() {} },
        "PosApi/Consume/Formatters": {},
        "../Agent/CsuAgentSideChatClient": {},
        "../Agent/CartSuggestionScheduler": { resetCartSuggestions() {} },
        "../Agent/PosActionExecutor": {},
        "../Agent/ProductFacetResolver": {},
        "../Agent/ProductSaleHelper": {},
        "../Agent/CustomerOrderLookup": { resetCustomerOrderLookup() {} },
        "../Agent/ProductDetailsNavigation": {},
        "../Agent/ReturnsHelper": {},
        "../Agent/PosSession": posSession
    }, path.join(sampleRoot, "Pos", "Extend", "Triggers"));
    host.hideSideChatPanel();
    await assert.rejects(operations.processReturnRefundAsync("CART-1", 10), /POS session changed/);
    assert.deepEqual(calls, []);
});

/** Finds the value of the option with the given text among a select's children, including grouped options. */
function findOptionValue(children, text) {
    for (const child of [].concat(children)) {
        if (Array.isArray(child)) {
            const nested = findOptionValue(child, text);
            if (nested !== undefined) { return nested; }
        } else if (child && typeof child === "object" && child.props) {
            if (child.type === "option" && [].concat(child.props.children).join("") === text) { return child.props.value; }
            const nested = child.props.children === undefined ? undefined : findOptionValue(child.props.children, text);
            if (nested !== undefined) { return nested; }
        }
    }
    return undefined;
}

/** Loads the return card with state that survives re-renders and buttons the test can press. */
function createCardHarness() {
    const state = [];
    let stateIndex = 0;
    let buttons = [];
    let selects = [];
    let quantityBoxes = [];
    const cards = loadModule("ReturnCards.tsx", {
        react: { ...React, useState: (initial) => {
            const index = stateIndex++;
            if (!(index in state)) { state[index] = typeof initial === "function" ? initial() : initial; }
            return [state[index], (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
        } },
        "@fluentui/react-components": { ...fluent, Button: (props) => {
            buttons.push(props);
            return React.createElement(fluent.Button, props);
        }, Select: (props) => {
            selects.push(props);
            return React.createElement(fluent.Select, props);
        }, SpinButton: (props) => {
            quantityBoxes.push(props);
            return React.createElement(fluent.SpinButton, props);
        } },
        "@fluentui/react-icons": icons
    }, panelRoot);
    return {
        cards,
        render(props) {
            stateIndex = 0;
            buttons = [];
            selects = [];
            quantityBoxes = [];
            return renderToStaticMarkup(React.createElement(cards.ReturnPurchaseCard, props));
        },
        /** Chooses the option with the given text in the card's nth select, as the associate does. */
        choose(index, text) {
            const select = selects[index];
            assert.ok(select, `No select ${index} among ${selects.length}.`);
            const value = findOptionValue(select.children, text);
            assert.ok(value !== undefined, `No "${text}" option in select ${index}.`);
            select.onChange({}, { value });
        },
        /** The value the card's nth select shows. */
        selectValue: (index) => selects[index].value,
        /** Types into the card's nth quantity box without leaving it, as the associate does before pressing a button. */
        typeQuantity(index, text) {
            const box = quantityBoxes[index];
            assert.ok(box, `No quantity box ${index} among ${quantityBoxes.length}.`);
            assert.ok(!box.disabled, `Quantity box ${index} is disabled.`);
            box.input.onChange({ target: { value: text } });
        },
        /** Steps the card's nth quantity box to a value with its up and down buttons. */
        spinQuantity(index, value) {
            const box = quantityBoxes[index];
            assert.ok(box, `No quantity box ${index} among ${quantityBoxes.length}.`);
            box.onChange({}, { value });
        },
        /** The quantity the card's nth quantity box shows, and whether it can be changed. */
        quantityBox: (index) => ({ value: quantityBoxes[index].displayValue, disabled: !!quantityBoxes[index].disabled }),
        /** Unmounts the card, as the panel does while it is closed; the next render mounts a new one. */
        remount() {
            state.length = 0;
        },
        async press(label) {
            const button = buttons.filter((candidate) => String([].concat(candidate.children).join("")).startsWith(label))[0];
            assert.ok(button, `No "${label}" button among: ${buttons.map((candidate) => [].concat(candidate.children).join("")).join(", ")}`);
            assert.ok(!button.disabled && !button.disabledFocusable, `"${label}" is disabled.`);
            button.onClick();
            await new Promise((resolve) => setImmediate(resolve));
        },
        /** Presses the button with the given accessible name, for buttons that share their text. */
        async pressNamed(name) {
            const button = buttons.filter((candidate) => candidate["aria-label"] === name)[0];
            assert.ok(button, `No button named "${name}".`);
            assert.ok(!button.disabled && !button.disabledFocusable, `"${name}" is disabled.`);
            button.onClick();
            await new Promise((resolve) => setImmediate(resolve));
        },
        labels: () => buttons.map((candidate) => [].concat(candidate.children).join("")),
        enabledLabels: () => buttons.filter((candidate) => !candidate.disabled && !candidate.disabledFocusable).map((candidate) => [].concat(candidate.children).join(""))
    };
}

function purchaseReceipt(overrides = {}) {
    const { helpers } = createReturnTools({});
    return { ...helpers.buildReturnPurchaseReceipt("R-1001", purchase), ...overrides };
}

test("the card checks each line's quantity and reason the way create_return_cart does, and 0 skips a line", () => {
    const { cards } = createCardHarness();
    const receipt = purchaseReceipt();
    const choice = (overrides) => ({ quantity: "1", reasonCodeId: "", subReasonCodeId: "", reasonCodeInput: "", ...overrides });
    const read = (overrides) => cards.readReturnSelection(receipt, { 1: choice(overrides) }, []);

    assert.deepEqual(read({}).problems, ["Choose a reason for returning Running shoe."]);
    assert.deepEqual(read({ reasonCodeId: "DAMAGED" }).problems, ['Choose a detail under "Damaged" for Running shoe.']);
    assert.deepEqual(read({ reasonCodeId: "OTHER" }).problems, ['Answer "What happened?" for Running shoe.']);
    assert.deepEqual(read({ reasonCodeId: "FIT", quantity: "3" }).problems, ["Only 2 of Running shoe can be returned."]);
    assert.deepEqual(read({ reasonCodeId: "FIT", quantity: "1.5" }).problems, ["Enter a whole number of Running shoe to return."]);
    assert.deepEqual(read({ reasonCodeId: "FIT", quantity: "-1" }).problems, ["Enter a quantity from 0 to 2 for Running shoe."]);
    assert.deepEqual(read({ quantity: "0" }), { lines: [], problems: [] }, "0 skips the line, so it needs no reason.");
    assert.deepEqual(read({ quantity: " " }), { lines: [], problems: [] }, "An empty box skips the line too.");
    assert.deepEqual(cards.readReturnSelection(receipt, { 1: choice({ quantity: "2" }), 3: choice({}) }, []).problems,
        ["Choose a reason for each item you're returning. 2 still need one."]);
    assert.deepEqual(read({ reasonCodeId: "DAMAGED", subReasonCodeId: "BOX", quantity: "2" }).lines,
        [{ lineNumber: 1, quantity: 2, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }]);
    assert.deepEqual(cards.readReturnSelection(receipt, { 1: choice({ reasonCodeId: "FIT" }) }, [1]).lines, []);
    assert.equal(cards.returnErrorCode(new Error("x: Microsoft_Dynamics_Mcp_CartSuspended: y")), "CartSuspended");
});

test("the card is read-only without operations and preselects the agent's proposal", async () => {
    const harness = createCardHarness();
    const readOnly = harness.render({ receipt: purchaseReceipt(), onPrompt() {} });
    assert.match(readOnly, /This card is read-only here/);
    assert.match(readOnly, /Final sale/);
    assert.doesNotMatch(readOnly, /Create return/);

    const { helpers } = createReturnTools({});
    const proposed = helpers.buildReturnPurchaseReceipt("R-1001", purchase, [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }]);
    const editable = createCardHarness();
    const props = { receipt: proposed, operations: {}, onPrompt() {} };
    const markup = editable.render(props);
    assert.match(markup, /Return items/);
    assert.match(markup, /Purchase R-1001/);
    assert.match(markup, /aria-current="step">Items \+ reason</);
    assert.match(markup, /Item \/ returnable/);
    assert.deepEqual([editable.quantityBox(0), editable.quantityBox(1)], [{ value: "1", disabled: false }, { value: "0", disabled: false }],
        "Running shoe starts at the proposed quantity, Water bottle at 0, and Socks, which can't be returned, has no box.");
    assert.deepEqual([editable.selectValue(1), editable.selectValue(2)], ["2", ""], "Running shoe starts with the proposed reason.");
    assert.ok(editable.enabledLabels().includes("Create return"));
    assert.equal(editable.labels().includes("Use selection"), false, "Quantities and reasons are one step.");
});

test("a purchase whose lines were all voided says there's nothing to return", () => {
    const { helpers } = createReturnTools({});
    const allVoided = helpers.buildReturnPurchaseReceipt("R-1001", {
        lines: [{ lineNumber: 1, name: "Gift bag", returnableQuantity: 0, totalAmount: 0, notReturnableReason: "Voided" }],
        reasonCodes: purchase.reasonCodes
    });
    const harness = createCardHarness();
    const markup = harness.render({ receipt: allVoided, operations: {}, onPrompt() {} });

    assert.match(markup, /Every line on this purchase was voided on the original sale, so there&#x27;s nothing to return\./);
    assert.doesNotMatch(markup, /Gift bag|Commerce found no lines/);
    assert.equal(harness.enabledLabels().includes("Create return"), false);
});

test("a sales order's invoices are chosen from, and Other invoice goes back to them", async () => {
    const reads = [];
    const salesOrder = {
        orderReference: "012827", lines: [], reasonCodes: [], proposedLines: [],
        invoiceChoices: [
            { invoiceId: "CIV-012525", invoiceDate: "2026-12-02T00:00:00.000Z", amount: 24.4, currencyCode: "USD" },
            { invoiceId: "CIV-012526", invoiceDate: "2026-12-02T00:00:00.000Z", amount: 55.83, currencyCode: "USD" }
        ]
    };
    const operations = {
        findPurchaseAsync: async (orderReference) => {
            reads.push(orderReference);
            return purchaseReceipt({ orderReference });
        }
    };
    const harness = createCardHarness();
    const props = { receipt: salesOrder, operations, onPrompt() {} };

    let markup = harness.render(props);
    assert.match(markup, /Sales order 012827 has 2 invoices\. Choose the one the items are on\./);
    assert.match(markup, /CIV-012525.*\$24\.40.*CIV-012526.*\$55\.83/s);
    assert.match(markup, /Choose invoice</);
    assert.doesNotMatch(markup, /Create return|Look up again/);

    await harness.pressNamed("Choose invoice CIV-012526");
    assert.deepEqual(reads, ["CIV-012526"]);
    markup = harness.render(props);
    assert.match(markup, /Purchase CIV-012526/);
    assert.match(markup, /Running shoe/);
    assert.ok(harness.labels().includes("Create return"));

    await harness.press("Other invoice");
    markup = harness.render(props);
    assert.match(markup, /Sales order 012827 has 2 invoices/);
    assert.equal(harness.labels().includes("Other invoice"), false);

    const byReceipt = createCardHarness();
    markup = byReceipt.render({ receipt: { ...salesOrder, orderReference: "RCPT-77", salesId: "012827" }, operations, onPrompt() {} });
    assert.match(markup, /Receipt RCPT-77 is on sales order 012827, which has 2 invoices\. Choose the one the items are on\./);
    assert.match(markup, />Sales order 012827</);
});

/** Creates the return from the card's selection. */
async function createFromSelection(harness, props) {
    harness.render(props);
    await harness.press("Create return");
}

test("creating the return sends the chosen lines, then the refund is confirmed before it runs", async () => {
    const writes = [];
    const operations = {
        createReturnCartAsync: async (orderReference, lines, cartId) => {
            writes.push({ op: "create", orderReference, lines, cartId });
            return returnCart;
        },
        processReturnRefundAsync: async (cartId, amount, email) => {
            writes.push({ op: "refund", cartId, amount, email });
            return {
                cartId, isCompleted: true, alreadyCompleted: false, refundedAmount: amount, remainingRefundDue: 0,
                refunds: [{ tenderTypeName: "Visa", maskedCardNumber: "4242", amount }], receiptId: "RCPT-9"
            };
        }
    };
    const { helpers } = createReturnTools({});
    const props = {
        receipt: helpers.buildReturnPurchaseReceipt("R-1001", purchase, [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }]),
        operations, onPrompt() {}
    };
    const harness = createCardHarness();
    await createFromSelection(harness, props);
    assert.deepEqual(writes, [{ op: "create", orderReference: "R-1001", lines: [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }], cartId: undefined }]);

    const review = harness.render(props);
    assert.match(review, /Review the return/);
    assert.match(review, /Visa ending 4242/);
    assert.match(review, /Nothing has been refunded/);
    await harness.press("Refund ");
    assert.equal(writes.length, 1, "Choosing to refund only asks for confirmation.");

    const confirm = harness.render(props);
    assert.match(confirm, /A refund can(&#x27;|')t be undone/);
    assert.doesNotMatch(confirm, /email/i, "The card doesn't ask for a receipt email.");
    await harness.press("Yes, refund");
    assert.deepEqual(writes[1], { op: "refund", cartId: "CART-1", amount: 129.875, email: undefined });

    const done = harness.render(props);
    assert.match(done, /Return complete/);
    assert.match(done, /RCPT-9/);
    assert.deepEqual(harness.labels(), []);
});

/** Puts a card at the refund confirmation and presses it once with the given failure. */
async function refundWith(failure, then) {
    const refunds = [];
    const operations = {
        processReturnRefundAsync: async (cartId, amount) => {
            refunds.push({ cartId, amount });
            if (refunds.length === 1) { throw failure; }
            return then(cartId, amount);
        }
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmRefund", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, refund");
    return { harness, props, refunds };
}

function codedError(code, message = `Failed with ${code}.`) {
    return Object.assign(new Error(message), { code });
}

test("an unknown refund stops the card without another refund", async () => {
    for (const failure of [codedError("RefundStatusUnknown"), codedError("RefundIncompleteAfterPartialRefund"), new Error("Network down")]) {
        const { harness, props, refunds } = await refundWith(failure, () => assert.fail("must not refund again"));
        const markup = harness.render(props);
        assert.match(markup, /Return needs attention/);
        assert.match(markup, /Check payment/);
        assert.equal(harness.labels().some((label) => /refund|Finish/i.test(label)), false);
        assert.equal(refunds.length, 1);
    }
});

test("a refund that went through but didn't finish is finished once with the same cart and amount", async () => {
    const { harness, props, refunds } = await refundWith(codedError("ReturnCheckoutFailedAfterRefund"), (cartId, amount) => ({
        cartId, isCompleted: true, alreadyCompleted: true, refundedAmount: amount, remainingRefundDue: 0, refunds: []
    }));
    assert.match(harness.render(props), /Finish the return/);
    await harness.press("Finish return");
    assert.deepEqual(refunds, [{ cartId: "CART-1", amount: 129.875 }, { cartId: "CART-1", amount: 129.875 }]);
    const done = harness.render(props);
    assert.match(done, /refunded on the earlier try, so nothing was refunded again/);
    assert.doesNotMatch(done, /Refunded \$/);
});

test("a first refund that Commerce reports already completed still says what was refunded", async () => {
    const operations = {
        processReturnRefundAsync: async (cartId, amount) => ({
            cartId, isCompleted: true, alreadyCompleted: true, refundedAmount: amount, remainingRefundDue: 0, refunds: []
        })
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmRefund", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, refund");
    const markup = harness.render(props);
    assert.match(markup, /Refunded \$129\.88\. The return is complete\./);
    assert.doesNotMatch(markup, /nothing was refunded again/);
});

test("closing and reopening the panel keeps the return where it was", async () => {
    const operations = { createReturnCartAsync: async () => returnCart };
    const { helpers } = createReturnTools({});
    const props = {
        receipt: helpers.buildReturnPurchaseReceipt("R-1001", purchase, [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }]),
        operations, onPrompt() {}
    };
    const harness = createCardHarness();
    await createFromSelection(harness, props);
    harness.remount();
    const reopened = harness.render(props);
    assert.match(reopened, /Review the return/);
    assert.match(reopened, /Visa ending 4242/);
    assert.equal(harness.labels().includes("Create return"), false);
});

test("ending the POS session clears return cards, including late completions from the old session", async () => {
    let finish;
    const operations = { createReturnCartAsync: () => new Promise(resolve => { finish = resolve; }) };
    const { helpers } = createReturnTools({});
    const props = {
        receipt: helpers.buildReturnPurchaseReceipt("R-1001", purchase, [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }]),
        operations, onPrompt() {}
    };
    const harness = createCardHarness();
    await createFromSelection(harness, props);
    harness.cards.resetReturnCards();
    harness.remount();
    const fresh = harness.render(props);
    assert.match(fresh, /Return items/);
    assert.doesNotMatch(fresh, /already had a return in progress/);

    finish(returnCart);
    await new Promise(resolve => setImmediate(resolve));
    harness.remount();
    const newCard = harness.render({ ...props, receipt: purchaseReceipt() });
    assert.match(newCard, /Return items/);
    assert.doesNotMatch(newCard, /Review the return|already had a return in progress/);
});

test("a refund still running when the panel closes shows its answer when the panel reopens", async () => {
    let finish;
    const refunds = [];
    const operations = {
        processReturnRefundAsync: (cartId, amount) => {
            refunds.push(cartId);
            return new Promise((resolve) => {
                finish = () => resolve({ cartId, isCompleted: true, alreadyCompleted: false, refundedAmount: amount, remainingRefundDue: 0, refunds: [], receiptId: "RCPT-9" });
            });
        }
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmRefund", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, refund");
    harness.remount();
    const running = harness.render(props);
    assert.match(running, /Refunding/);
    assert.deepEqual(harness.enabledLabels(), [], "Nothing can be pressed while the refund runs.");

    finish();
    await new Promise((resolve) => setImmediate(resolve));
    harness.remount();
    const done = harness.render(props);
    assert.match(done, /Return complete/);
    assert.match(done, /RCPT-9/);
    assert.deepEqual(refunds, ["CART-1"]);
});

test("a new card for a purchase whose refund isn't settled continues that return instead of starting another", async () => {
    const stopped = await refundWith(codedError("RefundStatusUnknown"), () => assert.fail("must not refund again"));
    stopped.harness.remount();
    const again = stopped.harness.render({ ...stopped.props, receipt: purchaseReceipt(), initialStep: undefined, initialCart: undefined });
    assert.match(again, /Return needs attention/);
    assert.match(again, /already had a return in progress/);
    assert.equal(stopped.harness.labels().some((label) => /Create return|refund|Finish/i.test(label)), false);

    const pending = await refundWith(codedError("ReturnCheckoutFailedAfterRefund"), (cartId, amount) => ({
        cartId, isCompleted: true, alreadyCompleted: true, refundedAmount: amount, remainingRefundDue: 0, refunds: []
    }));
    pending.harness.remount();
    const newProps = { ...pending.props, receipt: purchaseReceipt(), initialStep: undefined, initialCart: undefined };
    assert.match(pending.harness.render(newProps), /Finish the return/);
    await pending.harness.press("Finish return");
    assert.deepEqual(pending.refunds, [{ cartId: "CART-1", amount: 129.875 }, { cartId: "CART-1", amount: 129.875 }]);
    assert.match(pending.harness.render(newProps), /refunded on the earlier try/);

    pending.harness.remount();
    const fresh = pending.harness.render({ ...newProps, receipt: purchaseReceipt() });
    assert.match(fresh, /Return items/, "Once the return is finished, a new card starts a new return.");
    assert.doesNotMatch(fresh, /already had a return in progress/);
});

test("a second card for the same purchase can't create another return cart", async () => {
    const creates = [];
    const operations = { createReturnCartAsync: async (orderReference) => { creates.push(orderReference); return returnCart; } };
    const { helpers } = createReturnTools({});
    const proposal = [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }];
    const first = { receipt: helpers.buildReturnPurchaseReceipt("R-1001", purchase, proposal), operations, onPrompt() {} };
    const second = { receipt: helpers.buildReturnPurchaseReceipt("r-1001 ", purchase, proposal), operations, onPrompt() {} };
    const harness = createCardHarness();
    harness.render(first);
    harness.remount();
    await createFromSelection(harness, second);
    harness.remount();
    await createFromSelection(harness, first);
    assert.equal(creates.length, 1);
    assert.match(harness.render(first), /Another card already started a return for this purchase/);
});

test("a second card can't create a return cart while another card's create is still running", async () => {
    let finish;
    const creates = [];
    const operations = {
        createReturnCartAsync: (orderReference) => {
            creates.push(orderReference);
            return new Promise((resolve) => { finish = () => resolve(returnCart); });
        }
    };
    const { helpers } = createReturnTools({});
    const proposal = [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }];
    const first = { receipt: helpers.buildReturnPurchaseReceipt("R-1001", purchase, proposal), operations, onPrompt() {} };
    const second = { receipt: helpers.buildReturnPurchaseReceipt("R-1001", purchase, proposal), operations, onPrompt() {} };
    const harness = createCardHarness();
    harness.render(second);
    harness.remount();
    await createFromSelection(harness, first);
    harness.remount();
    await createFromSelection(harness, second);
    assert.equal(creates.length, 1);
    assert.match(harness.render(second), /Another card already started a return for this purchase/);
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    harness.remount();
    assert.match(harness.render(first), /Review the return/);
});

test("a refund rejected before any money moved goes back to the review to try again", async () => {
    const { harness, props, refunds } = await refundWith(codedError("RefundAmountChanged", "The refund changed."), () => assert.fail());
    const markup = harness.render(props);
    assert.match(markup, /Review the return/);
    assert.match(markup, /The refund changed\./);
    assert.ok(harness.labels().some((label) => label.startsWith("Refund ")));
    assert.equal(refunds.length, 1);
});

test("a refund that Commerce reports incomplete is not offered again", async () => {
    const operations = {
        processReturnRefundAsync: async (cartId) => ({
            cartId, isCompleted: false, alreadyCompleted: false, refundedAmount: 50, remainingRefundDue: 79.875, refunds: []
        })
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmRefund", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, refund");
    const markup = harness.render(props);
    assert.match(markup, /The refund isn(&#x27;|')t complete/);
    assert.equal(harness.labels().some((label) => /refund/i.test(label)), false);
});

test("suspending confirms first and then shows the receipt to recall in POS", async () => {
    const suspends = [];
    const operations = {
        suspendReturnCartAsync: async (cartId) => {
            suspends.push(cartId);
            return { cartId, isSuspended: true, suspendedReceiptId: "SUSP-7", refundDue: 129.875, lineCount: 1 };
        }
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "review", initialCart: returnCart };
    harness.render(props);
    assert.equal(harness.labels().includes("Finish in POS"), false, "Without a way to open the return in POS there is no Finish in POS.");
    await harness.press("Suspend");
    assert.deepEqual(suspends, []);
    assert.match(harness.render(props), /Nothing is refunded/);
    await harness.press("Yes, suspend it");
    assert.deepEqual(suspends, ["CART-1"]);
    assert.match(harness.render(props), /Recall receipt SUSP-7 in POS/);
    assert.deepEqual(harness.labels(), []);
});

test("Reason for all gives every returnable line one reason, and a line can then have its own", () => {
    const { cards } = createCardHarness();
    const receipt = purchaseReceipt();
    const none = { reasonCodeId: "", subReasonCodeId: "", reasonCodeInput: "" };
    const choices = { 1: { quantity: "2", ...none }, 2: { quantity: "0", ...none }, 3: { quantity: "0", ...none } };

    const all = cards.applyReasonToAll(receipt, choices, [], { ...none, reasonCodeId: "FIT" });
    assert.deepEqual([all[1].reasonCodeId, all[2].reasonCodeId, all[3].reasonCodeId], ["FIT", "", "FIT"],
        "Every line that can be returned gets the reason, including one still at 0.");
    assert.equal(all[1].quantity, "2");
    assert.deepEqual(cards.commonReturnReason(receipt, all, []), { ...none, reasonCodeId: "FIT" });

    const own = { ...all, 3: { ...all[3], quantity: "1", reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" } };
    assert.deepEqual(cards.commonReturnReason(receipt, own, []), none, "Reason for all shows none once the lines differ.");
    assert.deepEqual(cards.readReturnSelection(receipt, own, []).lines, [
        { lineNumber: 1, quantity: 2, reasonCodeId: "FIT" },
        { lineNumber: 3, quantity: 1, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }
    ]);
    assert.deepEqual(cards.commonReturnReason(receipt, own, [3]), { ...none, reasonCodeId: "FIT" }, "Lines already on the return don't count.");

    const reset = cards.applyReasonToAll(receipt, own, [], { ...none, reasonCodeId: "OTHER" });
    assert.deepEqual([reset[1].reasonCodeId, reset[3].reasonCodeId, reset[3].subReasonCodeId], ["OTHER", "OTHER", ""]);
    assert.deepEqual(cards.readReturnSelection(receipt, reset, []).problems,
        ['Answer "What happened?" for Running shoe.', 'Answer "What happened?" for Water bottle.']);
});

test("the agent's proposal starts each line with its own quantity and reason, and All returnable fills in every quantity", () => {
    const { cards } = createCardHarness();
    const receipt = purchaseReceipt({ proposedLines: [
        { lineNumber: 1, quantity: 1, reasonCodeId: "FIT" },
        { lineNumber: 3, quantity: 1, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }
    ] });
    const choices = cards.initialReturnChoices(receipt);
    assert.deepEqual(choices[1], { quantity: "1", reasonCodeId: "FIT", subReasonCodeId: "", reasonCodeInput: "" });
    assert.equal(choices[2].quantity, "0");
    assert.deepEqual(cards.readReturnSelection(receipt, choices, []).lines, [
        { lineNumber: 1, quantity: 1, reasonCodeId: "FIT" },
        { lineNumber: 3, quantity: 1, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }
    ]);

    const unproposed = cards.initialReturnChoices(purchaseReceipt({ proposedLines: [{ lineNumber: 1, quantity: 1, reasonCodeId: "FIT" }] }));
    assert.deepEqual([unproposed[3].quantity, unproposed[3].reasonCodeId], ["0", ""], "A line the agent didn't propose starts at 0 with no reason.");
    const onlyLine = purchaseReceipt({ proposedLines: [], lines: purchaseReceipt().lines.filter((line) => line.lineNumber !== 3) });
    assert.equal(cards.initialReturnChoices(onlyLine)[1].quantity, "2", "The only returnable line starts with all of it.");

    const all = cards.chooseAllReturnable(receipt, { 1: { ...choices[1], quantity: "0" } }, [3]);
    assert.deepEqual([all[1].quantity, all[1].reasonCodeId], ["2", "FIT"]);
    assert.equal(all[2], undefined, "A line that can't be returned isn't changed.");
    assert.equal(all[3], undefined, "A line already on the return isn't changed.");
});

test("quantities and reasons are set together on each line, and Create return follows what is typed", async () => {
    const writes = [];
    const operations = { createReturnCartAsync: async (orderReference, lines) => { writes.push(lines); return returnCart; } };
    const props = { receipt: purchaseReceipt({ proposedLines: [] }), operations, onPrompt() {} };
    const harness = createCardHarness();
    assert.match(harness.render(props), /Set a quantity for at least one item\./);
    assert.deepEqual([harness.quantityBox(0).value, harness.quantityBox(1).value], ["0", "0"]);
    assert.equal(harness.enabledLabels().includes("Create return"), false);

    // Quantity boxes: Running shoe, then Water bottle. Selects: Reason for all, then Running shoe, then Water bottle.
    harness.typeQuantity(0, "3");
    assert.match(harness.render(props), /Only 2 of Running shoe can be returned\./);
    harness.typeQuantity(0, "2");
    assert.match(harness.render(props), /Choose a reason for returning Running shoe\./);
    harness.spinQuantity(1, 1);
    assert.match(harness.render(props), /Choose a reason for each item you(&#x27;|')re returning\. 2 still need one\./);

    harness.choose(0, "Doesn't fit");
    harness.render(props);
    assert.deepEqual([harness.selectValue(0), harness.selectValue(1), harness.selectValue(2)], ["2", "2", "2"]);
    harness.choose(2, "Box damaged");
    harness.render(props);
    assert.deepEqual([harness.selectValue(0), harness.selectValue(1), harness.selectValue(2)], ["", "2", "0.0"],
        "Reason for all shows none once one line has its own reason.");
    harness.typeQuantity(1, "0");
    harness.render(props);
    assert.equal(harness.selectValue(0), "2", "A line set to 0 isn't returned, so its reason doesn't count.");
    harness.typeQuantity(1, "1");
    harness.render(props);
    await harness.press("Create return");
    assert.deepEqual(writes, [[
        { lineNumber: 1, quantity: 2, reasonCodeId: "FIT" },
        { lineNumber: 3, quantity: 1, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }
    ]]);
});

test("one reason list groups each reason's details under it, so a single choice sets the reason and its detail", async () => {
    const writes = [];
    const operations = { createReturnCartAsync: async (orderReference, lines) => { writes.push(lines); return returnCart; } };
    const props = { receipt: purchaseReceipt({ proposedLines: [{ lineNumber: 1, quantity: 1 }] }), operations, onPrompt() {} };
    const harness = createCardHarness();
    const reason = harness.render(props);
    assert.match(reason, /<optgroup label="Damaged"><option value="0\.0">Box damaged<\/option><\/optgroup>/);
    assert.match(reason, /<option value="2">Doesn&#x27;t fit<\/option>/);
    assert.doesNotMatch(reason, /Choose a detail|>Damaged<\/option>/, "A reason with details isn't an option of its own, and there's no second list.");

    // Select 0 is Reason for all, then one per returnable line: Running shoe, then Water bottle.
    harness.choose(1, "Other");
    assert.match(harness.render(props), /What happened\?/);
    harness.choose(1, "Box damaged");
    const chosen = harness.render(props);
    assert.match(chosen, /<option value="0\.0" selected="">Box damaged/);
    assert.doesNotMatch(chosen, /What happened\?/);
    await harness.press("Create return");
    assert.deepEqual(writes, [[{ lineNumber: 1, quantity: 1, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }]]);
});

test("a line's reason that still needs a detail says so in its list", async () => {
    const writes = [];
    const operations = { createReturnCartAsync: async (orderReference, lines) => { writes.push(lines); return returnCart; } };
    const props = {
        receipt: purchaseReceipt({ proposedLines: [
            { lineNumber: 1, quantity: 1, reasonCodeId: "FIT" },
            { lineNumber: 3, quantity: 1, reasonCodeId: "DAMAGED" }
        ] }),
        operations, onPrompt() {}
    };
    const harness = createCardHarness();
    const markup = harness.render(props);
    assert.match(markup, /<option value="0\." disabled="" selected="">Damaged: choose a detail<\/option>/);
    assert.match(markup, /Choose a detail under &quot;Damaged&quot; for Water bottle\./);
    assert.equal(harness.enabledLabels().includes("Create return"), false);
    // Select 0 is Reason for all, then one per returnable line: Running shoe, then Water bottle.
    harness.choose(2, "Box damaged");
    harness.render(props);
    await harness.press("Create return");
    assert.deepEqual(writes, [[
        { lineNumber: 1, quantity: 1, reasonCodeId: "FIT" },
        { lineNumber: 3, quantity: 1, reasonCodeId: "DAMAGED", subReasonCodeId: "BOX" }
    ]]);
});

/** Return operations that suspend the cart and open it in POS, recording what they did. */
function handoffOperations(openFailures = 0) {
    const calls = [];
    return {
        calls,
        operations: {
            calls,
            processReturnRefundAsync: async () => assert.fail("Finishing in POS must not refund here."),
            suspendReturnCartAsync: async (cartId) => {
                calls.push(["suspend", cartId]);
                return { cartId, isSuspended: true, suspendedReceiptId: "SUSP-7", refundDue: 129.875, lineCount: 1 };
            },
            // Uses its receiver, as a host that implements the operations with a class does.
            async openSuspendedReturnInPosAsync(cartId) {
                this.calls.push(["open", cartId]);
                if (this.calls.filter((call) => call[0] === "open").length <= openFailures) {
                    throw new Error("POS couldn't open the return: Finish the current transaction first.");
                }
            }
        }
    };
}

test("finishing in POS confirms first, suspends the return, then opens that same cart in POS", async () => {
    const { calls, operations } = handoffOperations();
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "review", initialCart: returnCart };
    assert.match(harness.render(props), /To refund another way, such as cash, finish in POS/);
    await harness.press("Finish in POS");
    assert.deepEqual(calls, []);
    assert.match(harness.render(props), /transaction screen, which must be empty/);
    await harness.press("Yes, open in POS");
    assert.deepEqual(calls, [["suspend", "CART-1"], ["open", "CART-1"]]);

    const inPos = harness.render(props);
    assert.match(inPos, /Finishing in POS/);
    assert.match(inPos, /Chat won(&#x27;|')t refund this return/);
    assert.match(inPos, /aria-current="step">In POS</);
    assert.deepEqual(harness.labels(), []);

    harness.remount();
    const fresh = harness.render({ ...props, receipt: purchaseReceipt(), initialStep: undefined, initialCart: undefined });
    assert.doesNotMatch(fresh, /already had a return in progress/, "A return handed to POS isn't continued by a new card.");
});

test("when POS can't open the suspended return, the card says so and only opens it again", async () => {
    const { calls, operations } = handoffOperations(1);
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmHandoff", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, open in POS");
    const suspended = harness.render(props);
    assert.match(suspended, /Return suspended/);
    assert.match(suspended, /Finish the current transaction first/);
    assert.match(suspended, /Recall receipt SUSP-7 in POS/);
    assert.deepEqual(harness.labels(), ["Open in POS"]);

    await harness.press("Open in POS");
    assert.deepEqual(calls, [["suspend", "CART-1"], ["open", "CART-1"], ["open", "CART-1"]]);
    assert.match(harness.render(props), /Finishing in POS/);
});

test("opening a suspended return in POS resumes that cart, then shows the transaction screen", async () => {
    const requests = [];
    const views = [];
    const { helpers, context, calls } = createReturnTools({}, {
        executeAsync: async (request) => { requests.push(request); return { canceled: false, data: {} }; },
        navigateToPOSView: (view, parameters) => views.push({ view, parameters })
    });
    await helpers.createReturnOperations(context).openSuspendedReturnInPosAsync("CART-1");
    assert.ok(requests[0] instanceof ResumeSuspendedCartClientRequest);
    assert.deepEqual({ ...requests[0] }, { cartId: "CART-1", correlationId: "corr-1" });
    assert.deepEqual(views.map((entry) => [entry.view, entry.parameters.correlationId]), [["CartView", "corr-1"]]);
    assert.deepEqual(calls, [], "Opening the return in POS calls no store tool.");

    const rejected = createReturnTools({}, { executeAsync: async () => { throw [{ localizedMessage: "Finish the current transaction first" }]; } });
    await assert.rejects(rejected.helpers.openSuspendedReturnInPosAsync(rejected.context, "CART-1"),
        /^Error: POS couldn't open the return: Finish the current transaction first\. The return is still suspended, so nothing was refunded/);
    const canceled = createReturnTools({}, { executeAsync: async () => ({ canceled: true }) });
    await assert.rejects(canceled.helpers.openSuspendedReturnInPosAsync(canceled.context, "CART-1"), /Opening the return in POS was canceled/);
    await assert.rejects(canceled.helpers.openSuspendedReturnInPosAsync(canceled.context, " "), (error) => error.code === "InvalidCartId");

    const warnings = [];
    const unnavigable = createReturnTools({}, {
        executeAsync: async () => ({ canceled: false }),
        navigateToPOSView: () => { throw new Error("No view"); },
        logWarning: (message) => warnings.push(message)
    });
    await unnavigable.helpers.openSuspendedReturnInPosAsync(unnavigable.context, "CART-1");
    assert.match(warnings[0], /the transaction screen didn(')t open/);
});

/** The text of each receipt line, without its bold runs. */
function receiptLineTexts(lines) {
    return lines.map((line) => line.map((run) => run.text).join(""));
}

test("receipt text keeps POS's layout: double-width text is bold and keeps its room, and logos are dropped", () => {
    const { helpers } = createReturnTools({});
    const centered = helpers.parseReceiptText(`&#x1B;|2C${" ".repeat(10)}CenterB${" ".repeat(10)}&#x1B;|1C\r\n`);
    assert.deepEqual(receiptLineTexts(centered), [`${" ".repeat(24)}CenterB${" ".repeat(23)}`]);
    assert.deepEqual(centered[0].filter((run) => run.bold).map((run) => run.text.trim()), ["CenterB"]);
    assert.deepEqual(receiptLineTexts(helpers.parseReceiptText(`&#x1B;|2CLeftB${" ".repeat(22)}&#x1B;|1C\r\n`)), [`LeftB${" ".repeat(49)}`]);
    assert.deepEqual(helpers.parseReceiptText("&#x1B;|1CLogo<L:Base64/+>Logo<L>&#x1B;|1C\r\n"), [[{ text: "LogoLogo" }]]);
    assert.deepEqual(helpers.parseReceiptText("Store 42\r\n\r\n\x1B|4CTotal\x1B|1C  -$12.00\n"), [
        [{ text: "Store 42" }],
        [],
        [{ text: "Total", bold: true }, { text: "       -$12.00" }]
    ]);
    assert.deepEqual(helpers.parseReceiptText(" \r\n"), []);
});

/** A receipt copy as GetReceiptsClientRequest returns it; a copy with printers is a print copy. */
function receiptCopy(type, layout, text, printBehavior, extra = {}) {
    return {
        ReceiptTypeValue: type, LayoutId: layout, Header: text, Body: "", Footer: "",
        Printers: printBehavior === undefined ? [] : [{ Name: "Receipt printer", PrintBehaviorValue: printBehavior }],
        ...extra
    };
}

/** POS answering the receipt requests with the given copies, recording each request. */
function receiptPos(copies, requests, printer = async () => ({ canceled: false, data: {} })) {
    return {
        executeAsync: async (request) => {
            requests.push(request);
            if (request instanceof GetHardwareProfileClientRequest) { return { canceled: false, data: { result: { ProfileId: "HW-1" } } }; }
            if (request instanceof GetReceiptsClientRequest) { return { canceled: false, data: { result: copies } }; }
            if (request instanceof PrinterPrintRequest) { return printer(request); }
            return assert.fail("Unexpected POS request");
        }
    };
}

test("a return's receipts are read like Show journal, without emailing them, and each receipt's copies show as one", async () => {
    const requests = [];
    const sales = { ReceiptTypeStrValue: "SalesReceipt", ReceiptId: "RCPT-9" };
    const copies = [
        receiptCopy(5, "CARD", "VISA ****4242\r\n", 0, { ReceiptTypeStrValue: "CardReceiptForCustomerReturn" }),
        receiptCopy(1, "SALES", "STORE 42\r\nRunning shoe  -$129.88\r\n", 0, sales),
        receiptCopy(1, "SALES", "STORE 42\r\nRunning shoe  -$129.88\r\n", undefined, sales),
        receiptCopy(1, "SALES", "Second card\r\n", undefined, sales),
        receiptCopy(33, "GIFT", "GIFT\r\n", undefined, { ReceiptTypeStrValue: "GiftReceipt" }),
        receiptCopy(7, "ACCT", "ACCOUNT\r\n", 1, { ReceiptTitle: "Account slip" })
    ];
    const { helpers, context, calls } = createReturnTools({}, receiptPos(copies, requests));
    const result = await helpers.createReturnOperations(context).getReturnReceiptsAsync("T-100");

    assert.ok(requests[0] instanceof GetHardwareProfileClientRequest);
    assert.ok(requests[1] instanceof GetReceiptsClientRequest);
    assert.deepEqual({ ...requests[1] }, {
        salesOrderId: "T-100",
        retrievalCriteria: { IsCopy: false, IsPreview: true, IsRemoteTransaction: false, QueryBySalesId: false, ReceiptTypeValue: 0, HardwareProfileId: "HW-1" },
        correlationId: "corr-1"
    });
    assert.equal(requests.length, 2, "Reading the receipts prints nothing.");
    assert.deepEqual(calls, [], "Reading the receipts calls no store tool.");
    assert.equal(result.transactionId, "T-100");
    assert.deepEqual(result.receipts.map((receipt) => [receipt.key, receipt.title, receipt.receiptId, receipt.canPrint]), [
        ["1:SALES", "Sales receipt", "RCPT-9", true],
        ["5:CARD", "Card receipt for customer return", undefined, true],
        ["7:ACCT", "Account slip", undefined, false]
    ]);
    assert.deepEqual(receiptLineTexts(result.receipts[0].lines), ["STORE 42", "Running shoe  -$129.88", "", "Second card"]);
    assert.deepEqual(result.receipts[1].lines, [[{ text: "VISA ****4242" }]], "A receipt without a preview copy shows its print copy.");

    const unread = [];
    const failing = createReturnTools({}, {
        executeAsync: async (request) => {
            unread.push(request);
            if (request instanceof GetHardwareProfileClientRequest) { throw new Error("Offline"); }
            throw [{ localizedMessage: "No printers are set up for this hardware profile" }];
        }
    });
    await assert.rejects(failing.helpers.getReturnReceiptsAsync(failing.context, "T-100"),
        /^Error: POS couldn't read the receipt: No printers are set up for this hardware profile\.$/);
    assert.equal(Object.hasOwn(unread[1].retrievalCriteria, "HardwareProfileId"), false, "Without the profile Commerce uses the register's.");
    await assert.rejects(failing.helpers.getReturnReceiptsAsync(failing.context, " "), /transaction isn't known/);
});

test("printing a return's receipt sends only that receipt's print copies, as a copy when asked", async () => {
    const requests = [];
    const copies = [
        receiptCopy(1, "SALES", "STORE 42\r\n", 0),
        receiptCopy(1, "SALES", "STORE 42\r\n", undefined),
        receiptCopy(5, "CARD", "VISA\r\n", 0),
        receiptCopy(7, "ACCT", "ACCOUNT\r\n", 1)
    ];
    const { helpers, context } = createReturnTools({}, receiptPos(copies, requests));
    await helpers.createReturnOperations(context).printReturnReceiptAsync("T-100", "1:SALES", true);
    assert.deepEqual(requests[1].retrievalCriteria, {
        IsCopy: true, IsPreview: true, IsRemoteTransaction: false, QueryBySalesId: false, ReceiptTypeValue: 0, HardwareProfileId: "HW-1"
    }, "Printing reads the receipts as previews too, so Commerce doesn't email them again.");
    assert.ok(requests[2] instanceof PrinterPrintRequest);
    assert.deepEqual({ ...requests[2] }, { receipts: [copies[0]], correlationId: "corr-1" });

    await assert.rejects(helpers.printReturnReceiptAsync(context, "T-100", "7:ACCT", false), /^Error: This register has no printer set up to print this receipt\.$/);
    assert.equal(requests.filter((request) => request instanceof PrinterPrintRequest).length, 1);

    const offline = createReturnTools({}, receiptPos(copies, [], async () => { throw [{ localizedMessage: "The printer is offline" }]; }));
    await assert.rejects(offline.helpers.printReturnReceiptAsync(offline.context, "T-100", "5:CARD", false),
        /^Error: POS couldn't print the receipt: The printer is offline\.$/);
    const canceled = createReturnTools({}, receiptPos(copies, [], async () => ({ canceled: true })));
    await assert.rejects(canceled.helpers.printReturnReceiptAsync(canceled.context, "T-100", "5:CARD", false), /Printing the receipt was canceled/);
});

test("a completed return shows its receipt when asked, prints it, and prints a copy the next time", async () => {
    const calls = [];
    const salesReceipt = {
        key: "1:SALES", title: "Sales receipt", receiptId: "RCPT-9", canPrint: true,
        lines: [[{ text: "STORE 42" }], [], [{ text: "Total", bold: true }, { text: "  -$129.88" }]]
    };
    const cardReceipt = { key: "5:CARD", title: "Card receipt for customer return", canPrint: false, lines: [[{ text: "VISA ****4242" }]] };
    const operations = {
        processReturnRefundAsync: async (cartId, amount) => ({
            cartId, isCompleted: true, alreadyCompleted: false, refundedAmount: amount, remainingRefundDue: 0, refunds: [],
            returnTransactionId: "T-100", receiptId: "RCPT-9"
        }),
        getReturnReceiptsAsync: async (transactionId) => {
            calls.push(["read", transactionId]);
            return { transactionId, receipts: [salesReceipt, cardReceipt] };
        },
        printReturnReceiptAsync: async (transactionId, key, isCopy) => { calls.push(["print", transactionId, key, isCopy]); }
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmRefund", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, refund");
    const done = harness.render(props);
    assert.doesNotMatch(done, /Receipt preview/);
    assert.match(done, /RCPT-9/);
    assert.doesNotMatch(done, /T-100|>Transaction</, "The card shows the receipt ID, not the transaction ID.");
    assert.deepEqual(harness.labels(), ["Show receipt"]);
    assert.deepEqual(calls, [], "The receipt is read only when the associate asks for it.");

    await harness.press("Show receipt");
    assert.deepEqual(calls, [["read", "T-100"]]);
    const shown = harness.render(props);
    assert.match(shown, /aria-label="Receipt preview: Sales receipt"/);
    assert.match(shown, /STORE 42/);
    assert.match(shown, /<strong>Total<\/strong>  -\$129\.88/);
    assert.deepEqual(harness.labels(), ["Sales receipt", "Card receipt for customer return", "Print receipt", "Hide receipt"]);

    await harness.press("Print receipt");
    assert.deepEqual(calls[1], ["print", "T-100", "1:SALES", false]);
    assert.match(harness.render(props), /Sent to the printer: Sales receipt\./);
    await harness.press("Print copy");
    assert.deepEqual(calls[2], ["print", "T-100", "1:SALES", true]);

    harness.render(props);
    await harness.press("Card receipt");
    const card = harness.render(props);
    assert.match(card, /VISA \*\*\*\*4242/);
    const hintId = /<span id="([^"]+)"[^>]*>This register has no printer set up for this receipt\.<\/span>/.exec(card);
    assert.ok(hintId, "The card says why the receipt can't be printed.");
    const printButton = /<button[^>]*>Print receipt<\/button>/.exec(card);
    assert.ok(printButton, "Print receipt stays for a receipt without a printer.");
    assert.match(printButton[0], /aria-disabled="true"/, "It's grayed out but stays focusable.");
    assert.match(printButton[0], new RegExp(`aria-describedby="${hintId[1]}"`), "The hint describes it.");
    assert.ok(harness.labels().includes("Print receipt"));
    assert.equal(harness.enabledLabels().includes("Print receipt"), false);
    await assert.rejects(harness.press("Print receipt"), /is disabled/);
    assert.equal(calls.length, 3, "Nothing is printed for a receipt without a printer.");

    await harness.press("Hide receipt");
    harness.remount();
    assert.doesNotMatch(harness.render(props), /Receipt preview/);
    await harness.press("Show receipt");
    assert.match(harness.render(props), /Receipt preview: Card receipt for customer return/);
    assert.equal(calls.filter((call) => call[0] === "read").length, 1, "The receipts are read once.");
});

test("a receipt that can't be read says why and can be asked for again; an earlier completed return prints a copy", async () => {
    const calls = [];
    const operations = {
        processReturnRefundAsync: async (cartId, amount) => ({
            cartId, isCompleted: true, alreadyCompleted: true, refundedAmount: amount, remainingRefundDue: 0, refunds: []
        }),
        getReturnReceiptsAsync: async (transactionId) => {
            calls.push(["read", transactionId]);
            if (calls.length === 1) { throw new Error("POS couldn't read the receipt: No printers are set up."); }
            return { transactionId, receipts: [{ key: "1:SALES", title: "Sales receipt", canPrint: true, lines: [[{ text: "STORE 42" }]] }] };
        },
        printReturnReceiptAsync: async (transactionId, key, isCopy) => { calls.push(["print", transactionId, key, isCopy]); }
    };
    const harness = createCardHarness();
    const props = { receipt: purchaseReceipt(), operations, onPrompt() {}, initialStep: "confirmRefund", initialCart: returnCart };
    harness.render(props);
    await harness.press("Yes, refund");
    harness.render(props);
    await harness.press("Show receipt");
    const failed = harness.render(props);
    assert.match(failed, /No printers are set up/);
    assert.match(failed, /Return complete/);

    await harness.press("Show receipt");
    assert.doesNotMatch(harness.render(props), /No printers are set up/);
    assert.deepEqual(harness.labels(), ["Print copy", "Hide receipt"]);
    await harness.press("Print copy");
    assert.deepEqual(calls, [["read", "CART-1"], ["read", "CART-1"], ["print", "CART-1", "1:SALES", true]]);
});
