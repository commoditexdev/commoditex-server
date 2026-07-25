import { Router } from "express";
import YahooFinance from "yahoo-finance2";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const router = Router();

interface AssetDef {
  yf: string;
  symbol: string;
  name: string;
  category: "Stocks" | "ETFs";
}

const ASSETS: AssetDef[] = [
  // Tokenized Stocks on Robinhood Chain
  { yf: "NVDA",  symbol: "NVDA",  name: "NVIDIA Corporation",      category: "Stocks" },
  { yf: "TSLA",  symbol: "TSLA",  name: "Tesla, Inc.",             category: "Stocks" },
  { yf: "AAPL",  symbol: "AAPL",  name: "Apple Inc.",              category: "Stocks" },
  { yf: "MSFT",  symbol: "MSFT",  name: "Microsoft Corp.",         category: "Stocks" },
  { yf: "META",  symbol: "META",  name: "Meta Platforms",          category: "Stocks" },
  { yf: "AMZN",  symbol: "AMZN",  name: "Amazon.com, Inc.",        category: "Stocks" },
  { yf: "GOOGL", symbol: "GOOGL", name: "Alphabet Inc.",           category: "Stocks" },
  { yf: "AMD",   symbol: "AMD",   name: "AMD",                     category: "Stocks" },
  { yf: "GME",   symbol: "GME",   name: "GameStop",                category: "Stocks" },
  { yf: "COIN",  symbol: "COIN",  name: "Coinbase",                category: "Stocks" },
  { yf: "PLTR",  symbol: "PLTR",  name: "Palantir Technologies",   category: "Stocks" },
  { yf: "INTC",  symbol: "INTC",  name: "Intel Corporation",       category: "Stocks" },
  { yf: "MU",    symbol: "MU",    name: "Micron Technology",       category: "Stocks" },
  { yf: "SPCX",  symbol: "SPCX",  name: "SpaceX",                  category: "Stocks" },
  { yf: "SNDK",  symbol: "SNDK",  name: "Sandisk",                 category: "Stocks" },
  // ETFs — marketCap is null for ETFs; Yahoo Finance returns totalAssets (AUM) instead
  { yf: "SPY",   symbol: "SPY",   name: "S&P 500 ETF",            category: "ETFs" },
  { yf: "QQQ",   symbol: "QQQ",   name: "Invesco QQQ Nasdaq ETF", category: "ETFs" },
  { yf: "TLT",   symbol: "TLT",   name: "iShares 20+ Yr Treasury",category: "ETFs" },
  { yf: "GLD",   symbol: "GLD",   name: "SPDR Gold Shares",        category: "ETFs" },
  { yf: "IAU",   symbol: "IAU",   name: "iShares Gold Trust",      category: "ETFs" },
  { yf: "VOO",   symbol: "VOO",   name: "Vanguard S&P 500 ETF",   category: "ETFs" },
  { yf: "USO",   symbol: "USO",   name: "US Oil Fund",             category: "ETFs" },
  { yf: "IWM",   symbol: "IWM",   name: "iShares Russell 2000",   category: "ETFs" },
  { yf: "VNQ",   symbol: "VNQ",   name: "Vanguard Real Estate ETF",category: "ETFs" },
  { yf: "EEM",   symbol: "EEM",   name: "iShares MSCI Emg Mkts",  category: "ETFs" },
];

export interface StockQuote {
  symbol: string;
  name: string;
  category: string;
  price: number | null;
  change: number | null;
  changePercent: number | null;
  marketCap: number | null;
  volume: number | null;
}

interface Cache { data: StockQuote[]; fetchedAt: number }
let cache: Cache | null = null;
let fetchInProgress = false;

async function fetchPrices(): Promise<StockQuote[]> {
  const yfSymbols = ASSETS.map((a) => a.yf);
  const etfSymbols = ASSETS.filter((a) => a.category === "ETFs").map((a) => a.yf);

  // Fetch quotes + ETF summaries in parallel
  const [results, etfSummaries] = await Promise.all([
    yahooFinance.quote(yfSymbols).then((r) => Array.isArray(r) ? r : [r]),
    Promise.all(
      etfSymbols.map((sym) =>
        yahooFinance
          .quoteSummary(sym, { modules: ["defaultKeyStatistics"] })
          .then((s) => ({ sym, totalAssets: (s.defaultKeyStatistics?.totalAssets as number | undefined) ?? null }))
          .catch(() => ({ sym, totalAssets: null }))
      )
    ),
  ]);

  const byYf = new Map(results.map((q) => [q.symbol, q]));
  const etfAum = new Map(etfSummaries.map((e) => [e.sym, e.totalAssets]));

  return ASSETS.map((a) => {
    const q = byYf.get(a.yf);
    const marketCap = (q?.marketCap as number | undefined) ?? null;
    // ETFs: marketCap is always null; use AUM (totalAssets) from quoteSummary instead
    const effectiveCap = marketCap ?? (a.category === "ETFs" ? (etfAum.get(a.yf) ?? null) : null);
    return {
      symbol: a.symbol,
      name: (q as { shortName?: string } | undefined)?.shortName ?? a.name,
      category: a.category,
      price: (q?.regularMarketPrice as number | undefined) ?? null,
      change: (q?.regularMarketChange as number | undefined) ?? null,
      changePercent: (q?.regularMarketChangePercent as number | undefined) ?? null,
      marketCap: effectiveCap,
      volume: (q?.regularMarketVolume as number | undefined) ?? null,
    };
  });
}

async function refreshCache() {
  if (fetchInProgress) return;
  fetchInProgress = true;
  try {
    const data = await fetchPrices();
    cache = { data, fetchedAt: Date.now() };
    console.log(`[stocks] refreshed ${data.length} assets`);
  } catch (err) {
    console.error("[stocks] fetch error:", err);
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

export function getStocksCache(): StockQuote[] | null {
  return cache?.data ?? null;
}

export default router;
