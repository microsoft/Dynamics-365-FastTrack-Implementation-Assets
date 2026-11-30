/**
 * SAMPLE CODE NOTICE
 *
 * THIS SAMPLE CODE IS MADE AVAILABLE AS IS.  MICROSOFT MAKES NO WARRANTIES, WHETHER EXPRESS OR IMPLIED,
 * OF FITNESS FOR A PARTICULAR PURPOSE, OF ACCURACY OR COMPLETENESS OF RESPONSES, OF RESULTS, OR CONDITIONS OF MERCHANTABILITY.
 * THE ENTIRE RISK OF THE USE OR THE RESULTS FROM THE USE OF THIS SAMPLE CODE REMAINS WITH THE USER.
 * NO TECHNICAL SUPPORT IS PROVIDED.  YOU MAY NOT DISTRIBUTE THIS CODE UNLESS YOU HAVE A LICENSE AGREEMENT WITH MICROSOFT THAT ALLOWS YOU TO DO SO.
 */

import { ClientEntities } from "PosApi/Entities";

export function createProductDetailsNavigationParameters(
    productId: number
): ClientEntities.SimpleProductDetailsNavigationParameters {
    // The modern details view requires this flag, but the SDK navigation type does not expose it.
    const parameters: ClientEntities.SimpleProductDetailsNavigationParameters & { isSelectionMode?: boolean } =
        new ClientEntities.SimpleProductDetailsNavigationParameters(productId);
    parameters.isSelectionMode = false;
    return parameters;
}
