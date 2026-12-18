# Configure and use Commerce Assistant

Complete [Azure setup](../AzureResources/README.md) and
[POS installation](../Extensions/README.md) first.

## Prepare your store guidance

The supplied assistant instructions are deployed with the Azure resources. To tailor
the experience, [update the instructions](../AzureResources/docs/update-assistant-instructions.md)
with your store's guidance. To answer questions about products or policies,
[add the relevant documents](../AzureResources/docs/add-knowledge-documents.md).

Use products, customers, and delivery options available in your own Commerce channel.

## Open chat

1. Open POS and sign in as an associate.
2. Select the **Copilot icon** in the POS header to open the chat panel.
3. Enter a request, for example, **"Find a jacket for rainy weather."**
4. Review the response and product cards. Choose any required size, color, or other variant before selecting **Add to sale**.
5. Select **New chat** when you want to start another conversation.

Use your own product terms in the examples below.

| Task | Example request | What to check |
| --- | --- | --- |
| Find products | "Find a jacket for rainy weather." | The results match products sold in the current channel. |
| Refine a search | "Show me similar options in blue." | The selected product and variant match the customer's request. |
| Compare options | "Compare these jackets." | Review the displayed differences before selecting a product. |
| Get cart suggestions | "What goes well with the items in this cart?" | Review suggestions and add only the items the customer wants. |
| Prepare shipping | "Help me ship this cart to the customer." | Verify the customer, address, delivery option, and quantities. |
| Return items | "Start a return for receipt R-1001." | Use an actual test receipt; verify quantities, reasons, refund amount, and original cards. |
| Ask about a policy | "What is our return policy?" | Add your policy documents first and review any linked sources. |

## Return items

This scenario needs an open shift, an activated device, return permissions, and
the Commerce store MCP returns tools described in the
[extension prerequisites](../Extensions/README.md#prerequisites).
Use a test purchase paid entirely by card. For purchases paid another way, make
the return through normal POS operations.

1. Select **Start a return** in the expanded starter suggestions, or ask to return
   an item. Provide the actual receipt, sales order or invoice number.
2. If a sales order has several invoices, select the invoice containing the items.
   The card shows the purchase's returnable lines and omits lines voided on the sale.
3. Set a quantity and return reason together for each item. A quantity of zero
   skips a line. Choose any required detailed reason or answer its question.
   **All returnable** and **Reason for all** can fill in several lines at once.
4. Select **Create return**. Review the return's items, subtotal, tax, refund due
   and original cards. Creating the return does not refund the customer.
5. To refund to the original cards, select **Refund**, confirm the exact amount
   and cards with the customer, then select **Yes, refund**. After completion,
   **Show receipt** previews Commerce's receipt and **Print receipt** prints it
   when the register has a suitable configured printer.
6. To finish with normal POS payment operations instead, select **Finish in POS**
   and confirm. The card suspends and recalls that same return cart into the
   transaction screen; it no longer offers a refund itself. Alternatively,
   **Suspend** leaves a receipt ID to recall later. POS must have an empty
   transaction to recall a suspended return.

**Refund safety:** writes are never retried automatically. If Commerce reports
that nothing was refunded, resolve the error before trying again. If it confirms
the refund but not the completed return, the card can offer **Finish return**
once without refunding again. For an unknown, partial or interrupted refund,
stop and check the payment and return in POS; do not start another refund.

Closing and reopening the panel preserves an in-progress card. A new card for
the same reference in the same POS session continues an unsettled return instead
of creating another one. This protection is local to the session and reference:
using a different reference for the same purchase, reloading POS, signing out,
or locking the terminal must not be used to retry an uncertain refund. A request
already submitted to Commerce is not canceled by signing out. A created but
unsuspended return remains on the server even when it is not shown in POS.

Receipt previews show formatted text, not logos or barcodes. Receipt retrieval
requires a receipt printer in the hardware profile; printing from Cloud POS also
requires a paired hardware station and reachable printer.

## Manage shifts and cash

Open the samples menu in the POS header and select **Copilot > Shifts**, or ask
**Show my store's shifts** in chat. The [store MCP tools](../Extensions/README.md#shifts-and-cash)
must be available. Use a test store and verify the opening terminal and shift
number before confirming any action.

| Try asking | What to expect |
| --- | --- |
| Show my open shifts from today | Filter shifts by opening terminal or date. **Include closed shifts** covers shifts opened in the last 48 hours, not all shifts closed during that time. |
| Show my shift's X report | Review shift figures. Commerce logs X/Z report reads as printing, including reports used to populate snapshot totals. |
| Show safe balances | Review the store's safes and balances. |
| Record a safe drop | Check the shift, tender, currency, amount and safe on the form before submitting. Starting amounts, float entries, tender removals, bank drops and tender declarations also use forms. |
| Reconcile cash for my shift | Review the lines, select the correct ones, enter a reason and confirm. Use **Reconciled** to review groups before undoing a reconciliation. |
| Help me close my shift | Open **Closing assistant**. Use **Mark done** for manual steps even while cash lines are pending. Reconciliation is verified separately; manual checks cannot override it. |

The closing reminder uses the register's clock and defaults to 9 PM if the
store's guidance does not specify a time. **Close my shift** opens a confirmation,
not a completed close. Blind close leaves final closing for later. When reviewing
several shifts, confirm each one separately. Closing your attached shift can sign
you out of POS.

If a cash or close result is uncertain, check the shift, cash lines and recorded
transactions in Commerce before trying again. Do not repeat a submission just
because the response was interrupted. For an uncertain cash movement, verify
the outcome before opening a new form.

## Enter a counter order

Open the samples menu in the POS header, then select **Copilot > Counter order**.

### Paste an item list

1. Select **Bulk add items** > **Paste item list**.
2. Paste one item ID and quantity per line. For example:

   ```text
   ITEMSKU-001 x2
   ITEMSKU-002 x3
   ```

3. Replace the example IDs with items sold in your channel. Correct any reported errors and review the products and quantities.
4. Select **Add to cart**, then check the cart before proceeding to payment.

### Add from a photo

1. Select **Bulk add items** > **Add from photo**.
2. Choose a clear photo of the customer's item list and follow the prompts.
3. Check the cart when processing finishes. If only some items were added or the request was interrupted, check existing quantities before trying again.

Photo entry requires an image-capable model and access to your Commerce cart.

## Customer-order lookup

Open the samples menu and select **Copilot > Customer order lookup**.

The sample starts in demonstration mode, which simulates a lookup failure so you can
try error assistance. For real lookups, set `SIMULATE_OUTAGE_BY_DEFAULT` to `false` in
[`CustomerOrderLookup.ts`](../Extensions/Pos/Extend/Agent/CustomerOrderLookup.ts),
then [rebuild and redeploy](../Extensions/README.md#build) the extension.

## Check the experience before rollout

1. Find a product, select its variant, add it to the sale, and verify its quantity and price.
2. Try a comparison, a cart suggestion, and a counter-order item list.
3. Test shipping and customer-order tasks with valid test customers and addresses.
4. If using documents or photos, verify a policy answer and a photo request.
5. Start a new chat, sign out, and lock the terminal. Confirm another associate does not inherit the conversation.
6. With test purchases, exercise the return card's refund, suspend and **Finish in POS** paths, including failure handling and receipt printing.
7. In a test store, compare the Shifts view with POS, check permissions with cashier and manager accounts, and verify that opening a cash form or close preview alone makes no financial change.

Voice input requires browser support and microphone permission.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Chat icon is missing | Confirm the POS package reached the correct CSU, then reopen POS and sign in. Windows Store Commerce also needs its matching extension installer. |
| Chat fails to connect | Confirm the build used the `apimGatewayUrl` from your deployment. Check authentication and that the gateway allows the POS origin; Windows Store Commerce also uses `https://local.storecommerce.dynamics.com`. |
| Product search returns no usable results | Confirm the products are available in the active channel and Commerce MCP is enabled and reachable. |
| A policy answer is missing | Confirm the document is available to the assistant using the [document guide](../AzureResources/docs/add-knowledge-documents.md). |
| A photo request fails | Check that the photo is PNG, JPEG, WebP, or GIF, then check its size, model support, and the deployed attachment endpoint. |
| A return cannot be found or started | Check the actual receipt/invoice, the open shift, the associate's permissions, store MCP availability, and that the purchase was paid entirely by card. |
| A refund's outcome is unknown | Check the payment and return in POS before retrying. Do not start a second return or refund. |
| A return receipt cannot be shown or printed | Check the register's receipt-printer configuration, and the paired hardware station when using Cloud POS. |
| Shifts cannot be read, or a store tool returns 403 | Verify the register's Retail Server exposes `/mcp/store` for employee callers, not the consumer `/mcp` endpoint. Check the device session, permissions and allowed POS origin. Chat connectivity alone does not verify the store tools. |

[Back to Commerce Assistant](../README.md)
