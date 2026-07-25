/**
 * Hyperliquid routes
 * GET /api/hl/perps         - all perp markets with mark prices, funding, OI
 * GET /api/hl/spot          - spot market prices
 * GET /api/hl/account       - user's HL positions + balances (requires JWT)
 * POST /api/hl/order        - place a perp market order (requires JWT)
 * POST /api/hl/close        - close a perp position (requires JWT)
 */

import { Router } from "express";
import { db, users } from "@workspace/db";
import { eq } from "drizzle-orm";
import { verifyJwt } from "../../lib/jwt.js";
import { decryptPrivateKey } from "../../lib/crypto.js";
import {
  getHlMetaAndCtxs,
  getHlSpotMeta,
  getHlSpotMids,
  getHlUserState,
  getHlSpotBalances,
  placeHlMarketOrder,
  closeHlPosition,
  findHlAssetIndex,
  type HlOrderResponse,
} from "../../lib/hyperliquid.js";

const router = Router();

// ── Cache ─────────────────────────────────────────────────────────────────────

interface PerpCache {
  markets: Array<{
    symbol: string;
    markPrice: number | null;
    fundingRate: number | null;
    openInterest: number | null;
    volume24h: number | null;
    change24h: number | null;
    maxLeverage: number;
  }>;
  fetchedAt: number;
}

let perpCache: PerpCache | null = null;
let perpCacheInProgress = false;

async function refreshPerpCache() {
  if (perpCacheInProgress) return;
  perpCacheInProgress = true;
  try {
    const [meta, ctxs] = await getHlMetaAndCtxs();
    const markets = meta.universe.map((asset, i) => {
      const ctx = ctxs[i];
      const markPx = parseFloat(ctx?.markPx ?? "0") || null;
      const prevPx = parseFloat(ctx?.prevDayPx ?? "0") || null;
      return {
        symbol: asset.name,
        markPrice: markPx,
        fundingRate: ctx?.funding ? parseFloat(ctx.funding) * 100 : null,
        openInterest: markPx && ctx?.openInterest ? markPx * parseFloat(ctx.openInterest) : null,
        volume24h: ctx?.dayNtlVlm ? parseFloat(ctx.dayNtlVlm) : null,
        change24h: markPx && prevPx && prevPx > 0 ? ((markPx - prevPx) / prevPx) * 100 : null,
        maxLeverage: asset.maxLeverage,
      };
    });
    perpCache = { markets, fetchedAt: Date.now() };
    console.log(`[hl] perp cache refreshed: ${markets.length} markets`);
  } catch (err) {
    console.error("[hl] perp cache error:", err);
  } finally {
    perpCacheInProgress = false;
  }
}

// Refresh every 30s
refreshPerpCache();
setInterval(refreshPerpCache, 30_000);

// ── Auth helper ───────────────────────────────────────────────────────────────

function extractUserId(req: { headers: { authorization?: string } }): number | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const payload = verifyJwt(auth.slice(7));
  return payload?.userId ?? null;
}

// ── Routes ────────────────────────────────────────────────────────────────────

/** GET /api/hl/perps — all perp markets */
router.get("/perps", async (_req, res) => {
  if (!perpCache) await refreshPerpCache();
  if (!perpCache) return res.status(503).json({ error: "HL data unavailable" });
  return res.json({ data: perpCache.markets, fetchedAt: perpCache.fetchedAt });
});

/** GET /api/hl/spot — spot markets */
router.get("/spot", async (_req, res) => {
  try {
    const [meta, mids] = await Promise.all([getHlSpotMeta(), getHlSpotMids()]);
    const markets = meta.universe.slice(0, 50).map((u) => {
      const token = meta.tokens[u.tokens[0]];
      const key = `@${u.index}`;
      const price = mids[key] ? parseFloat(mids[key]) : null;
      return { symbol: token?.name ?? u.name, price, index: u.index };
    }).filter(m => m.price !== null);
    return res.json({ data: markets, fetchedAt: Date.now() });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

/** GET /api/hl/account — user's HL account (positions + balances) */
router.get("/account", async (req, res) => {
  const userId = extractUserId(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });

  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.walletAddress) return res.status(404).json({ error: "No wallet" });

    const [perpState, spotState] = await Promise.all([
      getHlUserState(user.walletAddress).catch(() => null),
      getHlSpotBalances(user.walletAddress).catch(() => null),
    ]);

    const positions = perpState?.assetPositions
      .filter(p => parseFloat(p.position.szi) !== 0)
      .map(p => ({
        symbol: p.position.coin,
        size: parseFloat(p.position.szi),
        side: parseFloat(p.position.szi) > 0 ? "long" : "short",
        entryPrice: parseFloat(p.position.entryPx),
        unrealizedPnl: parseFloat(p.position.unrealizedPnl),
        positionValue: parseFloat(p.position.positionValue),
        liquidationPx: p.position.liquidationPx ? parseFloat(p.position.liquidationPx) : null,
        leverage: p.position.leverage.value,
        cumFundingPaid: parseFloat(p.position.cumFunding.sinceOpen),
      })) ?? [];

    const accountValue = parseFloat(perpState?.marginSummary.accountValue ?? "0");
    const withdrawable = parseFloat(perpState?.withdrawable ?? "0");

    return res.json({
      walletAddress: user.walletAddress,
      hlAccountValue: accountValue,
      withdrawable,
      positions,
      spotBalances: spotState?.balances.filter(b => parseFloat(b.total) > 0) ?? [],
      note: accountValue === 0
        ? "No funds on Hyperliquid yet. Deposit USDC on Arbitrum to your wallet address to start trading perps."
        : null,
    });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

/** POST /api/hl/order — place a perp market order */
router.post("/order", async (req, res) => {
  const userId = extractUserId(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });

  const { symbol, isBuy, size } = req.body as { symbol?: string; isBuy?: boolean; size?: number };
  if (!symbol || isBuy === undefined || !size) {
    return res.status(400).json({ error: "symbol, isBuy, size required" });
  }

  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.encryptedPrivateKey || !user?.walletAddress) {
      return res.status(404).json({ error: "No wallet found" });
    }

    // Get current meta + prices
    if (!perpCache) await refreshPerpCache();
    const [meta] = await getHlMetaAndCtxs();
    const assetIndex = findHlAssetIndex(meta.universe, symbol);
    if (assetIndex === -1) return res.status(400).json({ error: `Unknown perp: ${symbol}` });

    const market = perpCache?.markets.find(m => m.symbol.toUpperCase() === symbol.toUpperCase());
    const markPrice = market?.markPrice;
    if (!markPrice) return res.status(400).json({ error: `No price for ${symbol}` });

    const { privateKey } = decryptPrivateKey(user.encryptedPrivateKey);
    const result: HlOrderResponse = await placeHlMarketOrder(privateKey as `0x${string}`, assetIndex, isBuy, size, markPrice);

    if (result.status === "ok") {
      const filled = result.response?.data.statuses[0]?.filled;
      return res.json({
        success: true,
        symbol,
        side: isBuy ? "long" : "short",
        size,
        avgFillPrice: filled?.avgPx ?? markPrice.toString(),
        orderId: filled?.oid,
        note: "Position opened on Hyperliquid. View at https://app.hyperliquid.xyz",
      });
    } else {
      return res.status(400).json({ error: result.error ?? "Order failed" });
    }
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Order failed" });
  }
});

/** POST /api/hl/close — close a perp position */
router.post("/close", async (req, res) => {
  const userId = extractUserId(req);
  if (!userId) return res.status(401).json({ error: "Not authenticated" });

  const { symbol } = req.body as { symbol?: string };
  if (!symbol) return res.status(400).json({ error: "symbol required" });

  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.encryptedPrivateKey || !user?.walletAddress) {
      return res.status(404).json({ error: "No wallet" });
    }

    const perpState = await getHlUserState(user.walletAddress);
    const pos = perpState.assetPositions.find(p => p.position.coin.toUpperCase() === symbol.toUpperCase());
    if (!pos || parseFloat(pos.position.szi) === 0) {
      return res.status(400).json({ error: `No open ${symbol} position` });
    }

    const szi = parseFloat(pos.position.szi);
    const isBuy = szi < 0; // close short = buy
    const size = Math.abs(szi);

    const [meta] = await getHlMetaAndCtxs();
    const assetIndex = findHlAssetIndex(meta.universe, symbol);
    const markPrice = perpCache?.markets.find(m => m.symbol.toUpperCase() === symbol.toUpperCase())?.markPrice ?? 0;
    const { privateKey } = decryptPrivateKey(user.encryptedPrivateKey);

    const result = await closeHlPosition(privateKey as `0x${string}`, assetIndex, isBuy, size, markPrice);
    return res.json({ success: result.status === "ok", symbol, closedSize: size, error: result.error });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Close failed" });
  }
});

export default router;
export { perpCache, refreshPerpCache };
