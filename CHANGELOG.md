# CHANGELOG

1.13.0
- API key auth: optional `apiBaseUrl` in the client config overrides the URL inferred from the key prefix, ex: `new Minifetch({ apiKey, apiBaseUrl: "http://127.0.0.1:4021" })`. Must be an http(s) origin, otherwise throws `ConfigurationError`

1.12.0
- rename `extract<X>WithProxyFallback()` to `extract<X>WithSmartRouting()` (metadata, content, preview, links). Same behavior, options and prices; the server `tip` wording on errors names the new methods
  - breaking: the old names are removed, no aliases; not bumping version to 2.x bc author is the only consumer of this api for now

1.11.1
- error handling tech debt, cont'd:
  - README: `429` is `rate limited` with a `Retry-After` header
  - `InvalidUrlError` whenever the server says the URL itself is unusable: `invalid url`, `ssrf blocked` or `dns lookup failed`, from every method including `preflightUrlCheck()`. The message, tip and response body are the server's, as-is
  - behavior change: `dns lookup failed` from `extract<X>()`, `proxyExtract<X>()`, `runSeoPageAudit()` and `extract<X>WithProxyFallback()`, and `invalid url` from any method (ex: a file URL passed to `preflightUrlCheck()`), were a `NetworkError`. A non-existent domain is now an `InvalidUrlError` on every path, as it already was via `checkAnd<X>()`

1.11.0
- error handling tech debt
  - `extract<X>()` methods (metadata, links, preview, content) and `runSeoPageAudit()` now throw `RobotsBlockedError` when the server finds the URL blocked by robots.txt, matching `checkAndExtract<X>()` / `checkAndRunSeoPageAudit()`. The message is the server's, `robots blocked` or `robots unreachable`; `url` is set, and `tip` is the server's. Previously a `NetworkError: Request failed: 502 Bad Gateway — robots blocked`
    - behavior change: if you caught these as `NetworkError`, catch `RobotsBlockedError` instead
  - the server's `tip` (`{ message, url }`) is passed through wherever it sends one, with its `/proxy` route wording replaced by the method names on `extract<X>()` / `checkAndExtract<X>()`, ex: `proxyExtractUrlMetadata() or extractUrlMetadataWithProxyFallback()`: on `NetworkError` (ex: `upstream forbidden` from `extract<X>()` or `runSeoPageAudit()`, a file URL passed to `preflightUrlCheck()`), on `RobotsBlockedError`, and on the `preflightUrlCheck()` response (now typed on `PreflightCheckResponse`)
    - behavior change: `RobotsBlockedError.tip` from `checkAndExtract<X>()` was a string written by the client; it is now the server's `{ message, url }` object
  - `NetworkError`, `RobotsBlockedError` and `InvalidUrlError` (when the server rejected the URL) have `response`: the server's JSON response body, as-is, ex: the target URL's own status, the URL after redirects, the `proxy` block, `queryParameters`
  - API key errors (401 / 402) now end the message with the server's reason, ex: `Request failed: 402 Payment Required — No credits remaining. ...`; previously the bare status
  - errors about a URL (`NetworkError`, `RobotsBlockedError`, `InvalidUrlError`) carry the server's `requestUrl` and `url`, lifted as-is from the response when it reports them; `url !== requestUrl` means it failed on a redirect hop. `NetworkError` also has `upstreamStatusCode`, the target URL's own HTTP status (`statusCode` stays Minifetch's)
    - behavior change: `RobotsBlockedError.url` was the URL you passed; it is now where robots.txt blocked it (the last URL in the redirect chain), and the URL you passed is `requestUrl`. Same for `InvalidUrlError`: the URL you passed is `requestUrl`, and `url` is only set when the server reports one
    - behavior change: `ExtractionFailedError.url` is renamed `requestUrl`
- `preflightUrlCheck()`: `queryParameters` (`{ fresh }`) and `data.requestUrl` are typed on `PreflightCheckResponse`
- `queryParameters`, the params the server applied (ex: `fields`, `omitEmpty`, `includeMediaUrls`, `country`), are returned & typed on `PaidEndpointResponse`

1.10.3
- README: add security section, bump Node.js version requirement to match package.json engines
- bump pnpm version for package.json

1.10.2
- client.ts: send User-Agent minifetch-api on all fetches

1.10.1
- bump depdendencies
- bump devDependencies
- update tests
- modify eslint config

1.10.0
- package.json: dropped support for Node.js v18 engines. Now: "node": "^20.19.0 || >=22.12.0".

1.9.2
- README: misc changes, incl dropped prices on /url-content and /search/keyword endpoints

1.9.1
- "ssrf blocked" (a private, loopback or reserved target address, ex: `http://127.0.0.1`) now throws `InvalidUrlError` from every method, matching `preflightUrlCheck()` in 1.9.0. Previously the extract, proxy and SEO audit methods threw `NetworkError: Request failed: 502 Bad Gateway — ssrf blocked`. `extract<X>WithProxyFallback()` does not retry these via the external proxy

1.9.0
- `preflightUrlCheck()`: a private, loopback or reserved target address throws `InvalidUrlError` (`ssrf blocked`); other errors now end with the server's reason, ex: `Preflight check failed: 502 Bad Gateway — server error`
- `extract<X>WithProxyFallback()` also falls back to the external proxy on `robots unreachable` (the site's robots.txt returned a 5xx or couldn't be reached, treated as a disallow)
- `RobotsBlockedError.message` passes through the server's reason, ex: `robots.txt fetch refused (403), defaulting to disallowed`; check the error type, not the message text
- add CHANGELOG to package.json publish manifest

1.8.1
- improve README Quick Start, add keywords to package.json

1.8.0
- add `extract<X>WithProxyFallback()`: tries the native Minifetch proxy first, falls back to the external proxy if the page blocks it; `{ render: true, country: 'xx' }` options
- add external proxy methods, for pages that block the native Minifetch proxy: `proxyExtract<X>()` and `proxyRenderExtract<X>()` (with JavaScript rendering) for metadata, links, preview & content; `{ country: 'xx' }` option
- `NetworkError` now carries `statusCode`, and its message ends with the server's reason, ex: `Request failed: 502 Bad Gateway — upstream forbidden`
- `RobotsBlockedError` from `checkAndExtract<X>()` methods has a `tip` recommending the proxy methods for that URL
- error classes are now exported: `import { NetworkError } from "minifetch-api"`
- behavior changes:
  - a failure to reach Minifetch (offline, DNS, timeout) is now a `NetworkError`; it was (mistakenly) a `PaymentFailedError` (x402) or `ExtractionFailedError` / `SearchFailedError` (API key)
  - `checkAndExtract<X>()` / `checkAndRunSeoPageAudit()` on a non-existent domain now throw `InvalidUrlError`; it was (mistakenly) a `RobotsBlockedError`

1.7.1
- README changes only; add search by keyword options

1.7.0
- add `searchByKeyword('lorem ipsum')` method

1.6.0
- all methods default to POST now with optional { method: 'GET' }

1.5.0
- preflight check: { "fresh": true } cache-busting option

1.4.0
- metadata endpoints: omitEmpty & fields options

1.3.4
- update /url-preview price and description

1.3.3,
1.3.2,
1.3.1,
1.2.3
- README
- package.json description
- example updates: minifetch api key

1.2.2,
1.2.1
- README changes only

1.2.0
- API key support
