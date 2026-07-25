/**
 * /api/tx — universal on-chain transaction execution for Robinhood Chain.
 *
 * Routes:
 *   GET  /api/tx/balances   — ETH + all token balances
 *   POST /api/tx/quote      — estimated swap output (any-to-any)
 *   POST /api/tx/swap       — execute swap on-chain (any-to-any)
 *
 * Routing logic (USDG is the internal accounting unit):
 *   ETH   → spot  : SpotRouter.mintWithEth()          (payable)
 *   WETH  → spot  : SpotRouter.mintWithCollateral()   (approve WETH)
 *   USDE  → spot  : SpotRouter.mintWithCollateral()   (approve USDE)
 *   USDG  → spot  : SpotRouter.mint()                 (approve USDG)
 *   spot  → ETH   : SpotRouter.burnToEth()            (approve token)
 *   spot  → WETH  : SpotRouter.burnToCollateral()     (approve token)
 *   spot  → USDE  : SpotRouter.burnToCollateral()     (approve token)
 *   spot  → USDG  : SpotRouter.burn()                 (approve token)
 *   spot  → spot  : SpotRouter.swap()                 (approve fromToken, atomic)
 *   ETH   → WETH  : WETH.deposit()
 *   WETH  → ETH   : WETH.withdraw()
 */
import { Router } from "express";
import { eq } from "drizzle-orm";
import { db, users } from "@workspace/db";
import {
  getPublicClient,
  getWalletClient,
  CONTRACTS,
  ERC20_ABI,
  WETH_ABI,
  SPOT_ROUTER_ABI,
  isSpotDeployed,
  resolveSpotTokenAddress,
} from "../../lib/chain.js";
import { decryptPrivateKey } from "../../lib/crypto.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { TOKENS, findToken, isSpotToken } from "../../lib/tokens.js";
import { parseUnits, formatUnits, maxUint256 } from "viem";
import { jitSetPrice } from "../../lib/jitPrice.js";

const router = Router();
router.use(requireAuth);

// ── Helpers ───────────────────────────────────────────────────────────────────

/** True for WETH and USDE — accepted as collateral by SpotRouter.mintWithCollateral */
function isCollateralERC20(symbol: string): boolean {
  return symbol === "WETH" || symbol === "USDE";
}

function collateralAddress(symbol: string): `0x${string}` {
  if (symbol === "WETH") return CONTRACTS.WETH;
  if (symbol === "USDE") return CONTRACTS.USDE;
  throw new Error(`Unknown collateral: ${symbol}`);
}

/** Approve an ERC-20 to SpotRouter if current allowance is insufficient. */
async function ensureApproval(
  tokenAddr: `0x${string}`,
  owner: `0x${string}`,
  amount: bigint,
  walletClient: ReturnType<typeof getWalletClient>["walletClient"],
  publicClient: ReturnType<typeof getPublicClient>,
  account: ReturnType<typeof getWalletClient>["account"],
): Promise<string | null> {
  const allowance = await publicClient.readContract({
    address: tokenAddr, abi: ERC20_ABI, functionName: "allowance",
    args: [owner, CONTRACTS.SPOT_ROUTER],
  });
  if ((allowance as bigint) >= amount) return null;
  const hash = await walletClient.writeContract({
    address: tokenAddr, abi: ERC20_ABI, functionName: "approve",
    args: [CONTRACTS.SPOT_ROUTER, maxUint256], account, chain: undefined,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

// ── GET /api/tx/balances ──────────────────────────────────────────────────────

router.get("/balances", async (req, res) => {
  const userId = (req as { userId?: number }).userId!;
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user?.walletAddress) { res.status(404).json({ error: "No wallet found" }); return; }

  const address = user.walletAddress as `0x${string}`;
  const publicClient = getPublicClient();
  const tokenList = Object.values(TOKENS).filter(
    (t) => t.address !== "native" && t.address !== null &&
           t.address !== "0x0000000000000000000000000000000000000000"
  );

  const [ethBalanceRaw, ...tokenBalances] = await Promise.all([
    publicClient.getBalance({ address }),
    ...tokenList.map((t) =>
      publicClient.readContract({ address: t.address as `0x${string}`, abi: ERC20_ABI, functionName: "balanceOf", args: [address] }).catch(() => 0n)
    ),
  ]);

  const balances = [
    { symbol: "ETH", name: "Ether", balance: formatUnits(ethBalanceRaw, 18), balanceRaw: ethBalanceRaw.toString(), decimals: 18 },
    ...tokenList.map((t, i) => ({
      symbol: t.symbol, name: t.name,
      balance: formatUnits(tokenBalances[i] as bigint, t.decimals),
      balanceRaw: (tokenBalances[i] as bigint).toString(), decimals: t.decimals,
    })),
  ].filter((b) => b.symbol === "ETH" || parseFloat(b.balance) > 0);

  res.json({ address, balances });
});

// ── GET /api/tx/history ───────────────────────────────────────────────────────
// Proxies Blockscout so browser isn't rate-limited (422) by direct calls.

router.get("/history", async (req, res) => {
  const userId = (req as { userId?: number }).userId!;
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user?.walletAddress) { res.status(404).json({ error: "No wallet found" }); return; }

  const limit = Math.min(Number(req.query.limit ?? 30), 50);
  const address = user.walletAddress;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);
  try {
    const r = await fetch(
      `https://robinhoodchain.blockscout.com/api/v2/addresses/${address}/transactions?limit=${limit}`,
      { headers: { Accept: "application/json" }, signal: controller.signal },
    );
    clearTimeout(timeoutId);
    if (!r.ok) { res.status(r.status).json({ error: `Blockscout ${r.status}` }); return; }
    const data = await r.json() as { items?: unknown[] };
    res.json({ address, items: data.items ?? [] });
  } catch (e) {
    clearTimeout(timeoutId);
    const err = e as Error;
    if (err.name === "AbortError") {
      res.status(504).json({ error: "Blockscout timed out after 10s — try again shortly" });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

// ── POST /api/tx/quote ────────────────────────────────────────────────────────

router.post("/quote", async (req, res) => {
  const { fromSymbol, toSymbol, amountIn } = req.body as {
    fromSymbol?: string; toSymbol?: string; amountIn?: string;
  };
  if (!fromSymbol || !toSymbol || !amountIn) {
    res.status(400).json({ error: "fromSymbol, toSymbol, amountIn required" }); return;
  }

  const fromToken = findToken(fromSymbol);
  const toToken   = findToken(toSymbol);
  if (!fromToken || !toToken) {
    res.status(400).json({ error: `Unknown token: ${!fromToken ? fromSymbol : toSymbol}` }); return;
  }

  const publicClient = getPublicClient();

  try {
    const slipFactor = 9950n; // 0.5% default slippage

    // ETH <-> WETH (1:1)
    if ((fromToken.type === "native" && toToken.type === "weth") ||
        (fromToken.type === "weth"   && toToken.type === "native")) {
      const wei = parseUnits(amountIn, 18);
      res.json({ fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, amountIn,
        estimatedOut: amountIn, route: "WETH wrap/unwrap (1:1)", priceImpact: "0%",
        minOut: (wei * slipFactor / 10000n).toString() });
      return;
    }

    if (!isSpotDeployed()) {
      res.status(503).json({ error: "SpotRouter not deployed yet." }); return;
    }

    // ETH → spot
    if (fromToken.type === "native" && isSpotToken(toToken)) {
      const ethWei = parseUnits(amountIn, 18);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMintWithEth", args: [toToken.symbol, ethWei] });
      res.json({ fromSymbol: "ETH", toSymbol: toToken.symbol, amountIn,
        estimatedOut: formatUnits(out as bigint, 18), estimatedOutRaw: (out as bigint).toString(),
        route: "SpotRouter.mintWithEth()", minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    // spot → ETH
    if (isSpotToken(fromToken) && toToken.type === "native") {
      const tokenWei = parseUnits(amountIn, 18);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurnToEth", args: [fromToken.symbol, tokenWei] });
      res.json({ fromSymbol: fromToken.symbol, toSymbol: "ETH", amountIn,
        estimatedOut: formatUnits(out as bigint, 18), estimatedOutRaw: (out as bigint).toString(),
        route: "SpotRouter.burnToEth()", minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    // collateral ERC-20 (WETH/USDE) → spot
    if (isCollateralERC20(fromToken.symbol) && isSpotToken(toToken)) {
      const colWei = parseUnits(amountIn, fromToken.decimals);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMintWithCollateral", args: [toToken.symbol, collateralAddress(fromToken.symbol), colWei] });
      res.json({ fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, amountIn,
        estimatedOut: formatUnits(out as bigint, 18), estimatedOutRaw: (out as bigint).toString(),
        route: `SpotRouter.mintWithCollateral(${fromToken.symbol})`, minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    // spot → collateral ERC-20 (WETH/USDE)
    if (isSpotToken(fromToken) && isCollateralERC20(toToken.symbol)) {
      const tokenWei = parseUnits(amountIn, 18);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurnToCollateral", args: [fromToken.symbol, tokenWei, collateralAddress(toToken.symbol)] });
      res.json({ fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, amountIn,
        estimatedOut: formatUnits(out as bigint, toToken.decimals), estimatedOutRaw: (out as bigint).toString(),
        route: `SpotRouter.burnToCollateral(${toToken.symbol})`, minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    // USDG → spot
    if (fromToken.symbol === "USDG" && isSpotToken(toToken)) {
      const usdgWei = parseUnits(amountIn, 6);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMint", args: [toToken.symbol, usdgWei] });
      res.json({ fromSymbol: "USDG", toSymbol: toToken.symbol, amountIn,
        estimatedOut: formatUnits(out as bigint, 18), estimatedOutRaw: (out as bigint).toString(),
        route: "SpotRouter.mint()", minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    // spot → USDG
    if (isSpotToken(fromToken) && toToken.symbol === "USDG") {
      const tokenWei = parseUnits(amountIn, 18);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurn", args: [fromToken.symbol, tokenWei] });
      res.json({ fromSymbol: fromToken.symbol, toSymbol: "USDG", amountIn,
        estimatedOut: formatUnits(out as bigint, 6), estimatedOutRaw: (out as bigint).toString(),
        route: "SpotRouter.burn()", minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    // spot A → spot B (atomic swap)
    if (isSpotToken(fromToken) && isSpotToken(toToken)) {
      const tokenWei = parseUnits(amountIn, 18);
      const out = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteSwap", args: [fromToken.symbol, toToken.symbol, tokenWei] });
      res.json({ fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, amountIn,
        estimatedOut: formatUnits(out as bigint, 18), estimatedOutRaw: (out as bigint).toString(),
        route: "SpotRouter.swap() — atomic, USDG as internal accounting",
        minOut: ((out as bigint) * slipFactor / 10000n).toString() });
      return;
    }

    res.status(400).json({ error: `No quote route for ${fromSymbol} -> ${toSymbol}` });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Quote failed" });
  }
});

// ── POST /api/tx/swap ─────────────────────────────────────────────────────────

router.post("/swap", async (req, res) => {
  const userId = (req as { userId?: number }).userId!;
  const { fromSymbol, toSymbol, amountIn, slippageBps = 50 } = req.body as {
    fromSymbol?: string; toSymbol?: string; amountIn?: string; slippageBps?: number;
  };

  if (!fromSymbol || !toSymbol || !amountIn) {
    res.status(400).json({ error: "fromSymbol, toSymbol, amountIn required" }); return;
  }

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user?.walletAddress || !user?.encryptedPrivateKey) {
    res.status(404).json({ error: "No wallet found" }); return;
  }

  const fromToken = findToken(fromSymbol);
  const toToken   = findToken(toSymbol);
  if (!fromToken || !toToken) {
    res.status(400).json({ error: `Unknown token: ${!fromToken ? fromSymbol : toSymbol}` }); return;
  }

  const { privateKey } = decryptPrivateKey(user.encryptedPrivateKey);
  const { account, walletClient } = getWalletClient(privateKey);
  const publicClient = getPublicClient();
  const txHashes: string[] = [];
  const slip = BigInt(10000 - slippageBps);

  try {
    // ── ETH → WETH ──────────────────────────────────────────────────────────
    if (fromToken.type === "native" && toToken.type === "weth") {
      const hash = await walletClient.writeContract({
        address: CONTRACTS.WETH, abi: WETH_ABI, functionName: "deposit",
        value: parseUnits(amountIn, 18), account, chain: undefined,
      });
      await publicClient.waitForTransactionReceipt({ hash });
      res.json({ success: true, txHashes: [hash], summary: `Wrapped ${amountIn} ETH → WETH`, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}` });
      return;
    }

    // ── WETH → ETH ──────────────────────────────────────────────────────────
    if (fromToken.type === "weth" && toToken.type === "native") {
      const hash = await walletClient.writeContract({
        address: CONTRACTS.WETH, abi: WETH_ABI, functionName: "withdraw",
        args: [parseUnits(amountIn, 18)], account, chain: undefined,
      });
      await publicClient.waitForTransactionReceipt({ hash });
      res.json({ success: true, txHashes: [hash], summary: `Unwrapped ${amountIn} WETH → ETH`, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}` });
      return;
    }

    if (!isSpotDeployed()) {
      res.status(503).json({ error: "SpotRouter not deployed yet. Run deploy.spot.mjs first." }); return;
    }

    // ── ETH → spot (mintWithEth) ────────────────────────────────────────────
    if (fromToken.type === "native" && isSpotToken(toToken)) {
      await jitSetPrice([toToken.symbol]);
      const ethWei = parseUnits(amountIn, 18);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMintWithEth", args: [toToken.symbol, ethWei] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "mintWithEth",
        args: [toToken.symbol, minOut], value: ethWei, account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Bought ${toToken.symbol} with ${amountIn} ETH`,
        tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol,
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    // ── spot → ETH (burnToEth) ───────────────────────────────────────────────
    if (isSpotToken(fromToken) && toToken.type === "native") {
      await jitSetPrice([fromToken.symbol]);
      const resolvedAddrE = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
      if (!resolvedAddrE) { res.status(400).json({ error: `${fromToken.symbol} not deployed yet (factory not set).` }); return; }
      const tokenWei = parseUnits(amountIn, 18);
      const approveHash = await ensureApproval(resolvedAddrE, account.address, tokenWei, walletClient, publicClient, account);
      if (approveHash) txHashes.push(approveHash);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurnToEth", args: [fromToken.symbol, tokenWei] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "burnToEth",
        args: [fromToken.symbol, tokenWei, minOut], account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Sold ${amountIn} ${fromToken.symbol} → ETH`,
        ethReceived: formatUnits(quoted as bigint, 18) + " ETH",
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    // ── collateral ERC-20 (WETH/USDE) → spot (mintWithCollateral) ───────────
    if (isCollateralERC20(fromToken.symbol) && isSpotToken(toToken)) {
      await jitSetPrice([toToken.symbol]);
      const colAddr = collateralAddress(fromToken.symbol);
      const colWei  = parseUnits(amountIn, fromToken.decimals);
      const approveHash = await ensureApproval(colAddr, account.address, colWei, walletClient, publicClient, account);
      if (approveHash) txHashes.push(approveHash);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMintWithCollateral", args: [toToken.symbol, colAddr, colWei] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "mintWithCollateral",
        args: [toToken.symbol, colAddr, colWei, minOut], account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Bought ${toToken.symbol} with ${amountIn} ${fromToken.symbol}`,
        tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol,
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    // ── spot → collateral ERC-20 (WETH/USDE) (burnToCollateral) ────────────
    if (isSpotToken(fromToken) && isCollateralERC20(toToken.symbol)) {
      await jitSetPrice([fromToken.symbol]);
      const resolvedAddrC = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
      if (!resolvedAddrC) { res.status(400).json({ error: `${fromToken.symbol} not deployed yet (factory not set).` }); return; }
      const colAddr   = collateralAddress(toToken.symbol);
      const tokenWei  = parseUnits(amountIn, 18);
      const approveHash = await ensureApproval(resolvedAddrC, account.address, tokenWei, walletClient, publicClient, account);
      if (approveHash) txHashes.push(approveHash);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurnToCollateral", args: [fromToken.symbol, tokenWei, colAddr] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "burnToCollateral",
        args: [fromToken.symbol, tokenWei, colAddr, minOut], account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Sold ${amountIn} ${fromToken.symbol} → ${toToken.symbol}`,
        collateralReceived: formatUnits(quoted as bigint, toToken.decimals) + " " + toToken.symbol,
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    // ── USDG → spot (mint) ───────────────────────────────────────────────────
    if (fromToken.symbol === "USDG" && isSpotToken(toToken)) {
      await jitSetPrice([toToken.symbol]);
      const usdgWei = parseUnits(amountIn, 6);
      const approveHash = await ensureApproval(CONTRACTS.USDG, account.address, usdgWei, walletClient, publicClient, account);
      if (approveHash) txHashes.push(approveHash);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMint", args: [toToken.symbol, usdgWei] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "mint",
        args: [toToken.symbol, usdgWei, minOut], account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Bought ${toToken.symbol} with ${amountIn} USDG`,
        tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol,
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    // ── spot → USDG (burn) ───────────────────────────────────────────────────
    if (isSpotToken(fromToken) && toToken.symbol === "USDG") {
      await jitSetPrice([fromToken.symbol]);
      const resolvedAddrU = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
      if (!resolvedAddrU) { res.status(400).json({ error: `${fromToken.symbol} not deployed yet (factory not set).` }); return; }
      const tokenWei = parseUnits(amountIn, 18);
      const approveHash = await ensureApproval(resolvedAddrU, account.address, tokenWei, walletClient, publicClient, account);
      if (approveHash) txHashes.push(approveHash);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurn", args: [fromToken.symbol, tokenWei] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "burn",
        args: [fromToken.symbol, tokenWei, minOut], account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Sold ${amountIn} ${fromToken.symbol} → USDG`,
        usdgReceived: formatUnits(quoted as bigint, 6) + " USDG",
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    // ── spot A → spot B (atomic swap) ────────────────────────────────────────
    if (isSpotToken(fromToken) && isSpotToken(toToken)) {
      await jitSetPrice([fromToken.symbol, toToken.symbol]);
      const resolvedAddrS = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
      if (!resolvedAddrS) { res.status(400).json({ error: `${fromToken.symbol} not deployed yet (factory not set).` }); return; }
      const tokenWei = parseUnits(amountIn, 18);
      const approveHash = await ensureApproval(resolvedAddrS, account.address, tokenWei, walletClient, publicClient, account);
      if (approveHash) txHashes.push(approveHash);
      const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteSwap", args: [fromToken.symbol, toToken.symbol, tokenWei] });
      const minOut = (quoted as bigint) * slip / 10000n;
      const hash = await walletClient.writeContract({
        address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "swap",
        args: [fromToken.symbol, toToken.symbol, tokenWei, minOut], account, chain: undefined,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      txHashes.push(hash);
      res.json({ success: true, txHashes, summary: `Swapped ${amountIn} ${fromToken.symbol} → ${toToken.symbol} (atomic)`,
        tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol,
        explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      return;
    }

    res.status(400).json({ error: `No swap route for ${fromSymbol} → ${toSymbol}` });
  } catch (err) {
    console.error("[tx/swap] error:", err);
    res.status(500).json({ error: err instanceof Error ? err.message : "Transaction failed" });
  }
});

export default router;
