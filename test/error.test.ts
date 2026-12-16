import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as pkg from "../src/index.js";
import * as errors from "../src/types/errors.js";

/**
 * Every error class the package exports. Removing or renaming one is a
 * breaking change for users who import it or check `err.name`, so update
 * this list (and the CHANGELOG) on purpose, never by accident.
 */
const EXPECTED_ERRORS = [
  "MinifetchError",
  "InvalidUrlError",
  "RobotsBlockedError",
  "PaymentFailedError",
  "ExtractionFailedError",
  "ConfigurationError",
  "NetworkError",
  "InvalidQueryError",
  "SearchFailedError",
];

/** Names of the Error classes defined in src/types/errors.ts. */
const definedErrors = Object.entries(errors)
  .filter(([, value]) => typeof value === "function" && value.prototype instanceof Error)
  .map(([name]) => name);

describe("error exports", () => {
  it("errors.ts defines exactly the expected error classes", () => {
    expect(definedErrors.sort()).toEqual([...EXPECTED_ERRORS].sort());
  });

  it.each(EXPECTED_ERRORS)("%s is exported from the package index", name => {
    expect((pkg as Record<string, unknown>)[name]).toBe((errors as Record<string, unknown>)[name]);
  });

  it.each(EXPECTED_ERRORS)("%s extends MinifetchError and sets err.name", name => {
    const ErrorClass = (errors as Record<string, any>)[name];
    const err = new ErrorClass("x", "y");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(pkg.MinifetchError);
    expect(err).toBeInstanceOf(ErrorClass);
    expect(err.name).toBe(name);
  });
});

/**
 * Every response type the package exports. Types are erased at runtime (and
 * vitest doesn't type-check), so this reads the source: removing or renaming
 * one is a breaking change for TypeScript users, same as an error class.
 */
const EXPECTED_RESPONSE_TYPES = [
  "PreflightCheckResponse",
  "PaidEndpointResponse",
  "PaymentInfo",
  "SearchKeywordResponse",
  "SearchKeywordResult",
  "ServerResponseBody",
  "ServerTip",
];

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("response type exports", () => {
  it("index.ts exports exactly the expected response types", () => {
    const match = source("../src/index.ts").match(
      /export type \{([^}]*)\} from "\.\/types\/responses\.js";/,
    );
    expect(
      match,
      'no `export type { ... } from "./types/responses.js"` in index.ts',
    ).not.toBeNull();
    const exported = match![1]
      .split(",")
      .map(name => name.trim())
      .filter(Boolean);
    expect(exported.sort()).toEqual([...EXPECTED_RESPONSE_TYPES].sort());
  });

  it.each(EXPECTED_RESPONSE_TYPES)("%s is declared in types/responses.ts", name => {
    expect(source("../src/types/responses.ts")).toMatch(
      new RegExp(`export (interface|type) ${name}\\b`),
    );
  });
});

describe("originalError: present only when there is one", () => {
  const cause = new Error("cause");
  const cases: Array<[string, () => Error, () => Error]> = [
    ["NetworkError", () => new errors.NetworkError("m"), () => new errors.NetworkError("m", cause)],
    [
      "PaymentFailedError",
      () => new errors.PaymentFailedError("m", "base"),
      () => new errors.PaymentFailedError("m", "base", cause),
    ],
    [
      "ExtractionFailedError",
      () => new errors.ExtractionFailedError("https://a.com", "m"),
      () => new errors.ExtractionFailedError("https://a.com", "m", undefined, cause),
    ],
    [
      "SearchFailedError",
      () => new errors.SearchFailedError("q", "m"),
      () => new errors.SearchFailedError("q", "m", undefined, cause),
    ],
  ];

  it.each(cases)("%s", (_name, without, withCause) => {
    expect("originalError" in without()).toBe(false);
    expect((withCause() as { originalError?: Error }).originalError).toBe(cause);
  });
});

describe("optional fields: present only when given", () => {
  it.each([
    [
      "ExtractionFailedError",
      "statusCode",
      () => new errors.ExtractionFailedError("https://a.com", "m"),
      () => new errors.ExtractionFailedError("https://a.com", "m", 502),
    ],
    [
      "SearchFailedError",
      "statusCode",
      () => new errors.SearchFailedError("q", "m"),
      () => new errors.SearchFailedError("q", "m", 502),
    ],
    [
      "PaymentFailedError",
      "network",
      () => new errors.PaymentFailedError("m"),
      () => new errors.PaymentFailedError("m", "base"),
    ],
  ] as Array<[string, string, () => Error, () => Error]>)(
    "%s.%s",
    (_name, field, without, withIt) => {
      expect(field in without()).toBe(false);
      expect(field in withIt()).toBe(true);
    },
  );
});
