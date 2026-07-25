/**
 * /api/chain — lightweight Robinhood Chain stats proxied through Alchemy RPC.
 *
 * Routes:
 *   GET /api/chain/stats   — blockNumber + gasPrice (no auth, public)
 *   GET /api/chain/balance — ETH balance for the authenticated user's wallet
 */
import { Router } from "express";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import { getPublicClient } from "../../lib/chain.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { formatUnits } from "viem";

const router = Router();

// ── GET /api/chain/stats (public — no auth needed) ───────────────────────────

router.get("/stats", async (_req, res) => {
  try {
    const publicClient = getPublicClient();
    const [blockNumber, gasPrice] = await Promise.all([
      publicClient.getBlockNumber(),
      publicClient.getGasPrice(),
    ]);
    res.json({
      blockNumber: blockNumber.toString(),
      gasPrice: gasPrice.toString(),
      gasPriceGwei: (Number(gasPrice) / 1e9).toFixed(2),
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ── GET /api/chain/balance (auth required) ───────────────────────────────────

router.get("/balance", requireAuth, async (req, res) => {
  const userId = (req as { userId?: number }).userId!;
  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.walletAddress) { res.status(404).json({ error: "No wallet found" }); return; }

    const publicClient = getPublicClient();
    const raw = await publicClient.getBalance({ address: user.walletAddress as `0x${string}` });
    res.json({
      address: user.walletAddress,
      balanceWei: raw.toString(),
      balanceEth: formatUnits(raw, 18),
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
