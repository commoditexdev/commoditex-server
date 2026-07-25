/**
 * /api/logos/:symbol
 *
 * Logos are downloaded once and stored permanently in PostgreSQL (BYTEA).
 * No refresh ever — if a logo is in the DB, it is served forever.
 * Price data stays realtime via separate /api/crypto and /api/stocks routes.
 */

import { Router } from "express";
import pg from "pg";

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env["DATABASE_URL"] });

// ─── Master logo source map ────────────────────────────────────────────────
// All known symbols and where to download their logo from.
// CoinGecko CDN for crypto, synthfinance.com for stocks/ETFs.

const LOGO_SOURCES: Record<string, string> = {
  // ── Spot / Crypto ──────────────────────────────────────────────────────
  BTC:   "https://assets.coingecko.com/coins/images/1/small/bitcoin.png",
  ETH:   "https://assets.coingecko.com/coins/images/279/small/ethereum.png",
  SOL:   "https://assets.coingecko.com/coins/images/4128/small/solana.png",
  BNB:   "https://assets.coingecko.com/coins/images/825/small/bnb-icon2_2x.png",
  XRP:   "https://assets.coingecko.com/coins/images/44/small/xrp-symbol-white-128.png",
  ADA:   "https://assets.coingecko.com/coins/images/975/small/cardano.png",
  AVAX:  "https://assets.coingecko.com/coins/images/12559/small/Avalanche_Circle_RedWhite_Trans.png",
  SUI:   "https://assets.coingecko.com/coins/images/26375/small/sui_asset.jpeg",
  LINK:  "https://assets.coingecko.com/coins/images/877/small/chainlink-new-logo.png",
  LTC:   "https://assets.coingecko.com/coins/images/2/small/litecoin.png",
  // ── Perps underlyings ──────────────────────────────────────────────────
  DYDX:  "https://assets.coingecko.com/coins/images/17500/small/hjnIm9bV.jpg",
  SNX:   "https://assets.coingecko.com/coins/images/3406/small/SNX.png",
  PERP:  "https://assets.coingecko.com/coins/images/12381/small/60d18e06844a844ad75901a9_mark_only_03.png",
  JOE:   "https://assets.coingecko.com/coins/images/17569/small/traderjoe.png",
  // spothq/cryptocurrency-icons for tokens where CoinGecko CDN is blocked
  APEX:  "https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/apex.png",
  // ── RWAs — CoinPaprika CDN (CoinGecko 403'd these) ────────────────────
  HOOD:  "https://financialmodelingprep.com/image-stock/HOOD.png",
  ONDO:  "https://assets.coingecko.com/coins/images/26580/small/ONDO.png",
  MKR:   "https://assets.coingecko.com/coins/images/1364/small/Mark_Maker.png",
  PRO:   "https://assets.coingecko.com/coins/images/869/small/propy.png",
  BUIDL: "https://static.coinpaprika.com/coin/buidl-blackrock-usd-institutional-digital-liquidity-fund/logo.png",
  USDY:  "https://static.coinpaprika.com/coin/usdy-ondo-us-dollar-yield/logo.png",
  CFG:   "https://static.coinpaprika.com/coin/cfg-centrifuge/logo.png",
  MPL:   "https://static.coinpaprika.com/coin/mpl-maple-finance/logo.png",
  GFI:   "https://static.coinpaprika.com/coin/gfi-goldfinch/logo.png",
  CTC:   "https://static.coinpaprika.com/coin/ctc-creditcoin/logo.png",
  TRU:   "https://static.coinpaprika.com/coin/tru-truefi/logo.png",
  MCB:   "https://static.coinpaprika.com/coin/mcb-mcdex/logo.png",
  // ── Commodities ────────────────────────────────────────────────────────
  PAXG:  "https://assets.coingecko.com/coins/images/9519/small/paxg.PNG",
  XAUT:  "https://assets.coingecko.com/coins/images/10481/small/Tether_Gold.png",
  KAU:   "https://static.coinpaprika.com/coin/kau-kinesis-gold/logo.png",
  KAG:   "https://static.coinpaprika.com/coin/kag-kinesis-silver/logo.png",
  DGLD:       "https://s2.coinmarketcap.com/static/img/coins/64x64/10726.png",
  PAXSILVER:  "https://coin-images.coingecko.com/coins/images/102172552/large/XAGM_icon.png",
  WTION:      "https://static.coinpaprika.com/coin/oil-petroleum/logo.png",
  COPPERON:   "https://financialmodelingprep.com/image-stock/CPER.png",
  SLV:        "https://coin-images.coingecko.com/coins/images/102174120/large/0x411efb0e7f985935daec3d4c3ebaea0d0ad7d89f.png",
  // ── Misc crypto used elsewhere ─────────────────────────────────────────
  UNI:    "https://assets.coingecko.com/coins/images/12504/small/uniswap-uni.png",
  AAVE:   "https://assets.coingecko.com/coins/images/12645/small/AAVE.png",
  DOGE:   "https://assets.coingecko.com/coins/images/5/small/dogecoin.png",
  DOT:    "https://assets.coingecko.com/coins/images/12171/small/polkadot.png",
  MATIC:  "https://assets.coingecko.com/coins/images/4713/small/matic-token-icon.png",
  ARB:    "https://assets.coingecko.com/coins/images/16547/small/photo_2023-03-29_21.47.00.jpeg",
  OP:     "https://assets.coingecko.com/coins/images/25244/small/Optimism.png",
  NEAR:   "https://assets.coingecko.com/coins/images/10365/small/near.jpg",
  INJ:    "https://assets.coingecko.com/coins/images/12882/small/Secondary_Symbol.png",
  APT:    "https://assets.coingecko.com/coins/images/26455/small/aptos_round.png",
  TIA:    "https://assets.coingecko.com/coins/images/31967/small/tia.jpg",
  WIF:    "https://assets.coingecko.com/coins/images/33566/small/dogwifhat.jpg",
  HYPE:   "https://static.coinpaprika.com/coin/hype-hyperliquid/logo.png",
  PENDLE: "https://assets.coingecko.com/coins/images/15069/small/Pendle_Logo_Normal-03.png",
  ENA:    "https://assets.coingecko.com/coins/images/36530/small/ethena.png",
  USDC:  "https://assets.coingecko.com/coins/images/6319/small/USD_Coin_icon.png",
  USDT:  "https://assets.coingecko.com/coins/images/325/small/Tether.png",
  // ── Tokenized Stocks — financialmodelingprep.com (no auth, works) ──────
  MSTR:  "https://financialmodelingprep.com/image-stock/MSTR.png",
  COIN:  "https://financialmodelingprep.com/image-stock/COIN.png",
  HIMS:  "https://financialmodelingprep.com/image-stock/HIMS.png",
  TSLA:  "https://financialmodelingprep.com/image-stock/TSLA.png",
  NVDA:  "https://financialmodelingprep.com/image-stock/NVDA.png",
  AAPL:  "https://financialmodelingprep.com/image-stock/AAPL.png",
  MSFT:  "https://financialmodelingprep.com/image-stock/MSFT.png",
  META:  "https://financialmodelingprep.com/image-stock/META.png",
  AMZN:  "https://financialmodelingprep.com/image-stock/AMZN.png",
  GOOGL: "https://financialmodelingprep.com/image-stock/GOOGL.png",
  AMD:   "https://financialmodelingprep.com/image-stock/AMD.png",
  GME:   "https://financialmodelingprep.com/image-stock/GME.png",
  PLTR:  "https://financialmodelingprep.com/image-stock/PLTR.png",
  INTC:  "https://financialmodelingprep.com/image-stock/INTC.png",
  MU:    "https://financialmodelingprep.com/image-stock/MU.png",
  SNDK:  "https://financialmodelingprep.com/image-stock/SNDK.png",
  SPCX:  "https://financialmodelingprep.com/image-stock/SPCX.png",
  SGOV:  "https://financialmodelingprep.com/image-stock/SGOV.png",
  // ── ETFs ───────────────────────────────────────────────────────────────
  SPY:   "https://financialmodelingprep.com/image-stock/SPY.png",
  QQQ:   "https://financialmodelingprep.com/image-stock/QQQ.png",
  TLT:   "https://financialmodelingprep.com/image-stock/TLT.png",
  GLD:   "https://financialmodelingprep.com/image-stock/GLD.png",
  IAU:   "https://financialmodelingprep.com/image-stock/IAU.png",
  VOO:   "https://financialmodelingprep.com/image-stock/VOO.png",
  USO:   "https://financialmodelingprep.com/image-stock/USO.png",
  IWM:   "https://financialmodelingprep.com/image-stock/IWM.png",
  VNQ:   "https://financialmodelingprep.com/image-stock/VNQ.png",
  EEM:   "https://financialmodelingprep.com/image-stock/EEM.png",
  // ── Commodity tokens (exact symbols used in tokens.ts) ─────────────────
  GOLD:   "https://assets.coingecko.com/coins/images/9519/small/paxg.PNG",
  SILVER: "https://coin-images.coingecko.com/coins/images/102172552/large/XAGM_icon.png",
  OIL:    "https://financialmodelingprep.com/image-stock/USO.png",
  COPPER: "https://financialmodelingprep.com/image-stock/CPER.png",
  // ── Stablecoins & base tokens ──────────────────────────────────────────
  WETH:  "https://assets.coingecko.com/coins/images/2518/small/weth.png",
};

// ─── Detect content-type from response ────────────────────────────────────

function detectContentType(buf: Buffer, responseContentType: string | null): string {
  // Check magic bytes
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf[0] === 0x47 && buf[1] === 0x49) return "image/gif";
  if (buf.slice(0, 4).toString() === "<svg" || buf.slice(0, 5).toString() === "<?xml") return "image/svg+xml";
  // Fallback to response header
  if (responseContentType) {
    const ct = responseContentType.split(";")[0].trim();
    if (ct.startsWith("image/")) return ct;
  }
  return "image/png";
}

// ─── Download one logo ─────────────────────────────────────────────────────

async function downloadLogo(symbol: string, url: string): Promise<{ data: Buffer; contentType: string } | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(12_000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; Commoditex/1.0)" },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) return null; // too small = error page
    const contentType = detectContentType(buf, res.headers.get("content-type"));
    return { data: buf, contentType };
  } catch {
    return null;
  }
}

// ─── SVG fallback logos for tokens with no public CDN ─────────────────────
// Each gets a distinct color so they look intentional, not broken.

// SVG logos for custom/internal tokens with no public CDN image.
const SVG_LOGOS: Record<string, { bg: string; text: string; label: string }> = {
  // USDG: Commoditex Global Dollar stablecoin — brand green
  USDG: { bg: "#0d2e14", text: "#39ff14", label: "$G" },
  // USDE: Ethena USDe — dark purple brand color
  USDE: { bg: "#1a0a2e", text: "#a78bfa", label: "eU" },
};

function makeSvgLogo(label: string, bg: string, text: string): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <circle cx="32" cy="32" r="32" fill="${bg}"/>
  <text x="32" y="38" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="bold" fill="${text}">${label}</text>
</svg>`;
  return Buffer.from(svg, "utf8");
}

// ─── Seed: download all missing logos into DB (runs once at startup) ───────

export async function seedLogos(): Promise<void> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ symbol: string }>(
      "SELECT symbol FROM asset_logos"
    );
    const existing = new Set(rows.map((r) => r.symbol));

    // Insert SVG logos for custom tokens first
    for (const [symbol, def] of Object.entries(SVG_LOGOS)) {
      if (!existing.has(symbol)) {
        const buf = makeSvgLogo(def.label, def.bg, def.text);
        await client.query(
          `INSERT INTO asset_logos (symbol, image_data, content_type, fetched_at)
           VALUES ($1, $2, $3, now()) ON CONFLICT (symbol) DO NOTHING`,
          [symbol, buf, "image/svg+xml"]
        );
        existing.add(symbol);
      }
    }

    const missing = Object.keys(LOGO_SOURCES).filter((s) => !existing.has(s));

    if (missing.length === 0) {
      console.log("[logos] all logos already in DB, skipping seed");
      return;
    }

    console.log(`[logos] seeding ${missing.length} missing logos...`);

    // Download in small batches to avoid hammering CDNs
    const BATCH = 5;
    let ok = 0;
    let fail = 0;
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      await Promise.all(
        batch.map(async (symbol) => {
          const url = LOGO_SOURCES[symbol]!;
          const result = await downloadLogo(symbol, url);
          if (!result) {
            console.warn(`[logos] failed to download ${symbol} from ${url}`);
            fail++;
            return;
          }
          await client.query(
            `INSERT INTO asset_logos (symbol, image_data, content_type, fetched_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (symbol) DO NOTHING`,
            [symbol, result.data, result.contentType]
          );
          ok++;
        })
      );
      // Small pause between batches
      await new Promise((r) => setTimeout(r, 200));
    }
    console.log(`[logos] seeded: ${ok} ok, ${fail} failed`);
  } finally {
    client.release();
  }
}

// ─── Router ────────────────────────────────────────────────────────────────

const router = Router();

router.get("/:symbol", async (req, res) => {
  const symbol = (req.params["symbol"] ?? "").toUpperCase().replace(/-PERP$/, "").replace(/-USD$/, "");
  if (!symbol) { res.status(400).end(); return; }

  try {
    const { rows } = await pool.query<{ image_data: Buffer; content_type: string }>(
      "SELECT image_data, content_type FROM asset_logos WHERE symbol = $1",
      [symbol]
    );
    if (rows.length === 0) { res.status(404).end(); return; }

    const row = rows[0]!;
    res.set({
      "Content-Type": row.content_type,
      "Cache-Control": "public, max-age=86400",
    });
    res.send(row.image_data);
  } catch (err) {
    res.status(500).end();
  }
});

export default router;
