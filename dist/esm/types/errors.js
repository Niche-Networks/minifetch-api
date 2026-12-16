/**
 * The url fields the server reported, lifted as-is from `response.results[0]`:
 * only the keys it sent. `requestUrl` is the url Minifetch was asked for, `url`
 * the last url in the redirect chain (where it failed; equal to requestUrl when
 * no redirect was followed), `upstreamStatusCode` the target's own HTTP status.
 *
 * @param response - the server's JSON response body
 */
function serverUrlFields(response) {
    // TODO: revisit when we scale up to multiple results per request
    const result = response?.results?.[0];
    return {
        ...(typeof result?.data?.requestUrl === "string" && { requestUrl: result.data.requestUrl }),
        ...(typeof result?.data?.url === "string" && { url: result.data.url }),
        ...(typeof result?.error?.statusCode === "number" && {
            upstreamStatusCode: result.error.statusCode,
        }),
    };
}
/**
 * Base error class for all Minifetch errors
 */
export class MinifetchError extends Error {
    /**
     *
     * @param message
     */
    constructor(message) {
        super(message);
        this.name = "MinifetchError";
        Object.setPrototypeOf(this, MinifetchError.prototype);
    }
}
/**
 * Thrown when URL validation fails
 */
export class InvalidUrlError extends MinifetchError {
    /**
     *
     * @param requestUrl - the url the client was about to send; used only when
     *   there is no server response (the client's own validation)
     * @param message - the client's validation message, or the server's reason as-is
     * @param tip - the server's tip, when it sent one
     * @param response - the server's JSON response body, as-is; `requestUrl` and
     *   `url` are then the server's, as it sent them
     */
    constructor(requestUrl, message, tip, response) {
        super(message ?? "");
        this.name = "InvalidUrlError";
        if (response) {
            const fields = serverUrlFields(response);
            if (fields.requestUrl)
                this.requestUrl = fields.requestUrl;
            if (fields.url)
                this.url = fields.url;
        }
        else if (typeof requestUrl === "string" && requestUrl) {
            this.requestUrl = requestUrl;
        }
        if (tip)
            this.tip = tip;
        if (response)
            this.response = response;
        Object.setPrototypeOf(this, InvalidUrlError.prototype);
    }
}
/**
 * Thrown when robots.txt blocks the request
 */
export class RobotsBlockedError extends MinifetchError {
    /**
     *
     * @param message - the server's reason, as-is
     * @param tip - the server's tip, when it sent one
     * @param response - the server's JSON response body, as-is; `requestUrl` and
     *   `url` are the server's, as it sent them
     */
    constructor(message, tip, response) {
        super(message ?? "");
        this.name = "RobotsBlockedError";
        const fields = serverUrlFields(response);
        if (fields.requestUrl)
            this.requestUrl = fields.requestUrl;
        if (fields.url)
            this.url = fields.url;
        if (tip)
            this.tip = tip;
        if (response)
            this.response = response;
        Object.setPrototypeOf(this, RobotsBlockedError.prototype);
    }
}
/**
 * Thrown when payment fails
 */
export class PaymentFailedError extends MinifetchError {
    /**
     *
     * @param message
     * @param network
     * @param originalError
     */
    constructor(message, network, originalError) {
        super(message);
        this.name = "PaymentFailedError";
        if (network)
            this.network = network;
        if (originalError)
            this.originalError = originalError;
        Object.setPrototypeOf(this, PaymentFailedError.prototype);
    }
}
/**
 * Thrown when extraction/fetch fails
 */
export class ExtractionFailedError extends MinifetchError {
    /** The url the client sent (the server's answer couldn't be read, so no `url`). */
    requestUrl;
    /**
     *
     * @param requestUrl - the url the client sent
     * @param message
     * @param statusCode
     * @param originalError
     */
    constructor(requestUrl, message, statusCode, originalError) {
        super(message);
        this.name = "ExtractionFailedError";
        this.requestUrl = requestUrl;
        if (statusCode !== undefined)
            this.statusCode = statusCode;
        if (originalError)
            this.originalError = originalError;
        Object.setPrototypeOf(this, ExtractionFailedError.prototype);
    }
}
/**
 * Thrown when configuration is invalid
 */
export class ConfigurationError extends MinifetchError {
    /**
     *
     * @param message
     */
    constructor(message) {
        super(message);
        this.name = "ConfigurationError";
        Object.setPrototypeOf(this, ConfigurationError.prototype);
    }
}
/**
 * Thrown when network/API communication fails
 */
export class NetworkError extends MinifetchError {
    /**
     *
     * @param message
     * @param originalError
     * @param details - structured fields from a non-ok API response
     */
    constructor(message, originalError, details) {
        super(message);
        this.name = "NetworkError";
        if (originalError)
            this.originalError = originalError;
        if (details?.statusCode !== undefined)
            this.statusCode = details.statusCode;
        // Assignment order is the order the fields print in: url fields before tip and response.
        const fields = serverUrlFields(details?.response);
        if (fields.requestUrl)
            this.requestUrl = fields.requestUrl;
        if (fields.url)
            this.url = fields.url;
        if (fields.upstreamStatusCode !== undefined) {
            this.upstreamStatusCode = fields.upstreamStatusCode;
        }
        if (details?.tip)
            this.tip = details.tip;
        if (details?.response)
            this.response = details.response;
        Object.setPrototypeOf(this, NetworkError.prototype);
    }
}
/**
 * Thrown when keyword-search query validation fails (empty, or over 50 chars).
 * The query sibling of {@link InvalidUrlError} — searchByKeyword takes a query,
 * not a URL, so bad input surfaces here instead.
 */
export class InvalidQueryError extends MinifetchError {
    query;
    /**
     *
     * @param query
     * @param message
     */
    constructor(query, message) {
        super(message || `Invalid query: ${query}`);
        this.name = "InvalidQueryError";
        this.query = query;
        Object.setPrototypeOf(this, InvalidQueryError.prototype);
    }
}
/**
 * Thrown when a keyword search fails (non-OK response or unexpected error).
 * The search sibling of {@link ExtractionFailedError}: it carries the `query`
 * rather than a `url`, since search has no target URL.
 */
export class SearchFailedError extends MinifetchError {
    query;
    /**
     *
     * @param query
     * @param message
     * @param statusCode
     * @param originalError
     */
    constructor(query, message, statusCode, originalError) {
        super(message);
        this.name = "SearchFailedError";
        this.query = query;
        if (statusCode !== undefined)
            this.statusCode = statusCode;
        if (originalError)
            this.originalError = originalError;
        Object.setPrototypeOf(this, SearchFailedError.prototype);
    }
}
