// First, set env
import { config } from "dotenv";

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
import { InvalidUrlError, NetworkError } from "../src/types/errors.js";
config({ path: ".env-dev" });

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 1000));
});

describe("x402: checkAndExtractUrlLinks() e2e", { timeout: 30000, concurrent: false }, () => {
  it("base-sepolia success", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });
    const response = await client.checkAndExtractUrlLinks("https://minifetch.com");

    expect(response.success).toBe(true);
    expect(response.results).toHaveLength(1);
    expect(response.results[0].data.url).toContain("minifetch.com");
    expect(response.results[0].data.links.internal.length).toBeGreaterThan(1);
    expect(response.results[0].data.links.external.length).toBeGreaterThan(1);
    expect(response.results[0].data.links.summary.totalLinks).toBeGreaterThan(1);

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
  "x402: checkAndExtractUrlLinks() fails gracefully",
  { timeout: 30000, concurrent: false },
  () => {
    it("throws w bad private key", async () => {
      const failClient = new MinifetchClient({
        network: "base-sepolia",
        privateKey: "0xDEADBEEF00000000000000000000000000000000000000000000000000FACADE" as any,
      });

      await expect(
        failClient.checkAndExtractUrlLinks("https://anthropic.com"),
      ).rejects.toMatchObject({
        name: "NetworkError",
        message: "Request failed: 402 Payment Required",
      });
    });

    it("throws when robots.txt check fails", async () => {
      const client = new MinifetchClient({
        network: "base-sepolia",
        privateKey: process.env.BASE_PRIVATE_KEY as any,
      });

      const blockedUrl = "https://www.npmjs.com/package/url-metadata/v/5.4.3";

      await expect(client.checkAndExtractUrlLinks(blockedUrl)).rejects.toMatchObject({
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

      await expect(client.checkAndExtractUrlLinks("http://foo.bar/baz.pdf")).rejects.toThrow(
        InvalidUrlError,
      );
    });
  },
);
