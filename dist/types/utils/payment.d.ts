import type { InitializedConfig } from "../types/config.js";
import type { PaymentInfo, ServerResponseBody, ServerTip } from "../types/responses.js";
/**
 * Handle x402 payment flow using Coinbase x402 client pattern
 * 1. Initialize x402Client and register payment scheme
 * 2. Wrap fetch with payment capabilities
 * 3. Make request (client handles 402 detection and payment)
 * 4. Extract payment receipt from response headers
 *
 * @param url
 * @param config
 * @param init
 */
export declare function handlePayment(url: string, config: InitializedConfig, init?: RequestInit): Promise<{
    response: Response;
    payment?: PaymentInfo;
}>;
/**
 * Handle API key auth flow — simple Bearer token request, no crypto.
 * No payment info is returned (not applicable for this auth mode).
 *
 * @param url
 * @param config
 * @param init
 */
export declare function handleApiKeyRequest(url: string, config: InitializedConfig, init?: RequestInit): Promise<{
    response: Response;
}>;
/**
 * Best-effort read of a non-ok response's JSON body, for the NetworkError:
 *  - `message`: the server's reason. Fetch errors carry it at
 *    results[0].error.message, a fixed string (ex: "upstream forbidden");
 *    API-key auth / credits errors at the top level (ex: "No credits
 *    remaining. ..."). x402 payment errors have none (only `error`).
 *  - `tip`: the top-level `tip: { message, url }`, when there is something to
 *    try next.
 *  - `body`: the whole parsed body, as-is.
 *
 * @param response - non-ok Response (body is consumed)
 */
export declare function readServerError(response: Response): Promise<{
    message?: string;
    tip?: ServerTip;
    body?: ServerResponseBody;
}>;
