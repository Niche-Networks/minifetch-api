/**
 * Unit tests for the external proxy methods and the error-handling changes
 * that shipped with them. No server, no network, no payment: `fetch` is
 * replaced with a stub that answers each route with a hand-built Response,
 * so cases that are hard to reproduce live (a target that 403s / 429s / 503s,
 * the client being offline) are deterministic.
 *
 * What is under test is the CLIENT's logic: which route each method calls,
 * what it sends, the extract*WithProxyFallback waterfall, and how failures
 * surface as errors. What the server does on those routes is covered by the
 * minifetch-server test suite.
 *
 * API key mode is used throughout (a dev key, so the base url is localhost and
 * nothing real is ever contacted). One x402 case runs the real x402 wrapper to
 * check a network failure is not reported as a payment failure.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
import type { ServerTip } from "../src/types/responses.js";

const BASE = "http://localhost:4021/api/v1";
const TARGET = "https://example.com";

// ── Response builders ──

/**
 * JSON response with a status line.
 *
 * @param status
 * @param body
 * @param statusText
 */
const json = (status: number, body: unknown, statusText = "OK") =>
  new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "content-type": "application/json" },
  });

/**
 * 200 success, tagged with which proxy served it.
 *
 * @param proxyType
 */
const ok = (proxyType: "minifetch" | "managed") => () =>
  json(200, { success: true, results: [{ data: { url: TARGET, proxy: { proxyType } } }] });

/**
 * 502 fetch error in the server's shared error shape.
 *
 * @param message
 * @param upstreamStatus
 * @param tip - the server's top-level tip, when it sends one
 * @param data - results[0].data; default: nothing fetched, so `requestUrl` only
 */
const fetchError =
  (
    message: string,
    upstreamStatus?: number,
    tip?: ServerTip,
    data: Record<string, unknown> = { requestUrl: TARGET },
  ) =>
  () =>
    json(
      502,
      {
        success: false,
        ...(tip && { tip }),
        results: [
          {
            data,
            error: { message, ...(upstreamStatus && { statusCode: upstreamStatus }) },
          },
        ],
      },
      "Bad Gateway",
    );

/**
 * Free preflight answer.
 *
 * @param allowed
 * @param message
 * @param tip - the server's top-level tip, when it sends one
 */
const preflight = (allowed: boolean, message?: string, tip?: ServerTip) => () =>
  json(200, {
    success: true,
    ...(tip && { tip }),
    results: [{ data: { requestUrl: TARGET, url: TARGET, allowed, ...(message && { message }) } }],
  });

/** What Node's fetch throws when there is no response at all. */
const offline = () => {
  throw new TypeError("fetch failed", {
    cause: Object.assign(new Error("getaddrinfo ENOTFOUND localhost"), { code: "ENOTFOUND" }),
  });
};

// ── fetch stub ──

type Route = () => Response;

/**
 * Replace global fetch. `routes` maps an API path (after /api/v1) to its
 * answer; an unplanned path fails the test. Returns the recorded calls.
 *
 * @param routes
 */
function stubFetch(routes: Record<string, Route>) {
  const calls: Array<{ path: string; method: string; query: URLSearchParams; body: any }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      const path = url.pathname.replace("/api/v1", "");
      calls.push({
        path,
        method: init?.method ?? "GET",
        query: url.searchParams,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      const route = routes[path];
      if (!route) throw new Error(`test: unplanned request to ${path}`);
      return route();
    }),
  );
  return calls;
}

const client = () => new MinifetchClient({ apiKey: "mf_dev_test" });
const paths = (calls: Array<{ path: string }>) => calls.map(c => c.path);

const PREFLIGHT = "/free/preflight/url-check";
// Server tips, shaped as the server sends them (minifetch-server src/utils/error-tips.ts)
const UNBLOCK_URL = "https://minifetch.com/tutorials/unblock-minifetch";
const PROXY_ROUTE_TIP: ServerTip = {
  message:
    "Blocked? Retry via external proxy: add /proxy before /extract in the route path. If this is your site, learn how to unblock Minifetch:",
  url: UNBLOCK_URL,
};
const UNBLOCK_TIP: ServerTip = {
  message: "If this is your site, learn how to unblock Minifetch:",
  url: UNBLOCK_URL,
};
// What the client turns them into on an extract endpoint: /proxy wording -> method names
const PROXY_METHODS_TIP = (name: string): ServerTip => ({
  message: `Blocked? Retry via external proxy: use proxyExtract${name}() or extract${name}WithProxyFallback(). If this is your site, learn how to unblock Minifetch:`,
  url: UNBLOCK_URL,
});
const URL_CHECK_METHODS_TIP = (name: string): ServerTip => ({
  message: `Blocked for Minifetch. If this is not your site, use proxyExtract${name}() or extract${name}WithProxyFallback(), they use an external rotating proxy and do not check robots.txt. If this is your site, learn how to unblock Minifetch:`,
  url: UNBLOCK_URL,
});
const URL_CHECK_BLOCKED_TIP: ServerTip = {
  message:
    "Blocked for Minifetch. If this is not your site, use the /proxy/ routes, they use an external rotating proxy and do not check robots.txt. If this is your site, learn how to unblock Minifetch:",
  url: UNBLOCK_URL,
};
const BLOCKED_MESSAGES: Array<[string, number | undefined]> = [
  ["robots blocked", undefined],
  ["robots unreachable", undefined],
  ["upstream forbidden", 403],
  ["upstream rate limited", 429],
  ["upstream unavailable", 503],
];

afterEach(() => {
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────────────────────
// Mirror methods: proxyExtract* / proxyRenderExtract*
// ─────────────────────────────────────────────────────────────

describe("proxy mirror methods unit tests", () => {
  const METHODS: Array<[string, string]> = [
    ["proxyExtractUrlMetadata", "/proxy/extract/url-metadata"],
    ["proxyExtractUrlLinks", "/proxy/extract/url-links"],
    ["proxyExtractUrlPreview", "/proxy/extract/url-preview"],
    ["proxyExtractUrlContent", "/proxy/extract/url-content"],
    ["proxyRenderExtractUrlMetadata", "/proxy/render/extract/url-metadata"],
    ["proxyRenderExtractUrlLinks", "/proxy/render/extract/url-links"],
    ["proxyRenderExtractUrlPreview", "/proxy/render/extract/url-preview"],
    ["proxyRenderExtractUrlContent", "/proxy/render/extract/url-content"],
  ];

  it.each(METHODS)("%s calls %s once, POST by default", async (method, path) => {
    const calls = stubFetch({ [path]: ok("managed") });
    const response = await (client() as any)[method](TARGET);

    expect(response.success).toBe(true);
    expect(paths(calls)).toEqual([path]);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ url: TARGET });
  });

  it.each(METHODS)("%s sends country when given", async (method, path) => {
    const calls = stubFetch({ [path]: ok("managed") });
    await (client() as any)[method](TARGET, { country: "de" });
    expect(calls[0].body.country).toBe("de");
  });

  it("GET puts every param in the query string", async () => {
    const calls = stubFetch({ "/proxy/extract/url-metadata": ok("managed") });
    await client().proxyExtractUrlMetadata(TARGET, {
      method: "GET",
      country: "mx",
      fields: ["title", "og"],
      omitEmpty: true,
    });

    expect(calls[0].method).toBe("GET");
    expect(calls[0].body).toBeUndefined();
    expect(calls[0].query.get("country")).toBe("mx");
    expect(calls[0].query.get("fields")).toBe("title,og");
    expect(calls[0].query.get("omitEmpty")).toBe("true");
  });

  it("metadata methods pass the native metadata options through", async () => {
    const calls = stubFetch({ "/proxy/render/extract/url-metadata": ok("managed") });
    await client().proxyRenderExtractUrlMetadata(TARGET, {
      fields: ["title"],
      omitEmpty: true,
      includeResponseBody: true,
    });
    expect(calls[0].body).toMatchObject({
      fields: "title",
      omitEmpty: true,
      includeResponseBody: true,
    });
  });

  it("content methods pass includeMediaUrls through", async () => {
    const calls = stubFetch({ "/proxy/extract/url-content": ok("managed") });
    await client().proxyExtractUrlContent(TARGET, { includeMediaUrls: true });
    expect(calls[0].body.includeMediaUrls).toBe(true);
  });

  it("an invalid url is rejected before any request", async () => {
    const calls = stubFetch({});
    await expect(client().proxyExtractUrlLinks("vvv")).rejects.toMatchObject({
      name: "InvalidUrlError",
    });
    expect(calls).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────
// extract*WithProxyFallback — the waterfall
// ─────────────────────────────────────────────────────────────

describe("extract*WithProxyFallback unit tests", () => {
  const NATIVE = "/extract/url-metadata";
  const PROXY = "/proxy/extract/url-metadata";
  const RENDER = "/proxy/render/extract/url-metadata";

  it("render: true goes straight to /proxy/render, no preflight, no native", async () => {
    const calls = stubFetch({ [RENDER]: ok("managed") });
    await client().extractUrlMetadataWithProxyFallback(TARGET, { render: true, country: "mx" });
    expect(paths(calls)).toEqual([RENDER]);
    expect(calls[0].body.country).toBe("mx");
  });

  it("country goes straight to /proxy, no preflight, no native", async () => {
    const calls = stubFetch({ [PROXY]: ok("managed") });
    await client().extractUrlMetadataWithProxyFallback(TARGET, { country: "mx" });
    expect(paths(calls)).toEqual([PROXY]);
  });

  it("allowed by preflight + native succeeds: native only, never the proxy", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(true, "Access allowed by robots.txt"),
      [NATIVE]: ok("minifetch"),
    });
    const response = await client().extractUrlMetadataWithProxyFallback(TARGET);

    expect(paths(calls)).toEqual([PREFLIGHT, NATIVE]);
    expect(response.results[0].data.proxy.proxyType).toBe("minifetch");
  });

  it("robots.txt block at preflight: straight to /proxy, skips native", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(false, "URL is blocked by robots.txt"),
      [PROXY]: ok("managed"),
    });
    const response = await client().extractUrlMetadataWithProxyFallback(TARGET);

    expect(paths(calls)).toEqual([PREFLIGHT, PROXY]);
    expect(response.results[0].data.proxy.proxyType).toBe("managed");
  });

  it("an unrecognised not-allowed preflight message is treated as a robots block", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(false, "Some future reason"),
      [PROXY]: ok("managed"),
    });
    await client().extractUrlMetadataWithProxyFallback(TARGET);
    expect(paths(calls)).toEqual([PREFLIGHT, PROXY]);
  });

  it("invalid or non-existent domain: InvalidUrlError, no further requests", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(false, "Invalid or non-existent domain", UNBLOCK_TIP),
    });
    await expect(client().extractUrlMetadataWithProxyFallback(TARGET)).rejects.toMatchObject({
      name: "InvalidUrlError",
      message: "Invalid or non-existent domain",
      tip: UNBLOCK_TIP,
      response: { results: [{ data: { allowed: false } }] },
    });
    expect(paths(calls)).toEqual([PREFLIGHT]);
  });

  it.each(BLOCKED_MESSAGES)(
    "native blocked (%s): falls back to /proxy",
    async (message, upstreamStatus) => {
      const calls = stubFetch({
        [PREFLIGHT]: preflight(true),
        [NATIVE]: fetchError(message, upstreamStatus),
        [PROXY]: ok("managed"),
      });
      const response = await client().extractUrlMetadataWithProxyFallback(TARGET);

      expect(paths(calls)).toEqual([PREFLIGHT, NATIVE, PROXY]);
      expect(response.results[0].data.proxy.proxyType).toBe("managed");
    },
  );

  it.each([
    ["upstream not found", 404],
    ["upstream error", 500],
  ] as Array<[string, number | undefined]>)(
    "native fails for another reason (%s): rethrown, proxy never called",
    async (message, upstreamStatus) => {
      const calls = stubFetch({
        [PREFLIGHT]: preflight(true),
        [NATIVE]: fetchError(message, upstreamStatus),
      });
      await expect(client().extractUrlMetadataWithProxyFallback(TARGET)).rejects.toMatchObject({
        name: "NetworkError",
        statusCode: 502,
        message: `Request failed: 502 Bad Gateway — ${message}`,
      });
      expect(paths(calls)).toEqual([PREFLIGHT, NATIVE]);
    },
  );

  it("native 'dns lookup failed': an InvalidUrlError, proxy never called", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(true),
      [NATIVE]: fetchError("dns lookup failed"),
    });
    await expect(client().extractUrlMetadataWithProxyFallback(TARGET)).rejects.toMatchObject({
      name: "InvalidUrlError",
      message: "dns lookup failed",
      requestUrl: TARGET,
    });
    expect(paths(calls)).toEqual([PREFLIGHT, NATIVE]);
  });

  it("proxy also fails: its error is rethrown, never steps up to render", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(true),
      [NATIVE]: fetchError("upstream forbidden", 403),
      [PROXY]: fetchError("upstream forbidden", 403),
    });
    await expect(client().extractUrlMetadataWithProxyFallback(TARGET)).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 502 Bad Gateway — upstream forbidden",
    });
    expect(paths(calls)).toEqual([PREFLIGHT, NATIVE, PROXY]);
  });

  it("country is not sent on the native attempt", async () => {
    // (country alone skips native, so check native never sees one via the plain path)
    const calls = stubFetch({ [PREFLIGHT]: preflight(true), [NATIVE]: ok("minifetch") });
    await client().extractUrlMetadataWithProxyFallback(TARGET);
    expect(calls[1].body.country).toBeUndefined();
  });

  it.each([
    ["extractUrlLinksWithProxyFallback", "url-links"],
    ["extractUrlPreviewWithProxyFallback", "url-preview"],
    ["extractUrlContentWithProxyFallback", "url-content"],
  ])("%s uses its own endpoint on every tier", async (method, slug) => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(true),
      [`/extract/${slug}`]: fetchError("upstream forbidden", 403),
      [`/proxy/extract/${slug}`]: ok("managed"),
    });
    await (client() as any)[method](TARGET);
    expect(paths(calls)).toEqual([PREFLIGHT, `/extract/${slug}`, `/proxy/extract/${slug}`]);
  });
});

// ─────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────

describe("server tip + robots.txt block (server-side) unit tests", () => {
  const NATIVE_METHODS: Array<[string, string, string]> = [
    ["extractUrlMetadata", "/extract/url-metadata", "UrlMetadata"],
    ["extractUrlLinks", "/extract/url-links", "UrlLinks"],
    ["extractUrlPreview", "/extract/url-preview", "UrlPreview"],
    ["extractUrlContent", "/extract/url-content", "UrlContent"],
  ];

  it.each(NATIVE_METHODS)(
    "%s: a 502 'robots blocked' is a RobotsBlockedError, server's message, tip with method names",
    async (method, path, name) => {
      stubFetch({
        [path]: fetchError("robots blocked", undefined, PROXY_ROUTE_TIP, {
          requestUrl: TARGET,
          url: TARGET,
        }),
      });
      const error = await (client() as any)[method](TARGET).catch((e: any) => e);

      expect(error.name).toBe("RobotsBlockedError");
      expect(error.message).toBe("robots blocked");
      expect(error.requestUrl).toBe(TARGET);
      expect(error.url).toBe(TARGET);
      expect(error.tip).toEqual(PROXY_METHODS_TIP(name));
    },
  );

  it("a 502 'robots unreachable' is a RobotsBlockedError too", async () => {
    stubFetch({
      "/extract/url-links": fetchError("robots unreachable", undefined, PROXY_ROUTE_TIP, {
        requestUrl: TARGET,
        url: TARGET,
      }),
    });
    await expect(client().extractUrlLinks(TARGET)).rejects.toMatchObject({
      name: "RobotsBlockedError",
      message: "robots unreachable",
      requestUrl: TARGET,
      url: TARGET,
      tip: PROXY_METHODS_TIP("UrlLinks"),
    });
  });

  it.each([
    ["upstream forbidden", 403],
    ["upstream rate limited", 429],
    ["upstream unavailable", 503],
  ] as Array<[string, number]>)(
    "upstream block (%s) stays a NetworkError, server's message, tip with method names",
    async (message, upstreamStatus) => {
      stubFetch({ "/extract/url-content": fetchError(message, upstreamStatus, PROXY_ROUTE_TIP) });
      await expect(client().extractUrlContent(TARGET)).rejects.toMatchObject({
        name: "NetworkError",
        message: `Request failed: 502 Bad Gateway — ${message}`,
        statusCode: 502,
        tip: PROXY_METHODS_TIP("UrlContent"),
      });
    },
  );

  it("runSeoPageAudit: upstream forbidden keeps the server's tip as-is", async () => {
    stubFetch({ "/run/seo-page-audit": fetchError("upstream forbidden", 403, UNBLOCK_TIP) });
    await expect(client().runSeoPageAudit(TARGET)).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 502 Bad Gateway — upstream forbidden",
      statusCode: 502,
      tip: UNBLOCK_TIP,
    });
  });

  it("runSeoPageAudit: a 502 'robots blocked' is a RobotsBlockedError", async () => {
    stubFetch({
      "/run/seo-page-audit": fetchError("robots blocked", undefined, undefined, {
        requestUrl: TARGET,
        url: TARGET,
      }),
    });
    const error = await client()
      .runSeoPageAudit(TARGET)
      .catch(e => e);

    expect(error.name).toBe("RobotsBlockedError");
    expect(error.message).toBe("robots blocked");
    expect(error.requestUrl).toBe(TARGET);
    expect(error.url).toBe(TARGET);
    expect("tip" in error).toBe(false);
  });

  it.each([
    ["extractUrlMetadata", "/extract/url-metadata", "upstream not found"],
    ["extractUrlLinks", "/extract/url-links", "robots blocked"],
    ["proxyExtractUrlMetadata", "/proxy/extract/url-metadata", "upstream forbidden"],
  ])("%s: no tip from the server (%s, %s), no tip on the error", async (method, path, message) => {
    stubFetch({ [path]: fetchError(message) });
    const error = await (client() as any)[method](TARGET).catch((e: any) => e);
    expect("tip" in error).toBe(false);
  });

  it("preflightUrlCheck: a 400 'invalid url' is an InvalidUrlError, keeping the server's tip as-is", async () => {
    const tip: ServerTip = {
      message:
        "Pass the page URL you want to fetch, not a file URL. url-check reads that site's robots.txt for you.",
      url: "https://minifetch.com/docs/api#url-check",
    };
    stubFetch({
      [PREFLIGHT]: () =>
        json(
          400,
          {
            success: false,
            tip,
            results: [{ data: { url: TARGET }, error: { message: "invalid url" } }],
          },
          "Bad Request",
        ),
    });
    await expect(client().preflightUrlCheck(TARGET)).rejects.toMatchObject({
      name: "InvalidUrlError",
      message: "invalid url",
      tip,
    });
  });
});

describe("NetworkError details from server error response unit tests", () => {
  it("carries statusCode; the message ends with the server's exact error message", async () => {
    stubFetch({ "/extract/url-metadata": fetchError("upstream forbidden", 403) });
    await expect(client().extractUrlMetadata(TARGET)).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 502 Bad Gateway — upstream forbidden",
      statusCode: 502,
    });
  });

  it("preflightUrlCheck: a 502 'ssrf blocked' is an InvalidUrlError, with the server's body", async () => {
    stubFetch({ [PREFLIGHT]: fetchError("ssrf blocked", undefined, undefined, {}) });
    const error = await client()
      .preflightUrlCheck("http://0.0.0.0")
      .catch(e => e);

    expect(error.name).toBe("InvalidUrlError");
    expect(error.message).toBe("ssrf blocked");
    expect(error.response).toMatchObject({
      success: false,
      results: [{ error: { message: "ssrf blocked" } }],
    });
    // the preflight echoes nothing for ssrf, so neither field is set
    expect("requestUrl" in error).toBe(false);
    expect("url" in error).toBe(false);
  });

  it("checkAnd* / fallback: 'ssrf blocked' preflight throws InvalidUrlError, never tries native or proxy", async () => {
    for (const method of ["checkAndExtractUrlMetadata", "extractUrlMetadataWithProxyFallback"]) {
      const calls = stubFetch({
        [PREFLIGHT]: fetchError("ssrf blocked", undefined, undefined, {}),
      });
      await expect((client() as any)[method]("http://0.0.0.0")).rejects.toMatchObject({
        name: "InvalidUrlError",
      });
      expect(paths(calls), method).toEqual([PREFLIGHT]);
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["extractUrlMetadata", "/extract/url-metadata"],
    ["runSeoPageAudit", "/run/seo-page-audit"],
    ["proxyExtractUrlLinks", "/proxy/extract/url-links"],
    ["proxyRenderExtractUrlContent", "/proxy/render/extract/url-content"],
  ])(
    "%s: a 502 'ssrf blocked' is an InvalidUrlError, with the server's body",
    async (method, path) => {
      stubFetch({
        [path]: fetchError("ssrf blocked", undefined, undefined, { requestUrl: "http://0.0.0.0" }),
      });
      const error = await (client() as any)[method]("http://0.0.0.0").catch((e: any) => e);

      expect(error.name).toBe("InvalidUrlError");
      expect(error.message).toBe("ssrf blocked");
      expect(error.response).toMatchObject({
        success: false,
        results: [{ error: { message: "ssrf blocked" } }],
      });
      // extract routes echo the requested url, never a url (a blocked hop may be internal)
      expect(error.requestUrl).toBe("http://0.0.0.0");
      expect("url" in error).toBe(false);
    },
  );

  it.each([
    ["extractUrlMetadata", "/extract/url-metadata", "dns lookup failed", 502],
    ["runSeoPageAudit", "/run/seo-page-audit", "dns lookup failed", 502],
    ["proxyExtractUrlLinks", "/proxy/extract/url-links", "dns lookup failed", 502],
    ["extractUrlMetadata", "/extract/url-metadata", "invalid url", 400],
    ["proxyExtractUrlLinks", "/proxy/extract/url-links", "invalid url", 400],
  ])(
    "%s (%s): '%s' is an InvalidUrlError, with the server's body",
    async (method, path, message, status) => {
      stubFetch({
        [path]: () =>
          json(
            status,
            { success: false, results: [{ data: { requestUrl: TARGET }, error: { message } }] },
            status === 400 ? "Bad Request" : "Bad Gateway",
          ),
      });
      const error = await (client() as any)[method](TARGET).catch((e: any) => e);

      expect(error.name).toBe("InvalidUrlError");
      expect(error.message).toBe(message);
      expect(error.requestUrl).toBe(TARGET);
      expect(error.response).toMatchObject({ results: [{ error: { message } }] });
    },
  );

  it("fallback: native 'ssrf blocked' is an InvalidUrlError, never retried via the proxy", async () => {
    const calls = stubFetch({
      [PREFLIGHT]: preflight(true),
      "/extract/url-metadata": fetchError("ssrf blocked", undefined, undefined, {
        requestUrl: "http://0.0.0.0",
      }),
    });
    await expect(client().extractUrlMetadataWithProxyFallback(TARGET)).rejects.toMatchObject({
      name: "InvalidUrlError",
    });
    expect(paths(calls)).toEqual([PREFLIGHT, "/extract/url-metadata"]);
  });

  it("preflightUrlCheck: returns the server's tip as-is when the url is not allowed", async () => {
    const tip = {
      message: "Blocked for Minifetch. If this is not your site, use the /proxy/ routes.",
      url: "https://minifetch.com/tutorials/unblock-minifetch",
    };
    stubFetch({
      [PREFLIGHT]: () =>
        json(200, {
          success: true,
          tip,
          results: [
            { data: { url: TARGET, allowed: false, message: "URL is blocked by robots.txt" } },
          ],
        }),
    });
    const response = await client().preflightUrlCheck(TARGET);

    expect(response.tip).toEqual(tip);
    expect(response.results[0].data.allowed).toBe(false);
  });

  it("preflightUrlCheck: no tip when the url is allowed", async () => {
    stubFetch({ [PREFLIGHT]: preflight(true) });
    const response = await client().preflightUrlCheck(TARGET);
    expect(response.tip).toBeUndefined();
  });

  it("preflightUrlCheck: any other non-ok keeps the server's message on a NetworkError", async () => {
    stubFetch({ [PREFLIGHT]: fetchError("server error") });
    await expect(client().preflightUrlCheck(TARGET)).rejects.toMatchObject({
      name: "NetworkError",
      message: "Preflight check failed: 502 Bad Gateway — server error",
      statusCode: 502,
    });
  });

  it("API key credits error (402): the server's top-level message ends the message; body as-is", async () => {
    const body = {
      success: false,
      error: "insufficient_credits",
      message:
        "No credits remaining. Your API key is valid — top up at minifetch.com/dashboard to continue",
      balance: "0.000000",
      required: "0.002000",
    };
    stubFetch({ "/extract/url-metadata": () => json(402, body, "Payment Required") });
    const error = await client()
      .extractUrlMetadata(TARGET)
      .catch(e => e);

    expect(error.name).toBe("NetworkError");
    expect(error.message).toBe(`Request failed: 402 Payment Required — ${body.message}`);
    expect(error.statusCode).toBe(402);
    expect(error.response).toEqual(body);
  });

  it("API key auth error (401): same, ex: revoked key", async () => {
    const body = { success: false, error: "revoked_api_key", message: "API key has been revoked" };
    stubFetch({ "/search/keyword": () => json(401, body, "Unauthorized") });
    await expect(client().searchByKeyword("green tea")).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 401 Unauthorized — API key has been revoked",
      statusCode: 401,
      response: body,
    });
  });

  it("x402-style error body ({ error } only): bare message, body as-is", async () => {
    stubFetch({
      "/extract/url-links": () => json(402, { error: "settlement_failed" }, "Payment Required"),
    });
    await expect(client().extractUrlLinks(TARGET)).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 402 Payment Required",
      response: { error: "settlement_failed" },
    });
  });

  it("fetch error: the whole body is on err.response (target status, post-redirect url, proxy block)", async () => {
    const body = {
      success: false,
      queryParameters: { includeMediaUrls: false },
      results: [
        {
          data: {
            requestUrl: TARGET,
            url: "https://example.com/moved",
            proxy: { proxyType: "minifetch", robotsTxt: { allowed: true } },
          },
          error: { message: "upstream not found", statusCode: 404 },
        },
      ],
    };
    stubFetch({ "/extract/url-content": () => json(502, body, "Bad Gateway") });
    await expect(client().extractUrlContent(TARGET)).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 502 Bad Gateway — upstream not found",
      statusCode: 502,
      response: body,
      // lifted from results[0], as-is
      requestUrl: TARGET,
      url: "https://example.com/moved",
      upstreamStatusCode: 404,
    });
  });

  it("robots block from extract: RobotsBlockedError keeps the body, server tip untouched in it", async () => {
    const body = {
      success: false,
      tip: PROXY_ROUTE_TIP,
      results: [
        {
          data: {
            requestUrl: TARGET,
            url: "https://example.com/blocked-hop",
            proxy: { proxyType: "minifetch", robotsTxt: { allowed: false } },
          },
          error: { message: "robots blocked" },
        },
      ],
    };
    stubFetch({ "/extract/url-metadata": () => json(502, body, "Bad Gateway") });
    const error = await client()
      .extractUrlMetadata(TARGET)
      .catch(e => e);

    expect(error.name).toBe("RobotsBlockedError");
    expect(error.response).toEqual(body);
    expect(error.tip).toEqual(PROXY_METHODS_TIP("UrlMetadata")); // err.tip: /proxy wording swapped
    // blocked on a redirect hop: url !== requestUrl tells where
    expect(error.requestUrl).toBe(TARGET);
    expect(error.url).toBe("https://example.com/blocked-hop");
  });

  it("robots block from checkAndExtract: RobotsBlockedError keeps the preflight body", async () => {
    const body = {
      success: true,
      tip: URL_CHECK_BLOCKED_TIP,
      results: [
        {
          data: {
            requestUrl: TARGET,
            url: TARGET,
            allowed: false,
            message: "URL is blocked by robots.txt",
          },
        },
      ],
    };
    stubFetch({ [PREFLIGHT]: () => json(200, body) });
    const error = await client()
      .checkAndExtractUrlPreview(TARGET)
      .catch(e => e);

    expect(error.name).toBe("RobotsBlockedError");
    expect(error.response).toEqual(body);
    // the preflight follows no redirects: both present, equal
    expect(error.requestUrl).toBe(TARGET);
    expect(error.url).toBe(TARGET);
  });

  it("no JSON body: no err.response", async () => {
    stubFetch({
      "/extract/url-metadata": () =>
        new Response("<html>bad gateway</html>", { status: 502, statusText: "Bad Gateway" }),
    });
    const error = await client()
      .extractUrlMetadata(TARGET)
      .catch(e => e);

    expect(error.name).toBe("NetworkError");
    expect(error.message).toBe("Request failed: 502 Bad Gateway");
    expect("response" in error).toBe(false);
  });
});

describe("checkAnd* preflight errors unit tests", () => {
  it.each([
    ["checkAndExtractUrlMetadata", "UrlMetadata"],
    ["checkAndExtractUrlLinks", "UrlLinks"],
    ["checkAndExtractUrlPreview", "UrlPreview"],
    ["checkAndExtractUrlContent", "UrlContent"],
  ])(
    "%s: robots block keeps the preflight's message, tip with method names",
    async (method, name) => {
      const calls = stubFetch({
        [PREFLIGHT]: preflight(false, "URL is blocked by robots.txt", URL_CHECK_BLOCKED_TIP),
      });
      const error = await (client() as any)[method](TARGET).catch((e: any) => e);

      expect(error.name).toBe("RobotsBlockedError");
      expect(error.message).toBe("URL is blocked by robots.txt");
      expect(error.tip).toEqual(URL_CHECK_METHODS_TIP(name));
      expect(paths(calls)).toEqual([PREFLIGHT]);
    },
  );

  it("checkAndRunSeoPageAudit: robots block has no tip (not passed through yet)", async () => {
    stubFetch({
      [PREFLIGHT]: preflight(false, "URL is blocked by robots.txt", URL_CHECK_BLOCKED_TIP),
    });
    const error = await client()
      .checkAndRunSeoPageAudit(TARGET)
      .catch(e => e);

    expect(error.name).toBe("RobotsBlockedError");
    expect("tip" in error).toBe(false);
  });

  it("invalid or non-existent domain: InvalidUrlError, not RobotsBlockedError; server tip + body as-is", async () => {
    stubFetch({ [PREFLIGHT]: preflight(false, "Invalid or non-existent domain", UNBLOCK_TIP) });
    await expect(client().checkAndExtractUrlLinks(TARGET)).rejects.toMatchObject({
      name: "InvalidUrlError",
      message: "Invalid or non-existent domain",
      tip: UNBLOCK_TIP,
      response: {
        tip: UNBLOCK_TIP,
        results: [{ data: { allowed: false, message: "Invalid or non-existent domain" } }],
      },
    });
  });

  it("no message from the server: RobotsBlockedError with no message (the client adds none)", async () => {
    stubFetch({ [PREFLIGHT]: preflight(false) });
    await expect(client().checkAndRunSeoPageAudit(TARGET)).rejects.toMatchObject({
      name: "RobotsBlockedError",
      message: "",
    });
  });
});

describe("client cannot reach Minifetch (offline, DNS, connection refused) unit tests", () => {
  const isUnreachable = (error: any) => {
    expect(error.name).toBe("NetworkError");
    expect(error.message).toBe(
      "Request failed: could not reach Minifetch — fetch failed (ENOTFOUND)",
    );
    expect(error.originalError).toBeInstanceOf(TypeError);
    expect("statusCode" in error).toBe(false);
  };

  it.each([
    ["extractUrlMetadata", [TARGET]],
    ["runSeoPageAudit", [TARGET]],
    ["searchByKeyword", ["green tea"]],
    ["proxyRenderExtractUrlContent", [TARGET]],
    ["extractUrlLinksWithProxyFallback", [TARGET, { render: true }]],
  ] as Array<[string, unknown[]]>)("API key: %s throws NetworkError", async (method, args) => {
    vi.stubGlobal("fetch", vi.fn(offline));
    isUnreachable(await (client() as any)[method](...args).catch((e: any) => e));
  });

  it("preflightUrlCheck keeps its existing message, now with originalError", async () => {
    vi.stubGlobal("fetch", vi.fn(offline));
    const error = await client()
      .preflightUrlCheck(TARGET)
      .catch(e => e);

    expect(error.name).toBe("NetworkError");
    expect(error.message).toBe("Preflight check failed: fetch failed");
    expect(error.originalError).toBeInstanceOf(TypeError);
  });

  it("x402: NetworkError, not PaymentFailedError (runs the real x402 wrapper)", async () => {
    vi.stubGlobal("fetch", vi.fn(offline));
    // A throwaway, well-formed key: no request ever leaves this process.
    const x402Client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: `0x${"11".repeat(32)}`,
    });
    isUnreachable(await x402Client.extractUrlMetadata(TARGET).catch(e => e));
  });

  it("a 200 that isn't JSON stays ExtractionFailedError (a response-handling failure)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>oops</html>", { status: 200 })),
    );
    await expect(client().extractUrlMetadata(TARGET)).rejects.toMatchObject({
      name: "ExtractionFailedError",
    });
  });
});

describe("paid responses echo back query params where needed", () => {
  it("extractUrlMetadata: queryParameters echoes the applied params", async () => {
    const queryParameters = { omitEmpty: true, includeResponseBody: false, fields: "title,og" };
    stubFetch({
      "/extract/url-metadata": () =>
        json(200, { success: true, queryParameters, results: [{ data: { url: TARGET } }] }),
    });
    const response = await client().extractUrlMetadata(TARGET, {
      fields: ["title", "og"],
      omitEmpty: true,
    });

    expect(response.queryParameters).toEqual(queryParameters);
    expect(response.results[0].data.url).toBe(TARGET);
    expect("payment" in response).toBe(false); // apiKey auth: no payment field
  });

  it("proxyExtractUrlContent: queryParameters carries country", async () => {
    const queryParameters = { includeMediaUrls: false, country: "de" };
    stubFetch({
      "/proxy/extract/url-content": () =>
        json(200, { success: true, queryParameters, results: [{ data: { url: TARGET } }] }),
    });
    const response = await client().proxyExtractUrlContent(TARGET, { country: "de" });
    expect(response.queryParameters).toEqual(queryParameters);
  });

  it("no queryParameters from the server: none on the response", async () => {
    stubFetch({ "/extract/url-links": ok("minifetch") });
    const response = await client().extractUrlLinks(TARGET);
    expect("queryParameters" in response).toBe(false);
  });

  it("searchByKeyword: the server's response as-is", async () => {
    const body = {
      success: true,
      queryParameters: { query: "green tea", limit: 10, descriptionLength: 750 },
      results: [{ data: { title: "t", url: TARGET, description: "d" } }],
    };
    stubFetch({ "/search/keyword": () => json(200, body) });
    const response = await client().searchByKeyword("green tea");
    expect(response).toEqual(body);
  });
});

describe("requestUrl / url / upstreamStatusCode lifted from the server unit tests", () => {
  it("NetworkError, nothing fetched (ex: fetch error): requestUrl only, no url or upstreamStatusCode", async () => {
    stubFetch({ "/extract/url-content": fetchError("fetch error") });
    const error = await client()
      .extractUrlContent(TARGET)
      .catch(e => e);

    expect(error.name).toBe("NetworkError");
    expect(error.requestUrl).toBe(TARGET);
    expect("url" in error).toBe(false);
    expect("upstreamStatusCode" in error).toBe(false);
  });

  it("bad domain (preflight): InvalidUrlError with both, equal", async () => {
    stubFetch({ [PREFLIGHT]: preflight(false, "Invalid or non-existent domain") });
    const error = await client()
      .checkAndExtractUrlLinks(TARGET)
      .catch(e => e);

    expect(error.name).toBe("InvalidUrlError");
    expect(error.requestUrl).toBe(TARGET);
    expect(error.url).toBe(TARGET);
  });

  it("auth / credits error (not about a url): none of the three", async () => {
    stubFetch({
      "/extract/url-metadata": () =>
        json(
          402,
          { success: false, error: "insufficient_credits", message: "No credits remaining." },
          "Payment Required",
        ),
    });
    const error = await client()
      .extractUrlMetadata(TARGET)
      .catch(e => e);

    expect(error.name).toBe("NetworkError");
    for (const key of ["requestUrl", "url", "upstreamStatusCode"]) {
      expect(key in error, key).toBe(false);
    }
  });

  it("client validation (no request sent): InvalidUrlError with the url it was about to send, no url", async () => {
    const error = await client()
      .extractUrlLinks("localhost")
      .catch(e => e);

    expect(error.name).toBe("InvalidUrlError");
    expect(error.requestUrl).toBe("https://localhost");
    expect("url" in error).toBe(false);
    expect("response" in error).toBe(false);
  });

  it("ExtractionFailedError (a 200 that isn't JSON): requestUrl normalized, no url", async () => {
    stubFetch({
      "/extract/url-metadata": () => new Response("<html>not json</html>", { status: 200 }),
    });
    const error = await client()
      .extractUrlMetadata("example.com")
      .catch(e => e);

    expect(error.name).toBe("ExtractionFailedError");
    expect(error.requestUrl).toBe("https://example.com");
    expect("url" in error).toBe(false);
  });
});
