/**
 * Oracle cron — pushes live prices to CommoditexAssetFactory on-chain every 3 minutes.
 * Reads prices from the CoinGecko and Yahoo Finance caches that are already
 * maintained by the /api/crypto and /api/stocks routes.
 *
 * Requires:
 *   DEPLOYER_PRIVATE_KEY — keeper wallet (set at factory deployment)
 *   SPOT_FACTORY_ADDRESS  — factory contract address
 */
import { getPublicClient, getWalletClient, CONTRACTS, SPOT_FACTORY_ABI, isSpotDeployed } from "./chain.js";
import { decryptPrivateKey } from "./crypto.js";
import { logger } from "./logger.js";
import { getCryptoCache } from "../routes/crypto/index.js";
import { getStocksCache } from "../routes/stocks/index.js";
import { parseUnits } from "viem";

/** Asset symbols handled by the spot factory in the same order as deploy.spot.mjs */
const SPOT_SYMBOLS = [
  // Stocks
  "NVDA", "TSLA", "AAPL", "MSFT", "META", "AMZN", "GOOGL", "AMD",
  "GME", "COIN", "PLTR", "INTC", "MU", "SPCX", "SNDK", "SGOV", "HOOD",
  // ETFs
  "SPY", "QQQ", "TLT", "GLD", "IAU", "VOO", "USO", "IWM",
  // Crypto
  "BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "AVAX", "SUI", "LINK", "LTC",
  // RWAs
  "ONDO", "MKR", "CFG", "BUIDL", "USDY",
  // Commodities
  "GOLD", "SILVER", "OIL", "COPPER",
];

/** Convert a USD float to 18-decimal BigInt price. */
function encodePrice(usd: number): bigint {
  if (!usd || usd <= 0) return 0n;
  const [intPart, decPart = ""] = usd.toFixed(18).split(".");
  const padded = decPart.padEnd(18, "0").slice(0, 18);
  return BigInt(intPart) * 10n ** 18n + BigInt(padded);
}

/** Commodity Yahoo Finance tickers mapped to our symbols */
const COMMODITY_YF_MAP: Record<string, string> = {
  GOLD:   "GC=F",
  SILVER: "SI=F",
  OIL:    "CL=F",
  COPPER: "HG=F",
};

let lastPushAt = 0;
let isPushing  = false;

/** Build price map from all available cache sources. */
function buildPriceMap(): Record<string, number> {
  const map: Record<string, number> = {};

  const crypto = getCryptoCache();
  const stocks = getStocksCache();

  // Crypto prices (BTC, ETH, SOL, BNB, XRP, ADA, AVAX, SUI, LINK, LTC, and RWAs)
  crypto?.forEach((c) => {
    if (c.price && c.price > 0) map[c.symbol.toUpperCase()] = c.price;
  });

  // Stock and ETF prices
  stocks?.forEach((s) => {
    if (s.price && s.price > 0) map[s.symbol.toUpperCase()] = s.price;
  });

  // Stable fallbacks for RWAs not in CoinGecko
  if (!map["BUIDL"]) map["BUIDL"] = 1.0;
  if (!map["USDY"])  map["USDY"]  = 1.0;

  return map;
}

/** Push all prices to the factory contract in a single batch transaction. */
export async function pushSpotPrices(): Promise<void> {
  if (isPushing) return;
  if (!isSpotDeployed()) return;

  const rawPk = process.env.DEPLOYER_PRIVATE_KEY;
  if (!rawPk) {
    logger.warn("DEPLOYER_PRIVATE_KEY not set — oracle cron skipped");
    return;
  }

  isPushing = true;
  try {
    const priceMap = buildPriceMap();
    const symbols: string[] = [];
    const prices:  bigint[] = [];

    for (const sym of SPOT_SYMBOLS) {
      const usd = priceMap[sym];
      if (usd && usd > 0) {
        symbols.push(sym);
        prices.push(encodePrice(usd));
      }
    }

    if (symbols.length === 0) {
      logger.warn("Oracle cron: no prices available yet — skipping push");
      return;
    }

    const pk = (rawPk.startsWith("0x") ? rawPk : `0x${rawPk}`) as `0x${string}`;
    const { account, walletClient } = getWalletClient(pk);
    const publicClient = getPublicClient();

    const hash = await walletClient.writeContract({
      address:      CONTRACTS.SPOT_FACTORY,
      abi:          SPOT_FACTORY_ABI,
      functionName: "setPrices",
      args:         [symbols, prices],
      account,
      chain:        undefined,
    });

    await publicClient.waitForTransactionReceipt({ hash });
    lastPushAt = Date.now();
    logger.info({ symbols: symbols.length, hash }, "Oracle cron: pushed spot prices on-chain");
  } catch (err) {
    logger.error({ err }, "Oracle cron: price push failed");
  } finally {
    isPushing = false;
  }
}

/** Start the oracle cron — call once at server startup. */
export function startOracleCron(): void {
  if (!isSpotDeployed()) {
    logger.info("Oracle cron: SPOT_FACTORY_ADDRESS not set — cron not started (deploy contracts first)");
    return;
  }

  // First push after a 10-second delay to let price caches warm up
  setTimeout(() => {
    pushSpotPrices().catch(() => {});
  }, 10_000);

  // Then every 3 minutes
  const INTERVAL_MS = 3 * 60 * 1000;
  setInterval(() => {
    pushSpotPrices().catch(() => {});
  }, INTERVAL_MS);

  logger.info("Oracle cron started — pushing spot prices every 3 minutes");
}
