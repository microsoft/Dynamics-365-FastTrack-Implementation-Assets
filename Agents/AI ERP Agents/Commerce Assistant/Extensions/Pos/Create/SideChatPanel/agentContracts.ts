/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

/**
 * The contract between POS and the agent.
 *
 * POS publishes the names of the actions it can perform (`supportedActions`) on every request; the
 * agent replies with what to say (`displayMessage`) and what POS should do (`posActions`). The agent
 * instructions describe each action and the arguments it accepts, and the names tell the agent which
 * of those this POS build supports.
 *
 * These types live in the bundle so that both halves share one definition: the bundle renders the
 * results, and the POS extension code (which imports them through the `ContosoSideChat` AMD module)
 * builds the request and executes the actions.
 */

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

/**
 * Which of a customer's saved addresses an order ships to. "Primary" is the customer's primary
 * address. "Work" and "Business" are the same address type.
 */
export type AgentShippingAddressType = "Primary" | "Home" | "Work" | "Business" | "Delivery" | "Invoice" | "Other";

/** One product on the sale that ships, and the store that ships it. */
export interface IAgentShippingItem {
    /** A product on the sale: the identifier `sale` lists for it, or its master product's. */
    productId: number;
    /** The store that ships it, as the store number the inventory tool reported. Defaults to the request's. */
    shipFromStoreNumber?: string;
    /** Display only: how far away that store is, as the inventory tool reported it, for example "195.3 mi". */
    distance?: string;
    /** Display only: the product's available quantity at that store, from the inventory tool. */
    availableQuantity?: number;
}

/**
 * Ships products already on the sale to one of a customer's saved addresses, described in the
 * associate's words. POS finds the customer, the address and the delivery mode itself, so nothing the
 * agent reads or invents about them reaches the order.
 */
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

/**
 * Stock at one store, as the agent read it with the Commerce inventory tools.
 *
 * Display only: POS shows it on the product's card and does not check it. It is what the tools said
 * when the agent answered, so it can be out of date by the time the associate reads it.
 */
export interface IAgentStoreStock {
    /** The store's name as the inventory tool reported it. Only for another store; POS names its own. */
    name?: string;
    /** The available quantity. 0 when the store has none. */
    quantity?: number;
    /** The stock status as the inventory tool reported it, for example "Low stock", when it gave no quantity. */
    status?: string;
    /** How far away the store is, as the inventory tool reported it, with its unit, for example "12.4 mi". */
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
 * One filter the agent reports for a set of recommendations, such as the size the associate asked for.
 *
 * A hint only. POS builds the filter tags itself, from the channel's data for the products shown, and
 * filters those products in POS. An applied Color or Size the products all meet shows as a tag that is
 * already selected and cannot be cleared. Anything else is ignored.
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
    /** Where the store is, when Commerce has its location, so the agent can find the stores closest to it. */
    latitude?: number;
    longitude?: number;
}

/**
 * The register POS runs on and the shift open on it, so the agent can call the store's shift and cash
 * tools for "my shift" without asking which terminal and shift the associate means.
 */
export interface IAgentRegisterContext {
    /** This register's terminal, for example "HOUSTON-19". */
    terminalId: string;
    /** The open shift's numeric identifier, when the register has one. */
    shiftId?: number;
    /** The terminal the open shift belongs to, which the shift tools take with shiftId. */
    shiftTerminalId?: string;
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

/** The values the agent chose for an action. */
export interface IAgentActionDetails {
    /**
     * A product record identifier.
     *
     * Record identifiers exceed 32 bits (for example 68719492943) but stay well inside
     * `Number.MAX_SAFE_INTEGER`, so they survive JSON round-tripping as ordinary numbers.
     */
    productId?: number;
    /**
     * The products the agent curated, as record identifiers only.
     *
     * Identifiers rather than product records on purpose: POS reads every product it displays from
     * the channel itself, so nothing the agent might invent about a name or a price can reach the
     * screen. The agent decides *which* products; POS decides what they actually are. The one thing
     * the agent reports about them is stock, in `inventory`, which POS shows as the agent's report.
     */
    productIds?: number[];
    /** Exact variants selected for products whose requested dimensions were fully resolved. */
    productSelections?: IAgentProductSelection[];
    /** A fully resolved request to create and ship a customer order. */
    customerOrder?: IAgentCustomerOrderRequest;
    /** Ships the products on the sale to a customer's saved address. */
    shipping?: IAgentShippingRequest;
    /** The one product the agent recommends out of `productIds`. Shown first and badged. */
    bestMatchProductId?: number;
    /** Why that product was recommended, in one short sentence. Shown on its card. */
    bestMatchReason?: string;
    /** A short headline for the results, for example "Ski gear for a cold-weather trip". */
    headline?: string;
    /** One short reason per suggested product, saying why it goes with the current cart. */
    reasons?: IAgentProductReason[];
    /**
     * Each recommended product's stock at the associate's store and at the closest other store that
     * has it, as the agent read it with the inventory tools. Display only; POS does not check it.
     */
    inventory?: IAgentProductInventory[];
    /**
     * The filters the recommendations already meet, such as the size the associate asked for. POS
     * uses them only to tell which of its own filter tags are already applied.
     */
    filters?: IAgentProductFilter[];
    /** A cart planned from what the customer is shopping for, for the associate to review and add. */
    cartPlan?: IAgentCartPlan;
    /** The receipt, sales order or invoice to look up for a return. */
    orderReference?: string;
    /** Proposed return lines; POS checks them against the purchase. */
    returnLines?: IAgentReturnLineRequest[];
    /** Shift statuses to list, for example ["Open", "BlindClosed"]. POS lists every non-closed shift when absent. */
    statuses?: string[];
    /** Whether a shift list also includes closed shifts. */
    includeClosed?: boolean;
    /** Whether a shift list also reads each listed shift's report for its sales, voids and cash lines. POS reads them unless this is false. */
    includeTotals?: boolean;
    /** Restricts a shift list or starting-amount selection to shifts opened by the signed-in employee. */
    shiftScope?: "mine" | "store";
    /** Requested opening criteria, applied by POS before fixing list or starting-amount membership. */
    shiftFilters?: IAgentShiftFilters;
    /** Explicit closing intent for multiple shifts or resolving a named terminal. Browsing never starts a workflow. */
    closeWorkflow?: IAgentShiftCloseRequest;
    /** Whether a report is for the store's most recently closed shift, for "the Z report for my last shift". */
    lastClosed?: boolean;
    /** How a close card proposes to close the shift; the associate can change it before confirming. */
    closePhase?: AgentClosePhase;
    /** The original terminal of one shift. Pair with shiftId; POS uses its own shift when both are absent. */
    terminalId?: string;
    /** The numeric identifier of one shift. Pair with terminalId. */
    shiftId?: number;
    /** Explicit shifts for cash reconciliation or a multi-shift starting amount form. */
    shifts?: IAgentShiftKey[];
    /** Which reconciliation tab to show first. */
    reconciliationStatus?: AgentReconciliationStatus;
    /** A safe number or name. POS shows every safe in the store when absent. */
    safeSelector?: string;
    /** The cash movement to prefill a form for. Nothing is recorded until the associate submits it. */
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
    /** The amount for single-line movements, in `currency`. */
    amount?: number;
    /** A currency code from the store's cash management options. */
    currency?: string;
    /** A tender type identifier from the store's cash management options. */
    tenderTypeId?: string;
    /** The safe that supplies or receives the cash, when the store uses advanced cash management. */
    safeId?: string;
    /** The bank bag number for a bank drop. */
    bagNumber?: string;
}

/** Whether a closing step still needs doing; "blocked" when it cannot be done from the panel. */
export type AgentClosingStepStatus = "todo" | "done" | "attention" | "info" | "blocked";

/**
 * What the associate can do on a closing step without leaving the card: confirm a manual check,
 * declare tender, review cash lines, or close the shift.
 */
export type AgentClosingStepAction = "confirm" | "declareTender" | "reconcile" | "close";

/** How a shift can be closed: a full close, or a blind close that leaves the count for later. */
export type AgentClosePhase = "close" | "blindClose";

/** One step of closing a shift. */
export interface IAgentClosingStep {
    /** A short imperative title, for example "Count the cash drawer". */
    title: string;
    /** One or two sentences saying why or how, taken from the store's guidelines. */
    detail?: string;
    status?: AgentClosingStepStatus;
    /** A request to start the step. The card replaces {shift} with the reviewed shift's ID and terminal. */
    prompt?: string;
    /** What the card does when the associate starts the step. Without it the card sends the prompt. */
    action?: AgentClosingStepAction;
    /** The step's button text, for example "Sales finished, nothing pending". Without it the card names the action. */
    actionLabel?: string;
    /** The button text after starting the step, for example "Record again". */
    repeatActionLabel?: string;
    /** The guideline the step came from, for example "Closing checklist, step 4". */
    source?: string;
}

/** Closing steps the agent built from the store's closing guidelines and the shift's current data. */
export interface IAgentClosingStepsRequest {
    headline?: string;
    steps: IAgentClosingStep[];
    /** The guideline documents the steps came from, for example "Closing checklist". */
    source?: string;
}

/** The shift reminder and alert thresholds a store sets in its guidelines. */
export interface IAgentShiftAlertRules {
    /** Store-local time to remind associates to close their shift, as HH:mm, for example "21:00". */
    closeReminderTime?: string;
    /** The reminder text, from the store's closing checklist. */
    closeReminderMessage?: string;
    /** Voided transactions on one open shift that count as unusually high. */
    voidCountThreshold?: number;
    /** What to tell the associate when voids are unusually high, from the store's guidelines. */
    voidMessage?: string;
    /** The guideline documents the rules came from. */
    source?: string;
}

/** One action the agent wants POS to run. */
export interface IAgentPosAction {
    action: string;
    details?: IAgentActionDetails;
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

/** Whether POS could reach Commerce when an operation failed. */
export type AgentPosConnectivity = "Online" | "Offline";

/**
 * A POS operation that failed on the associate's screen, sent with the requests the associate types
 * while the failure is recent so the agent can look it up in the IT support guide. Diagnostic fields
 * only: never payment data, tokens or customer contact details.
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

/** What POS sends up on every request. */
export interface IAgentRequestEnvelope {
    text: string;
    conversationId: string;
    cartId: string;
    currentView: string;
    /** Names of the actions this POS build can perform. The agent instructions define each one. */
    supportedActions: string[];
    /**
     * Present only on turns POS started on its own. Names the POS event that started the turn; the
     * operator did not type anything.
     */
    trigger?: "cartItemAdded";
    /** Present only on automatic cart checks: the cart the agent is asked about. */
    cart?: IAgentCartSnapshot;
    /**
     * The associate's store, so the agent can check stock there and find the stores closest to it.
     * Sent with the requests the associate types, when POS can read it.
     */
    store?: IAgentStoreContext;
    /**
     * The register and the shift open on it, so the agent can call the store's shift and cash tools for
     * "my shift". Sent with the requests the associate types, when POS can read it.
     */
    register?: IAgentRegisterContext;
    /**
     * Present only when the associate attached files to the message: their names and types, in the
     * order attached. The files themselves travel beside the envelope, and the gateway gives them to
     * the agent as images and documents it can read.
     */
    attachments?: IAgentAttachmentInfo[];
    /**
     * The products on the current sale, so the agent can act on them, for example to ship them. Sent
     * with the requests the associate types, when the sale has any.
     */
    sale?: IAgentSaleSnapshot;
    /**
     * A POS operation that failed on the associate's screen in the last few minutes. Sent with the
     * requests the associate types, so the agent can help with it.
     */
    posError?: IAgentPosErrorContext;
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

/** A product display model already resolved from the Commerce channel by POS. */
export interface IAgentProductCard {
    recordId: number;
    name: string;
    itemId?: string;
    /** Formatted for display by POS, which owns currency and culture. */
    priceText?: string;
    /** Fully resolved by POS against the channel's media base URL. */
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
     * The colour of the variant shown, when the card shows one. Empty for a master product. Once POS
     * has built the filter tags, the key of the Color tag it matches.
     */
    variantColor?: string;
    /**
     * The size of the variant shown, when the card shows one. Empty for a master product. Once POS
     * has built the filter tags, the key of the Size tag it matches.
     */
    variantSize?: string;
}

/**
 * What a filter tag row filters on: the colour or size of a product's variants, its price, its
 * customer rating, its category, or another attribute or dimension Commerce returned as a refiner.
 */
export type AgentProductFacetKind = "color" | "size" | "price" | "rating" | "category" | "attribute";

/** One filter tag, such as a colour, a size, a price range, a rating or a category. */
export interface IAgentProductFacetValue {
    /** Identifies the value within its facet. Stable across renders. */
    key: string;
    /** The text on the tag, for example "Black", "M", "Under $50" or "4 stars and up". */
    label: string;
    /** The colour of a colour tag's swatch, as a CSS colour, when Commerce has one. */
    swatchColor?: string;
    /** The lowest price a price tag includes. */
    minPrice?: number;
    /** The price a price tag stops below. */
    maxPrice?: number;
    /**
     * The Commerce refiner value behind any tag but a price range. POS sends it back to Commerce to
     * find the products that have the value. Opaque to the panel.
     */
    refinerValue?: unknown;
}

/**
 * One row of filter tags on a set of recommendations, built by POS from the refiners Commerce returns
 * for the products shown, and from their prices. Selecting tags narrows those products in POS; the
 * agent is not asked again.
 */
export interface IAgentProductFacet {
    /**
     * Identifies the row among the rows shown: "color", "size" and "price" for those rows, and one
     * per refiner for the others. The selection is keyed by it.
     */
    key: string;
    kind: AgentProductFacetKind;
    /** The row's label, for example "Color", "Rating" or "Category". */
    label: string;
    /** The tags, in the order Commerce lists them. Only the locked tag when `lockedKey` is set. */
    values: ReadonlyArray<IAgentProductFacetValue>;
    /**
     * The value every product shown already has, such as the size the associate asked for. Its tag
     * shows as selected and cannot be cleared.
     */
    lockedKey?: string;
    /** True when one tag at a time can be selected in the row, as Commerce marks single-select refiners and ranges. */
    singleSelect?: boolean;
    /**
     * True for a product dimension other than Color and Size, such as Style, whose value is a variant's.
     * Its locked tag is sent to Commerce with the tags selected, as Color's and Size's are.
     */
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

/** Sanitized metadata for one or more Commerce tool calls made while producing a reply. */
export interface IAgentToolActivity {
    name: string;
    detail?: string;
    count: number;
    status: "completed" | "failed";
}

/** How an action POS attempted to run turned out. */
export type ActionOutcome = "ran" | "failed" | "unsupported";

/** How POS runs a batch of the agent's actions. */
export interface IAgentActionExecutionOptions {
    /**
     * True for a turn POS started on its own, such as an automatic cart check. POS then only shows
     * suggested products in the panel. It never navigates or changes the transaction, and it ignores
     * every other action.
     */
    automatic?: boolean;
    /**
     * Products already in the cart, including the masters of variants in it. POS leaves them out of
     * suggestions, whatever the agent returned.
     */
    excludedProductIds?: ReadonlyArray<number>;
}

/**
 * What an inline product preview shows: products the agent recommended in answer to the operator,
 * or products it suggested to go with the current cart.
 */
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
     * Filter tags for recommendations, built by POS for the products shown: Color, Size and Price,
     * then the other refiners Commerce returns, such as Rating and Category. Never set for cart
     * suggestions.
     */
    filterFacets?: ReadonlyArray<IAgentProductFacet>;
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

/**
 * A record of one action POS attempted, shown under the reply in the panel.
 *
 * Surfaced rather than logged only, so that an agent asking for the wrong thing is immediately
 * visible instead of looking like the panel silently did nothing.
 */
export interface IActionReceipt {
    /** The action name the agent asked for. */
    action: string;
    /** A short human readable summary, for example: Opened Search results for "Jacket". */
    summary: string;
    outcome: ActionOutcome;
    /** Present when POS resolved recommended products that the panel can preview. */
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

/**
 * A shift's figures for the shift list, read from its report and live cash reconciliation. An open
 * shift's stored totals stay at zero until it closes, so its sales and voids come from the printed X report.
 */
export interface IAgentShiftMetrics {
    salesTotal?: number;
    returnsTotal?: number;
    saleCount?: number;
    voidCount?: number;
    unreconciledLineCount?: number;
    hasPendingOfflineTransactions?: boolean;
    /** True when the figures were read from the printed report rather than stored totals. */
    fromReportText?: boolean;
}

/** One shift, as the store tools report it. */
export interface IAgentShiftSummary {
    /** Status- and permission-filtered close actions. Missing permissions never grant access. */
    allowedClosePhases?: ReadonlyArray<AgentClosePhase>;
    closePermissionNote?: string;
    canReadReport?: boolean;
    shiftId: number;
    /** The terminal the shift was opened on. */
    terminalId: string;
    /** The terminal the shift is in use on now, when different. */
    currentTerminalId?: string;
    /** None, Open, BlindClosed, Suspended, Invalid or Closed. */
    status: string;
    staffId?: string;
    currentStaffId?: string;
    cashDrawer?: string;
    openedAt?: string;
    statusChangedAt?: string;
    closedAt?: string;
    isShared?: boolean;
    /** The shift's sales, voids and cash lines, when POS read them. */
    metrics?: IAgentShiftMetrics;
}

/** The store's shifts, read by POS. */
export interface IAgentShiftSnapshotReceipt {
    listScope?: IAgentShiftListScope;
    /** Fixed closing scope, present only for an explicit multi-close request. */
    closeWorkflow?: IAgentShiftCloseWorkflow;
    storeNumber?: string;
    /** This register's terminal. */
    terminalId?: string;
    /** This register's open shift, when it has one. */
    currentShiftId?: number;
    currentShiftTerminalId?: string;
    includeClosed: boolean;
    shifts: ReadonlyArray<IAgentShiftSummary>;
    /** True when POS read each listed shift's figures. */
    totalsIncluded?: boolean;
    /** When POS read the shifts, as an ISO date. */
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
    /** What the shift should hold for the tender. */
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
    /** X for a shift that is still open or blind closed, Z for a closed shift. */
    reportType: "X" | "Z";
    staffId?: string;
    cashDrawer?: string;
    openedAt?: string;
    closedAt?: string;
    /** True when the stored totals stay at zero until the shift closes; the report text has the live figures. */
    totalsPending: boolean;
    totals: IAgentShiftReportTotals;
    /** Voided sales counted from the report text, for a shift that is still open. */
    liveVoidCount?: number;
    unreconciledLineCount?: number;
    hasPendingOfflineTransactions?: boolean;
    tenders: ReadonlyArray<IAgentShiftTenderTotal>;
    reportTitle?: string;
    /** The report as it prints, without printer control codes. */
    reportText?: string;
    /** The printed report split into its headed sections, such as "Total amounts" and "Statistics". */
    sections?: ReadonlyArray<IAgentReportSection>;
    /** Why the report text is unavailable, when it is. */
    reportLimitation?: string;
}

/** One headed section of a printed shift report. */
export interface IAgentReportSection {
    title: string;
    rows: ReadonlyArray<{ label: string; value: string }>;
}

/** One cash line that can be reconciled. */
export interface IAgentCashLine {
    /** The reconciliation identifier the tools use for the line. */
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
    /** Where the cash came from, for display. */
    source?: string;
    /** Where the cash went, for display. */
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
    /** The longest reconciliation reason the tools accept. */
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
    /** The shift the movement is recorded on. */
    terminalId: string;
    shiftId: number;
    channelCurrency: string;
    currencies: ReadonlyArray<string>;
    /** The tenders and currency combinations the movement allows. */
    tenders: ReadonlyArray<IAgentCashTenderOption>;
    /** True for drops and declarations, which take one line per tender and currency. */
    perTender: boolean;
    useAdvancedCashManagement: boolean;
    /** The safes the cash can come from or go to, when the counterparty is a safe. */
    safes: ReadonlyArray<IAgentSafeBalance>;
    /** The other side the associate chooses: a safe or another shift with advanced cash management, otherwise none. */
    counterparty: AgentCashCounterpartyKind;
    /** The store's other non-closed shifts, when the counterparty is a shift. */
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
    /** The guideline documents the steps came from. */
    source?: string;
    /** The close confirmation for a "close" step. */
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
    /** The way the card selects first. */
    defaultPhase?: AgentClosePhase;
    voidCount?: number;
    unreconciledLineCount?: number;
    hasPendingOfflineTransactions?: boolean;
    /** Why the shift cannot be closed from the panel, when it cannot. */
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
    /** The shift's status after closing. */
    status: string;
    /** The close transaction Commerce recorded. */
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
    /** The reconciliation groups made or removed. */
    affectedGroupIds: ReadonlyArray<string>;
    /** Set when Commerce saved the change but could not confirm it; review the lines again. */
    failureReason?: string;
}

/** One amount on a cash movement. */
export interface IAgentCashMovementAmount {
    /** Required for drops and declarations, one line per tender and currency. */
    tenderTypeId?: string;
    currency: string;
    /** In major units of `currency`. */
    amount: number;
}

/** A tender counted again after a counting difference, and how many times it has been recounted. */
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
    /** The safe the cash comes from or goes to, with advanced cash management. */
    safeId?: string;
    /** The shift the cash goes to, for a tender removal with advanced cash management. */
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
    /** "recorded", or "recountRequired" when a declared tender is outside the allowed counting difference. */
    result: "recorded" | "recountRequired";
    transactionId?: string;
    channelCurrency?: string;
    amounts?: ReadonlyArray<IAgentRecordedCashAmount>;
    /** The tender to count again, when a recount is required. */
    recountTenderTypeId?: string;
    message?: string;
}

/**
 * Store operations the shift and cash cards run, supplied by POS because only POS can reach the store
 * tools. Each one changes store data only when the associate submits a card.
 */
export interface IAgentShiftOperations {
    /** Opens a starting amount review limited to selected members of the original shift list. */
    prepareStartingAmountsAsync(snapshot: IAgentShiftSnapshotReceipt, shifts: ReadonlyArray<IAgentShiftKey>): Promise<IAgentCashMovementFormReceipt>;
    /** Records a confirmed set once, sequentially; stops when the form or session is no longer active. */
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
    /** Reads the pending and reconciled cash lines on the shifts again. */
    reviewCashLinesAsync(shifts: ReadonlyArray<IAgentShiftKey>): Promise<IAgentCashReconciliationReceipt>;
    /** Reconciles the selected pending lines as one group, with one shared reason. */
    reconcileCashLinesAsync(
        shifts: ReadonlyArray<IAgentShiftKey>,
        lineIds: ReadonlyArray<string>,
        description: string
    ): Promise<IAgentCashReconciliationOutcome>;
    /** Undoes every whole group the selected reconciled lines belong to. */
    undoCashReconciliationAsync(
        shifts: ReadonlyArray<IAgentShiftKey>,
        lineIds: ReadonlyArray<string>
    ): Promise<IAgentCashReconciliationOutcome>;
    /** Records one cash movement. */
    recordCashMovementAsync(submission: IAgentCashMovementSubmission): Promise<IAgentCashMovementOutcome>;
    /** Closes or blind-closes one shift. */
    closeShiftAsync(shift: IAgentShiftKey, phase: AgentClosePhase): Promise<IAgentCloseShiftOutcome>;
}
