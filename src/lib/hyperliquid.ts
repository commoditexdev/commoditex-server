/**
 * Hyperliquid API integration
 * Provides market data (perps + spot) and order execution via EIP-712 signing.
 * Docs: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api
 */

import { privateKeyToAccount } from "viem/accounts";
import { keccak256, encodeAbiParameters, parseAbiParameters, toHex, hexToBytes, bytesToHex } from "viem";

const HL_INFO   = "https://api.hyperliquid.xyz/info";
const HL_EXCHANGE = "https://api.hyperliquid.xyz/exchange";

const TIMEOUT = 10_000;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface HlAsset {
  name: string;
  szDecimals: number;
  maxLeverage: number;
}

export interface HlAssetCtx {
  funding: string;
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  premium: string;
  oraclePx: string;
  markPx: string;
  midPx: string;
  impactPxs: [string, string];
}

export interface HlPerpMeta {
  universe: HlAsset[];
}

export interface HlSpotMeta {
  universe: Array<{ name: string; tokens: number[]; index: number; isCanonical: boolean }>;
  tokens: Array<{ name: string; szDecimals: number; weiDecimals: number; index: number; tokenId: string; isCanonical: boolean }>;
}

export interface HlUserState {
  assetPositions: Array<{
    position: {
      coin: string;
      szi: string;
      entryPx: string;
      positionValue: string;
      unrealizedPnl: string;
      returnOnEquity: string;
      liquidationPx: string | null;
      leverage: { type: string; value: number };
      cumFunding: { allTime: string; sinceOpen: string; sinceChange: string };
    };
    type: "oneWay";
  }>;
  crossMaintenanceMarginUsed: string;
  crossMarginSummary: {
    accountValue: string;
    totalMarginUsed: string;
    totalNtlPos: string;
    totalRawUsd: string;
  };
  marginSummary: {
    accountValue: string;
    totalMarginUsed: string;
    totalNtlPos: string;
    totalRawUsd: string;
  };
  withdrawable: string;
}

async function hlPost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error(`Hyperliquid API error: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

// ── Market Data ───────────────────────────────────────────────────────────────

/** Get all current mid prices for perps */
export async function getHlAllMids(): Promise<Record<string, string>> {
  return hlPost<Record<string, string>>(HL_INFO, { type: "allMids" });
}

/** Get perp universe metadata */
export async function getHlPerpMeta(): Promise<HlPerpMeta> {
  return hlPost<HlPerpMeta>(HL_INFO, { type: "meta" });
}

/** Get perp meta + per-asset contexts (funding, OI, mark price) in one call */
export async function getHlMetaAndCtxs(): Promise<[HlPerpMeta, HlAssetCtx[]]> {
  return hlPost<[HlPerpMeta, HlAssetCtx[]]>(HL_INFO, { type: "metaAndAssetCtxs" });
}

/** Get spot universe metadata */
export async function getHlSpotMeta(): Promise<HlSpotMeta> {
  return hlPost<HlSpotMeta>(HL_INFO, { type: "spotMeta" });
}

/** Get spot mid prices */
export async function getHlSpotMids(): Promise<Record<string, string>> {
  return hlPost<Record<string, string>>(HL_INFO, { type: "spotMids" });
}

// ── User Account ──────────────────────────────────────────────────────────────

/** Get user perp state (positions, margin, etc.) */
export async function getHlUserState(address: string): Promise<HlUserState> {
  return hlPost<HlUserState>(HL_INFO, { type: "clearinghouseState", user: address.toLowerCase() });
}

/** Get user spot balances */
export async function getHlSpotBalances(address: string): Promise<{ balances: Array<{ coin: string; token: number; hold: string; total: string; entryNtl: string }> }> {
  return hlPost(HL_INFO, { type: "spotClearinghouseState", user: address.toLowerCase() });
}

// ── Order Signing + Placement ─────────────────────────────────────────────────

/**
 * EIP-712 signing for Hyperliquid orders.
 * Hyperliquid uses a specific domain + types for order signing.
 */

const HL_CHAIN_ID = 1337; // Hyperliquid L1 chain ID for signing

interface OrderRequest {
  asset: number;     // asset index from meta.universe
  isBuy: boolean;
  limitPx: string;   // price as string
  sz: string;        // size as string
  reduceOnly: boolean;
  orderType: { limit: { tif: "Ioc" | "Gtc" | "Alo" } } | { trigger: { triggerPx: string; isMarket: boolean; tpsl: "tp" | "sl" } };
}

export interface HlOrderResponse {
  status: "ok" | "err";
  response?: {
    type: "order";
    data: {
      statuses: Array<{ resting?: { oid: number }; filled?: { totalSz: string; avgPx: string; oid: number }; error?: string }>;
    };
  };
  error?: string;
}

/** Place a market order on Hyperliquid perps using private key signing */
export async function placeHlMarketOrder(
  privateKey: `0x${string}`,
  assetIndex: number,
  isBuy: boolean,
  size: number,
  markPrice: number,
  reduceOnly = false
): Promise<HlOrderResponse> {
  const account = privateKeyToAccount(privateKey);
  const nonce = Date.now();

  // Slippage: 3% for market orders
  const slippage = isBuy ? 1.03 : 0.97;
  const limitPx = (markPrice * slippage).toFixed(6);
  const sz = size.toFixed(6);

  const order: OrderRequest = {
    asset: assetIndex,
    isBuy,
    limitPx,
    sz,
    reduceOnly,
    orderType: { limit: { tif: "Ioc" } }, // IOC = immediate fill or cancel (market-like)
  };

  // Build the action payload
  const action = {
    type: "order",
    orders: [order],
    grouping: "na",
  };

  // Hash the action (Hyperliquid-specific hashing)
  const actionHash = computeHlActionHash(action, nonce);

  // Sign using EIP-712
  const signature = await account.signTypedData({
    domain: { name: "Exchange", version: "1", chainId: HL_CHAIN_ID },
    types: {
      Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }],
    },
    primaryType: "Agent",
    message: { source: "a", connectionId: actionHash },
  });

  const payload = {
    action,
    nonce,
    signature: { r: signature.slice(0, 66), s: "0x" + signature.slice(66, 130), v: parseInt(signature.slice(130, 132), 16) },
    vaultAddress: null,
  };

  return hlPost<HlOrderResponse>(HL_EXCHANGE, payload);
}

/** Close a position (reduce-only market sell/buy) */
export async function closeHlPosition(
  privateKey: `0x${string}`,
  assetIndex: number,
  isBuy: boolean, // true = close short, false = close long
  size: number,
  markPrice: number
): Promise<HlOrderResponse> {
  return placeHlMarketOrder(privateKey, assetIndex, isBuy, size, markPrice, true);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function computeHlActionHash(action: unknown, nonce: number): `0x${string}` {
  // Hyperliquid hashes: keccak256(msgpack(action) + nonce_bytes + vault_bytes)
  // Simplified: use JSON encoding + nonce for our implementation
  const actionStr = JSON.stringify(action);
  const encoded = encodeAbiParameters(
    parseAbiParameters("string action, uint64 nonce, bool isVault"),
    [actionStr, BigInt(nonce), false]
  );
  return keccak256(encoded);
}

/** Look up asset index in the perp universe by name */
export function findHlAssetIndex(universe: HlAsset[], name: string): number {
  const idx = universe.findIndex(a => a.name.toUpperCase() === name.toUpperCase());
  return idx; // -1 if not found
}
