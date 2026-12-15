// First, set env
import { config } from "dotenv";

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
import { InvalidUrlError, NetworkError } from "../src/types/errors.js";
config({ path: ".env-dev" });

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 1000));
});

describe("x402: checkAndExtractUrlMetadata() e2e", { timeout: 30000, concurrent: false }, () => {
  it("base-sepolia success w ?omitEmpty=true & ?includeResponseBody=true", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });
    const response = await client.checkAndExtractUrlMetadata("https://minifetch.com", {
      omitEmpty: true,
      includeResponseBody: true,
    });

    expect(response.success).toBe(true);
    expect(response.results[0].data.url).toContain("minifetch.com");
    expect(response.results[0].data.title).toContain("SEO");
    expect(response.results[0].data["og:title"]).toContain("SEO");

    // ?includeResponseBody=true
    expect(response.results[0].data.responseBody).toContain("<!DOCTYPE html>");

    // ?omitEmpty=true
    expect(typeof response.results[0].data.imgTags).toBe("undefined");

    expect(response.payment.success).toBe(true);
    expect(response.payment.payer).toContain("0x");
    expect(response.payment.network).toBe("base-sepolia");
    expect(response.payment.txHash).toContain("0x");
    expect(response.payment.explorerLink).toBe(
      `https://sepolia.basescan.org/tx/${response.payment.txHash}`,
    );
  });
});

describe(
  "x402: checkAndExtractUrlMetadata() fails gracefully",
  { timeout: 30000, concurrent: false },
  () => {
    it("throws w bad private key", async () => {
      const failClient = new MinifetchClient({
        network: "base-sepolia",
        privateKey: "0xDEADBEEF00000000000000000000000000000000000000000000000000FACADE" as any,
      });

      await expect(
        failClient.checkAndExtractUrlMetadata("https://anthropic.com"),
      ).rejects.toMatchObject({
        name: "NetworkError",
        message: expect.stringContaining("Request failed: 402 Payment Required"),
      });
    });

    it("throws when robots.txt check fails", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      const blockedUrl = "https://www.npmjs.com/package/url-metadata/v/5.4.3";

      await expect(client.checkAndExtractUrlMetadata(blockedUrl)).rejects.toMatchObject({
        name: "RobotsBlockedError",
        // npm 403s our robots.txt fetch (Cloudflare), so the preflight says "refused"
        message: expect.stringContaining("robots.txt fetch refused"),
        requestUrl: blockedUrl,
        url: blockedUrl,
      });
    });

    it("throws on URL w unsupported file extension", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      await expect(client.checkAndExtractUrlMetadata("http://foo.bar/baz.pdf")).rejects.toThrow(
        InvalidUrlError,
      );
    });

    it("throws on unknown fields", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      await expect(
        client.checkAndExtractUrlMetadata("https://minifetch.com", {
          fields: ["network", "invalid"], // one good key, one bad one produces 400 error
        }),
      ).rejects.toMatchObject({
        name: "NetworkError",
        message: expect.stringContaining("400 Bad Request"),
      });
    });
  },
);
