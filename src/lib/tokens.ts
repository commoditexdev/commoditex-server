/**
 * Token registry for Robinhood Chain (Chain ID 4663).
 * Spot tokens are traded via CommoditexSpotRouter (mint/burn vault).
 * Addresses are populated after CommoditexAssetFactory deployment.
 * Run deploy.spot.mjs to get the real addresses, then set them via
 * the SPOT_TOKEN_ADDRESSES env var (JSON map) or edit this file.
 */

export type TokenType =
  | "native"
  | "weth"
  | "stable"
  | "spot-stock"
  | "spot-etf"
  | "spot-crypto"
  | "spot-rwa"
  | "spot-commodity";

export interface TokenInfo {
  address: `0x${string}` | "native" | null; // null = not yet deployed
  symbol: string;
  name: string;
  decimals: number;
  type: TokenType;
}

// ── Core chain tokens (always present) ───────────────────────────────────────

export const TOKENS: Record<string, TokenInfo> = {
  ETH:  { address: "native",                                      symbol: "ETH",  name: "Ether",           decimals: 18, type: "native" },
  WETH: { address: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73", symbol: "WETH", name: "Wrapped Ether",    decimals: 18, type: "weth"   },
  USDE: { address: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34", symbol: "USDE", name: "Ethena USDe",      decimals: 18, type: "stable" },
  USDG: { address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", name: "Global Dollar",    decimals: 6,  type: "stable" },

  // ── Tokenized Stocks ─────────────────────────────────────────────────────
  // Addresses populated from SPOT_TOKEN_ADDRESSES env var or after deploy
  NVDA:  { address: null, symbol: "NVDA",  name: "NVIDIA",                  decimals: 18, type: "spot-stock" },
  TSLA:  { address: null, symbol: "TSLA",  name: "Tesla",                   decimals: 18, type: "spot-stock" },
  AAPL:  { address: null, symbol: "AAPL",  name: "Apple",                   decimals: 18, type: "spot-stock" },
  MSFT:  { address: null, symbol: "MSFT",  name: "Microsoft",               decimals: 18, type: "spot-stock" },
  META:  { address: null, symbol: "META",  name: "Meta Platforms",          decimals: 18, type: "spot-stock" },
  AMZN:  { address: null, symbol: "AMZN",  name: "Amazon",                  decimals: 18, type: "spot-stock" },
  GOOGL: { address: null, symbol: "GOOGL", name: "Alphabet",                decimals: 18, type: "spot-stock" },
  AMD:   { address: null, symbol: "AMD",   name: "AMD",                     decimals: 18, type: "spot-stock" },
  GME:   { address: null, symbol: "GME",   name: "GameStop",                decimals: 18, type: "spot-stock" },
  COIN:  { address: null, symbol: "COIN",  name: "Coinbase",                decimals: 18, type: "spot-stock" },
  PLTR:  { address: null, symbol: "PLTR",  name: "Palantir",                decimals: 18, type: "spot-stock" },
  INTC:  { address: null, symbol: "INTC",  name: "Intel",                   decimals: 18, type: "spot-stock" },
  MU:    { address: null, symbol: "MU",    name: "Micron Technology",       decimals: 18, type: "spot-stock" },
  SPCX:  { address: null, symbol: "SPCX",  name: "SpaceX",                  decimals: 18, type: "spot-stock" },
  SNDK:  { address: null, symbol: "SNDK",  name: "Sandisk",                 decimals: 18, type: "spot-stock" },
  SGOV:  { address: null, symbol: "SGOV",  name: "iShares 0-3M Treasury",  decimals: 18, type: "spot-stock" },
  HOOD:  { address: null, symbol: "HOOD",  name: "Robinhood Markets",       decimals: 18, type: "spot-stock" },

  // ── ETFs ─────────────────────────────────────────────────────────────────
  SPY:   { address: null, symbol: "SPY",   name: "SPDR S&P 500 ETF",       decimals: 18, type: "spot-etf" },
  QQQ:   { address: null, symbol: "QQQ",   name: "Invesco QQQ Nasdaq ETF", decimals: 18, type: "spot-etf" },
  TLT:   { address: null, symbol: "TLT",   name: "iShares 20+ Yr Treasury",decimals: 18, type: "spot-etf" },
  GLD:   { address: null, symbol: "GLD",   name: "SPDR Gold Shares",       decimals: 18, type: "spot-etf" },
  IAU:   { address: null, symbol: "IAU",   name: "iShares Gold Trust",     decimals: 18, type: "spot-etf" },
  VOO:   { address: null, symbol: "VOO",   name: "Vanguard S&P 500 ETF",  decimals: 18, type: "spot-etf" },
  USO:   { address: null, symbol: "USO",   name: "US Oil Fund",            decimals: 18, type: "spot-etf" },
  IWM:   { address: null, symbol: "IWM",   name: "iShares Russell 2000",  decimals: 18, type: "spot-etf" },

  // ── Crypto Spot ───────────────────────────────────────────────────────────
  BTC:   { address: null, symbol: "BTC",   name: "Bitcoin",                decimals: 18, type: "spot-crypto" },
  SOL:   { address: null, symbol: "SOL",   name: "Solana",                 decimals: 18, type: "spot-crypto" },
  BNB:   { address: null, symbol: "BNB",   name: "BNB",                    decimals: 18, type: "spot-crypto" },
  XRP:   { address: null, symbol: "XRP",   name: "XRP",                    decimals: 18, type: "spot-crypto" },
  ADA:   { address: null, symbol: "ADA",   name: "Cardano",                decimals: 18, type: "spot-crypto" },
  AVAX:  { address: null, symbol: "AVAX",  name: "Avalanche",              decimals: 18, type: "spot-crypto" },
  SUI:   { address: null, symbol: "SUI",   name: "Sui",                    decimals: 18, type: "spot-crypto" },
  LINK:  { address: null, symbol: "LINK",  name: "Chainlink",              decimals: 18, type: "spot-crypto" },
  LTC:   { address: null, symbol: "LTC",   name: "Litecoin",               decimals: 18, type: "spot-crypto" },

  // ── RWAs ─────────────────────────────────────────────────────────────────
  ONDO:  { address: null, symbol: "ONDO",  name: "Ondo Finance",           decimals: 18, type: "spot-rwa" },
  MKR:   { address: null, symbol: "MKR",   name: "Maker",                  decimals: 18, type: "spot-rwa" },
  CFG:   { address: null, symbol: "CFG",   name: "Centrifuge",             decimals: 18, type: "spot-rwa" },
  BUIDL: { address: null, symbol: "BUIDL", name: "BlackRock USD Inst DL", decimals: 18, type: "spot-rwa" },
  USDY:  { address: null, symbol: "USDY",  name: "Ondo USD Yield",         decimals: 18, type: "spot-rwa" },

  // ── Commodities ───────────────────────────────────────────────────────────
  GOLD:   { address: null, symbol: "GOLD",   name: "Gold",       decimals: 18, type: "spot-commodity" },
  SILVER: { address: null, symbol: "SILVER", name: "Silver",     decimals: 18, type: "spot-commodity" },
  OIL:    { address: null, symbol: "OIL",    name: "Crude Oil",  decimals: 18, type: "spot-commodity" },
  COPPER: { address: null, symbol: "COPPER", name: "Copper",     decimals: 18, type: "spot-commodity" },
};

// ── Load deployed addresses from env var ──────────────────────────────────────
// After running deploy.spot.mjs, set SPOT_TOKEN_ADDRESSES as a JSON object:
//   { "BTC": "0x...", "ETH": "0x...", ... }
// This is loaded at startup and merged into the TOKENS registry.

const envAddresses = (() => {
  try {
    const raw = process.env.SPOT_TOKEN_ADDRESSES;
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
})();

for (const [sym, addr] of Object.entries(envAddresses)) {
  if (TOKENS[sym] && addr) {
    TOKENS[sym]!.address = addr as `0x${string}`;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** All spot asset types (routed through CommoditexSpotRouter). */
export const SPOT_TYPES: TokenType[] = [
  "spot-stock",
  "spot-etf",
  "spot-crypto",
  "spot-rwa",
  "spot-commodity",
];

/** Returns true if the token is a spot asset routed through CommoditexSpotRouter. */
export function isSpotToken(token: TokenInfo): boolean {
  return (SPOT_TYPES as string[]).includes(token.type);
}

/** Look up a token case-insensitively. Returns undefined if not found. */
export function findToken(symbolOrAddress: string): TokenInfo | undefined {
  const upper = symbolOrAddress.toUpperCase();
  if (TOKENS[upper]) return TOKENS[upper];
  return Object.values(TOKENS).find(
    (t) =>
      t.address !== "native" &&
      t.address !== null &&
      t.address.toLowerCase() === symbolOrAddress.toLowerCase()
  );
}
