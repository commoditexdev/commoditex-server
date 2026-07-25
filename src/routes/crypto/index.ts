import { Router } from "express";
import YahooFinance from "yahoo-finance2";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const router = Router();

interface AssetDef {
  yf: string;       // Yahoo Finance symbol (empty = no YF data)
  cg?: string;      // CoinGecko coin ID (for fallback)
  symbol: string;
  name: string;
  category: string;
}

const ASSETS: AssetDef[] = [
  // Spot
  { yf: "BTC-USD",      symbol: "BTC",       name: "Bitcoin",              category: "Spot" },
  { yf: "ETH-USD",      symbol: "ETH",       name: "Ethereum",             category: "Spot" },
  { yf: "SOL-USD",      symbol: "SOL",       name: "Solana",               category: "Spot" },
  { yf: "BNB-USD",      symbol: "BNB",       name: "BNB",                  category: "Spot" },
  { yf: "XRP-USD",      symbol: "XRP",       name: "XRP",                  category: "Spot" },
  { yf: "ADA-USD",      symbol: "ADA",       name: "Cardano",              category: "Spot" },
  { yf: "AVAX-USD",     symbol: "AVAX",      name: "Avalanche",            category: "Spot" },
  { yf: "SUI20947-USD", symbol: "SUI",       name: "Sui",                  category: "Spot" },
  { yf: "LINK-USD",     symbol: "LINK",      name: "Chainlink",            category: "Spot" },
  { yf: "LTC-USD",      symbol: "LTC",       name: "Litecoin",             category: "Spot" },
  // Perps
  { yf: "", cg: "hyperliquid",    symbol: "HYPE",  name: "Hyperliquid",        category: "Perps" },
  { yf: "DYDX-USD",                symbol: "DYDX",  name: "dYdX",               category: "Perps" },
  { yf: "", cg: "gmx",            symbol: "GMX",   name: "GMX",                category: "Perps" },
  { yf: "SNX-USD",                 symbol: "SNX",   name: "Synthetix",          category: "Perps" },
  { yf: "PERP-USD",                symbol: "PERP",  name: "Perpetual Protocol", category: "Perps" },
  { yf: "", cg: "drift-protocol", symbol: "DRIFT", name: "Drift Protocol",     category: "Perps" },
  { yf: "",                        symbol: "MUX",   name: "MUX Protocol",       category: "Perps" },
  { yf: "JOE-USD",                 symbol: "JOE",   name: "LFJ",                category: "Perps" },
  { yf: "APEX-USD",                symbol: "APEX",  name: "ApeX Protocol",      category: "Perps" },
  { yf: "MCB-USD",                 symbol: "MCB",   name: "MCDEX",              category: "Perps" },
  // RWAs
  { yf: "HOOD",      symbol: "HOOD",   name: "Robinhood Markets",    category: "RWAs" },
  { yf: "ONDO-USD",  symbol: "ONDO",   name: "Ondo Finance",         category: "RWAs" },
  { yf: "BUIDL-USD", symbol: "BUIDL",  name: "BlackRock BUIDL",      category: "RWAs" },
  { yf: "USDY-USD",  symbol: "USDY",   name: "Ondo US Dollar Yield", category: "RWAs" },
  { yf: "CFG-USD",   symbol: "CFG",    name: "Centrifuge",           category: "RWAs" },
  { yf: "MPL-USD",   symbol: "MPL",    name: "Maple Finance",        category: "RWAs" },
  { yf: "GFI-USD",   symbol: "GFI",    name: "Goldfinch",            category: "RWAs" },
  { yf: "MKR-USD",   symbol: "MKR",    name: "Maker",                category: "RWAs" },
  { yf: "PRO-USD",   symbol: "PRO",    name: "Propy",                category: "RWAs" },
  { yf: "CTC-USD",   symbol: "CTC",    name: "Creditcoin",           category: "RWAs" },
  { yf: "TRU-USD",   symbol: "TRU",    name: "TrueFi",               category: "RWAs" },
  // Commodities
  { yf: "PAXG-USD",                   symbol: "PAXG",      name: "PAX Gold",       category: "Commodities" },
  { yf: "XAUT-USD",                   symbol: "XAUT",      name: "Tether Gold",    category: "Commodities" },
  { yf: "", cg: "kinesis-gold",       symbol: "KAU",       name: "Kinesis Gold",   category: "Commodities" },
  { yf: "KAG-USD",                    symbol: "KAG",       name: "Kinesis Silver", category: "Commodities" },
  { yf: "DGLD-USD",                   symbol: "DGLD",      name: "Digital Gold",   category: "Commodities" },
];

export interface CryptoQuote {
  symbol: string;
  name: string;
  category: string;
  price: number | null;
  changePercent24h: number | null;
  volume24h: number | null;
  marketCap: number | null;
}

interface Cache { data: CryptoQuote[]; fetchedAt: number }
let cache: Cache | null = null;
let fetchInProgress = false;

interface CgPriceData {
  usd: number;
  usd_market_cap: number;
  usd_24h_vol: number;
  usd_24h_change: number;
}

async function fetchCoinGecko(ids: string[]): Promise<Map<string, CgPriceData>> {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const json = await res.json() as Record<string, CgPriceData>;
  return new Map(Object.entries(json));
}

async function fetchPrices(): Promise<CryptoQuote[]> {
  // ── Yahoo Finance fetch ──────────────────────────────────────
  const yfAssets = ASSETS.filter((a) => a.yf);
  const yfSymbols = yfAssets.map((a) => a.yf);

  // ── CoinGecko fetch (parallel) ───────────────────────────────
  const cgAssets = ASSETS.filter((a) => !a.yf && a.cg);
  const cgIds = cgAssets.map((a) => a.cg!);

  const [yfResults, cgMap] = await Promise.all([
    yahooFinance.quote(yfSymbols).then((r) => Array.isArray(r) ? r : [r]),
    cgIds.length > 0 ? fetchCoinGecko(cgIds).catch(() => new Map<string, CgPriceData>()) : Promise.resolve(new Map<string, CgPriceData>()),
  ]);

  const byYf = new Map(yfResults.map((q) => [q.symbol, q]));

  return ASSETS.map((a) => {
    if (a.yf) {
      const q = byYf.get(a.yf);
      return {
        symbol: a.symbol,
        name: ((q as { shortName?: string } | undefined)?.shortName ?? a.name).replace(/ USD$/i, ''),
        category: a.category,
        price: (q?.regularMarketPrice as number | undefined) ?? null,
        changePercent24h: (q?.regularMarketChangePercent as number | undefined) ?? null,
        volume24h: (q?.regularMarketVolume as number | undefined) ?? null,
        marketCap: (q?.marketCap as number | undefined) ?? null,
      };
    }

    if (a.cg) {
      const cg = cgMap.get(a.cg);
      return {
        symbol: a.symbol,
        name: a.name,
        category: a.category,
        price: cg?.usd ?? null,
        changePercent24h: cg?.usd_24h_change ?? null,
        volume24h: cg?.usd_24h_vol ?? null,
        marketCap: cg?.usd_market_cap ?? null,
      };
    }

    return { symbol: a.symbol, name: a.name, category: a.category, price: null, changePercent24h: null, volume24h: null, marketCap: null };
  });
}

async function refreshCache() {
  if (fetchInProgress) return;
  fetchInProgress = true;
  try {
    const data = await fetchPrices();
    cache = { data, fetchedAt: Date.now() };
    const n = data.filter((d) => d.price !== null).length;
    console.log(`[crypto] refreshed: ${n}/${data.length} with prices`);
  } catch (err) {
    console.error("[crypto] fetch error:", err);
  } finally {
    fetchInProgress = false;
  }
}

refreshCache();
setInterval(refreshCache, 30_000);

router.get("/prices", async (_req, res) => {
  if (!cache) await refreshCache();
  if (!cache) return res.status(503).json({ error: "Data not available yet" });
  res.setHeader("Cache-Control", "no-store");
  return res.json({ data: cache.data, fetchedAt: cache.fetchedAt });
});

export function getCryptoCache(): CryptoQuote[] | null {
  return cache?.data ?? null;
}

export default router;
