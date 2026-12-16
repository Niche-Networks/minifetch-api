// First, set env
import { config } from "dotenv";

import { describe, it, expect, afterEach } from "vitest";
import { MinifetchClient } from "../src/client.js";
config({ path: ".env-prod" });

describe("prod e2e", { concurrent: false }, () => {
  it("warm prod x402", async () => {
    const client = new MinifetchClient({
      network: "base",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    // Our own site: allowed by robots.txt, works through the external proxy.
    const TEST_URL = "https://minifetch.com";
    // Blocked by robots.txt for minifetch (same URL the native tests use). If npm
    // ever starts blocking the external proxy too, swap this for another blocked URL.
    const BLOCKED_URL = "https://www.npmjs.com/package/url-metadata/v/5.4.3";
    // A page that only has content once its JavaScript runs (0 quotes without
    // rendering, 10 with). Built for scraping practice.
    const JS_URL = "https://quotes.toscrape.com/js/";
    // Int'l
    const INTL_URL = "nike.com";

    const METHODS: Array<[string, string]> = [
      ["_exercisePaidUrlCheck", TEST_URL],

      ["searchByKeyword", "green tea"],
      ["runSeoPageAudit", TEST_URL],

      ["extractUrlMetadata", TEST_URL],
      ["proxyExtractUrlMetadata", BLOCKED_URL],
      ["proxyRenderExtractUrlMetadata", JS_URL],

      ["extractUrlLinks", TEST_URL],
      ["proxyExtractUrlLinks", BLOCKED_URL],
      ["proxyRenderExtractUrlLinks", JS_URL],

      ["extractUrlPreview", TEST_URL],
      ["proxyExtractUrlPreview", BLOCKED_URL],
      ["proxyRenderExtractUrlPreview", JS_URL],

      ["extractUrlContent", TEST_URL],
      ["proxyExtractUrlContent", BLOCKED_URL],
      ["proxyRenderExtractUrlContent", JS_URL],
    ];

    const failed: string[] = [];

    for (const [method, param] of METHODS) {
      try {
        const response = await (client as any)[method](param);
        // console.log(method, param, `success: ${response.success}`);
        if (!response.success) failed.push(method);
        // console.log(response.results[0].data);
      } catch (err) {
        // console.log(method, param, err);
        failed.push(method);
      }
    }

    expect(failed).toEqual([]);
  }, 300000);

  it("hammer prod", async () => {
    console.time("hammering-prod");

    const client = new MinifetchClient({
      network: "base",
      privateKey: process.env.BASE_PRIVATE_KEY as any,
    });

    // const client = new MinifetchClient({
    //   apiKey: process.env.MINIFETCH_API_KEY as string,
    // });

    // Fire N requests with Promise.all — true parallel, same tick, reproduces bug
    // const N = 30;
    // await Promise.all(
    //   Array.from({ length: N }, () =>
    //     client.extractUrlMetadata('https://example.com')
    //   )
    // );

    // Fire N requests with Promise.all — true parallel, same tick, reproduces bug
    const urls = [
      "https://anthropic.com",
      "https://iana.org",
      "https://w3.org",
      "https://mozilla.org",
      "https://example.com",
      "https://archive.org",
      "https://creativecommons.org",
      "https://wikipedia.org",
      "https://debian.org",
      "https://kernel.org",
    ];

    const responses = await Promise.allSettled(
      urls.map(url => client.checkAndRunSeoPageAudit(url)),
    );
    responses.forEach((response, i) => {
      console.log(
        urls[i],
        response.status === "fulfilled" ? response.value.success : response.reason,
      );
      console.log(response.value.results[0].data);
    });
    console.timeEnd("hammering-prod");
    expect(responses.every(r => r.status === "fulfilled" && r.value.success)).toBe(true);
  }, 300000);
});
