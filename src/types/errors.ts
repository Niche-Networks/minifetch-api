import type { ServerResponseBody, ServerTip } from "./responses.js";

/**
 * The url fields the server reported, lifted as-is from `response.results[0]`:
 * only the keys it sent. `requestUrl` is the url Minifetch was asked for, `url`
 * the last url in the redirect chain (where it failed; equal to requestUrl when
 * no redirect was followed), `upstreamStatusCode` the target's own HTTP status.
 *
 * @param response - the server's JSON response body
 */
function serverUrlFields(response?: ServerResponseBody): {
  requestUrl?: string;
  url?: string;
  upstreamStatusCode?: number;
} {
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
  constructor(message: string) {
    super(message);
    this.name = "MinifetchError";
    Object.setPrototypeOf(this, MinifetchError.prototype);
  }
}

/**
 * Thrown when URL validation fails
 */
export class InvalidUrlError extends MinifetchError {
  /** The url Minifetch was asked for: the server's, or the url the client was about to send. */
  declare public readonly requestUrl?: string;
  /** The last url in the redirect chain, as the server reported it. */
  declare public readonly url?: string;
  /** The server's tip: what to try next. Only set when the server sent one. */
  declare public readonly tip?: ServerTip;
  /** The server's JSON response body, as-is. Only set when the server rejected the url. */
  declare public readonly response?: ServerResponseBody;

  /**
   *
   * @param requestUrl - the url the client was about to send; used only when
   *   there is no server response (the client's own validation)
   * @param message - the client's validation message, or the server's reason as-is
   * @param tip - the server's tip, when it sent one
   * @param response - the server's JSON response body, as-is; `requestUrl` and
   *   `url` are then the server's, as it sent them
   */
  constructor(
    requestUrl: string,
    message?: string,
    tip?: ServerTip,
    response?: ServerResponseBody,
  ) {
    super(message ?? "");
    this.name = "InvalidUrlError";
    if (response) {
      const fields = serverUrlFields(response);
      if (fields.requestUrl) this.requestUrl = fields.requestUrl;
      if (fields.url) this.url = fields.url;
    } else if (typeof requestUrl === "string" && requestUrl) {
      this.requestUrl = requestUrl;
    }
    if (tip) this.tip = tip;
    if (response) this.response = response;
    Object.setPrototypeOf(this, InvalidUrlError.prototype);
  }
}

/**
 * Thrown when robots.txt blocks the request
 */
export class RobotsBlockedError extends MinifetchError {
  /** The url Minifetch was asked for, as the server reported it. Retry this one. */
  declare public readonly requestUrl?: string;
  /** Where robots.txt blocked it: the last url in the redirect chain. Equal to requestUrl when no redirect was followed. */
  declare public readonly url?: string;
  /** The server's tip: what to try next. Only set when the server sent one. */
  declare public readonly tip?: ServerTip;
  /** The server's JSON response body, as-is. Only set when Minifetch answered with one. */
  declare public readonly response?: ServerResponseBody;

  /**
   *
   * @param message - the server's reason, as-is
   * @param tip - the server's tip, when it sent one
   * @param response - the server's JSON response body, as-is; `requestUrl` and
   *   `url` are the server's, as it sent them
   */
  constructor(message?: string, tip?: ServerTip, response?: ServerResponseBody) {
    super(message ?? "");
    this.name = "RobotsBlockedError";
    const fields = serverUrlFields(response);
    if (fields.requestUrl) this.requestUrl = fields.requestUrl;
    if (fields.url) this.url = fields.url;
    if (tip) this.tip = tip;
    if (response) this.response = response;
    Object.setPrototypeOf(this, RobotsBlockedError.prototype);
  }
}

/**
 * Thrown when payment fails
 */
export class PaymentFailedError extends MinifetchError {
  /** The x402 network. Only set when known. */
  declare public readonly network?: string;
  /** The underlying error, when there is one. Only set when there is one. */
  declare public readonly originalError?: Error;

  /**
   *
   * @param message
   * @param network
   * @param originalError
   */
  constructor(message: string, network?: string, originalError?: Error) {
    super(message);
    this.name = "PaymentFailedError";
    if (network) this.network = network;
    if (originalError) this.originalError = originalError;
    Object.setPrototypeOf(this, PaymentFailedError.prototype);
  }
}

/**
 * Thrown when extraction/fetch fails
 */
export class ExtractionFailedError extends MinifetchError {
  /** The url the client sent (the server's answer couldn't be read, so no `url`). */
  public readonly requestUrl: string;
  /** HTTP status, when there is one. Only set when there is one. */
  declare public readonly statusCode?: number;
  /** The underlying error, when there is one. Only set when there is one. */
  declare public readonly originalError?: Error;

  /**
   *
   * @param requestUrl - the url the client sent
   * @param message
   * @param statusCode
   * @param originalError
   */
  constructor(requestUrl: string, message: string, statusCode?: number, originalError?: Error) {
    super(message);
    this.name = "ExtractionFailedError";
    this.requestUrl = requestUrl;
    if (statusCode !== undefined) this.statusCode = statusCode;
    if (originalError) this.originalError = originalError;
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
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
    Object.setPrototypeOf(this, ConfigurationError.prototype);
  }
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
export class NetworkError extends MinifetchError {
  /** The underlying error, when there is one. Only set when there is one. */
  declare public readonly originalError?: Error;
  // `declare`: exists on the error only when Minifetch answered with a status,
  // so an error without one looks exactly as it did before it was added.
  /** HTTP status Minifetch returned (ex: 502) */
  declare public readonly statusCode?: number;
  /** The server's tip: what to try next. Only set when the server sent one. */
  declare public readonly tip?: ServerTip;
  /** The server's JSON response body, as-is. Only set when Minifetch answered with one. */
  declare public readonly response?: ServerResponseBody;
  /** The url Minifetch was asked for, as the server reported it. Only on url errors. */
  declare public readonly requestUrl?: string;
  /** The last url in the redirect chain (where it failed), as the server reported it. Only once something was fetched. */
  declare public readonly url?: string;
  /** The target's own HTTP status (ex: 403), as the server reported it. `statusCode` is Minifetch's. */
  declare public readonly upstreamStatusCode?: number;

  /**
   *
   * @param message
   * @param originalError
   * @param details - structured fields from a non-ok API response
   */
  constructor(message: string, originalError?: Error, details?: NetworkErrorDetails) {
    super(message);
    this.name = "NetworkError";
    if (originalError) this.originalError = originalError;
    if (details?.statusCode !== undefined) this.statusCode = details.statusCode;
    // Assignment order is the order the fields print in: url fields before tip and response.
    const fields = serverUrlFields(details?.response);
    if (fields.requestUrl) this.requestUrl = fields.requestUrl;
    if (fields.url) this.url = fields.url;
    if (fields.upstreamStatusCode !== undefined) {
      this.upstreamStatusCode = fields.upstreamStatusCode;
    }
    if (details?.tip) this.tip = details.tip;
    if (details?.response) this.response = details.response;
    Object.setPrototypeOf(this, NetworkError.prototype);
  }
}

/**
 * Thrown when keyword-search query validation fails (empty, or over 50 chars).
 * The query sibling of {@link InvalidUrlError} — searchByKeyword takes a query,
 * not a URL, so bad input surfaces here instead.
 */
export class InvalidQueryError extends MinifetchError {
  public readonly query: string;

  /**
   *
   * @param query
   * @param message
   */
  constructor(query: string, message?: string) {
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
  public readonly query: string;
  /** HTTP status, when there is one. Only set when there is one. */
  declare public readonly statusCode?: number;
  /** The underlying error, when there is one. Only set when there is one. */
  declare public readonly originalError?: Error;

  /**
   *
   * @param query
   * @param message
   * @param statusCode
   * @param originalError
   */
  constructor(query: string, message: string, statusCode?: number, originalError?: Error) {
    super(message);
    this.name = "SearchFailedError";
    this.query = query;
    if (statusCode !== undefined) this.statusCode = statusCode;
    if (originalError) this.originalError = originalError;
    Object.setPrototypeOf(this, SearchFailedError.prototype);
  }
}
