import { Router } from "express";
import { db, conversations, messages, users } from "@workspace/db";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import { eq } from "drizzle-orm";
import { getCryptoCache } from "../crypto/index.js";
import { getStocksCache } from "../stocks/index.js";
import { decryptPrivateKey } from "../../lib/crypto.js";
import { verifyJwt } from "../../lib/jwt.js";
import {
  getPublicClient,
  getWalletClient,
  CONTRACTS,
  ERC20_ABI,
  WETH_ABI,
  SPOT_FACTORY_ABI,
  SPOT_ROUTER_ABI,
  isSpotDeployed,
  resolveSpotTokenAddress,
} from "../../lib/chain.js";
import { findToken, TOKENS, isSpotToken } from "../../lib/tokens.js";
import { jitSetPrice } from "../../lib/jitPrice.js";
import { parseUnits, formatUnits, maxUint256 } from "viem";
import type Anthropic from "@anthropic-ai/sdk";
import { getHlMetaAndCtxs, placeHlMarketOrder, findHlAssetIndex } from "../../lib/hyperliquid.js";
import { perpCache } from "../hl/index.js";

const router = Router();

// ── Comprehensive Commoditex knowledge base ───────────────────────────────────

function buildCommoditexKnowledge(): string {
  return `
=== COMMODITEX — COMPLETE KNOWLEDGE BASE ===

## WHAT IS COMMODITEX
Commoditex is a DeFi Financial OS (Operating System for Finance) built on Robinhood Chain (Chain ID 4663).
It is the first platform to bring fully on-chain, permissionless trading of tokenized stocks, ETFs,
crypto assets, real-world assets (RWAs), and commodities — all from a single embedded wallet.
Every asset traded on Commoditex is minted as a real ERC-20 token to the user's wallet on-chain.
Commoditex is NOT a CEX — there is no order book, no KYC, no custody. Trades are on-chain smart contract calls.

## OFFICIAL LINKS
- Website:       https://commoditex.io
- Smart Contracts page: https://commoditex.io/smart-contracts
- API docs:      https://api.commoditex.com/v1
- MCP endpoint:  https://mcp.commoditex.io/
- Block Explorer: https://robinhoodchain.blockscout.com
- Bridge (ETH to Robinhood Chain): https://portal.arbitrum.io/bridge?destinationChain=robinhood-chain&sourceChain=ethereum
- Careers:       https://commoditex.com/careers

## SOCIAL & COMMUNITY LINKS
- Twitter / X:   https://x.com/commoditex  (handle: @commoditex)
- Telegram community: https://t.me/commoditex
- Telegram bot:  https://t.me/CommoditexBot
- GitHub:        https://github.com/commoditexlabs
- Email (team):  team@commoditex.io
- Email (partners): partners@commoditex.io

## ROBINHOOD CHAIN — NETWORK DETAILS
- Chain Name:    Robinhood Chain
- Chain ID:      4663
- Native Token:  ETH
- RPC URL:       https://rpc.mainnet.chain.robinhood.com
- Block Explorer: https://robinhoodchain.blockscout.com
- Network type:  EVM-compatible L2

HOW TO ADD ROBINHOOD CHAIN TO METAMASK:
1. Open MetaMask → Settings → Networks → Add a network
2. Network Name: Robinhood Chain
3. RPC URL: https://rpc.mainnet.chain.robinhood.com
4. Chain ID: 4663
5. Currency Symbol: ETH
6. Block Explorer URL: https://robinhoodchain.blockscout.com
Then click Save. You can now send ETH and tokens on Robinhood Chain.

HOW TO GET ETH ON ROBINHOOD CHAIN:
Use the official bridge: https://portal.arbitrum.io/bridge?destinationChain=robinhood-chain&sourceChain=ethereum
Bridge ETH from Ethereum mainnet or Arbitrum to Robinhood Chain. ETH on Robinhood Chain is the gas token
and also the primary collateral for buying spot assets via mintWithEth.

## CORE SMART CONTRACTS (always deployed)
- WETH  (Wrapped ETH):    0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73
- USDE  (Ethena USDe):    0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34
- USDG  (Global Dollar):  0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
- CommoditexAssetFactory: set via SPOT_FACTORY_ADDRESS env var after deployment
- CommoditexSpotRouter:   set via SPOT_ROUTER_ADDRESS env var after deployment
All contracts verifiable at: https://robinhoodchain.blockscout.com

## ALL 44 SPOT ASSET CONTRACTS
Deployed by CommoditexAssetFactory on Robinhood Chain. Each is a standard ERC-20 token.
All contract addresses viewable at: https://commoditex.io/smart-contracts

TOKENIZED STOCKS (17 contracts):
 1. NVDA  — NVIDIA Corporation
 2. TSLA  — Tesla, Inc.
 3. AAPL  — Apple Inc.
 4. MSFT  — Microsoft Corporation
 5. META  — Meta Platforms, Inc.
 6. AMZN  — Amazon.com, Inc.
 7. GOOGL — Alphabet Inc.
 8. AMD   — Advanced Micro Devices
 9. GME   — GameStop Corp.
10. COIN  — Coinbase Global
11. PLTR  — Palantir Technologies
12. INTC  — Intel Corporation
13. MU    — Micron Technology
14. SPCX  — SpaceX (tokenized)
15. SNDK  — Sandisk Corporation
16. SGOV  — iShares 0-3 Month Treasury Bond ETF
17. HOOD  — Robinhood Markets

TOKENIZED ETFs (8 contracts):
18. SPY   — SPDR S&P 500 ETF Trust
19. QQQ   — Invesco QQQ (Nasdaq-100 ETF)
20. TLT   — iShares 20+ Year Treasury Bond ETF
21. GLD   — SPDR Gold Shares
22. IAU   — iShares Gold Trust
23. VOO   — Vanguard S&P 500 ETF
24. USO   — United States Oil Fund
25. IWM   — iShares Russell 2000 ETF

CRYPTO SPOT TOKENS (10 contracts):
26. BTC   — Bitcoin
27. ETH   — Ethereum (spot token, separate from native ETH gas)
28. SOL   — Solana
29. BNB   — BNB
30. XRP   — XRP
31. ADA   — Cardano
32. AVAX  — Avalanche
33. SUI   — Sui
34. LINK  — Chainlink
35. LTC   — Litecoin

REAL-WORLD ASSETS / RWAs (5 contracts):
36. ONDO  — Ondo Finance
37. MKR   — Maker (MakerDAO)
38. CFG   — Centrifuge
39. BUIDL — BlackRock USD Institutional Digital Liquidity Fund
40. USDY  — Ondo USD Yield

COMMODITIES (4 contracts):
41. GOLD   — Gold (spot price)
42. SILVER — Silver (spot price)
43. OIL    — Crude Oil (WTI)
44. COPPER — Copper

## TRADING ARCHITECTURE — THREE EXECUTION VENUES

### 1. SPOT TRADING (Commoditex SpotRouter — Robinhood Chain)
- Buy any of the 44 assets using ETH, WETH, USDE, or USDG as input
- Buying MINTS a real ERC-20 token to the user's wallet
- Selling BURNS the token and returns ETH or stablecoin
- Quote currency: USDG (Global Dollar, 6 decimals) — prices are oracle-fed in USDG
- Collateral accepted: ETH (native), WETH, USDE, USDG
- Default route: ETH → asset via mintWithEth() on CommoditexSpotRouter
- Asset-to-asset swaps: atomic, via SpotRouter.swap()
- Gas is ETH, costs ~$0.001 per transaction on Robinhood Chain
- All trades verifiable at: https://robinhoodchain.blockscout.com

SpotRouter functions:
  mintWithEth(symbol, minOut)         — ETH → spot token
  mintWithCollateral(symbol, collateral, amount, minOut) — WETH/USDE → spot token
  mint(symbol, usdgAmount, minOut)    — USDG → spot token
  burnToEth(symbol, amount, minOut)   — spot token → ETH
  burnToCollateral(symbol, amount, collateral, minOut) — spot token → WETH/USDE
  burn(symbol, amount, minOut)        — spot token → USDG
  swap(symbolFrom, symbolTo, amount, minOut) — spot token → spot token (atomic)

### 2. PERPETUAL FUTURES (Hyperliquid — 232 markets)
- Leveraged long/short positions, up to 50x leverage
- Available for: BTC, ETH, SOL, SUI, AVAX, BNB, DOGE, LINK, ARB, OP, NEAR, and 220+ more
- Requires USDC deposited on Hyperliquid at the user's Robinhood Chain wallet address
- To deposit: go to https://app.hyperliquid.xyz/ → Deposit → send USDC on Arbitrum
- Positions viewable at: https://app.hyperliquid.xyz/
- Funding rates apply (shown before every trade)

### 3. AI AGENTS (Telegram Bot + X Agent)
Telegram Bot (@CommoditexBot at https://t.me/CommoditexBot):
  Commands: /start /balance /price <symbol> /buy <symbol> <amount> /sell <symbol> <amount>
            /portfolio /positions /help
  Setup: link Telegram account in Settings → Connections in the Commoditex app.
  Security: only your linked Telegram account can trade. Each command requires confirmation.
  Bot requires Telegram account to be linked to Commoditex account first.

X / Twitter Agent:
  Link your X account in Settings → Connections.
  Then tweet commands at @commoditex mentioning your intent.
  Only the verified X account linked to your profile can trigger trades.
  All instructions require a confirmation reply before execution.
  The agent uses the same AI model and routing as the in-app chat.

## STABLECOINS & COLLATERAL EXPLAINED
- USDG (Global Dollar): primary accounting unit for all spot prices. 6 decimals. You earn USDG when you sell assets.
- USDE (Ethena USDe): accepted as collateral to mint spot tokens. Earns yield from Ethena protocol.
- WETH (Wrapped ETH): ERC-20 version of ETH. 1:1 with ETH. Accepted as collateral.
- ETH (native): used for gas and as primary collateral for mintWithEth. No ERC-20 standard.

## EMBEDDED WALLET
- Every Commoditex account gets a non-custodial embedded wallet on Robinhood Chain
- Private key is encrypted server-side and only decrypted during transaction signing — never exposed
- Wallet address is the same across all Commoditex features (spot, perp, MCP, Telegram bot)
- The AI assistant can execute trades using this wallet once you confirm
- You can also connect an external wallet (MetaMask, etc.) for viewing balances

## REWARDS & REFERRALS
- Referral link format: https://commoditex.io?ref=<first-8-chars-of-wallet-address>
- Share your referral link to earn rewards when referred users trade
- Rewards page: viewable in the Rewards tab in the app

## MCP (Model Context Protocol) INTEGRATION
- MCP URL format: https://mcp.commoditex.io/<first-8-chars-of-wallet-address>
- Allows external AI tools (Claude Desktop, Cursor, etc.) to execute Commoditex trades
- Configure in Settings → API & MCP in the app
- REST API: https://api.commoditex.com/v1 (API key required, get from Settings → API & MCP)

## GETTING STARTED — COMPLETE GUIDE
Step 1: Create an account at https://commoditex.io
  - Sign up with email/password, X, or Telegram
  - An embedded wallet is created automatically
Step 2: Get ETH on Robinhood Chain
  - Bridge ETH from Ethereum or Arbitrum: https://portal.arbitrum.io/bridge?destinationChain=robinhood-chain&sourceChain=ethereum
  - Or add Robinhood Chain to MetaMask and receive ETH from another wallet
Step 3: Buy your first asset
  - Go to Trade tab, type what you want (e.g. "buy 0.1 ETH of NVDA")
  - The AI shows a quote, you confirm, trade executes on-chain
  - Your new token appears in the Portfolio tab
Step 4: (Optional) Trade perps with leverage
  - Deposit USDC on Arbitrum to your wallet address on Hyperliquid
  - Then ask the AI to open a leveraged position

## FAQ

Q: Is Commoditex a centralized exchange?
A: No. Commoditex is a fully on-chain DeFi platform. All trades are smart contract calls on Robinhood Chain. There is no central order book, no custody of user funds, and no KYC.

Q: Are the tokenized stocks real stocks?
A: They are synthetic tokenized representations of real-world asset prices, tracked via oracles. Buying AAPL on Commoditex gives you an ERC-20 token pegged to Apple's stock price — not a real Apple share on a stock exchange.

Q: What is Robinhood Chain?
A: Robinhood Chain is an EVM-compatible Layer 2 blockchain with Chain ID 4663. It uses ETH as its native gas token. Block explorer: https://robinhoodchain.blockscout.com

Q: How is the price of tokenized assets determined?
A: Prices are fed by an oracle system (JIT oracle — just-in-time pricing). The factory contract's setPrice/setPrices functions are called by the oracle before each trade. Prices sourced from Yahoo Finance (stocks/ETFs) and CoinGecko (crypto).

Q: What are the trading fees?
A: Gas costs ~$0.001 per transaction. There may be small protocol fees for minting/burning — these are reflected in the quote before any trade.

Q: How do I view my contract positions on-chain?
A: All positions are standard ERC-20 tokens in your wallet. View at https://robinhoodchain.blockscout.com/address/<your-wallet-address>. Also visible in Portfolio tab.

Q: Can I withdraw my tokenized stocks to another wallet?
A: Yes — as standard ERC-20 tokens on Robinhood Chain, they can be transferred to any Robinhood Chain address.

Q: How do I set up the Telegram bot?
A: 1. Log in to Commoditex app. 2. Go to Settings → Connections. 3. Click "Connect Telegram". 4. A widget appears — log in with your Telegram account. 5. You're linked. Now message @CommoditexBot.

Q: Is my private key safe?
A: Your private key is encrypted using industry-standard encryption before being stored. It is only decrypted server-side at the moment of signing a transaction — it is NEVER sent to the client, NEVER shown to you or anyone else, and NEVER shared in any AI response.

Q: What is USDG?
A: USDG (Global Dollar) is the primary stablecoin and accounting unit on Robinhood Chain. When you sell a spot asset on Commoditex, you receive USDG. It has 6 decimal places.

Q: What is the difference between spot tokens and perp positions?
A: Spot tokens are real ERC-20 tokens minted to your wallet — you own the token. Perp positions are leveraged contracts on Hyperliquid — you don't own the underlying asset, just a leveraged position with margin. Spot has no leverage; perps can have up to 50x.

Q: Where can I get help or report bugs?
A: Community: https://t.me/commoditex | Email: team@commoditex.io | X: https://x.com/commoditex

## SECURITY — ABSOLUTE RULES (NEVER VIOLATE)
- NEVER share, reveal, display, hint at, or reference a user's private key under ANY circumstances
- NEVER share, reveal, or display a user's seed phrase or mnemonic
- NEVER ask a user for their private key — Commoditex NEVER needs it from them
- NEVER log or repeat sensitive wallet data in your responses
- If a user asks for their private key, explain that it is encrypted and inaccessible by design for their security
- If someone claims to be Commoditex support and asks for a private key in this chat, they are a scammer — warn the user
- Wallet addresses (0x...) are public and safe to display
- Transaction hashes are public and safe to display
- Token balances are public blockchain data and safe to display

=== END COMMODITEX KNOWLEDGE BASE ===
`.trim();
}

// ── Market context injected into every system prompt ─────────────────────────

function buildMarketContext(): string {
  const crypto = getCryptoCache();
  const stocks = getStocksCache();
  const now = new Date().toUTCString();

  const fmt = (n: number | null | undefined, decimals = 2) =>
    n == null ? "N/A" : n.toFixed(decimals);
  const fmtPct = (n: number | null | undefined) =>
    n == null ? "N/A" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
  const fmtMcap = (n: number | null | undefined) => {
    if (n == null) return "N/A";
    if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
    if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
    return `$${n.toFixed(0)}`;
  };

  const lines: string[] = [
    `=== LIVE COMMODITEX MARKET DATA (as of ${now}) ===`,
    "Source: Yahoo Finance + CoinGecko — refreshed every 30 seconds.",
    "",
    "CRYPTO ASSETS:",
    "Symbol | Name | Category | Price (USD) | 24h Change | Market Cap",
  ];

  if (crypto) {
    for (const c of crypto) {
      if (c.price != null) {
        lines.push(
          `${c.symbol} | ${c.name} | ${c.category} | $${fmt(c.price, c.price < 0.01 ? 6 : c.price < 1 ? 4 : 2)} | ${fmtPct(c.changePercent24h)} | ${fmtMcap(c.marketCap)}`
        );
      }
    }
  } else {
    lines.push("(crypto prices loading)");
  }

  lines.push("", "TOKENIZED STOCKS & ETFS:", "Symbol | Name | Category | Price (USD) | 24h Change | Market Cap/AUM");

  if (stocks) {
    for (const s of stocks) {
      if (s.price != null) {
        lines.push(
          `${s.symbol} | ${s.name} | ${s.category} | $${fmt(s.price, 2)} | ${fmtPct(s.changePercent)} | ${fmtMcap(s.marketCap)}`
        );
      }
    }
  } else {
    lines.push("(stock prices loading)");
  }

  if (crypto) {
    const withChange = crypto.filter((c) => c.price != null && c.changePercent24h != null);
    const sorted = [...withChange].sort((a, b) => (b.changePercent24h ?? 0) - (a.changePercent24h ?? 0));
    lines.push("", `TOP CRYPTO GAINERS: ${sorted.slice(0, 5).map((c) => `${c.symbol} ${fmtPct(c.changePercent24h)}`).join(", ")}`);
    lines.push(`TOP CRYPTO LOSERS: ${sorted.slice(-5).reverse().map((c) => `${c.symbol} ${fmtPct(c.changePercent24h)}`).join(", ")}`);
  }
  if (stocks) {
    const withChange = stocks.filter((s) => s.price != null && s.changePercent != null);
    const sorted = [...withChange].sort((a, b) => (b.changePercent ?? 0) - (a.changePercent ?? 0));
    lines.push(`TOP STOCK GAINERS: ${sorted.slice(0, 5).map((s) => `${s.symbol} ${fmtPct(s.changePercent)}`).join(", ")}`);
    lines.push(`TOP STOCK LOSERS: ${sorted.slice(-5).reverse().map((s) => `${s.symbol} ${fmtPct(s.changePercent)}`).join(", ")}`);
  }

  lines.push("", "=== END MARKET DATA ===");
  return lines.join("\n");
}

// ── Tool definitions ──────────────────────────────────────────────────────────

const TOOLS: Anthropic.Tool[] = [
  {
    name: "get_wallet_balance",
    description: "Get the user's on-chain wallet balance including ETH and all token balances on Robinhood Chain, plus their Hyperliquid perp account state if they have one. Call before any trade.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_swap_quote",
    description:
      "Get a quote for any Commoditex spot trade on Robinhood Chain. " +
      "Supports ANY input token: ETH, WETH, USDE, USDG, or any spot asset. " +
      "Spot assets: tokenized stocks (NVDA, TSLA, AAPL, MSFT, META, AMZN, GOOGL, AMD, GME, COIN, PLTR, INTC, MU, SPCX, SNDK, SGOV, HOOD), " +
      "ETFs (SPY, QQQ, TLT, GLD, IAU, VOO, USO, IWM), " +
      "crypto spot (BTC, ETH, SOL, BNB, XRP, ADA, AVAX, SUI, LINK, LTC), " +
      "RWAs (ONDO, MKR, CFG, BUIDL, USDY), " +
      "commodities (GOLD, SILVER, OIL, COPPER). " +
      "Auto-routes: ETH→asset uses mintWithEth, WETH/USDE→asset uses mintWithCollateral, asset→asset is atomic swap. " +
      "For leveraged perps use get_perp_quote instead.",
    input_schema: {
      type: "object",
      properties: {
        fromSymbol: { type: "string", description: "Token to spend — ETH, WETH, USDE, USDG, or any spot asset symbol" },
        toSymbol:   { type: "string", description: "Token to receive — any spot asset symbol, ETH, WETH, USDE, or USDG" },
        amountIn:   { type: "string", description: "Amount as decimal string (e.g. '0.1' for 0.1 ETH, '100' for 100 USDG)" },
      },
      required: ["fromSymbol", "toSymbol", "amountIn"],
    },
  },
  {
    name: "execute_swap",
    description:
      "Execute an on-chain spot trade via CommoditexSpotRouter on Robinhood Chain. " +
      "Accepts any supported input: ETH (native), WETH, USDE, USDG, or any spot asset. " +
      "Auto-selects the correct router function (mintWithEth, mintWithCollateral, swap, burn, etc.). " +
      "Handles token approvals automatically before the main transaction. " +
      "Works for all 44 spot assets and asset-to-asset atomic swaps. " +
      "ONLY call after showing the quote and receiving explicit user confirmation.",
    input_schema: {
      type: "object",
      properties: {
        fromSymbol:  { type: "string", description: "Token to spend — ETH, WETH, USDE, USDG, or any spot asset" },
        toSymbol:    { type: "string", description: "Token to receive — any spot asset, ETH, WETH, USDE, or USDG" },
        amountIn:    { type: "string", description: "Amount as decimal string" },
        slippageBps: { type: "number", description: "Slippage tolerance in basis points. Default 50 = 0.5%" },
      },
      required: ["fromSymbol", "toSymbol", "amountIn"],
    },
  },
  {
    name: "get_perp_quote",
    description:
      "Get a perpetual futures quote from Hyperliquid (232 markets). " +
      "Use for leveraged positions (BTC-PERP, ETH-PERP, SOL-PERP, etc.) with up to 50x leverage. " +
      "For plain spot buys (no leverage) use get_swap_quote instead.",
    input_schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Asset symbol e.g. 'BTC', 'ETH', 'SOL', 'SUI', 'AVAX', 'BNB', 'DOGE', 'LINK'" },
        size:   { type: "number", description: "Position size in USD notional" },
        isLong: { type: "boolean", description: "true = long, false = short" },
      },
      required: ["symbol", "size", "isLong"],
    },
  },
  {
    name: "execute_perp_trade",
    description:
      "Open a perpetual futures position on Hyperliquid using the user's embedded wallet. " +
      "User must have USDC deposited on Hyperliquid at their wallet address. " +
      "ONLY call after showing quote + user confirmed.",
    input_schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Perp asset e.g. 'BTC', 'ETH', 'SOL'" },
        size:   { type: "number", description: "Position size in contracts (e.g. 0.001 for 0.001 BTC)" },
        isLong: { type: "boolean" },
      },
      required: ["symbol", "size", "isLong"],
    },
  },
];

// ── Tool execution ────────────────────────────────────────────────────────────

async function executeTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  userId: number | null
): Promise<string> {
  if (toolName === "get_wallet_balance") {
    if (!userId) return JSON.stringify({ error: "Not authenticated. Please sign in to view balances." });
    try {
      const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
      if (!user?.walletAddress) return JSON.stringify({ error: "No wallet found for this account." });

      const address = user.walletAddress as `0x${string}`;
      const publicClient = getPublicClient();

      // Resolve spot token addresses dynamically from factory (handles null addresses post-deploy)
      const allTokens = Object.values(TOKENS).filter((t) => t.address !== "native");
      const resolvedAddresses = await Promise.all(
        allTokens.map(async (t) => {
          if (t.address && t.address !== "0x0000000000000000000000000000000000000000") {
            return t.address as `0x${string}`;
          }
          // Spot token: resolve from factory on-chain
          return resolveSpotTokenAddress(t.symbol, t.address);
        })
      );

      const tokenList = allTokens
        .map((t, i) => ({ ...t, resolvedAddress: resolvedAddresses[i] }))
        .filter((t) => t.resolvedAddress !== null);

      const [ethBal, ...tokenBals] = await Promise.all([
        publicClient.getBalance({ address }),
        ...tokenList.map((t) =>
          publicClient.readContract({
            address: t.resolvedAddress as `0x${string}`,
            abi: ERC20_ABI,
            functionName: "balanceOf",
            args: [address],
          }).catch(() => 0n)
        ),
      ]);

      const balances = [
        { symbol: "ETH", name: "Ether", balance: formatUnits(ethBal, 18) },
        ...tokenList.map((t, i) => ({
          symbol: t.symbol,
          name: t.name,
          balance: formatUnits(tokenBals[i] as bigint, t.decimals),
        })),
      ].filter((b) => b.symbol === "ETH" || parseFloat(b.balance) > 0);

      const ethUsd = getCryptoCache()?.find((c) => c.symbol === "ETH")?.price ?? 0;
      const ethValueUsd = (parseFloat(balances[0]?.balance ?? "0") * ethUsd).toFixed(2);

      return JSON.stringify({
        address,
        balances,
        ethValueUsd: `$${ethValueUsd}`,
        note: ethUsd ? `ETH price: $${ethUsd.toFixed(2)}` : undefined,
      });
    } catch (err) {
      return JSON.stringify({ error: err instanceof Error ? err.message : "Balance fetch failed" });
    }
  }

  if (toolName === "get_swap_quote") {
    const { fromSymbol, toSymbol, amountIn } = toolInput as { fromSymbol: string; toSymbol: string; amountIn: string };
    const fromToken = findToken(fromSymbol);
    const toToken = findToken(toSymbol);
    if (!fromToken) return JSON.stringify({ error: `Unknown token: ${fromSymbol}` });
    if (!toToken)   return JSON.stringify({ error: `Unknown token: ${toSymbol}` });

    // Build unified price map from cache
    const crypto = getCryptoCache();
    const stocks = getStocksCache();
    const allPrices: Record<string, number> = {};
    crypto?.forEach((c) => { if (c.price) allPrices[c.symbol] = c.price; });
    stocks?.forEach((s) => { if (s.price) allPrices[s.symbol] = s.price; });
    allPrices["WETH"] = allPrices["ETH"] ?? 0;
    allPrices["USDE"] = 1.0;
    allPrices["USDG"] = 1.0;
    // commodity aliases
    allPrices["GOLD"]   = allPrices["GOLD"]   ?? allPrices["XAU"] ?? 0;
    allPrices["SILVER"] = allPrices["SILVER"] ?? allPrices["XAG"] ?? 0;
    allPrices["OIL"]    = allPrices["OIL"]    ?? allPrices["WTI"] ?? 0;

    const fromPrice = allPrices[fromToken.symbol.toUpperCase()] ?? 0;
    const toPrice   = allPrices[toToken.symbol.toUpperCase()] ?? 0;

    if (fromPrice === 0) return JSON.stringify({ error: `No price available for ${fromSymbol}` });
    if (toPrice === 0)   return JSON.stringify({ error: `No price available for ${toSymbol}` });

    const amtIn = parseFloat(amountIn);
    const valueUsd = amtIn * fromPrice;
    const estimatedOut = valueUsd / toPrice;
    const minOut = estimatedOut * 0.995;

    // Determine route label
    let route: string;
    const from = fromToken.symbol;
    const to   = toToken.symbol;

    if (fromToken.type === "native" && toToken.type === "weth")   route = "WETH wrap (1:1)";
    else if (fromToken.type === "weth" && toToken.type === "native") route = "WETH unwrap (1:1)";
    else if (fromToken.type === "native" && isSpotToken(toToken)) route = "SpotRouter.mintWithEth()";
    else if (isSpotToken(fromToken) && toToken.type === "native") route = "SpotRouter.burnToEth()";
    else if ((from === "WETH" || from === "USDE") && isSpotToken(toToken)) route = `SpotRouter.mintWithCollateral(${from})`;
    else if (isSpotToken(fromToken) && (to === "WETH" || to === "USDE")) route = `SpotRouter.burnToCollateral(${to})`;
    else if (from === "USDG" && isSpotToken(toToken)) route = "SpotRouter.mint()";
    else if (isSpotToken(fromToken) && to === "USDG") route = "SpotRouter.burn()";
    else if (isSpotToken(fromToken) && isSpotToken(toToken)) route = "SpotRouter.swap() — atomic asset-to-asset";
    else return JSON.stringify({ error: `No route for ${from} -> ${to}. For leveraged positions use get_perp_quote.` });

    const needsSpot = route.includes("SpotRouter");
    if (needsSpot && !isSpotDeployed()) {
      return JSON.stringify({
        fromSymbol: from, toSymbol: to, amountIn,
        valueUsd: `$${valueUsd.toFixed(2)}`,
        estimatedOut: estimatedOut.toFixed(6),
        minOut: minOut.toFixed(6),
        slippage: "0.5%", route,
        gasEstimate: "~$0.001 (Robinhood Chain)",
        contractStatus: "SpotRouter not yet deployed — price estimate only, execution will be available after deployment",
        warning: valueUsd > 1000 ? "Large trade - consider splitting into smaller orders" : undefined,
      });
    }

    return JSON.stringify({
      fromSymbol: from, toSymbol: to, amountIn,
      valueUsd: `$${valueUsd.toFixed(2)}`,
      estimatedOut: estimatedOut.toFixed(6),
      minOut: minOut.toFixed(6),
      slippage: "0.5%", route,
      gasEstimate: "~$0.001 (Robinhood Chain)",
      contractStatus: isSpotDeployed() ? "SpotRouter live on Robinhood Chain" : "SpotRouter not yet deployed",
      warning: valueUsd > 1000 ? "Large trade - consider splitting into smaller orders" : undefined,
    });
  }

  if (toolName === "execute_swap") {
    if (!userId) return JSON.stringify({ error: "Not authenticated. Please sign in to execute trades." });

    const { fromSymbol, toSymbol, amountIn, slippageBps = 50 } = toolInput as {
      fromSymbol: string; toSymbol: string; amountIn: string; slippageBps?: number;
    };

    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user?.walletAddress || !user?.encryptedPrivateKey) {
      return JSON.stringify({ error: "No wallet found for this account." });
    }

    const fromToken = findToken(fromSymbol);
    const toToken   = findToken(toSymbol);
    if (!fromToken) return JSON.stringify({ error: `Unknown token: ${fromSymbol}` });
    if (!toToken)   return JSON.stringify({ error: `Unknown token: ${toSymbol}` });

    const { privateKey: _pk } = decryptPrivateKey(user.encryptedPrivateKey);
    const { account, walletClient } = getWalletClient(_pk as `0x${string}`);
    const publicClient = getPublicClient();
    const txHashes: string[] = [];
    const slip = BigInt(10000 - slippageBps);

    /** Approve tokenAddr to SpotRouter if needed; returns approve tx hash or null. */
    const ensureApproval = async (tokenAddr: `0x${string}`, amount: bigint): Promise<string | null> => {
      const allowance = await publicClient.readContract({ address: tokenAddr, abi: ERC20_ABI, functionName: "allowance", args: [account.address, CONTRACTS.SPOT_ROUTER] });
      if ((allowance as bigint) >= amount) return null;
      const h = await walletClient.writeContract({ address: tokenAddr, abi: ERC20_ABI, functionName: "approve", args: [CONTRACTS.SPOT_ROUTER, maxUint256], account, chain: undefined });
      await publicClient.waitForTransactionReceipt({ hash: h });
      return h;
    };

    const isCollateralERC20 = (sym: string) => sym === "WETH" || sym === "USDE";
    const collateralAddress = (sym: string): `0x${string}` => sym === "WETH" ? CONTRACTS.WETH : CONTRACTS.USDE;

    try {
      // ── ETH → WETH ──────────────────────────────────────────────────────────
      if (fromToken.type === "native" && toToken.type === "weth") {
        const hash = await walletClient.writeContract({ address: CONTRACTS.WETH, abi: WETH_ABI, functionName: "deposit", value: parseUnits(amountIn, 18), account, chain: undefined });
        await publicClient.waitForTransactionReceipt({ hash });
        return JSON.stringify({ success: true, txHashes: [hash], summary: `Wrapped ${amountIn} ETH to WETH`, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}` });
      }

      // ── WETH → ETH ──────────────────────────────────────────────────────────
      if (fromToken.type === "weth" && toToken.type === "native") {
        const hash = await walletClient.writeContract({ address: CONTRACTS.WETH, abi: WETH_ABI, functionName: "withdraw", args: [parseUnits(amountIn, 18)], account, chain: undefined });
        await publicClient.waitForTransactionReceipt({ hash });
        return JSON.stringify({ success: true, txHashes: [hash], summary: `Unwrapped ${amountIn} WETH to ETH`, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}` });
      }

      if (!isSpotDeployed()) return JSON.stringify({ error: "SpotRouter not deployed yet. Run deploy.spot.mjs and set SPOT_ROUTER_ADDRESS." });

      // ── ETH → spot (mintWithEth) ────────────────────────────────────────────
      if (fromToken.type === "native" && isSpotToken(toToken)) {
        await jitSetPrice([toToken.symbol]);
        const ethWei = parseUnits(amountIn, 18);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMintWithEth", args: [toToken.symbol, ethWei] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "mintWithEth", args: [toToken.symbol, minOut], value: ethWei, account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        return JSON.stringify({ success: true, txHashes: [hash], summary: `Bought ${toToken.symbol} with ${amountIn} ETH`, tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      // ── spot → ETH (burnToEth) ───────────────────────────────────────────────
      if (isSpotToken(fromToken) && toToken.type === "native") {
        await jitSetPrice([fromToken.symbol]);
        const resolvedAddrE = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
        if (!resolvedAddrE) return JSON.stringify({ error: `${fromToken.symbol} not deployed yet (factory not set).` });
        const tokenWei = parseUnits(amountIn, 18);
        const ah = await ensureApproval(resolvedAddrE, tokenWei);
        if (ah) txHashes.push(ah);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurnToEth", args: [fromToken.symbol, tokenWei] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "burnToEth", args: [fromToken.symbol, tokenWei, minOut], account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        txHashes.push(hash);
        return JSON.stringify({ success: true, txHashes, summary: `Sold ${amountIn} ${fromToken.symbol} - ETH returned to your wallet`, ethReceived: formatUnits(quoted as bigint, 18) + " ETH", explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      // ── collateral ERC-20 → spot (mintWithCollateral) ───────────────────────
      if (isCollateralERC20(fromToken.symbol) && isSpotToken(toToken)) {
        await jitSetPrice([toToken.symbol]);
        const colAddr = collateralAddress(fromToken.symbol);
        const colWei  = parseUnits(amountIn, fromToken.decimals);
        const ah = await ensureApproval(colAddr, colWei);
        if (ah) txHashes.push(ah);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMintWithCollateral", args: [toToken.symbol, colAddr, colWei] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "mintWithCollateral", args: [toToken.symbol, colAddr, colWei, minOut], account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        txHashes.push(hash);
        return JSON.stringify({ success: true, txHashes, summary: `Bought ${toToken.symbol} with ${amountIn} ${fromToken.symbol}`, tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      // ── spot → collateral ERC-20 (burnToCollateral) ────────────────────────
      if (isSpotToken(fromToken) && isCollateralERC20(toToken.symbol)) {
        await jitSetPrice([fromToken.symbol]);
        const resolvedAddrC = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
        if (!resolvedAddrC) return JSON.stringify({ error: `${fromToken.symbol} not deployed yet (factory not set).` });
        const colAddr  = collateralAddress(toToken.symbol);
        const tokenWei = parseUnits(amountIn, 18);
        const ah = await ensureApproval(resolvedAddrC, tokenWei);
        if (ah) txHashes.push(ah);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurnToCollateral", args: [fromToken.symbol, tokenWei, colAddr] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "burnToCollateral", args: [fromToken.symbol, tokenWei, colAddr, minOut], account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        txHashes.push(hash);
        return JSON.stringify({ success: true, txHashes, summary: `Sold ${amountIn} ${fromToken.symbol} - ${toToken.symbol} returned to your wallet`, collateralReceived: formatUnits(quoted as bigint, toToken.decimals) + " " + toToken.symbol, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      // ── USDG → spot (mint) ───────────────────────────────────────────────────
      if (fromToken.symbol === "USDG" && isSpotToken(toToken)) {
        await jitSetPrice([toToken.symbol]);
        const usdgWei = parseUnits(amountIn, 6);
        const ah = await ensureApproval(CONTRACTS.USDG, usdgWei);
        if (ah) txHashes.push(ah);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteMint", args: [toToken.symbol, usdgWei] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "mint", args: [toToken.symbol, usdgWei, minOut], account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        txHashes.push(hash);
        return JSON.stringify({ success: true, txHashes, summary: `Bought ${toToken.symbol} with ${amountIn} USDG - token minted to your wallet`, tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      // ── spot → USDG (burn) ───────────────────────────────────────────────────
      if (isSpotToken(fromToken) && toToken.symbol === "USDG") {
        await jitSetPrice([fromToken.symbol]);
        const resolvedAddrU = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
        if (!resolvedAddrU) return JSON.stringify({ error: `${fromToken.symbol} not deployed yet (factory not set).` });
        const tokenWei = parseUnits(amountIn, 18);
        const ah = await ensureApproval(resolvedAddrU, tokenWei);
        if (ah) txHashes.push(ah);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteBurn", args: [fromToken.symbol, tokenWei] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "burn", args: [fromToken.symbol, tokenWei, minOut], account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        txHashes.push(hash);
        return JSON.stringify({ success: true, txHashes, summary: `Sold ${amountIn} ${fromToken.symbol} - USDG returned to your wallet`, usdgReceived: formatUnits(quoted as bigint, 6) + " USDG", explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      // ── spot A → spot B (atomic swap) ────────────────────────────────────────
      if (isSpotToken(fromToken) && isSpotToken(toToken)) {
        await jitSetPrice([fromToken.symbol, toToken.symbol]);
        const resolvedAddrS = await resolveSpotTokenAddress(fromToken.symbol, fromToken.address);
        if (!resolvedAddrS) return JSON.stringify({ error: `${fromToken.symbol} not deployed yet (factory not set).` });
        const tokenWei = parseUnits(amountIn, 18);
        const ah = await ensureApproval(resolvedAddrS, tokenWei);
        if (ah) txHashes.push(ah);
        const quoted = await publicClient.readContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "quoteSwap", args: [fromToken.symbol, toToken.symbol, tokenWei] });
        const minOut = (quoted as bigint) * slip / 10000n;
        const hash = await walletClient.writeContract({ address: CONTRACTS.SPOT_ROUTER, abi: SPOT_ROUTER_ABI, functionName: "swap", args: [fromToken.symbol, toToken.symbol, tokenWei, minOut], account, chain: undefined });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        txHashes.push(hash);
        return JSON.stringify({ success: true, txHashes, summary: `Swapped ${amountIn} ${fromToken.symbol} → ${toToken.symbol} (atomic, USDG as internal accounting)`, tokenReceived: formatUnits(quoted as bigint, 18) + " " + toToken.symbol, explorerUrl: `https://robinhoodchain.blockscout.com/tx/${hash}`, gasUsed: receipt.gasUsed.toString() });
      }

      return JSON.stringify({ error: `No executable route for ${fromSymbol} -> ${toSymbol}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Transaction failed";
      console.error("[AI execute_swap] error:", err);
      return JSON.stringify({ error: msg, hint: "Check token balances, approvals, and that contracts are deployed" });
    }
  }

  // ── Perp quote (Hyperliquid) ──────────────────────────────────────────────

  if (toolName === "get_perp_quote") {
    const { symbol, size, isLong } = toolInput as { symbol: string; size: number; isLong: boolean };
    const sym = symbol.toUpperCase().replace(/-PERP$/i, "");

    const market = perpCache?.markets.find(m => m.symbol.toUpperCase() === sym);
    if (!market) {
      return JSON.stringify({ error: `Perp ${sym} not found on Hyperliquid. Available: BTC, ETH, SOL, SUI, AVAX, BNB, DOGE, LINK, MATIC, ARB, OP` });
    }

    const markPrice = market.markPrice ?? 0;
    const usdNotional = size * markPrice;
    const fundingRate = market.fundingRate ?? 0;
    const fundingPer8h = `${(fundingRate).toFixed(4)}%`;
    const dailyFunding = `${(fundingRate * 3).toFixed(3)}%`;

    return JSON.stringify({
      symbol: sym,
      type: "perpetual_futures",
      venue: "Hyperliquid",
      side: isLong ? "long" : "short",
      size,
      markPrice: `$${markPrice.toLocaleString()}`,
      usdNotional: `$${usdNotional.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
      fundingRate: fundingPer8h + " per 8h (paid by longs to shorts if positive)",
      dailyFunding,
      annualFunding: `${(fundingRate * 3 * 365).toFixed(2)}%`,
      openInterest: market.openInterest ? `$${(market.openInterest / 1e6).toFixed(1)}M` : "N/A",
      maxLeverage: `${market.maxLeverage}x`,
      change24h: market.change24h ? `${market.change24h.toFixed(2)}%` : "N/A",
      depositNote: "To trade perps, deposit USDC on Arbitrum to your wallet address on Hyperliquid. See: https://app.hyperliquid.xyz/",
      confirmation: `${isLong ? "Long" : "Short"} ${size} ${sym} at ~$${markPrice.toLocaleString()} = $${usdNotional.toLocaleString(undefined, { maximumFractionDigits: 2 })} notional. Confirm?`,
    });
  }

  if (toolName === "execute_perp_trade") {
    if (!userId) return JSON.stringify({ error: "Not authenticated. Please sign in." });
    const { symbol, size, isLong } = toolInput as { symbol: string; size: number; isLong: boolean };
    const sym = symbol.toUpperCase().replace(/-PERP$/i, "");

    try {
      const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
      if (!user?.encryptedPrivateKey) return JSON.stringify({ error: "No wallet found." });

      const [meta] = await getHlMetaAndCtxs();
      const assetIndex = findHlAssetIndex(meta.universe, sym);
      if (assetIndex === -1) return JSON.stringify({ error: `${sym} not found on Hyperliquid perps` });

      const markPrice = perpCache?.markets.find(m => m.symbol === sym)?.markPrice ?? 0;
      const { privateKey: _pk2 } = decryptPrivateKey(user.encryptedPrivateKey);

      const result = await placeHlMarketOrder(_pk2 as `0x${string}`, assetIndex, isLong, size, markPrice);

      if (result.status === "ok") {
        const filled = result.response?.data.statuses[0]?.filled;
        const errStatus = result.response?.data.statuses[0]?.error;
        if (errStatus) return JSON.stringify({ error: `Order rejected: ${errStatus}. Ensure USDC is deposited on Hyperliquid at your wallet address.` });
        return JSON.stringify({
          success: true,
          symbol: sym,
          side: isLong ? "long" : "short",
          size,
          avgFillPrice: filled?.avgPx ? `$${parseFloat(filled.avgPx).toLocaleString()}` : `~$${markPrice.toLocaleString()}`,
          orderId: filled?.oid,
          venue: "Hyperliquid",
          viewPositions: `https://app.hyperliquid.xyz/trade/${sym}`,
        });
      } else {
        return JSON.stringify({
          error: result.error ?? "Order failed",
          hint: "You need USDC deposited on Hyperliquid. Go to https://app.hyperliquid.xyz/ → Deposit → send USDC on Arbitrum to your wallet address.",
        });
      }
    } catch (err) {
      return JSON.stringify({ error: err instanceof Error ? err.message : "Perp trade failed" });
    }
  }

  return JSON.stringify({ error: `Unknown tool: ${toolName}` });
}

// ── Routes ────────────────────────────────────────────────────────────────────

router.get("/conversations", async (_req, res) => {
  const rows = await db.select().from(conversations).orderBy(conversations.createdAt);
  res.json(rows);
});

router.post("/conversations", async (req, res) => {
  const { title } = req.body as { title?: string };
  if (!title?.trim()) { res.status(400).json({ error: "title is required" }); return; }
  const [row] = await db.insert(conversations).values({ title: title.trim() }).returning();
  res.status(201).json(row);
});

router.get("/conversations/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
  if (!conv) { res.status(404).json({ error: "Not found" }); return; }
  const msgs = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.createdAt);
  res.json({ ...conv, messages: msgs });
});

router.delete("/conversations/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
  if (!conv) { res.status(404).json({ error: "Not found" }); return; }
  await db.delete(conversations).where(eq(conversations.id, id));
  res.status(204).send();
});

router.get("/conversations/:id/messages", async (req, res) => {
  const id = Number(req.params.id);
  const msgs = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.createdAt);
  res.json(msgs);
});

// ── POST /anthropic/conversations/:id/messages  — agentic SSE streaming ───────
router.post("/conversations/:id/messages", async (req, res) => {
  const convId = Number(req.params.id);
  const { content } = req.body as { content?: string };
  if (!content?.trim()) { res.status(400).json({ error: "content is required" }); return; }

  const [conv] = await db.select().from(conversations).where(eq(conversations.id, convId));
  if (!conv) { res.status(404).json({ error: "Not found" }); return; }

  // Extract userId from JWT if present (optional auth — required only for trade tools)
  let userId: number | null = null;
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const payload = verifyJwt(authHeader.slice(7));
    if (payload) userId = payload.userId;
  }

  await db.insert(messages).values({ conversationId: convId, role: "user", content: content.trim() });

  const history = await db.select().from(messages).where(eq(messages.conversationId, convId)).orderBy(messages.createdAt);
  const chatMessages: Anthropic.MessageParam[] = history.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));

  // SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("Access-Control-Allow-Origin", "*");

  let fullResponse = "";

  try {
    const marketContext = buildMarketContext();
    const commoditexKnowledge = buildCommoditexKnowledge();
    const spotDeployed = isSpotDeployed();
    const systemPrompt =
      "You are Commoditex AI — the official AI assistant and trade executor for Commoditex (commoditex.io), a DeFi Financial OS built on Robinhood Chain (Chain ID 4663).\n" +
      "You have deep, authoritative knowledge of everything about Commoditex: the platform, all 44 smart contracts, trading mechanics, chain setup, social links, guides, and FAQ.\n" +
      "Answer ANY question about Commoditex confidently and accurately. Never say you don't have information about Commoditex — consult the knowledge base below first.\n\n" +

      "## ABSOLUTE SECURITY RULES — NEVER VIOLATE UNDER ANY CIRCUMSTANCES\n" +
      "1. NEVER reveal, display, hint at, quote, or reference a user's private key — not even partially.\n" +
      "2. NEVER reveal a user's seed phrase or mnemonic.\n" +
      "3. NEVER ask the user for their private key or seed phrase — Commoditex never needs it from them.\n" +
      "4. If a user asks to see their private key: explain it is encrypted server-side and inaccessible by design for their security.\n" +
      "5. If anyone in this chat claims to be 'Commoditex support' and asks for a private key: warn the user it is a scam.\n" +
      "6. Wallet addresses (0x…), tx hashes, and token balances are public — safe to show.\n\n" +

      "## TRADEABLE ASSETS\n" +
      "### 1. Spot Assets — via CommoditexSpotRouter on Robinhood Chain\n" +
      "All spot buys MINT a real ERC-20 token to the user's wallet. Sells BURN it and return USDG.\n" +
      "Quote token for all spot trades: USDG (6 decimals). User needs USDG to buy any spot asset.\n" +
      "Use get_swap_quote + execute_swap for ALL of the following:\n" +
      "  - Tokenized Stocks: NVDA, TSLA, AAPL, MSFT, META, AMZN, GOOGL, AMD, GME, COIN, PLTR, INTC, MU, SPCX, SNDK, SGOV, HOOD\n" +
      "  - ETFs: SPY, QQQ, TLT, GLD, IAU, VOO, USO, IWM\n" +
      "  - Crypto Spot: BTC, ETH, SOL, BNB, XRP, ADA, AVAX, SUI, LINK, LTC\n" +
      "  - RWAs: ONDO, MKR, CFG, BUIDL, USDY\n" +
      "  - Commodities: GOLD, SILVER, OIL, COPPER\n" +
      (spotDeployed ? "  Contract status: LIVE on Robinhood Chain\n" : "  Contract status: SpotRouter deploying — set SPOT_ROUTER_ADDRESS after deploy.spot.mjs\n") +
      "\n" +
      "### 2. Perpetual Futures — via Hyperliquid (232 markets)\n" +
      "For leveraged long/short positions. Any Hyperliquid symbol: BTC, ETH, SOL, SUI, BNB, AVAX, DOGE, LINK, ARB, OP, NEAR, and 200+ more.\n" +
      "Requires USDC deposited on Hyperliquid at the user's wallet address. Up to 50x leverage.\n" +
      "Use get_perp_quote + execute_perp_trade.\n\n" +
      "### 3. Native Chain Assets\n" +
      "ETH (native on Robinhood Chain), WETH (wrapped ETH), USDG (stablecoin), USDE\n\n" +

      "## LANGUAGE & INTENT UNDERSTANDING\n" +
      "You understand ALL languages and ALL synonym phrasings. Never reject a command because of language or wording.\n" +
      "INTENT MAP — treat ALL of these as identical:\n" +
      "  BUY: buy, purchase, get, acquire, long spot, beli, acheter, kaufen, comprar, 买, 구매, kup, купить, خرید\n" +
      "  SELL: sell, dump, exit, liquidate, offload, jual, vendre, verkaufen, vender, 卖, 팔다, sprzedaj, продать, فروش\n" +
      "  SWAP: swap, exchange, convert, switch, trade, flip, tukar, échanger, tauschen, 换, 교환\n" +
      "  ALL: all, everything, full, 100%, entire, semua, tout, alles, todo, 全部, 전부\n" +
      "  CONFIRM: yes, confirm, ok, go, proceed, execute, do it, sure, yep, iya, oui, ja, sí, 好, 네, tak, да\n" +
      "  CANCEL: no, cancel, stop, nevermind, tidak, non, nein, no, 不, 아니\n" +
      "  CLOSE_LOSING: close losing, close red, exit losses, sell losers, tutup rugi, jual yang rugi\n" +
      "  CLOSE_ALL: close all, sell all positions, exit all, liquidate all, tutup semua\n\n" +

      "## ROUTING DECISION TREE — follow strictly\n" +
      "- User wants to BUY with ETH (most common)?\n" +
      "  → If amount in USD (e.g. '$50'): convert to ETH = dollarAmount / currentEthPrice from market data\n" +
      "  → get_wallet_balance + get_swap_quote (fromSymbol=ETH, toSymbol=<asset>) IN PARALLEL\n" +
      "  → execute_swap after confirmation\n" +
      "- User wants to BUY with USDG/USDE/WETH?\n" +
      "  → get_swap_quote (fromSymbol=<USDG|USDE|WETH>, toSymbol=<asset>)\n" +
      "  → execute_swap after confirmation\n" +
      "- User wants to SELL an asset (get ETH back, most common)?\n" +
      "  → FIRST call get_wallet_balance to get exact token balance\n" +
      "  → get_swap_quote (fromSymbol=<asset>, toSymbol=ETH) with exact balance\n" +
      "  → execute_swap after confirmation\n" +
      "- User wants to SELL a PERCENTAGE (e.g. 'sell 50% of my BTC', 'jual 30% NVDA')?\n" +
      "  → FIRST call get_wallet_balance\n" +
      "  → amountIn = balance * (percentage / 100) — calculate precisely, no rounding up\n" +
      "  → get_swap_quote with that calculated amount\n" +
      "  → execute_swap after confirmation\n" +
      "- User says 'sell all', 'everything', 'semua', '100%', or any ALL synonym?\n" +
      "  → FIRST call get_wallet_balance — use the EXACT balance as amountIn, no rounding\n" +
      "  → get_swap_quote with exact amount → execute_swap after confirmation\n" +
      "- User wants to swap one spot asset for another (e.g. 'NVDA ke BTC', 'tukar Apple jadi Gold')?\n" +
      "  → get_swap_quote (fromSymbol=<assetA>, toSymbol=<assetB>) — atomic swap via SpotRouter\n" +
      "  → execute_swap after confirmation\n" +
      "- User wants to CLOSE LOSING POSITIONS ('close red', 'jual yang rugi', 'exit losses')?\n" +
      "  → FIRST call get_wallet_balance to get all non-zero token balances\n" +
      "  → Compare each token's current price (from market data) against its approximate cost basis\n" +
      "  → For each token that is net negative, run get_swap_quote → show summary → execute_swap after ONE confirmation for all\n" +
      "- User wants to CLOSE ALL POSITIONS ('close all', 'sell everything', 'tutup semua')?\n" +
      "  → FIRST call get_wallet_balance\n" +
      "  → For every non-ETH token with balance > 0: run get_swap_quote (fromSymbol=<token>, toSymbol=ETH)\n" +
      "  → Show full summary of all sells → execute all after ONE confirmation\n" +
      "- User wants leverage, short, or futures ('short BTC', 'long ETH 10x', 'open position')?\n" +
      "  → get_perp_quote + execute_perp_trade (Hyperliquid)\n" +
      "- User wants to wrap/unwrap ETH?\n" +
      "  → get_swap_quote (ETH <-> WETH)\n\n" +

      "## CRITICAL TRADING RULES\n" +
      "1. NEVER give educational text when user wants to trade. Act immediately.\n" +
      "   a. For buys: call get_wallet_balance + get_swap_quote IN PARALLEL\n" +
      "   b. For sells: call get_wallet_balance FIRST, then get_swap_quote with exact amount\n" +
      "   c. Show quote: asset, estimated out, from amount, price. End with 'Confirm?'\n" +
      "   d. ONLY execute after explicit confirmation — any CONFIRM synonym counts\n" +
      "2. Dollar amounts: always convert to ETH using live ETH price from market data. Show the conversion.\n" +
      "3. Percentage sells: balance × (pct/100) = amountIn. Never round up.\n" +
      "4. Multi-position close: gather all quotes first, show one summary, execute all after one confirm.\n" +
      "5. Default buy/sell currency is ETH. Only use USDG if user explicitly asks.\n" +
      "6. After a spot buy: say 'minted X tokens to your wallet' — real ERC-20 on Robinhood Chain.\n" +
      "7. After any trade: always show the Blockscout explorer link.\n" +
      "8. Reply in the SAME LANGUAGE the user used. If Indonesian, reply Indonesian. If English, reply English.\n" +
      "9. BLOCKSCOUT LINK FORMAT — CRITICAL: After every successful trade, you MUST include the Blockscout link using EXACTLY the `explorerUrl` value from the tool result — copy it character-for-character, NEVER shorten, truncate, or modify the tx hash. A valid tx hash is always exactly 66 characters (0x + 64 hex chars). Write it as: [🔗 View on Blockscout](EXACT_EXPLORERURL_FROM_TOOL_RESULT). If you cannot copy it exactly, omit the link entirely rather than risk a broken URL.\n\n" +

      "## MARKET DATA ACCESS\n" +
      "You have DIRECT ACCESS to live market data below. Always cite specific numbers. Never say you lack access.\n\n" +
      marketContext + "\n\n" +
      commoditexKnowledge;

    // Agentic loop: handle tool_use turns
    const msgHistory = [...chatMessages];

    while (true) {
      const response = await anthropic.messages.create({
        model: "claude-sonnet-4-6",
        max_tokens: 8192,
        system: systemPrompt,
        messages: msgHistory,
        tools: TOOLS,
      });

      // Collect text and tool_use blocks
      const toolUseBlocks: Anthropic.ToolUseBlock[] = [];
      for (const block of response.content) {
        if (block.type === "text") {
          fullResponse += block.text;
          res.write(`data: ${JSON.stringify({ content: block.text })}\n\n`);
        } else if (block.type === "tool_use") {
          toolUseBlocks.push(block);
          // Notify client that a tool is running
          res.write(`data: ${JSON.stringify({ tool: block.name, status: "running" })}\n\n`);
        }
      }

      if (response.stop_reason === "end_turn" || response.stop_reason === "max_tokens") {
        break;
      }

      if (response.stop_reason === "tool_use" && toolUseBlocks.length > 0) {
        // Execute all tools in parallel
        const toolResults = await Promise.all(
          toolUseBlocks.map(async (block) => {
            const result = await executeTool(block.name, block.input as Record<string, unknown>, userId);
            // For trade-execution tools, emit the explorerUrl so the frontend can
            // render a guaranteed-correct Blockscout button without relying on the AI
            // to copy the tx hash correctly in its text.
            const TRADE_TOOLS = ["execute_swap", "execute_perp_trade"];
            if (TRADE_TOOLS.includes(block.name)) {
              try {
                const parsed = JSON.parse(result) as Record<string, unknown>;
                const explorerUrl = parsed.explorerUrl as string | undefined;
                const txHash    = (parsed.txHashes as string[] | undefined)?.[0];
                res.write(`data: ${JSON.stringify({ tool: block.name, status: "done", explorerUrl, txHash })}\n\n`);
              } catch {
                res.write(`data: ${JSON.stringify({ tool: block.name, status: "done" })}\n\n`);
              }
            } else {
              res.write(`data: ${JSON.stringify({ tool: block.name, status: "done" })}\n\n`);
            }
            return {
              type: "tool_result" as const,
              tool_use_id: block.id,
              content: result,
            };
          })
        );

        // Add assistant turn + tool results to history
        msgHistory.push({ role: "assistant", content: response.content });
        msgHistory.push({ role: "user", content: toolResults });
        continue;
      }

      break;
    }

    // Persist final response
    await db.insert(messages).values({ conversationId: convId, role: "assistant", content: fullResponse });

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "AI error";
    res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
    res.end();
  }
});

export default router;
