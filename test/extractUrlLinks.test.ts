// First, set env
import { config } from "dotenv";

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
import { InvalidUrlError, NetworkError, RobotsBlockedError } from "../src/types/errors.js";
config({ path: ".env-dev" });

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 1000));
});

describe("x402: extractUrlLinks() e2e", { timeout: 30000, concurrent: false }, () => {
  it("base-sepolia testnet success", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });
    const response = await client.extractUrlLinks("https://minifetch.com");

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

  it("solana-devnet success with GET option", async () => {
    const client = new MinifetchClient({
      network: "solana-devnet",
      privateKey: process.env.SVM_PRIVATE_KEY as any,
    });
    const response = await client.extractUrlLinks("https://minifetch.com", { method: "GET" });

    expect(response.success).toBe(true);
    expect(response.results).toHaveLength(1);
    expect(response.results[0].data.url).toContain("minifetch.com");
    expect(response.results[0].data.links.internal.length).toBeGreaterThan(1);
    expect(response.results[0].data.links.external.length).toBeGreaterThan(1);
    expect(response.results[0].data.links.summary.totalLinks).toBeGreaterThan(1);

    expect(response.payment.success).toBe(true);
    expect(typeof response.payment.payer).toBe("string");
    expect(response.payment.network).toBe("solana-devnet");
    expect(typeof response.payment.txHash).toBe("string");
    expect(response.payment.explorerLink).toBe(
      `https://explorer.solana.com/tx/${response.payment.txHash}?cluster=devnet`,
    );
  });
});

describe("x402: extractUrlLinks() fails gracefully", { timeout: 30000, concurrent: false }, () => {
  it("throws w bad private key", async () => {
    const failClient = new MinifetchClient({
      network: "base-sepolia",
      privateKey: "0xDEADBEEF00000000000000000000000000000000000000000000000000FACADE" as any,
    });

    await expect(failClient.extractUrlLinks("https://anthropic.com")).rejects.toMatchObject({
      name: "NetworkError",
      message: "Request failed: 402 Payment Required",
    });
  });

  it("throws on robots.txt check = blocked URL", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    const blockedUrl = "https://www.npmjs.com/package/url-metadata/v/5.4.3";

    await expect(client.extractUrlLinks(blockedUrl)).rejects.toThrow(RobotsBlockedError);
  });

  it("throws InvalidUrlError on DNS lookup error (server: dns lookup failed)", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    const dnsErrUrl = "https://mydns2.errrrrr";

    await expect(client.extractUrlLinks(dnsErrUrl)).rejects.toMatchObject({
      name: "InvalidUrlError",
      message: "dns lookup failed",
      requestUrl: expect.stringContaining("mydns2.errrrrr"),
    });
  });

  it("throws on malformed URL", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    await expect(client.extractUrlLinks("vvv")).rejects.toThrow(InvalidUrlError);
  });

  it("throws on URL w unsupported file extension", async () => {
    const client = new MinifetchClient({
      network: "base-sepolia",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    await expect(client.extractUrlLinks("http://foo.bar/baz.pdf")).rejects.toThrow(InvalidUrlError);
  });
});
