// First, set env
import { config } from "dotenv";

import { describe, it, expect, vi, afterEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
import { ConfigurationError, InvalidUrlError } from "../src/types/errors.js";
config({ path: ".env-dev" });

describe("x402: MinifetchClient", { timeout: 30000, concurrent: false }, () => {
  it("client should init instanceof MinifetchClient", () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });
    expect(client).toBeInstanceOf(MinifetchClient);
  });

  it("throws error if network misconfigured", () => {
    const fn = () =>
      new MinifetchClient({
        network: "XYZ" as any,
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

    expect(fn).toThrow(ConfigurationError);
    expect(fn).toThrow('Invalid network: "XYZ"');
  });

  it("throws error if EVM key is invalid", () => {
    expect(() => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: "123...notaprivatekey!" as any,
      });
    }).toThrow(ConfigurationError);
  });

  it("throws error if SVM key is invalid", () => {
    expect(() => {
      const client = new MinifetchClient({
        network: "solana-devnet",
        privateKey: "123...notaprivatekey!" as any,
      });
    }).toThrow(ConfigurationError);
  });
});

describe("apiKey: MinifetchClient", { timeout: 30000, concurrent: false }, () => {
  it("client should init with mf_prod_ key", () => {
    const client = new MinifetchClient({ apiKey: "mf_prod_abc123def456abc123def456abc123de" });
    expect(client).toBeInstanceOf(MinifetchClient);
  });

  it("client should init with mf_dev_ key", () => {
    const client = new MinifetchClient({ apiKey: "mf_dev_abc123def456abc123def456abc123de" });
    expect(client).toBeInstanceOf(MinifetchClient);
  });

  it("throws ConfigurationError if apiKey is empty", () => {
    expect(() => new MinifetchClient({ apiKey: "" })).toThrow(ConfigurationError);
  });

  it("throws ConfigurationError if apiKey has wrong prefix", () => {
    expect(() => new MinifetchClient({ apiKey: "sk_live_abc123" })).toThrow(ConfigurationError);
    expect(() => new MinifetchClient({ apiKey: "sk_live_abc123" })).toThrow("must start with");
  });
});

describe("apiKey: apiBaseUrl override", () => {
  const PROD_KEY = "mf_prod_abc123def456abc123def456abc123de";
  const DEV_KEY = "mf_dev_abc123def456abc123def456abc123de";
  const PATH = "/api/v1/extract/url-metadata";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The url a paid call is sent to; fetch is stubbed, nothing real is contacted
  const requestedUrl = async (apiKey: string, apiBaseUrl?: string) => {
    const fetchStub = vi.fn(async (..._args: unknown[]) =>
      Response.json({ success: true, results: [{ data: {} }] }),
    );
    vi.stubGlobal("fetch", fetchStub);
    await new MinifetchClient({ apiKey, apiBaseUrl }).extractUrlMetadata("https://example.com");
    expect(fetchStub).toHaveBeenCalledTimes(1);
    return String(fetchStub.mock.calls[0][0]);
  };

  it("not passed: inferred from the key prefix", async () => {
    expect(await requestedUrl(PROD_KEY)).toBe(`https://minifetch.com${PATH}`);
    expect(await requestedUrl(DEV_KEY)).toBe(`http://localhost:4021${PATH}`);
  });

  it("passed: requests go there, whatever the key prefix", async () => {
    expect(await requestedUrl(PROD_KEY, "http://127.0.0.1:5000")).toBe(
      `http://127.0.0.1:5000${PATH}`,
    );
    expect(await requestedUrl(DEV_KEY, "http://127.0.0.1:5000")).toBe(
      `http://127.0.0.1:5000${PATH}`,
    );
  });

  it("trailing slash is stripped", async () => {
    expect(await requestedUrl(PROD_KEY, "http://127.0.0.1:5000/")).toBe(
      `http://127.0.0.1:5000${PATH}`,
    );
  });

  it.each([
    ["empty", ""],
    ["no protocol", "127.0.0.1:5000"],
    ["not http(s)", "ftp://127.0.0.1"],
    ["has a path", "http://127.0.0.1:5000/api/v1"],
    ["has a query string", "http://127.0.0.1:5000?a=b"],
    ["has credentials", "http://user:pass@127.0.0.1:5000"],
  ])("throws ConfigurationError if %s", (_label, apiBaseUrl) => {
    const fn = () => new MinifetchClient({ apiKey: PROD_KEY, apiBaseUrl });
    expect(fn).toThrow(ConfigurationError);
    expect(fn).toThrow("Invalid apiBaseUrl");
  });
});

describe("apiKey: userAgent", () => {
  const apiKey = "mf_prod_abc123def456abc123def456abc123de";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The User-Agent header sent; fetch is stubbed, nothing real is contacted
  const sentUserAgent = async (userAgent: string | undefined, method: "GET" | "POST") => {
    const fetchStub = vi.fn(async (..._args: unknown[]) =>
      Response.json({ success: true, results: [{ data: {} }] }),
    );
    vi.stubGlobal("fetch", fetchStub);
    const client = new MinifetchClient({ apiKey, userAgent });
    await client.extractUrlMetadata("https://example.com", { method });
    const init = fetchStub.mock.calls[0][1] as RequestInit;
    return new Headers(init.headers).get("user-agent");
  };

  it.each(["GET", "POST"] as const)("%s: defaults to minifetch-api", async method => {
    expect(await sentUserAgent(undefined, method)).toContain("minifetch-api");
  });

  it.each(["GET", "POST"] as const)("%s: sends the one passed", async method => {
    expect(await sentUserAgent("minifetch-mcp/1.0.0", method)).toBe("minifetch-mcp/1.0.0");
  });
});

describe("file URLs are left to the server", () => {
  const FILE_URL = "https://example.com/report.pdf";
  const client = () => new MinifetchClient({ apiKey: "mf_prod_abc123def456abc123def456abc123de" });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("server rejects it: InvalidUrlError with the server's message", async () => {
    const fetchStub = vi.fn(async () =>
      Response.json(
        {
          success: false,
          results: [{ data: { requestUrl: FILE_URL }, error: { message: "invalid url" } }],
        },
        { status: 400 },
      ),
    );
    vi.stubGlobal("fetch", fetchStub);

    const error = await client()
      .extractUrlMetadata(FILE_URL)
      .catch((e: any) => e);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(InvalidUrlError);
    expect(error.message).toBe("invalid url");
    expect(error.requestUrl).toBe(FILE_URL);
  });

  it("server supports it: returned as-is", async () => {
    const body = { success: true, results: [{ data: { url: FILE_URL } }] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(body)),
    );
    expect(await client().extractUrlMetadata(FILE_URL)).toEqual(body);
  });
});
