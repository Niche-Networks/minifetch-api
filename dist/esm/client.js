import { initConfig } from "./init.js";
import { validateAndNormalizeUrl, validateAndNormalizeQuery } from "./utils/validation.js";
import { handlePayment, handleApiKeyRequest, readServerError } from "./utils/payment.js";
import { InvalidUrlError, InvalidQueryError, RobotsBlockedError, PaymentFailedError, ExtractionFailedError, SearchFailedError, NetworkError, ConfigurationError, } from "./types/errors.js";
/** Every endpoint accepts GET (query string) or POST (JSON body). POST is the default. */
const DEFAULT_METHOD = "POST";
const TIER_PREFIX = {
    native: "",
    proxy: "/proxy",
    "proxy-render": "/proxy/render",
};
/**
 * Server error messages on a native extract / SEO audit meaning robots.txt
 * refused the fetch (the caller skipped the preflight, or a redirect led to a
 * blocked page). Surfaced as a RobotsBlockedError carrying the server's message.
 */
const ROBOTS_SERVER_MESSAGES = new Set([
    "robots blocked",
    "robots unreachable", // robots.txt 5xx / network from our IP: treated as disallow (RFC 9309)
]);
/**
 * Server error messages meaning the target blocked the native Minifetch proxy,
 * so the external proxy may get through. The server sends its "retry via
 * external proxy" tip in exactly these cases.
 */
const BLOCKED_SERVER_MESSAGES = new Set([
    ...ROBOTS_SERVER_MESSAGES,
    "upstream forbidden",
    "upstream rate limited",
    "upstream unavailable",
]);
/**
 * Marks the one preflight "not allowed" message that is NOT a robots.txt block:
 * the domain is invalid or doesn't exist. Any other not-allowed message
 * (including one the server adds later) is treated as a robots.txt block.
 */
const PREFLIGHT_BAD_DOMAIN = "non-existent domain";
/**
 * Server error messages meaning the url itself is unusable, on every route:
 * missing, malformed or unsupported (`invalid url`), a non-public address the
 * SSRF guard refused (`ssrf blocked`), or a domain that doesn't resolve
 * (`dns lookup failed`). Surfaced as an InvalidUrlError carrying the server's
 * message, same as the client's own url validation.
 */
const UNUSABLE_URL_SERVER_MESSAGES = new Set([
    "invalid url",
    "ssrf blocked",
    "dns lookup failed",
]);
/**
 * The server's tip as-is, except its /proxy route wording (written for raw API
 * callers) is swapped for the client methods that call those routes. `url` and
 * the rest of the message are unchanged; a tip with no /proxy wording comes
 * back untouched.
 *
 * @param tip - the server's tip, if it sent one
 * @param slug - the extract endpoint called, e.g. "url-metadata"
 */
function withProxyMethods(tip, slug) {
    if (!tip)
        return tip;
    // "url-metadata" -> "UrlMetadata"
    const name = slug
        .split("-")
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join("");
    const methods = `proxyExtract${name}() or extract${name}WithProxyFallback()`;
    const message = tip.message
        // native extract error tip: "add /proxy before /extract in the route path"
        .replace(/add \/proxy before \/\w+ in the route path/, `use ${methods}`)
        // preflight tip: "use the /proxy/ routes, they use an external rotating proxy ..."
        .replace("the /proxy/ routes", methods);
    return { ...tip, message };
}
/**
 * Main Minifetch API client.
 * Supports two auth modes:
 *   - x402: crypto micropayments via Coinbase x402 (pass network + privateKey)
 *   - apiKey: Stripe-backed credits (pass apiKey: "mf_prod_..." or "mf_dev_...")
 *
 * Every request method accepts an optional `method: "GET" | "POST"` in its
 * options; it defaults to POST (params sent as a JSON body). Pass `method: "GET"`
 * to send params in the query string instead.
 */
export class MinifetchClient {
    config;
    baseUrl;
    /**
     * @param config - Either { network, privateKey } for x402 or { apiKey } for API key auth
     */
    constructor(config) {
        this.config = initConfig(config);
        this.baseUrl = this.config.apiBaseUrl;
    }
    /**
     * Search the web by keyword (paid endpoint).
     *
     * Unlike the URL-based methods, this takes a search query rather than a URL and
     * proxies to Minifetch's keyword search. Returns ranked results, each with a
     * title, URL, and text snippet. `limit` and `descriptionLength` are convenience
     * knobs the server clamps into range; the effective values (after clamping) are
     * echoed back on `queryParameters`.
     *
     * @param query - keyword(s) to search for (1-50 characters)
     * @param options
     * @param options.limit - number of results, 1-10 (default 10). Out-of-range values are clamped.
     * @param options.descriptionLength - max characters per snippet, 0-5000 (default 750, 0 = titles/URLs only). Out-of-range values are clamped.
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidQueryError} if the query is empty or exceeds 50 characters
     * @throws {SearchFailedError} if the search request fails
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async searchByKeyword(query, options) {
        try {
            const cleanQuery = validateAndNormalizeQuery(query);
            const params = { query: cleanQuery };
            if (options?.limit !== undefined)
                params.limit = options.limit;
            if (options?.descriptionLength !== undefined)
                params.descriptionLength = options.descriptionLength;
            return await this._makeSearchRequest(params, options?.method);
        }
        catch (error) {
            return this._rethrowSearchError(error, query, "Keyword search");
        }
    }
    /**
     * Check if URL is allowed by robots.txt (free preflight check — no auth required)
     *
     * @param url
     * @param options
     * @param options.fresh
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid, or targets a private / reserved address ("ssrf blocked")
     * @throws {NetworkError} if request fails
     */
    async preflightUrlCheck(url, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            if (options?.fresh)
                params.fresh = true;
            const { url: requestUrl, init } = this._buildRequest("/api/v1/free/preflight/url-check", params, options?.method ?? DEFAULT_METHOD);
            const response = await fetch(requestUrl, init);
            if (!response.ok) {
                const { message: serverMessage, tip, body } = await readServerError(response);
                // The url itself is unusable, not a network failure
                if (serverMessage !== undefined && UNUSABLE_URL_SERVER_MESSAGES.has(serverMessage)) {
                    throw new InvalidUrlError(url, serverMessage, tip, body);
                }
                // Otherwise append the server's message, same as the paid methods
                throw new NetworkError(`Preflight check failed: ${response.status} ${response.statusText}${serverMessage ? ` — ${serverMessage}` : ""}`, undefined, { statusCode: response.status, tip, response: body });
            }
            return (await response.json());
        }
        catch (error) {
            if (error instanceof InvalidUrlError || error instanceof NetworkError) {
                throw error;
            }
            throw new NetworkError(`Preflight check failed: ${error instanceof Error ? error.message : "Unknown error"}`, error instanceof Error ? error : undefined);
        }
    }
    /**
     * INTERNAL / UNDOCUMENTED — deliberately omitted from the README and not part
     * of the public API. The public {@link preflightUrlCheck} hits the FREE
     * endpoint (no payment); this hits the PAID x402 twin at
     * `/api/v1/x402/preflight/url-check` so our own suite can generate paid
     * traffic against it — the x402 Bazaar weights usage for ranking and this
     * refreshes the listing. x402 auth only; there is no session/api-key route
     * for a paid url-check.
     *
     * @param url
     * @param options
     * @param options.fresh - bypass the 24h robots.txt cache
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {ConfigurationError} if the client is not in x402 mode
     * @internal
     */
    async _exercisePaidUrlCheck(url, options) {
        if (this.config.authMode !== "x402") {
            throw new ConfigurationError("_exercisePaidUrlCheck requires x402 auth (network + privateKey)");
        }
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            if (options?.fresh)
                params.fresh = true;
            return await this._makeRequest("/preflight/url-check", params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, "Paid URL check");
        }
    }
    /**
     * Extract URL metadata (paid endpoint)
     *
     * @param url
     * @param options
     * @param options.fields
     * @param options.omitEmpty
     * @param options.includeResponseBody
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {ExtractionFailedError} various reasons, check README
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlMetadata(url, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            if (options?.fields?.length)
                params.fields = options.fields.join(",");
            if (options?.omitEmpty)
                params.omitEmpty = true;
            if (options?.includeResponseBody)
                params.includeResponseBody = true;
            return await this._makeRequest("/extract/url-metadata", params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, "Metadata extraction", "url-metadata");
        }
    }
    /**
     * Extract URL links (paid endpoint)
     *
     * @param url
     * @param options
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {ExtractionFailedError} various reasons, check README
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlLinks(url, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            return await this._makeRequest("/extract/url-links", params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, "Links extraction", "url-links");
        }
    }
    /**
     * Extract URL preview (paid endpoint)
     *
     * @param url
     * @param options
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {ExtractionFailedError} various reasons, check README
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlPreview(url, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            return await this._makeRequest("/extract/url-preview", params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, "Preview extraction", "url-preview");
        }
    }
    /**
     * Extract URL content as markdown (paid endpoint)
     *
     * @param url
     * @param options
     * @param options.includeMediaUrls
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {ExtractionFailedError} various reasons, check README
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlContent(url, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            if (options?.includeMediaUrls)
                params.includeMediaUrls = true;
            return await this._makeRequest("/extract/url-content", params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, "Content extraction", "url-content");
        }
    }
    /**
     * Run SEO page audit (paid endpoint)
     *
     * @param url
     * @param options
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {ExtractionFailedError} various reasons, check README
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async runSeoPageAudit(url, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl };
            return await this._makeRequest("/run/seo-page-audit", params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, "Run SEO page audit");
        }
    }
    /**
     * Check URL then run SEO page audit in one call.
     * Throws RobotsBlockedError if robots.txt blocks the URL.
     *
     * @param url
     * @param options
     * @param options.method - "GET" or "POST" (default POST)
     */
    async checkAndRunSeoPageAudit(url, options) {
        await this._preflightOrThrow(url);
        return this.runSeoPageAudit(url, options);
    }
    /**
     * Check URL then extract metadata in one call.
     * Throws RobotsBlockedError if robots.txt blocks the URL.
     *
     * @param url
     * @param options
     * @param options.fields
     * @param options.omitEmpty
     * @param options.includeResponseBody
     * @param options.method - "GET" or "POST" (default POST)
     */
    async checkAndExtractUrlMetadata(url, options) {
        await this._preflightOrThrow(url, "url-metadata");
        return this.extractUrlMetadata(url, options);
    }
    /**
     * Check URL then extract links in one call.
     * Throws RobotsBlockedError if robots.txt blocks the URL.
     *
     * @param url
     * @param options
     * @param options.method - "GET" or "POST" (default POST)
     */
    async checkAndExtractUrlLinks(url, options) {
        await this._preflightOrThrow(url, "url-links");
        return this.extractUrlLinks(url, options);
    }
    /**
     * Check URL then extract preview in one call.
     * Throws RobotsBlockedError if robots.txt blocks the URL.
     *
     * @param url
     * @param options
     * @param options.method - "GET" or "POST" (default POST)
     */
    async checkAndExtractUrlPreview(url, options) {
        await this._preflightOrThrow(url, "url-preview");
        return this.extractUrlPreview(url, options);
    }
    /**
     * Check URL then extract content in one call.
     * Throws RobotsBlockedError if robots.txt blocks the URL.
     *
     * @param url
     * @param options
     * @param options.includeMediaUrls
     * @param options.method - "GET" or "POST" (default POST)
     */
    async checkAndExtractUrlContent(url, options) {
        await this._preflightOrThrow(url, "url-content");
        return this.extractUrlContent(url, options);
    }
    // ---------------------------------------------------------------------------
    // External proxy methods — mirror the server's /proxy/ routes 1:1.
    //
    // Every method with "proxy" in its name can use the external rotating proxy:
    // it does NOT check robots.txt, is never cached, and costs the native price
    // plus a surcharge. Methods without "proxy" in the name never do.
    // ---------------------------------------------------------------------------
    /**
     * Extract URL metadata via the external proxy (paid endpoint).
     * Does not check robots.txt. `performance` and `redirects` are not available.
     *
     * @param url
     * @param options
     * @param options.fields
     * @param options.omitEmpty
     * @param options.includeResponseBody
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyExtractUrlMetadata(url, options) {
        return this._extractVia("proxy", "url-metadata", "Metadata extraction", url, this._metadataParams(options), options);
    }
    /**
     * Extract URL links via the external proxy (paid endpoint).
     * Does not check robots.txt.
     *
     * @param url
     * @param options
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyExtractUrlLinks(url, options) {
        return this._extractVia("proxy", "url-links", "Links extraction", url, {}, options);
    }
    /**
     * Extract URL preview via the external proxy (paid endpoint).
     * Does not check robots.txt.
     *
     * @param url
     * @param options
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyExtractUrlPreview(url, options) {
        return this._extractVia("proxy", "url-preview", "Preview extraction", url, {}, options);
    }
    /**
     * Extract URL content as markdown via the external proxy (paid endpoint).
     * Does not check robots.txt.
     *
     * @param url
     * @param options
     * @param options.includeMediaUrls
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyExtractUrlContent(url, options) {
        return this._extractVia("proxy", "url-content", "Content extraction", url, this._contentParams(options), options);
    }
    /**
     * Extract URL metadata via the external proxy with JavaScript rendering (paid endpoint).
     * Does not check robots.txt. `performance` and `redirects` are not available.
     *
     * @param url
     * @param options
     * @param options.fields
     * @param options.omitEmpty
     * @param options.includeResponseBody
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyRenderExtractUrlMetadata(url, options) {
        return this._extractVia("proxy-render", "url-metadata", "Metadata extraction", url, this._metadataParams(options), options);
    }
    /**
     * Extract URL links via the external proxy with JavaScript rendering (paid endpoint).
     * Does not check robots.txt.
     *
     * @param url
     * @param options
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyRenderExtractUrlLinks(url, options) {
        return this._extractVia("proxy-render", "url-links", "Links extraction", url, {}, options);
    }
    /**
     * Extract URL preview via the external proxy with JavaScript rendering (paid endpoint).
     * Does not check robots.txt.
     *
     * @param url
     * @param options
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyRenderExtractUrlPreview(url, options) {
        return this._extractVia("proxy-render", "url-preview", "Preview extraction", url, {}, options);
    }
    /**
     * Extract URL content as markdown via the external proxy with JavaScript rendering (paid endpoint).
     * Does not check robots.txt.
     *
     * @param url
     * @param options
     * @param options.includeMediaUrls
     * @param options.country - 2-letter country code to fetch from
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async proxyRenderExtractUrlContent(url, options) {
        return this._extractVia("proxy-render", "url-content", "Content extraction", url, this._contentParams(options), options);
    }
    // ---------------------------------------------------------------------------
    // Convenience: native first, external proxy as fallback.
    //
    // These choose the route FOR you, so unlike the methods above the price and
    // the robots.txt behaviour are not known up front: a call costs the native
    // price, or the proxy price when it falls back (never both). Read
    // `results[0].data.proxy` on the response to see which path ran.
    //   - `render: true` or a `country` skips the native attempt.
    //   - otherwise: free preflight -> native -> external proxy if the target
    //     blocked Minifetch (robots.txt, or a 403 / 429 / 503).
    //   - never steps up to JavaScript rendering on its own.
    // ---------------------------------------------------------------------------
    /**
     * Extract URL metadata, falling back to the external proxy when the target
     * blocks the native Minifetch proxy. May skip robots.txt; see the note above.
     *
     * @param url
     * @param options
     * @param options.fields
     * @param options.omitEmpty
     * @param options.includeResponseBody
     * @param options.render - force the external proxy with JavaScript rendering
     * @param options.country - force the external proxy, fetching from this 2-letter country code
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid, or its domain is invalid or doesn't exist
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlMetadataWithProxyFallback(url, options) {
        return this._extractWithProxyFallback("url-metadata", "Metadata extraction", url, this._metadataParams(options), options);
    }
    /**
     * Extract URL links, falling back to the external proxy when the target
     * blocks the native Minifetch proxy. May skip robots.txt; see the note above.
     *
     * @param url
     * @param options
     * @param options.render - force the external proxy with JavaScript rendering
     * @param options.country - force the external proxy, fetching from this 2-letter country code
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid, or its domain is invalid or doesn't exist
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlLinksWithProxyFallback(url, options) {
        return this._extractWithProxyFallback("url-links", "Links extraction", url, {}, options);
    }
    /**
     * Extract URL preview, falling back to the external proxy when the target
     * blocks the native Minifetch proxy. May skip robots.txt; see the note above.
     *
     * @param url
     * @param options
     * @param options.render - force the external proxy with JavaScript rendering
     * @param options.country - force the external proxy, fetching from this 2-letter country code
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid, or its domain is invalid or doesn't exist
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlPreviewWithProxyFallback(url, options) {
        return this._extractWithProxyFallback("url-preview", "Preview extraction", url, {}, options);
    }
    /**
     * Extract URL content as markdown, falling back to the external proxy when
     * the target blocks the native Minifetch proxy. May skip robots.txt; see the note above.
     *
     * @param url
     * @param options
     * @param options.includeMediaUrls
     * @param options.render - force the external proxy with JavaScript rendering
     * @param options.country - force the external proxy, fetching from this 2-letter country code
     * @param options.method - "GET" or "POST" (default POST)
     * @throws {InvalidUrlError} if URL is invalid, or its domain is invalid or doesn't exist
     * @throws {PaymentFailedError} if x402 payment fails
     * @throws {NetworkError} various reasons, check README
     */
    async extractUrlContentWithProxyFallback(url, options) {
        return this._extractWithProxyFallback("url-content", "Content extraction", url, this._contentParams(options), options);
    }
    // ---------------------------------------------------------------------------
    // Private helpers
    // ---------------------------------------------------------------------------
    /**
     * Returns the correct paid path segment based on auth mode.
     * x402 → /api/v1/x402/<endpoint>
     * apiKey → /api/v1/<endpoint>
     *
     * @param endpoint
     */
    _paidPath(endpoint) {
        return this.config.authMode === "x402" ? `/api/v1/x402${endpoint}` : `/api/v1${endpoint}`;
    }
    /**
     * Encode a request for the wire. GET → params in the query string, no body.
     * POST → params as a JSON body with a Content-Type header. Auth headers
     * (Bearer / x402 payment) are added downstream, not here.
     *
     * @param path - absolute API path (already includes /api/v1[/x402])
     * @param params - request params (string or boolean values)
     * @param method - "GET" or "POST"
     * @returns the full request URL and the fetch init (method + optional body/headers)
     */
    _buildRequest(path, params, method) {
        if (method === "GET") {
            const qs = new URLSearchParams();
            for (const [key, value] of Object.entries(params))
                qs.set(key, String(value));
            return {
                url: `${this.baseUrl}${path}?${qs.toString()}`,
                init: {
                    method: "GET",
                    headers: {
                        "User-Agent": "minifetch-api (+https://www.npmjs.com/package/minifetch-api)",
                    },
                },
            };
        }
        return {
            url: `${this.baseUrl}${path}`,
            init: {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "User-Agent": "minifetch-api (+https://www.npmjs.com/package/minifetch-api)",
                },
                body: JSON.stringify(params),
            },
        };
    }
    /**
     * Build the request and dispatch to the correct auth handler. Returns the
     * server's response as-is (incl. `queryParameters`), plus `payment` for x402.
     * A non-ok response never gets here: the handler throws a NetworkError.
     *
     * @param endpoint - endpoint path segment, e.g. "/extract/url-metadata"
     * @param params - request params (string or boolean values)
     * @param method - "GET" or "POST" (default POST)
     */
    async _makeRequest(endpoint, params, method = DEFAULT_METHOD) {
        const { url, init } = this._buildRequest(this._paidPath(endpoint), params, method);
        if (this.config.authMode === "x402") {
            const { response, payment } = await handlePayment(url, this.config, init);
            const data = (await response.json());
            return { ...data, payment };
        }
        const { response } = await handleApiKeyRequest(url, this.config, init);
        // payment field intentionally omitted for apiKey auth — not applicable
        return (await response.json());
    }
    /**
     * Search-specific request path. Mirrors {@link _makeRequest} but for the
     * keyword search endpoint, typed as SearchKeywordResponse (the server's
     * clamped `queryParameters` echo is always present).
     *
     * @param params - request params (query + optional limit/descriptionLength)
     * @param method - "GET" or "POST" (default POST)
     */
    async _makeSearchRequest(params, method = DEFAULT_METHOD) {
        const { url, init } = this._buildRequest(this._paidPath("/search/keyword"), params, method);
        if (this.config.authMode === "x402") {
            const { response, payment } = await handlePayment(url, this.config, init);
            const data = (await response.json());
            return { ...data, payment };
        }
        const { response } = await handleApiKeyRequest(url, this.config, init);
        // payment field intentionally omitted for apiKey auth — not applicable
        return (await response.json());
    }
    /**
     * Preflight check helper — throws RobotsBlockedError on a robots.txt block,
     * InvalidUrlError when the domain itself is invalid or doesn't exist.
     *
     * Message and tip come from the server as-is, except the tip's /proxy
     * wording becomes the client methods (see withProxyMethods).
     *
     * @param url
     * @param proxySlug - the extract endpoint being checked (e.g. "url-metadata").
     *   When given, the server's tip goes on the RobotsBlockedError. Not given for
     *   checkAndRunSeoPageAudit (yet).
     */
    async _preflightOrThrow(url, proxySlug) {
        const checkResponse = await this.preflightUrlCheck(url);
        const data = checkResponse.results[0]?.data;
        if (!data?.allowed) {
            const message = data?.message ?? "";
            // Not allowed, but not by robots.txt: the domain is invalid or doesn't exist.
            if (message.includes(PREFLIGHT_BAD_DOMAIN)) {
                throw new InvalidUrlError(url, message, checkResponse.tip, checkResponse);
            }
            throw new RobotsBlockedError(message, proxySlug ? withProxyMethods(checkResponse.tip, proxySlug) : undefined, checkResponse);
        }
    }
    /**
     * Request params for the url-metadata endpoint (without `url`).
     *
     * @param options
     */
    _metadataParams(options) {
        const params = {};
        if (options?.fields?.length)
            params.fields = options.fields.join(",");
        if (options?.omitEmpty)
            params.omitEmpty = true;
        if (options?.includeResponseBody)
            params.includeResponseBody = true;
        return params;
    }
    /**
     * Request params for the url-content endpoint (without `url`).
     *
     * @param options
     */
    _contentParams(options) {
        const params = {};
        if (options?.includeMediaUrls)
            params.includeMediaUrls = true;
        return params;
    }
    /**
     * One extract request on a given tier. The single code path behind the
     * proxyExtract*, proxyRenderExtract* and extract*WithProxyFallback methods.
     * `country` is sent on the external proxy tiers only.
     *
     * @param tier - which fetch path (and so which route) to call
     * @param slug - endpoint slug, e.g. "url-metadata"
     * @param label - used in error messages
     * @param url - target url (validated here)
     * @param endpointParams - the endpoint's own params (without `url`)
     * @param options
     * @param options.country - 2-letter country code (external proxy tiers only)
     * @param options.method - "GET" or "POST" (default POST)
     */
    async _extractVia(tier, slug, label, url, endpointParams, options) {
        try {
            const normalizedUrl = validateAndNormalizeUrl(url);
            const params = { url: normalizedUrl, ...endpointParams };
            if (tier !== "native" && options?.country)
                params.country = options.country;
            return await this._makeRequest(`${TIER_PREFIX[tier]}/extract/${slug}`, params, options?.method);
        }
        catch (error) {
            return this._rethrowError(error, url, label, slug);
        }
    }
    /**
     * True when a failed native fetch means the target blocked the native
     * Minifetch proxy (robots.txt, or an upstream 403 / 429 / 503), so the
     * external proxy is worth trying. Anything else (404, DNS, bad url, payment)
     * would fail there too.
     *
     * @param error
     */
    _isBlockedError(error) {
        // A server-side robots.txt block on the native tier arrives here already
        // converted by _rethrowError.
        if (error instanceof RobotsBlockedError)
            return true;
        if (!(error instanceof NetworkError) || error.statusCode !== 502)
            return false;
        // The server's reason, as it sent it
        const reason = error.response?.results?.[0]?.error?.message;
        return typeof reason === "string" && BLOCKED_SERVER_MESSAGES.has(reason);
    }
    /**
     * The waterfall behind the extract*WithProxyFallback methods:
     *   1. `render: true`  -> external proxy with JavaScript rendering. No native attempt.
     *   2. `country` set   -> external proxy. No native attempt (native can't pick a country).
     *   3. free preflight says robots.txt blocks Minifetch -> external proxy.
     *   4. otherwise the native Minifetch proxy; if the target blocked it -> external proxy.
     *   5. any other failure is rethrown. Never steps up to rendering on its own.
     * Failed attempts are not charged, so at most one fetch is paid for.
     *
     * @param slug - endpoint slug, e.g. "url-metadata"
     * @param label - used in error messages
     * @param url
     * @param endpointParams - the endpoint's own params (without `url`)
     * @param options
     * @param options.render - force the external proxy with JavaScript rendering
     * @param options.country - force the external proxy, fetching from this country
     * @param options.method - "GET" or "POST" (default POST)
     */
    async _extractWithProxyFallback(slug, label, url, endpointParams, options) {
        if (options?.render) {
            return this._extractVia("proxy-render", slug, label, url, endpointParams, options);
        }
        if (options?.country) {
            return this._extractVia("proxy", slug, label, url, endpointParams, options);
        }
        const checkResponse = await this.preflightUrlCheck(url);
        const check = checkResponse.results[0]?.data;
        if (!check?.allowed) {
            const message = check?.message ?? "";
            // Only a robots.txt block is worth the external proxy. An invalid or
            // non-existent domain fails there too, so surface it like checkAndExtract* does.
            if (message.includes(PREFLIGHT_BAD_DOMAIN)) {
                throw new InvalidUrlError(url, message, checkResponse.tip, checkResponse);
            }
            return this._extractVia("proxy", slug, label, url, endpointParams, options);
        }
        try {
            return await this._extractVia("native", slug, label, url, endpointParams, options);
        }
        catch (error) {
            if (!this._isBlockedError(error))
                throw error;
            return this._extractVia("proxy", slug, label, url, endpointParams, options);
        }
    }
    /**
     * Re-throw known error types, wrapping unknowns in ExtractionFailedError.
     * An "invalid url" / "ssrf blocked" / "dns lookup failed" NetworkError
     * becomes an InvalidUrlError (see UNUSABLE_URL_SERVER_MESSAGES).
     * A "robots blocked" / "robots unreachable" NetworkError becomes a
     * RobotsBlockedError, same as the checkAnd* methods, keeping the server's
     * message and tip. Only native routes (extract, SEO audit) send these: the
     * external proxy routes don't check robots.txt.
     * On an extract endpoint, the tip's /proxy wording becomes the client methods
     * (see withProxyMethods); otherwise the tip is passed through as-is.
     *
     * @param error
     * @param url
     * @param label
     * @param proxySlug - the extract endpoint called (e.g. "url-metadata")
     */
    _rethrowError(error, url, label, proxySlug) {
        if (error instanceof NetworkError) {
            // The server's reason, as it sent it
            // TODO: revisit when we scale up to multiple results per request
            const reason = error.response?.results?.[0]?.error?.message;
            const tip = proxySlug ? withProxyMethods(error.tip, proxySlug) : error.tip;
            // The url itself is unusable, same as preflightUrlCheck.
            if (typeof reason === "string" && UNUSABLE_URL_SERVER_MESSAGES.has(reason)) {
                throw new InvalidUrlError(url, reason, tip, error.response);
            }
            if (error.statusCode === 502 &&
                typeof reason === "string" &&
                ROBOTS_SERVER_MESSAGES.has(reason)) {
                throw new RobotsBlockedError(reason, tip, error.response);
            }
            if (tip !== error.tip) {
                throw new NetworkError(error.message, error.originalError, {
                    statusCode: error.statusCode,
                    tip,
                    response: error.response,
                });
            }
        }
        if (error instanceof InvalidUrlError ||
            error instanceof ExtractionFailedError ||
            error instanceof PaymentFailedError ||
            error instanceof NetworkError ||
            error instanceof RobotsBlockedError) {
            throw error;
        }
        // `requestUrl` is the url the client sent: normalized, as the request used it.
        let requestUrl = url;
        try {
            requestUrl = validateAndNormalizeUrl(url);
        }
        catch {
            // keep the url as passed
        }
        throw new ExtractionFailedError(requestUrl, `${label} failed: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
    /**
     * Search sibling of {@link _rethrowError}: re-throw known search error types,
     * wrapping anything else in SearchFailedError (which carries the query, not a URL).
     *
     * @param error
     * @param query
     * @param label
     */
    _rethrowSearchError(error, query, label) {
        if (error instanceof InvalidQueryError ||
            error instanceof SearchFailedError ||
            error instanceof PaymentFailedError ||
            error instanceof NetworkError) {
            throw error;
        }
        throw new SearchFailedError(query, `${label} failed: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
}
