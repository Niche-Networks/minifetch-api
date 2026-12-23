export const VALID_NETWORKS = ["base", "base-sepolia", "solana", "solana-devnet"] as const;
export type Network = (typeof VALID_NETWORKS)[number];

/** HTTP method for a request. Every endpoint accepts GET (query string) or POST (JSON body). */
export type HttpMethod = "GET" | "POST";

/**
 * Config for x402 crypto micropayment auth
 */
export interface X402Config {
  /** Blockchain network to use for payments @default 'base' */
  network: Network;
  /** Private key for signing transactions — hex for EVM, base58 for Solana */
  privateKey: string;
}

/**
 * Config for Stripe-backed API key auth.
 * apiBaseUrl is inferred from the key prefix unless you pass one:
 *   mf_prod_* → https://minifetch.com
 *   mf_dev_*  → http://localhost:4021
 */
export interface ApiKeyConfig {
  apiKey: string;
  /** Origin to call instead, ex: "http://127.0.0.1:4021". Your API key is sent to it. */
  apiBaseUrl?: string;
  /** User-Agent sent to Minifetch, ex: "minifetch-mcp/1.0.0". Not the one that fetches the target page. */
  userAgent?: string;
}

export type ClientConfig = X402Config | ApiKeyConfig;

/** Discriminant for internal use after init */
export type AuthMode = "x402" | "apiKey";

export interface InitializedConfig {
  authMode: AuthMode;
  // x402 fields (present only when authMode === 'x402')
  network?: Network;
  privateKey?: string;
  explorerUrl?: string;
  // apiKey field (present only when authMode === 'apiKey')
  apiKey?: string;
  // common
  apiBaseUrl: string;
  userAgent: string;
}
