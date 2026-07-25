/**
 * /api/synth — synthetic asset positions (proof-on-chain via CommoditexSynth contract)
 *
 * Routes:
 *   GET  /api/synth/assets          — list of supported synthetic assets + oracle prices
 *   GET  /api/synth/positions       — user's open synth positions (requires JWT)
 *   POST /api/synth/open            — open a synthetic position (requires JWT)
 *   POST /api/synth/close           — close a synthetic position (requires JWT)
 *
 * CommoditexSynth contract allows trading BTC, SOL, GOLD, OIL, RWAs etc.
 * on Robinhood Chain using USDG as margin.
 * NOT YET DEPLOYED — returns mock data with "pending_deployment" flag until
 * SYNTH_CONTRACT_ADDRESS env var is set.
 */

import { Router } from "express";
import { db, users } from "@workspace/db";
import { eq } from "drizzle-orm";
import { verifyJwt } from "../../lib/jwt.js";
import { decryptPrivateKey } from "../../lib/crypto.js";
import {
  getPublicClient,
  getWalletClient,
  ERC20_ABI,
  CONTRACTS,
} from "../../lib/chain.js";
import { getCryptoCache } from "../crypto/index.js";
import { parseUnits, formatUnits, maxUint256 } from "viem";

const router = Router();

// ── Config ────────────────────────────────────────────────────────────────────

const SYNTH_ADDRESS = (process.env.SYNTH_CONTRACT_ADDRESS ?? "") as `0x${string}`;
const DEPLOYED = SYNTH_ADDRESS.length > 2;

// Supported synthetic assets: symbol → metadata
export const SYNTH_ASSETS: Record<string, { name: string; category: string; cgId?: string }> = {
  // Spot crypto (not native on Robinhood Chain — all tradeable as synth positions)
  BTC:    { name: "Bitcoin",          category: "Spot",        cgId: "bitcoin" },
  ETH:    { name: "Ethereum",         category: "Spot",        cgId: "ethereum" },
  SOL:    { name: "Solana",           category: "Spot",        cgId: "solana"  },
  BNB:    { name: "BNB",              category: "Spot",        cgId: "binancecoin" },
  XRP:    { name: "XRP",              category: "Spot",        cgId: "ripple" },
  ADA:    { name: "Cardano",          category: "Spot",        cgId: "cardano" },
  AVAX:   { name: "Avalanche",        category: "Spot",        cgId: "avalanche-2" },
  SUI:    { name: "Sui",              category: "Spot",        cgId: "sui" },
  LINK:   { name: "Chainlink",        category: "Spot",        cgId: "chainlink" },
  LTC:    { name: "Litecoin",         category: "Spot",        cgId: "litecoin" },
  DOGE:   { name: "Dogecoin",         category: "Spot",        cgId: "dogecoin" },
  // Commodities
  GOLD:   { name: "Gold",             category: "Commodities" },
  SILVER: { name: "Silver",           category: "Commodities" },
  OIL:    { name: "Crude Oil (WTI)",  category: "Commodities" },
  COPPER: { name: "Copper",           category: "Commodities" },
  // RWAs
  ONDO:   { name: "Ondo Finance",     category: "RWAs",        cgId: "ondo-finance" },
  BUIDL:  { name: "BlackRock BUIDL",  category: "RWAs" },
  MKR:    { name: "Maker",            category: "RWAs",        cgId: "maker" },
  CFG:    { name: "Centrifuge",       category: "RWAs",        cgId: "centrifuge" },
};

// Map synth symbol → crypto cache symbol for price lookup
const PRICE_MAP: Record<string, string> = {
  BTC: "BTC", ETH: "ETH", SOL: "SOL", BNB: "BNB", XRP: "XRP",
  ADA: "ADA", AVAX: "AVAX", SUI: "SUI", LINK: "LINK", LTC: "LTC",
  DOGE: "DOGE", ONDO: "ONDO", MKR: "MKR", CFG: "CFG",
};

// Hardcoded fallback prices (USD) for assets not in crypto cache
const FALLBACK_PRICES: Record<string, number> = {
  GOLD: 3220, SILVER: 32.5, OIL: 78.5, COPPER: 4.2,
  BUIDL: 1.00, // T-bill backed stable
};

export function getSynthPrice(symbol: string): number | null {
  const cacheKey = PRICE_MAP[symbol];
  if (cacheKey) {
    const cache = getCryptoCache();
    const asset = cache?.find(c => c.symbol === cacheKey);
    if (asset?.price) return asset.price;
  }
  return FALLBACK_PRICES[symbol] ?? null;
}

// ── Minimal CommoditexSynth ABI ──────────────────────────────────────────────────

const SYNTH_ABI = [
  { name: "openPosition",     type: "function", stateMutability: "nonpayable", inputs: [{ name: "asset", type: "string" }, { name: "margin", type: "uint256" }, { name: "isLong", type: "bool" }], outputs: [{ name: "posId", type: "uint256" }] },
  { name: "closePosition",    type: "function", stateMutability: "nonpayable", inputs: [{ name: "posId", type: "uint256" }], outputs: [] },
  { name: "getOpenPositions", type: "function", stateMutability: "view",       inputs: [{ name: "user", type: "address" }], outputs: [{ name: "open", type: "tuple[]", components: [{ name: "assetKey", type: "bytes32" }, { name: "asset", type: "string" }, { name: "margin", type: "uint256" }, { name: "notional", type: "uint256" }, { name: "entryPrice", type: "uint256" }, { name: "isLong", type: "bool" }, { name: "openedAt", type: "uint256" }, { name: "isOpen", type: "bool" }] }, { name: "ids", type: "uint256[]" }] },
  { name: "unrealizedPnl",    type: "function", stateMutability: "view",       inputs: [{ name: "user", type: "address" }, { name: "posId", type: "uint256" }], outputs: [{ name: "pnlUsd18", type: "int256" }] },
  { name: "updatePrice",      type: "function", stateMutability: "nonpayable", inputs: [{ name: "asset", type: "string" }, { name: "price", type: "uint256" }], outputs: [] },
  { name: "updatePrices",     type: "function", stateMutability: "nonpayable", inputs: [{ name: "assets", type: "string[]" }, { name: "_prices", type: "uint256[]" }], outputs: [] },
  { name: "prices",           type: "function", stateMutability: "view",       inputs: [{ name: "", type: "bytes32" }], outputs: [{ type: "uint256" }] },
] as const;

// ── Auth helper ───────────────────────────────────────────────────────────────

function extractUserId(req: { headers: { authorization?: string } }): number | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const p = verifyJwt(auth.slice(7));
  return p?.userId ?? null;
}

// ── Routes ────────────────────────────────────────────────────────────────────

/** GET /api/synth/assets */
router.get("/assets", (_req, res) => {
  const assets = Object.entries(SYNTH_ASSETS).map(([symbol, meta]) => ({
    symbol,
    name: meta.name,
    category: meta.category,
    price: getSynthPrice(symbol),
    tradeable: DEPLOYED,
    contract: DEPLOYED ? SYNTH_ADDRESS : null,
    note: DEPLOYED ? null : "Contract deploying — spot/perp execution via Hyperliquid in the meantime",
  }));
  return res.json({ assets, contractDeployed: DEPLOYED, contractAddress: DEPLOYED ? SYNTH_ADDRESS : null });
});

/** GET /api/synth/positions — user's on-chain synthetic positions */
router.get("/positions", async (req, res) => {
  const userId = extractUserId(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user?.walletAddress) return res.status(404).json({ error: "No wallet" });

  if (!DEPLOYED) {
    return res.json({ positions: [], ids: [], note: "CommoditexSynth contract not yet deployed" });
  }

  try {
    const publicClient = getPublicClient();
    const [openPositions, ids] = await publicClient.readContract({
      address: SYNTH_ADDRESS,
      abi: SYNTH_ABI,
      functionName: "getOpenPositions",
      args: [user.walletAddress as `0x${string}`],
    }) as [unknown[], bigint[]];

    const positions = (openPositions as Array<{
      asset: string; margin: bigint; notional: bigint;
      entryPrice: bigint; isLong: boolean; openedAt: bigint; isOpen: boolean;
    }>).map((p, i) => {
      const currentPrice = getSynthPrice(p.asset) ?? 0;
      const entryPriceUsd = Number(p.entryPrice) / 1e18;
      const notionalUsd = Number(p.notional) / 1e18;
      const priceDelta = currentPrice - entryPriceUsd;
      const pnlUsd = entryPriceUsd > 0 ? (priceDelta / entryPriceUsd) * notionalUsd * (p.isLong ? 1 : -1) : 0;
      const marginUsdg = Number(p.margin) / 1e6;
      return {
        posId: Number(ids[i]),
        asset: p.asset,
        assetInfo: SYNTH_ASSETS[p.asset],
        marginUsdg,
        notionalUsd,
        entryPrice: entryPriceUsd,
        currentPrice,
        side: p.isLong ? "long" : "short",
        unrealizedPnlUsd: pnlUsd,
        roePct: marginUsdg > 0 ? (pnlUsd / marginUsdg) * 100 : 0,
        openedAt: new Date(Number(p.openedAt) * 1000).toISOString(),
        explorerUrl: `https://robinhoodchain.blockscout.com/address/${SYNTH_ADDRESS}`,
      };
    });

    return res.json({ positions, ids: ids.map(Number) });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

/** POST /api/synth/open — open a synthetic position */
router.post("/open", async (req, res) => {
  const userId = extractUserId(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });
  if (!DEPLOYED) return res.status(503).json({ error: "CommoditexSynth contract not yet deployed. Trading coming soon." });

  const { asset, marginUsdg, isLong } = req.body as { asset?: string; marginUsdg?: number; isLong?: boolean };
  if (!asset || !marginUsdg || isLong === undefined) {
    return res.status(400).json({ error: "asset, marginUsdg, isLong required" });
  }
  if (!SYNTH_ASSETS[asset]) {
    return res.status(400).json({ error: `Unknown synth asset: ${asset}. Available: ${Object.keys(SYNTH_ASSETS).join(", ")}` });
  }
  if (marginUsdg < 1) return res.status(400).json({ error: "Minimum margin is 1 USDG" });

  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.walletAddress || !user?.encryptedPrivateKey) return res.status(404).json({ error: "No wallet" });

    const { privateKey } = decryptPrivateKey(user.encryptedPrivateKey);
    const { account, walletClient } = getWalletClient(privateKey as `0x${string}`);
    const publicClient = getPublicClient();

    const marginWei = parseUnits(marginUsdg.toString(), 6); // USDG = 6 decimals

    // Check USDG balance
    const usdgBal = await publicClient.readContract({ address: CONTRACTS.USDG, abi: ERC20_ABI, functionName: "balanceOf", args: [account.address] });
    if ((usdgBal as bigint) < marginWei) {
      return res.status(400).json({ error: `Insufficient USDG. Have: ${formatUnits(usdgBal as bigint, 6)} USDG, need: ${marginUsdg} USDG` });
    }

    // Approve USDG → synth contract
    const allowance = await publicClient.readContract({ address: CONTRACTS.USDG, abi: ERC20_ABI, functionName: "allowance", args: [account.address, SYNTH_ADDRESS] });
    if ((allowance as bigint) < marginWei) {
      const approveHash = await walletClient.writeContract({ address: CONTRACTS.USDG, abi: ERC20_ABI, functionName: "approve", args: [SYNTH_ADDRESS, maxUint256], account, chain: undefined });
      await publicClient.waitForTransactionReceipt({ hash: approveHash });
    }

    // Open position
    const hash = await walletClient.writeContract({
      address: SYNTH_ADDRESS, abi: SYNTH_ABI, functionName: "openPosition",
      args: [asset, marginWei, isLong], account, chain: undefined,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const currentPrice = getSynthPrice(asset);

    return res.json({
      success: true,
      txHash: hash,
      asset,
      side: isLong ? "long" : "short",
      marginUsdg,
      entryPrice: currentPrice,
      explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`,
      gasUsed: receipt.gasUsed.toString(),
    });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

/** POST /api/synth/close — close a synthetic position */
router.post("/close", async (req, res) => {
  const userId = extractUserId(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });
  if (!DEPLOYED) return res.status(503).json({ error: "CommoditexSynth contract not yet deployed." });

  const { posId } = req.body as { posId?: number };
  if (posId === undefined) return res.status(400).json({ error: "posId required" });

  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.walletAddress || !user?.encryptedPrivateKey) return res.status(404).json({ error: "No wallet" });

    const { privateKey } = decryptPrivateKey(user.encryptedPrivateKey);
    const { account, walletClient } = getWalletClient(privateKey as `0x${string}`);
    const publicClient = getPublicClient();

    const hash = await walletClient.writeContract({
      address: SYNTH_ADDRESS, abi: SYNTH_ABI, functionName: "closePosition",
      args: [BigInt(posId)], account, chain: undefined,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });

    return res.json({
      success: true,
      txHash: hash,
      explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`,
      gasUsed: receipt.gasUsed.toString(),
    });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

export default router;
