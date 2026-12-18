/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * Ambient type declarations for the bundled AMD module `ContosoSideChat`.
 *
 * The implementation lives in Libraries/ContosoSideChat.js — a self-contained bundle produced from
 * the React/Fluent UI sources in this folder by webpack (see webpack.config.js). It is registered as
 * an AMD dependency in the POS manifest, which is how POS extension code (compiled to SystemJS)
 * resolves it at runtime. These declarations let the POS TypeScript build type-check the import.
 */
declare module "ContosoSideChat" {
    /** A file the operator attached to a message, ready to send. */
    export interface ISideChatAttachment {
        /** The file's name, as the operator's device named it. */
        name: string;
        /**
         * The media type of `data`: "image/jpeg", "image/png", "image/webp" or "image/gif".
         * The panel sends every photo as JPEG, shrunk on the device.
         */
        type: string;
        /** The content, base64 encoded, without a `data:` prefix. */
        data: string;
        /** The size of the content before encoding, in bytes. */
        size: number;
    }

    /** What the conversation shows of a file sent with a message. */
    export interface ISideChatAttachmentPreview {
        name: string;
        type: string;
        /** A small copy of the photo, as a data URL. Absent when one couldn't be made. */
        thumbnailUrl?: string;
    }

    /** A single message in the side panel conversation. */
    export interface SideChatMessage {
        id: string;
        role: "user" | "assistant";
        /** Empty on an operator's message that only sent files. */
        text: string;
        toolActivities?: ReadonlyArray<IAgentToolActivity>;
        /** Set on an assistant message that POS asked for on its own, rather than one answering the operator. */
        origin?: "cartSuggestion";
        /** The files the operator sent with the message. Only on the operator's messages. */
        attachments?: ReadonlyArray<ISideChatAttachmentPreview>;
    }

    /** One dimension that identifies a selected product variant. */
    export interface IAgentProductDimensionSelection {
        name: string;
        value: string;
    }

    /** Associates a displayed master product with the exact variant selected for sale. */
    export interface IAgentProductSelection {
        productId: number;
        variantProductId: number;
        dimensions: IAgentProductDimensionSelection[];
    }

    /** Grounded Commerce identifiers required to create one shipped customer order. */
    export interface IAgentCustomerOrderRequest {
        customerAccountNumber: string;
        productId: number;
        variantProductId: number;
        dimensions: IAgentProductDimensionSelection[];
        quantity: number;
        shippingAddressRecordId: number;
        fulfillmentStoreId: string;
        warehouseId?: string;
        deliveryModeCode: string;
        requestedShipDate: string;
        sourceStoreName?: string;
        deliveryModeName?: string;
        /** Display only: the variant's available quantity at the source store, from the inventory tool. */
        sourceStoreAvailableQuantity?: number;
        /** Display only: the distance to the source store as the inventory tool reports it, for example "1.8 mi". */
        sourceStoreDistance?: string;
        /** Display only: the variant's available quantity at the current store, from the inventory tool. */
        currentStoreAvailableQuantity?: number;
    }

    /** Which of a customer's saved addresses an order ships to. "Work" and "Business" are the same type. */
    export type AgentShippingAddressType = "Primary" | "Home" | "Work" | "Business" | "Delivery" | "Invoice" | "Other";

    /** One product on the sale that ships, and the store that ships it. */
    export interface IAgentShippingItem {
        /** A product on the sale: the identifier `sale` lists for it, or its master product's. */
        productId: number;
        /** The store that ships it, as the inventory tool's store number. Defaults to the request's. */
        shipFromStoreNumber?: string;
        /** Display only: how far away that store is, as the inventory tool reported it, for example "195.3 mi". */
        distance?: string;
        /** Display only: the product's available quantity at that store, from the inventory tool. */
        availableQuantity?: number;
    }

    /** Ships products already on the sale to one of a customer's saved addresses, in the associate's words. */
    export interface IAgentShippingRequest {
        /** The customer's name as the associate said it. Not needed when the sale already has the customer. */
        customerName?: string;
        /** Which saved address to ship to. The customer's primary address when omitted. */
        addressType?: AgentShippingAddressType;
        /** The delivery mode as the associate said it, for example "Standard shipping". */
        deliveryMode: string;
        /** For "in 2 days": how many days from today the order is delivered. Wins over `deliveryDate`. */
        deliveryInDays?: number;
        /** The delivery date the associate gave, as YYYY-MM-DD. */
        deliveryDate?: string;
        /** The store that ships the products, unless an item names its own. The associate's store when omitted. */
        shipFromStoreNumber?: string;
        /** The products that ship, each with its store. Every product on the sale ships when omitted. */
        items?: IAgentShippingItem[];
    }

    /** Why one suggested product goes with the current cart. */
    export interface IAgentProductReason {
        productId: number;
        reason: string;
    }

    /** Stock at one store, as the agent read it with the Commerce inventory tools. Display only. */
    export interface IAgentStoreStock {
        /** The store's name as the inventory tool reported it. Only for another store; POS names its own. */
        name?: string;
        /** The available quantity. 0 when the store has none. */
        quantity?: number;
        /** The stock status as the inventory tool reported it, when it gave no quantity. */
        status?: string;
        /** How far away the store is, with its unit, for example "12.4 mi". */
        distance?: string;
    }

    /** The stock the agent reported for one recommended product. */
    export interface IAgentProductInventory {
        /** A product record identifier from `productIds`, or the variant selected for it. */
        productId: number;
        /** Stock at the associate's own store. */
        currentStore?: IAgentStoreStock;
        /** Stock at the closest other store that has the product. */
        nearestStore?: IAgentStoreStock;
    }

    /**
     * One filter the agent reports for a set of recommendations, such as the size the associate asked
     * for. A hint only: POS builds the filter tags itself and filters the products in POS.
     */
    export interface IAgentProductFilter {
        /** What the filter is on, for example "Size", "Color", "Price" or "Feature". */
        name: string;
        /** The value, for example "M", "Black" or "Under $300". */
        value: string;
        /** The text the agent would show for it, for example "Size M". */
        label?: string;
        /** True when every product shown already meets this filter. */
        applied?: boolean;
    }

    /** The associate's store, as POS sends it with each request the associate types. */
    export interface IAgentStoreContext {
        /** The store's organization unit number, for example "HOUSTON". */
        number: string;
        /** The store's name. Its number when POS has no name for it. */
        name: string;
        /** The store's channel record identifier. */
        channelId?: number;
        /** Where the store is, when Commerce has its location. */
        latitude?: number;
        longitude?: number;
    }

    /** The register POS runs on and the shift open on it, so the agent can call the shift tools for "my shift". */
    export interface IAgentRegisterContext {
        /** This register's terminal, for example "HOUSTON-19". */
        terminalId: string;
        /** The open shift's numeric identifier, when the register has one. */
        shiftId?: number;
        /** The terminal the open shift belongs to, which the shift tools take with shiftId. */
        shiftTerminalId?: string;
    }

    /** The values the agent chose for an action. */
    export interface IAgentActionDetails {
        /** A product record identifier. Exceeds 32 bits but stays inside Number.MAX_SAFE_INTEGER. */
        productId?: number;
        /** The products the agent curated, as record identifiers only. */
        productIds?: number[];
        /** Exact variants selected for products whose requested dimensions were fully resolved. */
        productSelections?: IAgentProductSelection[];
        /** A fully resolved request to create and ship a customer order. */
        customerOrder?: IAgentCustomerOrderRequest;
        /** Ships the products on the sale to a customer's saved address. */
        shipping?: IAgentShippingRequest;
        /** The one product the agent recommends. Shown first and badged. */
        bestMatchProductId?: number;
        /** Why that product was recommended. Shown on its card. */
        bestMatchReason?: string;
        /** A short headline for the results. */
        headline?: string;
        /** One short reason per suggested product, saying why it goes with the current cart. */
        reasons?: IAgentProductReason[];
        /** Each recommended product's stock here and at the closest other store. Display only. */
        inventory?: IAgentProductInventory[];
        /** The filters the recommendations already meet. POS uses them to lock its own filter tags. */
        filters?: IAgentProductFilter[];
        /** A cart planned from what the customer is shopping for, for the associate to review and add. */
        cartPlan?: IAgentCartPlan;
        /** The receipt, sales order or invoice to look up for a return. */
        orderReference?: string;
        /** Proposed return lines; POS checks them against the purchase. */
        returnLines?: IAgentReturnLineRequest[];
        /** Shift statuses to list. POS lists every non-closed shift when absent. */
        statuses?: string[];
        /** Whether a shift list also includes closed shifts. */
        includeClosed?: boolean;
        /** Whether a shift list also reads each listed shift's report for its figures. POS reads them unless this is false. */
        includeTotals?: boolean;
        /** Restricts a shift list or starting-amount selection to shifts opened by the signed-in employee. */
        shiftScope?: "mine" | "store";
        /** Requested opening criteria, applied by POS before fixing list or starting-amount membership. */
        shiftFilters?: IAgentShiftFilters;
        /** Explicit closing intent for multiple shifts or resolving a named terminal. Browsing never starts a workflow. */
        closeWorkflow?: IAgentShiftCloseRequest;
        /** Whether a report is for the store's most recently closed shift. */
        lastClosed?: boolean;
        /** How a close card proposes to close the shift. */
        closePhase?: AgentClosePhase;
        /** The original terminal of one shift. Pair with shiftId. */
        terminalId?: string;
        /** The numeric identifier of one shift. Pair with terminalId. */
        shiftId?: number;
        /** The shifts whose cash lines to reconcile. */
        shifts?: IAgentShiftKey[];
        /** Which reconciliation tab to show first. */
        reconciliationStatus?: AgentReconciliationStatus;
        /** A safe number or name. */
        safeSelector?: string;
        /** The cash movement to prefill a form for. */
        cashMovement?: IAgentCashMovementRequest;
        /** Closing steps the agent built from the store's closing guidelines. */
        closingSteps?: IAgentClosingStepsRequest;
        /** Up to four short follow-up requests the associate can send with one tap. */
        prompts?: string[];
        /** The shift reminder and alert thresholds the agent read from the store's guidelines. */
        shiftAlertRules?: IAgentShiftAlertRules;
    }

    /** One shift, by its original terminal and numeric identifier. */
    export interface IAgentShiftKey {
        terminalId: string;
        shiftId: number;
    }

    /** Opening criteria for shift lists or starting amounts. Actions accept YYYY-MM-DD or today; POS resolves inclusive local dates. */
    export interface IAgentShiftFilters {
        /** The original opening terminal, not the terminal currently using the shift. */
        terminalId?: string;
        openedFrom?: string;
        openedThrough?: string;
    }

    /** The requested closing goal and scope; POS resolves "mine" from the signed-in employee. */
    export interface IAgentShiftCloseRequest {
        phase: AgentClosePhase;
        scope: "mine" | "store";
        /** Only explicitly named shifts, when the request is narrower than the scope. */
        shifts?: ReadonlyArray<IAgentShiftKey>;
    }

    /** The current POS-resolved eligible set of shifts in one closing workflow. */
    export interface IAgentShiftCloseWorkflow {
        phase: AgentClosePhase;
        channelId: number;
        storeNumber: string;
        shifts: ReadonlyArray<IAgentShiftKey>;
        shiftFilters?: IAgentShiftFilters;
    }

    /** POS-resolved scope and current membership used for in-place refreshes. */
    export interface IAgentShiftListScope {
        employeeScope: "mine" | "store";
        channelId: number;
        storeNumber: string;
        shifts: ReadonlyArray<IAgentShiftKey>;
        statuses: ReadonlyArray<string>;
        includeClosed: boolean;
        includeTotals: boolean;
        /** Current prompt or refreshed opening criteria; store and employee scope remain fixed. */
        shiftFilters?: IAgentShiftFilters;
        openedFrom?: string;
        openedTo?: string;
    }

    /** Which cash lines a reconciliation view lists. */
    export type AgentReconciliationStatus = "pending" | "reconciled";

    /** The cash movements a POS form can prefill. */
    export type AgentCashMovementType =
        | "startingAmount"
        | "floatEntry"
        | "tenderRemoval"
        | "safeDrop"
        | "bankDrop"
        | "tenderDeclaration";

    /** A cash movement the agent wants the associate to review in a form. */
    export interface IAgentCashMovementRequest {
        movementType: AgentCashMovementType;
        amount?: number;
        currency?: string;
        tenderTypeId?: string;
        safeId?: string;
        bagNumber?: string;
    }

    /** Whether a closing step still needs doing; "blocked" when it cannot be done from the panel. */
    export type AgentClosingStepStatus = "todo" | "done" | "attention" | "info" | "blocked";

    /** What the associate can do on a closing step without leaving the card. */
    export type AgentClosingStepAction = "confirm" | "declareTender" | "reconcile" | "close";

    /** How a shift can be closed: a full close, or a blind close that leaves the count for later. */
    export type AgentClosePhase = "close" | "blindClose";

    /** One step of closing a shift. */
    export interface IAgentClosingStep {
        title: string;
        detail?: string;
        status?: AgentClosingStepStatus;
        /** The card replaces {shift} with the reviewed shift's ID and terminal. */
        prompt?: string;
        action?: AgentClosingStepAction;
        /** The step's button text, for example "Sales finished, nothing pending". */
        actionLabel?: string;
        /** The button text after starting the step, for example "Record again". */
        repeatActionLabel?: string;
        /** The guideline the step came from. */
        source?: string;
    }

    /** Closing steps the agent built from the store's closing guidelines and the shift's current data. */
    export interface IAgentClosingStepsRequest {
        headline?: string;
        steps: IAgentClosingStep[];
        /** The guideline documents the steps came from. */
        source?: string;
    }

    /** The shift reminder and alert thresholds a store sets in its guidelines. */
    export interface IAgentShiftAlertRules {
        /** Store-local time to remind associates to close their shift, as HH:mm. */
        closeReminderTime?: string;
        closeReminderMessage?: string;
        voidCountThreshold?: number;
        voidMessage?: string;
        source?: string;
    }

    /** Whether a cart plan's budget limits each item or the whole cart. */
    export type AgentCartBudgetScope = "eachItem" | "total";

    /** The spending limit the associate gave for a cart plan, in the store's currency. */
    export interface IAgentCartBudget {
        /** The limit, for example 100. */
        amount: number;
        /** The ISO currency code the associate used, when they said one. Display only. */
        currency?: string;
        /** "eachItem" (the default) when every item must cost no more than the limit; "total" for the whole cart. */
        appliesTo?: AgentCartBudgetScope;
    }

    /** One product in a cart the agent planned from what the customer is shopping for. */
    export interface IAgentCartPlanItem {
        /** A product record identifier from the Commerce search tools. */
        productId: number;
        /** The need it covers, in a few words, for example "Sun protection". Each item covers a different need. */
        need: string;
        /** Why it was picked, in one short sentence. */
        reason: string;
    }

    /** A cart the agent planned from what the customer is shopping for, such as a beach vacation. */
    export interface IAgentCartPlan {
        /** What the customer is shopping for, for example "Beach vacation". */
        intent: string;
        /** A short headline, for example "Beach vacation essentials under $100". */
        headline?: string;
        /** One or two sentences on how the items were chosen. Shown as the plan's insights. */
        summary: string;
        budget?: IAgentCartBudget;
        /** Three to eight products, each covering a different need. */
        items: IAgentCartPlanItem[];
    }

    /** One action the agent wants POS to run. */
    export interface IAgentPosAction {
        action: string;
        details?: IAgentActionDetails;
    }

    /** How POS runs a batch of the agent's actions. */
    export interface IAgentActionExecutionOptions {
        /**
         * True for a turn POS started on its own, such as an automatic cart check. POS then only shows
         * suggested products in the panel. It never navigates or changes the transaction, and it
         * ignores every other action.
         */
        automatic?: boolean;
        /**
         * Products already in the cart, including the masters of variants in it. POS leaves them out
         * of suggestions, whatever the agent returned.
         */
        excludedProductIds?: ReadonlyArray<number>;
    }

    /** What an inline product preview shows. */
    export type AgentProductPreviewKind = "recommendations" | "cartSuggestions";

    /** Commerce-resolved products shown inline beneath an assistant reply. */
    export interface IAgentProductPreview {
        products: ReadonlyArray<IAgentProductCard>;
        productIds: ReadonlyArray<number>;
        productSelections?: ReadonlyArray<IAgentProductSelection>;
        bestMatchProductId?: number;
        bestMatchReason?: string;
        headline?: string;
        /** Defaults to "recommendations". */
        kind?: AgentProductPreviewKind;
        /** One short reason per product, shown on its card. */
        productReasons?: ReadonlyArray<IAgentProductReason>;
        /** The stock the agent reported, at most one entry per product, keyed by displayed product. */
        inventory?: ReadonlyArray<IAgentProductInventory>;
        /** The associate's store's name, which labels its stock. */
        currentStoreName?: string;
        /**
         * Filter tags POS built for recommendations: Color, Size and Price, then the other refiners
         * Commerce returns, such as Rating and Category. Never set for cart suggestions.
         */
        filterFacets?: ReadonlyArray<IAgentProductFacet>;
    }

    /** What a filter tag row filters on: a variant's colour or size, the price, the rating, the category or another refiner. */
    export type AgentProductFacetKind = "color" | "size" | "price" | "rating" | "category" | "attribute";

    /** One filter tag, such as a colour, a size, a price range, a rating or a category. */
    export interface IAgentProductFacetValue {
        /** Identifies the value within its facet. */
        key: string;
        /** The text on the tag. */
        label: string;
        /** The colour of a colour tag's swatch, as a CSS colour. */
        swatchColor?: string;
        /** The lowest price a price tag includes. */
        minPrice?: number;
        /** The price a price tag stops below. */
        maxPrice?: number;
        /** The Commerce refiner value behind any tag but a price range. Opaque to the panel. */
        refinerValue?: unknown;
    }

    /** One row of filter tags POS built from Commerce's refiners, or the prices, for the products shown. */
    export interface IAgentProductFacet {
        /** Identifies the row: "color", "size", "price", or one per other refiner. The selection is keyed by it. */
        key: string;
        kind: AgentProductFacetKind;
        /** The row's label, for example "Color" or "Rating". */
        label: string;
        /** The tags. Only the locked tag when `lockedKey` is set. */
        values: ReadonlyArray<IAgentProductFacetValue>;
        /** The value every product shown already has. Shown as selected and cannot be cleared. */
        lockedKey?: string;
        /** True when one tag at a time can be selected in the row. */
        singleSelect?: boolean;
        /** True for a product dimension other than Color and Size, whose locked tag is sent with the tags selected. */
        isDimension?: boolean;
    }

    /** The tags the associate selected, as value keys by row key. */
    export interface IAgentProductFilterSelection {
        readonly [facetKey: string]: ReadonlyArray<string> | undefined;
    }

    /** Asks POS which of the products shown have the selected tags other than prices. */
    export interface IAgentProductFilterRequest {
        /** The products shown, as the agent listed them. */
        productIds: ReadonlyArray<number>;
        /** The selected tags other than prices, and the locked tags of the variants' rows. */
        values: ReadonlyArray<IAgentProductFacetValue>;
    }

    /** One line of the current cart, as POS sends it with an automatic cart check. */
    export interface IAgentCartLine {
        /** The record identifier of the product sold on the line. For a variant, the variant's identifier. */
        productId: number;
        /** The master product's record identifier, when the line sells a variant. */
        masterProductId?: number;
        itemId?: string;
        name?: string;
        quantity: number;
        /** Unit price. */
        price?: number;
        /** Line total after discounts. */
        total?: number;
        /** Discount already applied to the line. */
        discount?: number;
        /** Names of the discounts already applied to the line. */
        offers?: string[];
        /** Promotions Commerce lists for the line. */
        promotions?: string[];
    }

    /** The current cart, as POS sends it with an automatic cart check. */
    export interface IAgentCartSnapshot {
        /** Every distinct product record identifier sold in the cart. */
        productIds: number[];
        /** The products whose addition started this check. */
        addedProductIds: number[];
        /** The active sale lines, newest first. */
        lines: IAgentCartLine[];
        /** How many lines were left out to keep the request inside the gateway's size limit. */
        omittedLines?: number;
        /** How many product identifiers were left out for the same reason. */
        omittedProductIds?: number;
        subtotal?: number;
        discount?: number;
        total?: number;
    }

    /** What POS sends up on every request. */
    export interface IAgentRequestEnvelope {
        text: string;
        conversationId: string;
        cartId: string;
        currentView: string;
        /** Names of the actions this POS build can perform. The agent instructions define each one. */
        supportedActions: string[];
        /** Present only on turns POS started on its own. The operator did not type anything. */
        trigger?: "cartItemAdded";
        /** Present only on automatic cart checks: the cart the agent is asked about. */
        cart?: IAgentCartSnapshot;
        /** The associate's store. Sent with the requests the associate types, when POS can read it. */
        store?: IAgentStoreContext;
        /** The register and its open shift. Sent with the requests the associate types, when POS can read it. */
        register?: IAgentRegisterContext;
        /**
         * Present only when the associate attached files to the message: their names and types, in
         * the order attached. The files themselves travel beside the envelope.
         */
        attachments?: IAgentAttachmentInfo[];
        /** The products on the current sale. Sent with the requests the associate types, when the sale has any. */
        sale?: IAgentSaleSnapshot;
        /**
         * A POS operation that failed on the associate's screen in the last few minutes. Sent with the
         * requests the associate types, so the agent can help with it.
         */
        posError?: IAgentPosErrorContext;
    }

    /** Whether POS could reach Commerce when an operation failed. */
    export type AgentPosConnectivity = "Online" | "Offline";

    /**
     * A POS operation that failed on the associate's screen. Diagnostic fields only: never payment
     * data, tokens or customer contact details.
     */
    export interface IAgentPosErrorContext {
        /** The error code the IT support guide is keyed on, for example "CUSTOMER_ORDER_LOOKUP_FAILED". */
        code: string;
        /** The message POS showed. */
        message: string;
        /** The operation that failed, for example "Customer order lookup". */
        operation: string;
        /** The correlation identifier of the failed call, which IT support uses to find its logs. */
        correlationId: string;
        /** When it failed, as an ISO 8601 date and time with the register's UTC offset. */
        occurredAt: string;
        /** The store's number, for example "HOUSTON". */
        storeId?: string;
        /** The register's identifier, for example "HOUSTON-2". */
        registerId?: string;
        /** The POS application version. */
        posVersion?: string;
        connectivity?: AgentPosConnectivity;
        /** How many times the associate already retried the operation. */
        retryCount: number;
        /** The order number the associate looked up. */
        orderNumber?: string;
    }

    /** One product on the current sale, as POS sends it with the requests the associate types. */
    export interface IAgentSaleLine {
        /** The record identifier of the product sold. For a variant, the variant's identifier. */
        productId: number;
        /** The product's name on the sale. Left out when the request would otherwise be too large. */
        name?: string;
        quantity: number;
    }

    /** The products on the current sale, newest first. */
    export interface IAgentSaleSnapshot {
        lines: IAgentSaleLine[];
        /** How many lines were left out to keep the request inside the gateway's size limit. */
        omittedLines?: number;
    }

    /** A file the associate sent with a message, as the request envelope names it. */
    export interface IAgentAttachmentInfo {
        /** The file's name, as the associate's device named it. */
        name: string;
        /** Its media type, such as "image/jpeg". */
        type: string;
    }

    /** What the agent sends back. */
    export interface IAgentResponseEnvelope {
        conversationId?: string;
        displayMessage: string;
        posActions: IAgentPosAction[];
    }

    /** How an action POS attempted to run turned out. */
    export type ActionOutcome = "ran" | "failed" | "unsupported";

    /** A record of one action POS attempted, shown under the reply in the panel. */
    export interface IActionReceipt {
        action: string;
        summary: string;
        outcome: ActionOutcome;
        productPreview?: IAgentProductPreview;
        /** Present when POS successfully concluded a customer order. */
        customerOrderReceipt?: IAgentCustomerOrderReceipt;
        /** Present when POS set the sale to ship. */
        shippingReceipt?: IAgentShippingReceipt;
        /** Present when POS resolved a cart plan the associate can review and add to the sale. */
        cartPlan?: IAgentCartPlanReceipt;
        /** Present when POS read a purchase for a return. */
        returnPurchase?: IAgentReturnPurchaseReceipt;
        /** Present when POS read the store's shifts. */
        shiftSnapshot?: IAgentShiftSnapshotReceipt;
        /** Present when POS read one shift's X or Z report. */
        shiftReport?: IAgentShiftReportReceipt;
        /** Present when POS read cash lines the associate can reconcile or undo. */
        cashReconciliation?: IAgentCashReconciliationReceipt;
        /** Present when POS read the store's safe balances. */
        safeSnapshot?: IAgentSafeSnapshotReceipt;
        /** Present when POS prepared a cash movement form for the associate to submit. */
        cashMovementForm?: IAgentCashMovementFormReceipt;
        /** Present when POS combined the agent's closing steps with the shift's current data. */
        closingSteps?: IAgentClosingStepsReceipt;
        /** Present when POS prepared a shift for the associate to confirm closing. */
        closeShift?: IAgentCloseShiftReceipt;
        /** Follow-up requests the associate can send with one tap. */
        promptSuggestions?: ReadonlyArray<string>;
    }

    /** A shift's figures for the shift list, read from its report and live cash reconciliation. */
    export interface IAgentShiftMetrics {
        salesTotal?: number;
        returnsTotal?: number;
        saleCount?: number;
        voidCount?: number;
        unreconciledLineCount?: number;
        hasPendingOfflineTransactions?: boolean;
        fromReportText?: boolean;
    }

    /** One shift, as the store tools report it. */
    export interface IAgentShiftSummary {
        /** Status- and permission-filtered close actions. Missing permissions never grant access. */
        allowedClosePhases?: ReadonlyArray<AgentClosePhase>;
        closePermissionNote?: string;
        canReadReport?: boolean;
        shiftId: number;
        terminalId: string;
        currentTerminalId?: string;
        status: string;
        staffId?: string;
        currentStaffId?: string;
        cashDrawer?: string;
        openedAt?: string;
        statusChangedAt?: string;
        closedAt?: string;
        isShared?: boolean;
        metrics?: IAgentShiftMetrics;
    }

    /** The store's shifts, read by POS. */
    export interface IAgentShiftSnapshotReceipt {
        listScope?: IAgentShiftListScope;
        /** Fixed closing scope, present only for an explicit multi-close request. */
        closeWorkflow?: IAgentShiftCloseWorkflow;
        storeNumber?: string;
        terminalId?: string;
        currentShiftId?: number;
        currentShiftTerminalId?: string;
        includeClosed: boolean;
        shifts: ReadonlyArray<IAgentShiftSummary>;
        totalsIncluded?: boolean;
        readAt: string;
    }

    /** One tender's cash on a shift, in the store's currency. */
    export interface IAgentShiftTenderTotal {
        tenderTypeId: string;
        name: string;
        currency?: string;
        startingAmount?: number;
        floatEntryAmount?: number;
        safeDropAmount?: number;
        bankDropAmount?: number;
        removeTenderAmount?: number;
        declaredAmount?: number;
        tenderedAmount?: number;
        changeAmount?: number;
        expectedAmount?: number;
        overShortAmount?: number;
    }

    /** A shift's sales and transaction totals. */
    export interface IAgentShiftReportTotals {
        salesTotal?: number;
        returnsTotal?: number;
        taxTotal?: number;
        discountTotal?: number;
        transactionCount?: number;
        saleTransactionCount?: number;
        customerCount?: number;
        voidTransactionCount?: number;
        voidedSalesTotal?: number;
        suspendedTransactionCount?: number;
        noSaleTransactionCount?: number;
    }

    /** One shift's X or Z report, read by POS. */
    export interface IAgentShiftReportReceipt {
        terminalId: string;
        shiftId: number;
        status: string;
        reportType: "X" | "Z";
        staffId?: string;
        cashDrawer?: string;
        openedAt?: string;
        closedAt?: string;
        totalsPending: boolean;
        totals: IAgentShiftReportTotals;
        liveVoidCount?: number;
        unreconciledLineCount?: number;
        hasPendingOfflineTransactions?: boolean;
        tenders: ReadonlyArray<IAgentShiftTenderTotal>;
        reportTitle?: string;
        reportText?: string;
        sections?: ReadonlyArray<IAgentReportSection>;
        reportLimitation?: string;
    }

    /** One headed section of a printed shift report. */
    export interface IAgentReportSection {
        title: string;
        rows: ReadonlyArray<{ label: string; value: string }>;
    }

    /** One cash line that can be reconciled. */
    export interface IAgentCashLine {
        lineId: string;
        transactionId?: string;
        terminalId?: string;
        shiftId?: string;
        staffId?: string;
        transactionType: string;
        description?: string;
        amount: number;
        currencyCode?: string;
        tenderType?: string;
        createdDateTime?: string;
        source?: string;
        destination?: string;
        groupId?: string;
    }

    /** Cash lines reconciled together, which are undone together. */
    export interface IAgentCashReconciliationGroup {
        groupId: string;
        description?: string;
        memberCount?: number;
        closedMemberCount?: number;
        isComplete?: boolean;
        lines: ReadonlyArray<IAgentCashLine>;
    }

    /** The cash lines on some shifts, waiting to be reconciled or already reconciled. */
    export interface IAgentCashReconciliationReceipt {
        shifts: ReadonlyArray<IAgentShiftKey>;
        initialTab: AgentReconciliationStatus;
        pendingLines: ReadonlyArray<IAgentCashLine>;
        reconciledGroups: ReadonlyArray<IAgentCashReconciliationGroup>;
        maxDescriptionLength: number;
        readAt: string;
    }

    /** One safe's balance. */
    export interface IAgentSafeBalance {
        safeNumber: string;
        name?: string;
        balance: number;
        lastUpdatedTime?: string;
    }

    /** The store's safes, read by POS. */
    export interface IAgentSafeSnapshotReceipt {
        safes: ReadonlyArray<IAgentSafeBalance>;
        currency?: string;
        readAt: string;
    }

    /** A tender the store's cash management options allow for a movement. */
    export interface IAgentCashTenderOption {
        tenderTypeId: string;
        name: string;
        /** Commerce payment operation, used to distinguish foreign-currency tenders. */
        paymentOperation: string;
        /** Currencies this tender can count for the selected movement. */
        currencies: ReadonlyArray<string>;
    }

    /** A cash movement form, prefilled from the agent's request and the store's cash management options. */
    export interface IAgentCashMovementFormReceipt {
        movementType: AgentCashMovementType;
        terminalId: string;
        shiftId: number;
        channelCurrency: string;
        currencies: ReadonlyArray<string>;
        tenders: ReadonlyArray<IAgentCashTenderOption>;
        perTender: boolean;
        useAdvancedCashManagement: boolean;
        safes: ReadonlyArray<IAgentSafeBalance>;
        counterparty: AgentCashCounterpartyKind;
        counterpartyShifts: ReadonlyArray<IAgentShiftKey>;
        requiresBagNumber: boolean;
        defaults: IAgentCashMovementRequest;
        /** Explains why an incompatible suggested amount was not prefilled. */
        prefillWarning?: string;
        /** A fixed set of open shifts and the POS session that prepared this single-use review. */
        startingAmountBatch?: IAgentStartingAmountBatch;
    }

    /** Session-bound starting amount targets; never a request to record cash automatically. */
    export interface IAgentStartingAmountBatch {
        id: string;
        shifts: ReadonlyArray<IAgentShiftKey>;
        channelId: number;
        storeNumber: string;
        terminalId: string;
        staffId: string;
        currentShiftId?: number;
        currentShiftTerminalId?: string;
    }

    /** Result of one selected starting amount, including writes whose outcome is unknown. */
    export interface IAgentStartingAmountResult extends IAgentShiftKey {
        status: "recorded" | "unknown" | "notAttempted";
        transactionId?: string;
        message?: string;
    }

    /** What the associate chooses as the other side of a movement: a safe, another shift, or nothing. */
    export type AgentCashCounterpartyKind = "none" | "safe" | "shift";

    /** A fact about the shift, shown above its closing steps. */
    export interface IAgentClosingFact {
        label: string;
        value: string;
        tone?: "neutral" | "success" | "warning";
    }

    /** Closing steps for one shift, with the shift's current data. */
    export interface IAgentClosingStepsReceipt {
        headline?: string;
        terminalId?: string;
        shiftId?: number;
        facts: ReadonlyArray<IAgentClosingFact>;
        steps: ReadonlyArray<IAgentClosingStep>;
        source?: string;
        closeShift?: IAgentCloseShiftReceipt;
    }

    /** A shift the associate is about to close, with what to check first. */
    export interface IAgentCloseShiftReceipt {
        /** Optional report enrichment failed; this is not a closing prerequisite. */
        reportWarning?: string;
        terminalId: string;
        shiftId: number;
        status: string;
        staffId?: string;
        cashDrawer?: string;
        openedAt?: string;
        /** Offered close phases. Explicit blind-close previews offer only blindClose; Commerce authorizes submission. */
        allowedPhases: ReadonlyArray<AgentClosePhase>;
        defaultPhase?: AgentClosePhase;
        voidCount?: number;
        unreconciledLineCount?: number;
        hasPendingOfflineTransactions?: boolean;
        blockedReason?: string;
        /** Closing the shift attached to this POS session also signs out the operator. */
        signOutOnClose?: boolean;
    }

    /** What closing a shift did. */
    export interface IAgentCloseShiftOutcome {
        /** "closed", "blindClosed" or "alreadyClosed". */
        result: string;
        terminalId: string;
        shiftId: number;
        status: string;
        transactionId?: string;
        warnings: ReadonlyArray<string>;
        /** The original attachment was closed; this does not confirm successful sign-out. */
        closedCurrentShift?: boolean;
        /** Sign-out did not complete and POS verified the surviving operator/register for refresh. */
        canRefresh?: boolean;
        /** POS confirmed completion of automatic sign-out. */
        signedOut?: boolean;
    }

    /** What reconciling or undoing cash lines did. */
    export interface IAgentCashReconciliationOutcome {
        /** "reconciled" or "undone". */
        result: string;
        affectedGroupIds: ReadonlyArray<string>;
        /** Set when Commerce saved the change but could not confirm it; review the lines again. */
        failureReason?: string;
    }

    /** One amount on a cash movement. */
    export interface IAgentCashMovementAmount {
        tenderTypeId?: string;
        currency: string;
        amount: number;
    }

    /** A tender counted again after a counting difference. */
    export interface IAgentCashRecount {
        tenderTypeId: string;
        count: number;
    }

    /** A cash movement the associate submitted in a POS form. */
    export interface IAgentCashMovementSubmission {
        movementType: AgentCashMovementType;
        terminalId: string;
        shiftId: number;
        amounts: ReadonlyArray<IAgentCashMovementAmount>;
        safeId?: string;
        counterpartyShift?: IAgentShiftKey;
        bagNumber?: string;
        recounts?: ReadonlyArray<IAgentCashRecount>;
    }

    /** One amount Commerce recorded, with its value in the store's currency. */
    export interface IAgentRecordedCashAmount {
        tenderTypeId?: string;
        currency: string;
        amount: number;
        channelAmount: number;
    }

    /** What submitting a cash movement did. */
    export interface IAgentCashMovementOutcome {
        result: "recorded" | "recountRequired";
        transactionId?: string;
        channelCurrency?: string;
        amounts?: ReadonlyArray<IAgentRecordedCashAmount>;
        recountTenderTypeId?: string;
        message?: string;
    }

    /** Store operations the shift and cash cards run, supplied by POS. */
    export interface IAgentShiftOperations {
        prepareStartingAmountsAsync(snapshot: IAgentShiftSnapshotReceipt, shifts: ReadonlyArray<IAgentShiftKey>): Promise<IAgentCashMovementFormReceipt>;
        recordStartingAmountsAsync(
            receipt: IAgentCashMovementFormReceipt,
            submissions: ReadonlyArray<IAgentCashMovementSubmission>,
            isActive: () => boolean
        ): Promise<ReadonlyArray<IAgentStartingAmountResult>>;
        /** Refreshes membership. Explicit filters rerun the query; close candidates update only on Refresh and remain unsubmitted. */
        reviewShiftSnapshotAsync(snapshot: IAgentShiftSnapshotReceipt, includeClosed?: boolean, filters?: IAgentShiftFilters): Promise<IAgentShiftSnapshotReceipt>;
        /** Rereads remaining shifts from the original scope without generating reports. */
        reviewShiftCloseWorkflowAsync(workflow: IAgentShiftCloseWorkflow): Promise<IAgentShiftSnapshotReceipt>;
        /** Reads one shift's close preview; never submits the close. */
        prepareCloseShiftAsync(shift: IAgentShiftKey, phase: AgentClosePhase): Promise<IAgentCloseShiftReceipt>;
        reviewCashLinesAsync(shifts: ReadonlyArray<IAgentShiftKey>): Promise<IAgentCashReconciliationReceipt>;
        reconcileCashLinesAsync(
            shifts: ReadonlyArray<IAgentShiftKey>,
            lineIds: ReadonlyArray<string>,
            description: string
        ): Promise<IAgentCashReconciliationOutcome>;
        undoCashReconciliationAsync(
            shifts: ReadonlyArray<IAgentShiftKey>,
            lineIds: ReadonlyArray<string>
        ): Promise<IAgentCashReconciliationOutcome>;
        recordCashMovementAsync(submission: IAgentCashMovementSubmission): Promise<IAgentCashMovementOutcome>;
        closeShiftAsync(shift: IAgentShiftKey, phase: AgentClosePhase): Promise<IAgentCloseShiftOutcome>;
    }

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

    /** One product in a cart plan, read from the Commerce channel by POS. */
    export interface IAgentCartPlanReceiptItem {
        card: IAgentProductCard;
        /** The need it covers, as the agent named it. */
        need: string;
        /** Why the agent picked it. */
        reason: string;
        /** True when its price is over a per-item budget. Such items start unselected. */
        overBudget?: boolean;
    }

    /** A cart plan ready for the associate to review, shown as a checklist under the reply. */
    export interface IAgentCartPlanReceipt {
        intent: string;
        headline?: string;
        /** How the items were chosen. */
        summary: string;
        budget?: IAgentCartBudget;
        /** The products, one per need, in the agent's order. */
        items: ReadonlyArray<IAgentCartPlanReceiptItem>;
        /** How many products the agent named that POS left out, as repeats or because the channel does not sell them. */
        omittedCount?: number;
    }

    /** Commerce-confirmed result of creating a customer order. */
    export interface IAgentCustomerOrderReceipt {
        orderNumber: string;
        customerName: string;
        itemName: string;
        sourceStore: string;
        /** For example "2 available". Omitted when the agent did not report it. */
        sourceStoreAvailability?: string;
        /** For example "1.8 mi". Omitted when the agent did not report it. */
        sourceStoreDistance?: string;
        /** For example "Out of stock". Omitted when the agent did not report it. */
        currentStoreAvailability?: string;
        shippingAddress: string;
        deliveryMethod: string;
        status: "Created";
    }

    /** One product on a shipping receipt. */
    export interface IAgentShippingReceiptLine {
        name: string;
        quantity: number;
        /** The store that ships it. */
        shipFrom: string;
        /** What the agent reported about that store, for example "195.3 mi · 4 available". Display only. */
        shipFromDetail?: string;
    }

    /** What POS set on the sale when it set it to ship. Read back from Commerce, except `shipFromDetail`. */
    export interface IAgentShippingReceipt {
        customerName: string;
        customerAccount?: string;
        /** The kind of address, for example "Home". */
        addressType?: string;
        shippingAddress: string;
        deliveryMethod: string;
        /** Formatted for display by POS. */
        deliveryDate: string;
        lines: IAgentShippingReceiptLine[];
        /** The sale's total, formatted for display by POS. */
        total?: string;
        /** The sale's shipping charges, formatted for display by POS. */
        shippingCharges?: string;
        /** What remains to pay, formatted for display by POS. */
        amountDue?: string;
        status: "Ready for checkout";
    }

    /** What a backend answers with. */
    export interface ISideChatReply {
        displayMessage: string;
        posActions?: IAgentPosAction[];
        toolActivities?: ReadonlyArray<IAgentToolActivity>;
    }

    /** What POS asks about when it checks the cart on its own, without the operator typing anything. */
    export interface ICartSuggestionRequest {
        /** The transaction the snapshot was taken from. */
        cartId: string;
        /** The cart when the check started. */
        cart: IAgentCartSnapshot;
    }

    /** The agent's answer to an automatic cart check. */
    export interface ICartSuggestionReply extends ISideChatReply {
        /**
         * Makes this reply part of the agent conversation, so a follow-up question can refer to it.
         * Called once the reply is shown. Does nothing when the operator has sent a message since the
         * check started.
         */
        acceptIntoConversation?: () => void;
    }

    /** Backend used to answer prompts typed into the side panel. */
    export interface ISideChatClient {
        /** Optional. True when sendAsync can send files with a prompt; the panel offers attachments only then. */
        readonly acceptsAttachments?: boolean;

        /**
         * Answers a prompt.
         * @param prompt The text the operator typed. Empty when they only sent files.
         * @param history The conversation so far, including the prompt.
         * @param viewContext The POS view that was open when the prompt was sent, or null when unknown.
         * @param attachments The files the operator attached, when the client accepts attachments.
         */
        sendAsync(
            prompt: string,
            history: ReadonlyArray<SideChatMessage>,
            viewContext: string | null,
            attachments?: ReadonlyArray<ISideChatAttachment>
        ): Promise<ISideChatReply>;

        /** Optional. Asks which products would go well with the current cart. */
        suggestForCartAsync?(request: ICartSuggestionRequest, viewContext: string | null): Promise<ICartSuggestionReply>;

        /**
         * Optional. Forgets the conversation so far, so the next prompt starts a new one. Called when
         * the operator starts a new chat.
         */
        startNewConversation?(): void;
    }

    /** A starter prompt that needs a file, such as a photo, before it can be sent. */
    export interface ISideChatSuggestion {
        /** The prompt, as shown and as put in the message box. */
        text: string;
        /**
         * A word in the text that names the file to attach. Shown as a link; choosing the suggestion
         * puts the text in the message box and opens the file picker. Hidden when the client can't
         * take files.
         */
        attachmentWord?: string;
    }

    /** A starter prompt: plain text that is sent as it is, or one that needs a file first. */
    export type SideChatSuggestion = string | ISideChatSuggestion;

    /** Starter prompts shown in the panel's rest state. */
    export const DEFAULT_SIDE_CHAT_SUGGESTIONS: ReadonlyArray<SideChatSuggestion>;
    export const RETURN_SIDE_CHAT_SUGGESTIONS: ReadonlyArray<SideChatSuggestion>;

    /** Starter prompts for the shift and cash tools, added behind "See more" when shiftOperations is given. */
    export const SHIFT_SIDE_CHAT_SUGGESTIONS: ReadonlyArray<SideChatSuggestion>;

    /** Options accepted when mounting the side panel. */
    export interface SideChatMountOptions {
        client: ISideChatClient;
        title?: string;
        suggestions?: ReadonlyArray<SideChatSuggestion>;
        getViewContext?: () => string | null;
        /** The panel passes `{ automatic: true }` for the actions of an automatic cart check. */
        executeActions?: (
            actions: ReadonlyArray<IAgentPosAction>,
            options?: IAgentActionExecutionOptions
        ) => Promise<ReadonlyArray<IActionReceipt>>;
        onPreviewProductActivated?: (recordId: number) => void;
        onPreviewAddToSale?: (recordId: number) => Promise<void>;
        /** Called with the filter tags selected in the preview, if any. */
        onPreviewViewAll?: (preview: IAgentProductPreview, selection?: IAgentProductFilterSelection) => void;
        /**
         * Finds which of the products shown have the selected tags other than prices, as the record
         * identifiers from the request. Without it, only price tags filter.
         */
        onFilterProducts?: (request: IAgentProductFilterRequest) => Promise<ReadonlyArray<number>>;
        /** Adds several Commerce-resolved products or variants to the current sale at once, from a cart plan. */
        onAddProductsToSale?: (recordIds: ReadonlyArray<number>) => Promise<void>;
        /** Formats an amount in the store's currency, for the totals the panel works out itself. */
        formatCurrency?: (amount: number) => string;
        /** Without these POS operations, the return card is read-only. */
        returnOperations?: IAgentReturnOperations;
        /** The store operations the shift and cash cards run. Without it, the cards are read-only. */
        shiftOperations?: IAgentShiftOperations;
        /**
         * Opens the Shifts view, the POS page with the store's shifts, the closing assistant and the
         * safes. Without it, the cards don't link to it.
         */
        onOpenShiftsView?: (options: IShiftsViewOpenOptions) => void;
    }

    /**
     * Renders the side panel into the given host element.
     * @param element The host element appended to document.body by the POS trigger.
     * @param options The backend, and optional presentation overrides.
     */
    export function mount(element: HTMLElement, options: SideChatMountOptions): void;

    /**
     * Tears down the panel rendered into the given element.
     * @param element The host element previously passed to mount.
     */
    export function unmount(element: HTMLElement): void;

    /**
     * Asks the panel to suggest products that go with the current cart, without the operator typing
     * anything. Returns straight away; suggestions appear in the conversation when the agent answers.
     * @param request The cart to ask about.
     */
    export function requestCartSuggestions(request: ICartSuggestionRequest): void;

    /**
     * Tells the panel about a POS operation that just failed on the associate's screen. Until it is
     * cleared, or for ten minutes, the panel offers help with it and sends it with the requests the
     * associate types.
     * @param error The failure, with diagnostic fields only.
     */
    export function reportPosError(error: IAgentPosErrorContext): void;

    /** Forgets the failure reported last, for example when the operation succeeds on a retry. */
    export function clearPosError(): void;

    /**
     * Reads the failure reported last, while it is recent.
     * @returns The failure, or null when there is none or it is too old to matter.
     */
    export function getPosError(): IAgentPosErrorContext | null;

    /**
     * Opens the panel and asks the agent for help with the failure reported last. The panel must
     * already be mounted.
     * @returns True when there was a recent failure to ask about.
     */
    export function requestPosErrorHelp(): boolean;

    /**
     * Shows a proactive notice about the associate's shift as a toast, whether or not the panel is
     * open. An alert with the same identifier replaces the earlier one.
     * @param alert The alert.
     */
    export function publishShiftAlert(alert: IShiftAlert): void;

    /**
     * Hides one shift alert.
     * @param id The alert's identifier.
     */
    export function dismissShiftAlert(id: string): void;

    /** Hides every shift alert. */
    export function clearShiftAlerts(): void;

    /**
     * Opens the panel and sends a request to the agent, as if the associate had typed it. The panel
     * must already be mounted.
     * @param prompt The request.
     */
    export function sendShiftPrompt(prompt: string): void;

    /**
     * Opens or closes the panel.
     * @returns True when the panel is now open.
     */
    export function toggle(): boolean;

    /**
     * Sets the panel open or closed explicitly.
     * @param isOpen True to open the panel.
     */
    export function setOpen(isOpen: boolean): void;

    /**
     * Reads whether the panel is currently open.
     * @returns True when the panel is open.
     */
    export function isOpen(): boolean;

    /**
     * Tells the caller whenever the panel opens or closes, however that happened.
     * @param listener Called with true when the panel opens and false when it closes.
     * @returns A function that stops the notifications.
     */
    export function subscribeToOpenState(listener: (isOpen: boolean) => void): () => void;

    /** A product to display, already resolved by POS. */
    export interface IAgentProductCard {
        recordId: number;
        name: string;
        itemId?: string;
        /** Formatted for display by POS, which owns currency and culture. */
        priceText?: string;
        /** Fully resolved by the view controller against the channel's media base URL. */
        imageUrl?: string;
        description?: string;
        productNumber?: string;
        unitOfMeasure?: string;
        /** Validated variant to add directly instead of prompting for dimensions. */
        selectedVariantId?: number;
        dimensionValues?: ReadonlyArray<string>;
        /** The unformatted price behind `priceText`, which the price filter compares. */
        price?: number;
        /**
         * The colour of the variant shown, when the card shows one. Once POS has built the filter
         * tags, the key of the Color tag it matches.
         */
        variantColor?: string;
        /**
         * The size of the variant shown, when the card shows one. Once POS has built the filter tags,
         * the key of the Size tag it matches.
         */
        variantSize?: string;
    }

    /** Sanitized metadata for one or more Commerce tool calls made while producing a reply. */
    export interface IAgentToolActivity {
        name: string;
        detail?: string;
        count: number;
        status: "completed" | "failed";
    }

    /** What the curated product results need to render. */
    export interface IProductResultsProps {
        products: ReadonlyArray<IAgentProductCard>;
        bestMatchProductId?: number;
        bestMatchReason?: string;
        headline?: string;
        /** The stock the agent reported, at most one entry per product. */
        inventory?: ReadonlyArray<IAgentProductInventory>;
        /** The associate's store's name, which labels its stock. */
        currentStoreName?: string;
        /** Filter tags for the products: Color, Size and Price, then the other refiners Commerce returns. */
        filterFacets?: ReadonlyArray<IAgentProductFacet>;
        /** The tags selected when the results open, such as those selected in the chat. */
        initialFilterSelection?: IAgentProductFilterSelection;
        isLoading?: boolean;
        errorMessage?: string;
        onProductActivated?: (recordId: number) => void;
        onAddToCart?: (recordId: number) => Promise<void>;
        onCompareRequested?: (recordIds: ReadonlyArray<number>) => void;
        /**
         * Finds which of the products have the selected tags other than prices. Without it, only
         * price tags filter.
         */
        onFilterProducts?: (request: IAgentProductFilterRequest) => Promise<ReadonlyArray<number>>;
    }

    /**
     * Renders the agent's curated product results into the given element.
     * @param element The element the POS view controller renders into.
     * @param props The products POS resolved, plus the agent's recommendation.
     */
    export function mountProductResults(element: HTMLElement, props: IProductResultsProps): void;

    /**
     * Tears down product results previously rendered into the given element.
     * @param element The element previously passed to mountProductResults.
     */
    export function unmountProductResults(element: HTMLElement): void;

    /** What the product comparison app needs to render. */
    export interface IProductCompareProps {
        products: ReadonlyArray<IAgentProductCard>;
        bestMatchProductId?: number;
        bestMatchReason?: string;
        onProductActivated?: (recordId: number) => void;
    }

    /**
     * Renders a product comparison into the given element.
     * @param element The element the POS view controller renders into.
     * @param props The products and recommendation to compare.
     */
    export function mountProductCompare(element: HTMLElement, props: IProductCompareProps): void;

    /**
     * Tears down a product comparison previously rendered into the given element.
     * @param element The element previously passed to mountProductCompare.
     */
    export function unmountProductCompare(element: HTMLElement): void;

    /** One line of a purchase to return, as the agent proposes it or the associate picks it on the card. */
    export interface IAgentReturnLineRequest {
        /** The line number on the original purchase. */
        lineNumber: number;
        /** How many to return. Positive, and no more than the line's returnable quantity. */
        quantity: number;
        /** The return reason code. Required unless the store has no return reason codes. */
        reasonCodeId?: string;
        /** The reason subcode, required when the reason code has subcodes. */
        subReasonCodeId?: string;
        /** The text a reason code without subcodes asks for. Up to 100 characters. */
        reasonCodeInput?: string;
    }

    /** One line of a purchase and how much of it can be returned, as Commerce reports it. */
    export interface IAgentReturnableLine {
        lineNumber: number;
        name: string;
        productId?: number;
        itemId?: string;
        imageUrl?: string;
        /** The variant, for example "Color: Black", "Size: M". */
        dimensions?: ReadonlyArray<string>;
        returnableQuantity: number;
        /** The line's total on the original purchase. */
        totalAmount: number;
        /** Why the line can't be returned. Absent when it can. */
        notReturnableReason?: string;
    }

    /** One return reason subcode. */
    export interface IAgentReturnSubReasonCode {
        subReasonCodeId: string;
        description: string;
    }

    /** One return reason code the store allows. */
    export interface IAgentReturnReasonCode {
        reasonCodeId: string;
        description: string;
        /** The question to answer when the reason code has no subcodes and asks for text. */
        inputPrompt?: string;
        subReasonCodes: ReadonlyArray<IAgentReturnSubReasonCode>;
    }

    /** A purchase POS read for a return, for the associate to choose what to return. */
    export interface IAgentReturnPurchaseReceipt {
        /** The reference the purchase was found by. */
        orderReference: string;
        /**
         * The sales order invoiceChoices belong to, when orderReference isn't the sales order itself but a
         * receipt of it.
         */
        salesId?: string;
        /** The purchase's lines, without the ones voided on the original sale. */
        lines: ReadonlyArray<IAgentReturnableLine>;
        /** How many lines were voided on the original sale and left out of lines. Absent when none were. */
        voidedLineCount?: number;
        reasonCodes: ReadonlyArray<IAgentReturnReasonCode>;
        /** The agent's proposed lines that POS kept, already checked against the purchase. */
        proposedLines: ReadonlyArray<IAgentReturnLineRequest>;
        /** What POS changed or dropped from the agent's proposal, and why. */
        proposalNotes?: ReadonlyArray<string>;
        /**
         * When orderReference is a sales order with more than one invoice, or a receipt of one, the invoices to
         * choose from. lines is then empty, and the card reads the purchase again by the invoice the associate
         * chooses.
         */
        invoiceChoices?: ReadonlyArray<IAgentReturnInvoiceChoice>;
    }

    /** One invoice of a sales order, for the associate to choose the one the items are on. */
    export interface IAgentReturnInvoiceChoice {
        invoiceId: string;
        /** When the invoice was posted, as an ISO date. */
        invoiceDate?: string;
        /** The invoice's total. */
        amount?: number;
        currencyCode?: string;
    }

    /** One line of a return cart. Amounts are positive. */
    export interface IAgentReturnCartLine {
        lineId: string;
        originalLineNumber: number;
        productId?: number;
        itemId?: string;
        name: string;
        imageUrl?: string;
        dimensions?: ReadonlyArray<string>;
        quantity: number;
        unitPrice: number;
        netAmountWithTax: number;
        reasonCodeId?: string;
    }

    /** A card on the original purchase that the refund goes back to. */
    export interface IAgentRefundCard {
        tenderTypeName?: string;
        cardTypeId?: string;
        cardLast4?: string;
    }

    /** A return cart Commerce created. Nothing has been refunded yet. */
    export interface IAgentReturnCart {
        cartId: string;
        /** The purchase the lines are returned from. */
        returnTransactionId?: string;
        currencyCode?: string;
        lines: ReadonlyArray<IAgentReturnCartLine>;
        subtotalAmount: number;
        taxAmount: number;
        /** What the customer gets back. Confirm it with the customer before refunding. */
        refundDue: number;
        refundToCards: ReadonlyArray<IAgentRefundCard>;
    }

    /** One refund made to a card. */
    export interface IAgentReturnRefund {
        tenderTypeName?: string;
        cardTypeId?: string;
        /** The card's last four digits. */
        maskedCardNumber?: string;
        amount: number;
    }

    /** What refunding a return cart did. */
    export interface IAgentReturnRefundOutcome {
        cartId: string;
        isCompleted: boolean;
        /** True when the return had already been completed, so nothing was refunded again. */
        alreadyCompleted: boolean;
        refundedAmount: number;
        remainingRefundDue: number;
        refunds: ReadonlyArray<IAgentReturnRefund>;
        returnTransactionId?: string;
        receiptId?: string;
    }

    /** What suspending a return cart did. */
    export interface IAgentSuspendedReturn {
        cartId: string;
        isSuspended: boolean;
        /** The receipt to recall the return by in POS. */
        suspendedReceiptId?: string;
        refundDue: number;
        lineCount: number;
    }

    /** A run of receipt text. Bold text is what the printer prints double width. */
    export interface IAgentReceiptTextRun {
        text: string;
        bold?: boolean;
    }

    /** One receipt of a completed return, as the register prints it. */
    export interface IAgentReturnReceipt {
        /** Identifies the receipt when it is printed. */
        key: string;
        title: string;
        receiptId?: string;
        /** The receipt's lines, each a list of runs, in the receipt's fixed-width layout. */
        lines: ReadonlyArray<ReadonlyArray<IAgentReceiptTextRun>>;
        /** True when the register has a printer set up to print it. */
        canPrint: boolean;
    }

    /** The receipts of a completed return. */
    export interface IAgentReturnReceipts {
        transactionId: string;
        receipts: ReadonlyArray<IAgentReturnReceipt>;
    }

    /**
     * The return operations the return card runs, supplied by POS because only POS can reach the store
     * tools. Each one changes store data only when the associate confirms on the card. A failed operation
     * rejects with an Error whose message the associate can read and whose `code` is the store tool's
     * error code without its Microsoft_Dynamics_Mcp_ prefix, for example RefundStatusUnknown, so the card
     * can tell whether anything was refunded.
     */
    export interface IAgentReturnOperations {
        /** Reads a purchase and what can be returned from it. Changes nothing. */
        findPurchaseAsync(orderReference: string): Promise<IAgentReturnPurchaseReceipt>;
        /** Creates a return cart for the lines, or adds them to a cash-and-carry return cart. Refunds nothing. */
        createReturnCartAsync(
            orderReference: string,
            lines: ReadonlyArray<IAgentReturnLineRequest>,
            cartId?: string
        ): Promise<IAgentReturnCart>;
        /** Refunds the return cart to the original cards and completes the return. Never retried automatically. */
        processReturnRefundAsync(cartId: string, expectedRefundAmount: number, receiptEmail?: string): Promise<IAgentReturnRefundOutcome>;
        /** Suspends the return cart so it can be recalled and finished in POS. */
        suspendReturnCartAsync(cartId: string): Promise<IAgentSuspendedReturn>;
        /**
         * Recalls a suspended return cart into POS and opens the transaction screen, where the associate
         * finishes it with POS's own payment operations. Refunds nothing. Optional: without it the card
         * only says which receipt to recall in POS.
         */
        openSuspendedReturnInPosAsync?(cartId: string): Promise<void>;
        /**
         * Reads a completed return's receipts the way POS formats them for this register, without
         * printing or emailing them. Optional: without it the card doesn't offer to show the receipt.
         */
        getReturnReceiptsAsync?(transactionId: string): Promise<IAgentReturnReceipts>;
        /**
         * Prints one of a completed return's receipts on the register's printers. Optional: without it
         * the card only shows the receipt.
         * @param transactionId The return transaction.
         * @param receiptKey The receipt's key from getReturnReceiptsAsync.
         * @param isCopy True to print it as a copy.
         */
        printReturnReceiptAsync?(transactionId: string, receiptKey: string, isCopy: boolean): Promise<void>;
    }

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

    /** What the Shifts view needs to render. */
    export interface IShiftsViewProps {
        /** Set only after POS verifies the signed-in employee has manager privileges. */
        canReviewShiftWarnings?: boolean;
        /** The store's shifts, with their figures when POS read them. */
        snapshot?: IAgentShiftSnapshotReceipt;
        /** The store's safes. */
        safes?: IAgentSafeSnapshotReceipt;
        /** The cash lines on the store's non-closed shifts. */
        reconciliation?: IAgentCashReconciliationReceipt;
        /** The closing assistant's steps for one shift, when the associate asked for them. */
        closingSteps?: IAgentClosingStepsReceipt;
        isLoading?: boolean;
        /** Set when POS could not read the shifts. */
        errorMessage?: string;
        /** What else POS could not read, such as the safes, one sentence each. */
        notes?: ReadonlyArray<string>;
        /** Runs the closing assistant's close step. Without it the step sends its request instead. */
        operations?: IAgentShiftOperations;
        /** The store's currency formatter. */
        formatCurrency?: (amount: number) => string;
        /** Sends a request to the side chat as if the associate had typed it. */
        onPrompt: (prompt: string) => void;
        /** Reads everything again. */
        onRefresh?: () => void;
        /** Shows or hides closed shifts opened in the last two days. */
        onIncludeClosedChange?: (includeClosed: boolean) => void;
        /** Shows the closing assistant for a shift, or for this register's shift when none is given. */
        onShowClosingAssistant?: (shift?: IAgentShiftKey) => void;
        /** Hides the closing assistant. */
        onHideClosingAssistant?: () => void;
    }

    /**
     * Renders the Shifts view into the given element. Calling it again for the same element
     * re-renders in place.
     * @param element The element the POS view controller renders into.
     * @param props The shifts, safes and cash lines POS read, and what the page's buttons do.
     */
    export function mountShiftsView(element: HTMLElement, props: IShiftsViewProps): void;

    /**
     * Tears down the Shifts view previously rendered into the given element.
     * @param element The element previously passed to mountShiftsView.
     */
    export function unmountShiftsView(element: HTMLElement): void;

    /** Follows shift status and cash reconciliation changes made by the cards. */
    export function subscribeToShiftDataChanges(listener: (outcome?: IAgentCloseShiftOutcome) => void): () => void;

    /** Notifies views to reread shift data, independently of a financial operation's outcome. */
    export function notifyShiftDataChanged(outcome?: IAgentCloseShiftOutcome): void;

    export function matchesShiftCardFilters(shift: IAgentShiftSummary, filters: IAgentShiftFilters): boolean;
    export function readShiftFilters(value: unknown): IAgentShiftFilters | undefined;
}
