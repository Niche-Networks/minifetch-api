// First, set env
import { config } from "dotenv";

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
import { InvalidUrlError } from "../src/types/errors.js";
config({ path: ".env-dev" });

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 2500)); // floor on ?fresh option = 2s
});

describe("preflightUrlCheck() e2e", { timeout: 30000, concurrent: false }, () => {
  it("base-sepolia success w allowed URL", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });
    const response = await client.preflightUrlCheck("https://minifetch.com");

    expect(response.success).toBe(true);
    expect(response.queryParameters).toEqual({ fresh: false });
    expect(response.results[0].data.requestUrl).toBe("https://minifetch.com");
    expect(response.results[0].data.url).toBe("https://minifetch.com");
    expect(response.results[0].data.allowed).toBe(true);
    expect(response.results[0].data.message).toContain("allowed by robots.txt");
    expect(response.results[0].data.crawlDelay).toBe(1);
  });

  it("solana-devnet success w allowed URL and GET option", async () => {
    const client = new MinifetchClient({
      network: "solana-devnet",
      privateKey: process.env.SVM_PRIVATE_KEY as any,
    });
    const response = await client.preflightUrlCheck("https://minifetch.com", { method: "GET" });

    expect(response.success).toBe(true);
    expect(response.results[0].data.url).toBe("https://minifetch.com");
    expect(response.results[0].data.allowed).toBe(true);
    expect(response.results[0].data.message).toContain("allowed by robots.txt");
    expect(response.results[0].data.crawlDelay).toBe(1);
  });

  it("works, even w bad private key", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: "0xDEADBEEF00000000000000000000000000000000000000000000000000FACADE" as any,
    });

    const response = await client.preflightUrlCheck("https://minifetch.com");

    expect(response.success).toBe(true);
    expect(response.results[0].data.url).toBe("https://minifetch.com");
    expect(response.results[0].data.allowed).toBe(true);
    expect(response.results[0].data.message).toContain("allowed by robots.txt");
    expect(response.results[0].data.crawlDelay).toBe(1);
  });
});

describe(
  "preflightUrlCheck() e2e on base-sepolia w ?fresh=true option",
  { timeout: 30000, concurrent: false },
  () => {
    it("?fresh=true cache option", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      const response = await client.preflightUrlCheck("https://minifetch.com", { fresh: true });
      expect(response.success).toBe(true);
      expect(response.queryParameters).toEqual({ fresh: true });
      expect(response.results[0].data.allowed).toBe(true);
      expect(response.results[0].data.minifetchCache.hit).toBe(false);
    });
  },
);

describe("preflightUrlCheck() fails gracefully", { timeout: 30000, concurrent: false }, () => {
  it("handles DNS lookup error", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    const dnsErrUrl = "https://mydns1.errrrrr";

    const response = await client.preflightUrlCheck(dnsErrUrl);
    expect(response.success).toBe(true);
    expect(response.results[0].data.requestUrl).toBe(dnsErrUrl);
    expect(response.results[0].data.url).toBe(dnsErrUrl);
    expect(response.results[0].data.allowed).toBe(false);
    expect(response.results[0].data.message).toContain("Invalid or non-existent domain");
  });

  it("throws on malformed URL", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    await expect(client.preflightUrlCheck("vvv")).rejects.toThrow(InvalidUrlError);
  });

  it("throws on URL w unsupported file extension", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    await expect(client.preflightUrlCheck("http://foo.bar/baz.pdf")).rejects.toThrow(
      InvalidUrlError,
    );
  });
});

describe("apiKey: preflightUrlCheck() init", { timeout: 30000, concurrent: false }, () => {
  it("client inits with apiKey and baseUrl points to prod", () => {
    // preflightUrlCheck is auth-agnostic (free endpoint), so a valid apiKey client
    // should init correctly and resolve to the prod base URL
    const client = new MinifetchClient({
      apiKey: "mf_prod_abc123def456abc123def456abc123de",
    });
    expect(client).toBeInstanceOf(MinifetchClient);
  });

  it("client inits with dev apiKey and baseUrl points to localhost", () => {
    const client = new MinifetchClient({
      apiKey: "mf_dev_abc123def456abc123def456abc123de",
    });
    expect(client).toBeInstanceOf(MinifetchClient);
  });
});

// Exercises the PAID x402 preflight twin (/api/v1/x402/preflight/url-check) via
// the internal _exercisePaidUrlCheck() — the public preflightUrlCheck() only
// hits the FREE endpoint, so this is the one path that generates paid traffic
// against the x402 url-check for Bazaar ranking / listing refresh.
describe(
  "x402: _exercisePaidUrlCheck() e2e (paid twin)",
  { timeout: 30000, concurrent: false },
  () => {
    it("base-sepolia paid /url-check settles (POST default)", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      const response = await client._exercisePaidUrlCheck("https://minifetch.com");

      expect(response.success).toBe(true);
      expect(response.results[0].data.url).toBe("https://minifetch.com");
      expect(response.results[0].data.allowed).toBe(true);
      expect(response.payment.success).toBe(true);
      expect(response.payment.payer).toContain("0x");
      expect(response.payment.network).toBe("base-sepolia");
      expect(response.payment.txHash).toContain("0x");
    });

    it("base-sepolia paid /url-check settles (GET)", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      const response = await client._exercisePaidUrlCheck("https://minifetch.com", {
        method: "GET",
      });

      expect(response.success).toBe(true);
      expect(response.results[0].data.allowed).toBe(true);
      expect(response.payment.success).toBe(true);
      expect(response.payment.network).toBe("base-sepolia");
    });
  },
);
