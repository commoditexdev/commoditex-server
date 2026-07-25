/**
 * Just-in-Time price oracle — replaces the background cron.
 *
 * Called immediately before each spot trade to push a fresh price for only the
 * symbols involved in that trade. Much cheaper than a full 40-symbol cron push
 * (~50-80k gas for 1-2 symbols vs ~231k gas for all 40 every 3 minutes).
 *
 * Requires DEPLOYER_PRIVATE_KEY (keeper wallet) + SPOT_FACTORY_ADDRESS.
 */
import { getPublicClient, getWalletClient, CONTRACTS, SPOT_FACTORY_ABI, isSpotDeployed } from "./chain.js";
import { getCryptoCache } from "../routes/crypto/index.js";
import { getStocksCache } from "../routes/stocks/index.js";
import { logger } from "./logger.js";

/** Commodity Yahoo Finance tickers mapped to our symbols */
const COMMODITY_YF_MAP: Record<string, string> = {
  GOLD:   "GC=F",
  SILVER: "SI=F",
  OIL:    "CL=F",
  COPPER: "HG=F",
};

function encodePrice(usd: number): bigint {
  if (!usd || usd <= 0) return 0n;
  const [intPart, decPart = ""] = usd.toFixed(18).split(".");
  const padded = decPart.padEnd(18, "0").slice(0, 18);
  return BigInt(intPart) * 10n ** 18n + BigInt(padded);
}

/** Build price map from all available caches. */
function buildPriceMap(): Record<string, number> {
  const map: Record<string, number> = {};

  const crypto = getCryptoCache();
  const stocks = getStocksCache();

  crypto?.forEach((c) => {
    if (c.price && c.price > 0) map[c.symbol.toUpperCase()] = c.price;
  });

  stocks?.forEach((s) => {
    if (s.price && s.price > 0) {
      map[s.symbol.toUpperCase()] = s.price;
      // Map commodity YF tickers back to our symbols
      for (const [ourSym, yfTicker] of Object.entries(COMMODITY_YF_MAP)) {
        if (s.symbol === yfTicker) map[ourSym] = s.price;
      }
    }
  });

  // Stable fallbacks for RWAs not in CoinGecko
  if (!map["BUIDL"]) map["BUIDL"] = 1.0;
  if (!map["USDY"])  map["USDY"]  = 1.0;

  return map;
}

/**
 * Push fresh prices for the given symbols just before a trade.
 * Waits for on-chain confirmation before returning so subsequent
 * quote + swap calls see the updated prices.
 *
 * @returns The tx hash if a push was made, or null if skipped (no deployer key,
 *          contracts not deployed, or no prices found for the symbols).
 */
export async function jitSetPrice(symbols: string[]): Promise<string | null> {
  if (!isSpotDeployed()) return null;

  const rawPk = process.env.DEPLOYER_PRIVATE_KEY;
  if (!rawPk) {
    logger.warn("[jit] DEPLOYER_PRIVATE_KEY not set — skipping price push");
    return null;
  }

  const priceMap = buildPriceMap();
  const toPush   = symbols.filter((s) => s !== "USDG" && s !== "WETH" && s !== "USDE");
  const symsOut:   string[] = [];
  const pricesOut: bigint[] = [];

  for (const sym of toPush) {
    const usd = priceMap[sym.toUpperCase()];
    if (usd && usd > 0) {
      symsOut.push(sym);
      pricesOut.push(encodePrice(usd));
    }
  }

  if (symsOut.length === 0) {
    logger.warn({ symbols }, "[jit] no prices available — trade will use stale on-chain price");
    return null;
  }

  try {
    const pk = (rawPk.startsWith("0x") ? rawPk : `0x${rawPk}`) as `0x${string}`;
    const { account, walletClient } = getWalletClient(pk);
    const publicClient = getPublicClient();

    const hash = await walletClient.writeContract({
      address:      CONTRACTS.SPOT_FACTORY,
      abi:          SPOT_FACTORY_ABI,
      functionName: "setPrices",
      args:         [symsOut, pricesOut],
      account,
      chain:        undefined,
    });

    await publicClient.waitForTransactionReceipt({ hash });

    const priceLog = symsOut.map((s, i) =>
      `${s}=$${Number(pricesOut[i]) / 1e18}`
    ).join(", ");
    logger.info({ symbols: symsOut, hash }, `[jit] price updated: ${priceLog}`);

    return hash;
  } catch (err) {
    logger.error({ err, symbols }, "[jit] price push failed — proceeding with stale price");
    return null;
  }
}
