import type { ServerResponseBody, ServerTip } from "./responses.js";
/**
 * Base error class for all Minifetch errors
 */
export declare class MinifetchError extends Error {
    /**
     *
     * @param message
     */
    constructor(message: string);
}
/**
 * Thrown when URL validation fails
 */
export declare class InvalidUrlError extends MinifetchError {
    /** The url Minifetch was asked for: the server's, or the url the client was about to send. */
    readonly requestUrl?: string;
    /** The last url in the redirect chain, as the server reported it. */
    readonly url?: string;
    /** The server's tip: what to try next. Only set when the server sent one. */
    readonly tip?: ServerTip;
    /** The server's JSON response body, as-is. Only set when the server rejected the url. */
    readonly response?: ServerResponseBody;
    /**
     *
     * @param requestUrl - the url the client was about to send; used only when
     *   there is no server response (the client's own validation)
     * @param message - the client's validation message, or the server's reason as-is
     * @param tip - the server's tip, when it sent one
     * @param response - the server's JSON response body, as-is; `requestUrl` and
     *   `url` are then the server's, as it sent them
     */
    constructor(requestUrl: string, message?: string, tip?: ServerTip, response?: ServerResponseBody);
}
/**
 * Thrown when robots.txt blocks the request
 */
export declare class RobotsBlockedError extends MinifetchError {
    /** The url Minifetch was asked for, as the server reported it. Retry this one. */
    readonly requestUrl?: string;
    /** Where robots.txt blocked it: the last url in the redirect chain. Equal to requestUrl when no redirect was followed. */
    readonly url?: string;
    /** The server's tip: what to try next. Only set when the server sent one. */
    readonly tip?: ServerTip;
    /** The server's JSON response body, as-is. Only set when Minifetch answered with one. */
    readonly response?: ServerResponseBody;
    /**
     *
     * @param message - the server's reason, as-is
     * @param tip - the server's tip, when it sent one
     * @param response - the server's JSON response body, as-is; `requestUrl` and
     *   `url` are the server's, as it sent them
     */
    constructor(message?: string, tip?: ServerTip, response?: ServerResponseBody);
}
/**
 * Thrown when payment fails
 */
export declare class PaymentFailedError extends MinifetchError {
    /** The x402 network. Only set when known. */
    readonly network?: string;
    /** The underlying error, when there is one. Only set when there is one. */
    readonly originalError?: Error;
    /**
     *
     * @param message
     * @param network
     * @param originalError
     */
    constructor(message: string, network?: string, originalError?: Error);
}
/**
 * Thrown when extraction/fetch fails
 */
export declare class ExtractionFailedError extends MinifetchError {
    /** The url the client sent (the server's answer couldn't be read, so no `url`). */
    readonly requestUrl: string;
    /** HTTP status, when there is one. Only set when there is one. */
    readonly statusCode?: number;
    /** The underlying error, when there is one. Only set when there is one. */
    readonly originalError?: Error;
    /**
     *
     * @param requestUrl - the url the client sent
     * @param message
     * @param statusCode
     * @param originalError
     */
    constructor(requestUrl: string, message: string, statusCode?: number, originalError?: Error);
}
/**
 * Thrown when configuration is invalid
 */
export declare class ConfigurationError extends MinifetchError {
    /**
     *
     * @param message
     */
    constructor(message: string);
}
/**
 * Structured details of a non-ok API response, attached to {@link NetworkError}.
 */
export interface NetworkErrorDetails {
    /** HTTP status Minifetch returned (ex: 502) */
    statusCode?: number;
    /** The server's tip, when it sent one */
    tip?: ServerTip;
    /** The server's JSON response body, as-is */
    response?: ServerResponseBody;
}
/**
 * Thrown when network/API communication fails
 */
export declare class NetworkError extends MinifetchError {
    /** The underlying error, when there is one. Only set when there is one. */
    readonly originalError?: Error;
    /** HTTP status Minifetch returned (ex: 502) */
    readonly statusCode?: number;
    /** The server's tip: what to try next. Only set when the server sent one. */
    readonly tip?: ServerTip;
    /** The server's JSON response body, as-is. Only set when Minifetch answered with one. */
    readonly response?: ServerResponseBody;
    /** The url Minifetch was asked for, as the server reported it. Only on url errors. */
    readonly requestUrl?: string;
    /** The last url in the redirect chain (where it failed), as the server reported it. Only once something was fetched. */
    readonly url?: string;
    /** The target's own HTTP status (ex: 403), as the server reported it. `statusCode` is Minifetch's. */
    readonly upstreamStatusCode?: number;
    /**
     *
     * @param message
     * @param originalError
     * @param details - structured fields from a non-ok API response
     */
    constructor(message: string, originalError?: Error, details?: NetworkErrorDetails);
}
/**
 * Thrown when keyword-search query validation fails (empty, or over 50 chars).
 * The query sibling of {@link InvalidUrlError} — searchByKeyword takes a query,
 * not a URL, so bad input surfaces here instead.
 */
export declare class InvalidQueryError extends MinifetchError {
    readonly query: string;
    /**
     *
     * @param query
     * @param message
     */
    constructor(query: string, message?: string);
}
/**
 * Thrown when a keyword search fails (non-OK response or unexpected error).
 * The search sibling of {@link ExtractionFailedError}: it carries the `query`
 * rather than a `url`, since search has no target URL.
 */
export declare class SearchFailedError extends MinifetchError {
    readonly query: string;
    /** HTTP status, when there is one. Only set when there is one. */
    readonly statusCode?: number;
    /** The underlying error, when there is one. Only set when there is one. */
    readonly originalError?: Error;
    /**
     *
     * @param query
     * @param message
     * @param statusCode
     * @param originalError
     */
    constructor(query: string, message: string, statusCode?: number, originalError?: Error);
}
