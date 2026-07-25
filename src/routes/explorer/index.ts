/**
 * GET /api/explorer/swaps?page=N&category=all|crypto|perps|stocks|rwas|etfs|commodities
 *
 * Stores every decoded Commoditex tx in postgres (explorer_txs).
 * Total count is always exact (COUNT(*)), never capped by Blockscout pages.
 * Background sync fetches all historical pages once, then polls for new txs every 30s.
 */

import { Router } from "express";
import pg from "pg";
import { toFunctionSelector, decodeFunctionData } from "viem";
import { CONTRACTS, SPOT_ROUTER_ABI, PERP_ROUTER_ABI } from "../../lib/chain";
import { getCryptoCache } from "../crypto/index";

const router = Router();
const pool   = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const BLOCKSCOUT = "https://robinhoodchain.blockscout.com/api/v2";
const PAGE_SIZE  = 10;

/* ── Selectors ───────────────────────────────────────────────── */

const SEL = {
  mintWithEth:        toFunctionSelector("mintWithEth(string,uint256)"),
  burnToEth:          toFunctionSelector("burnToEth(string,uint256,uint256)"),
  mint:               toFunctionSelector("mint(string,uint256,uint256)"),
  burn:               toFunctionSelector("burn(string,uint256,uint256)"),
  mintWithCollateral: toFunctionSelector("mintWithCollateral(string,address,uint256,uint256)"),
  burnToCollateral:   toFunctionSelector("burnToCollateral(string,uint256,address,uint256)"),
  swap:               toFunctionSelector("swap(string,string,uint256,uint256)"),
  openPosition:       toFunctionSelector("openPosition(string,uint256,uint8,bool)"),
  closePosition:      toFunctionSelector("closePosition(uint256)"),
  liquidate:          toFunctionSelector("liquidate(uint256)"),
  addMargin:          toFunctionSelector("addMargin(uint256,uint256)"),
};

type Category = "mint" | "burn" | "swap" | "perp";

const SELECTOR_MAP: Record<string, { category: Category; action: string }> = {
  [SEL.mintWithEth]:        { category: "mint", action: "ETH → Token"    },
  [SEL.burnToEth]:          { category: "burn", action: "Token → ETH"    },
  [SEL.mint]:               { category: "mint", action: "USDG → Token"   },
  [SEL.burn]:               { category: "burn", action: "Token → USDG"   },
  [SEL.mintWithCollateral]: { category: "mint", action: "ERC20 → Token"  },
  [SEL.burnToCollateral]:   { category: "burn", action: "Token → ERC20"  },
  [SEL.swap]:               { category: "swap", action: "Token → Token"  },
  [SEL.openPosition]:       { category: "perp", action: "Open Position"  },
  [SEL.closePosition]:      { category: "perp", action: "Close Position" },
  [SEL.liquidate]:          { category: "perp", action: "Liquidate"      },
  [SEL.addMargin]:          { category: "perp", action: "Add Margin"     },
};

/* ── Calldata decoder ────────────────────────────────────────── */

function decodeDetail(rawInput: string, method: string): string {
  try {
    const data    = rawInput as `0x${string}`;
    const spotAbi = SPOT_ROUTER_ABI as unknown as Parameters<typeof decodeFunctionData>[0]["abi"];
    const perpAbi = PERP_ROUTER_ABI as unknown as Parameters<typeof decodeFunctionData>[0]["abi"];

    if (method === SEL.mintWithEth)        { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `ETH → ${args[0]}`; }
    if (method === SEL.burnToEth)          { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `${args[0]} → ETH`; }
    if (method === SEL.mint)               { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `USDG → ${args[0]}`; }
    if (method === SEL.burn)               { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `${args[0]} → USDG`; }
    if (method === SEL.mintWithCollateral) { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `ERC20 → ${args[0]}`; }
    if (method === SEL.burnToCollateral)   { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `${args[0]} → ERC20`; }
    if (method === SEL.swap)               { const { args } = decodeFunctionData({ abi: spotAbi, data }); return `${args[0]} → ${args[1]}`; }
    if (method === SEL.openPosition) {
      const { args } = decodeFunctionData({ abi: perpAbi, data });
      return `${args[3] ? "Long" : "Short"} ${args[0]} ${args[2]}x`;
    }
    if (method === SEL.closePosition || method === SEL.liquidate || method === SEL.addMargin) {
      return SELECTOR_MAP[method]?.action ?? "";
    }
  } catch { /* fall through */ }
  return SELECTOR_MAP[method]?.action ?? "Unknown";
}

/* ── Blockscout fetch ────────────────────────────────────────── */

interface BsTx {
  hash:         string;
  from:         { hash: string };
  method:       string | null;
  raw_input:    string;
  timestamp:    string;
  status:       string | null;
  gas_used:     string | null;
  block_number: number;
  value:        string;
}

async function fetchBsPage(
  address: string,
  nextPageParams?: Record<string, unknown>,
): Promise<{ items: BsTx[]; next: Record<string, unknown> | null }> {
  let url = `${BLOCKSCOUT}/addresses/${address}/transactions?filter=to`;
  if (nextPageParams && Object.keys(nextPageParams).length) {
    url += `&${new URLSearchParams(Object.entries(nextPageParams).map(([k, v]) => [k, String(v)]))}`;
  }
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Blockscout ${res.status}`);
  const data = await res.json() as { items?: BsTx[]; next_page_params?: Record<string, unknown> | null };
  return { items: data.items ?? [], next: data.next_page_params ?? null };
}

/* ── Symbol → asset_category mapping ────────────────────────── */

const STOCKS = new Set(["NVDA","TSLA","AAPL","MSFT","META","AMZN","GOOGL","AMD","GME","COIN","PLTR","INTC","MU","SPCX","SNDK","HOOD","SGOV"]);
const ETFS   = new Set(["SPY","QQQ","TLT","GLD","IAU","VOO","USO","IWM","VNQ","EEM"]);
const COMMOD = new Set(["GOLD","SILVER","OIL","COPPER"]);
const RWAS   = new Set(["BUIDL","USDY","CFG","ONDO","MKR","USDG"]);

function symbolToAssetCategory(sym: string, txCategory: string): string {
  if (txCategory === "perp") return "perps";
  if (STOCKS.has(sym)) return "stocks";
  if (ETFS.has(sym))   return "etfs";
  if (COMMOD.has(sym)) return "commodities";
  if (RWAS.has(sym))   return "rwas";
  return "crypto";
}

function extractAssetSymbol(detail: string): string {
  // "ETH → AAPL" → AAPL  |  "AAPL → ETH" → AAPL  |  "Long BTC 5x" → BTC
  const skip = new Set(["ETH","USDG","ERC20","Token","Long","Short","Open","Close","Add","Liquidate"]);
  const parts = detail.split(/[ →]+/);
  return parts.find((p) => p.length > 0 && !skip.has(p)) ?? parts[0] ?? "ETH";
}

/* ── Upsert decoded txs into DB ──────────────────────────────── */

async function upsertTxs(rawItems: BsTx[]): Promise<number> {
  const rows = rawItems
    .map((tx) => {
      const method = tx.method;
      if (!method) return null;
      const info = SELECTOR_MAP[method];
      if (!info) return null;
      const detail = decodeDetail(tx.raw_input, method);
      const sym    = extractAssetSymbol(detail);
      return {
        hash:           tx.hash,
        from_addr:      tx.from.hash,
        category:       info.category,
        action:         info.action,
        detail,
        timestamp:      tx.timestamp,
        status:         tx.status === "ok" ? "ok" : "error",
        gas_used:       tx.gas_used ?? "0",
        block_number:   tx.block_number,
        value:          tx.value ?? "0",
        asset_category: symbolToAssetCategory(sym, info.category),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (!rows.length) return 0;

  const vals: unknown[] = [];
  const placeholders = rows.map((r, i) => {
    const b = i * 11;
    vals.push(r.hash, r.from_addr, r.category, r.action, r.detail, r.timestamp, r.status, r.gas_used, r.block_number, r.value, r.asset_category);
    return `($${b+1},$${b+2},$${b+3},$${b+4},$${b+5},$${b+6},$${b+7},$${b+8},$${b+9},$${b+10},$${b+11})`;
  });

  await pool.query(
    `INSERT INTO explorer_txs (hash,from_addr,category,action,detail,timestamp,status,gas_used,block_number,value,asset_category)
     VALUES ${placeholders.join(",")}
     ON CONFLICT (hash) DO NOTHING`,
    vals,
  );
  return rows.length;
}

/* ── Background sync ─────────────────────────────────────────── */

// Track per-contract: are we still fetching history?
const syncState: Record<string, { historyDone: boolean; nextPageParams: Record<string, unknown> | null }> = {};

async function syncContract(address: string, fullHistory = false): Promise<void> {
  if (!address || address.length < 5) return;
  if (!syncState[address]) syncState[address] = { historyDone: false, nextPageParams: null };

  const state = syncState[address];

  try {
    if (!state.historyDone || fullHistory) {
      // Fetch all remaining pages until done
      let next: Record<string, unknown> | null = state.nextPageParams;
      let pages = 0;
      do {
        const result = await fetchBsPage(address, next ?? undefined);
        await upsertTxs(result.items);
        next  = result.next;
        pages++;
        state.nextPageParams = next;
        if (!next) { state.historyDone = true; break; }
        // Small delay to avoid hammering Blockscout
        await new Promise((r) => setTimeout(r, 300));
      } while (next && pages < 50); // safety cap per cycle
    } else {
      // History done — only poll page 1 for new txs
      const { items } = await fetchBsPage(address);
      await upsertTxs(items);
    }
  } catch (err) {
    console.error(`[explorer] sync error for ${address}:`, err);
  }
}

async function runSync() {
  await Promise.all([
    syncContract(CONTRACTS.SPOT_ROUTER),
    syncContract(CONTRACTS.PERP_ROUTER),
  ]);
  const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM explorer_txs");
  console.log(`[explorer] DB total: ${rows[0].n} txs`);
}

// Initial sync on startup (async, don't block server start)
runSync().catch(console.error);

// Poll every 30s for new txs
setInterval(() => runSync().catch(console.error), 30_000);

/* ── Route handler — serves from DB ─────────────────────────── */

export interface SwapTx {
  hash:         string;
  from:         string;
  category:     Category;
  action:       string;
  detail:       string;
  timestamp:    string;
  status:       "ok" | "error";
  gas_used:     string;
  block_number: number;
  value:        string;
}

router.get("/swaps", async (req, res) => {
  try {
    const page     = Math.max(1, parseInt((req.query.page as string) || "1", 10));
    const category = (req.query.category as string) || "all";
    const offset   = (page - 1) * PAGE_SIZE;

    const catFilter = category === "all" ? "" : `WHERE asset_category = $1`;
    const catParams = category === "all" ? [] : [category];

    // Exact total from DB
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM explorer_txs ${catFilter}`,
      catParams,
    );
    const total      = countRes.rows[0].n as number;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    // Paginated rows
    const dataRes = await pool.query(
      `SELECT hash, from_addr, category, asset_category, action, detail, timestamp, status, gas_used, block_number, value
       FROM explorer_txs
       ${catFilter}
       ORDER BY timestamp DESC
       LIMIT $${catParams.length + 1} OFFSET $${catParams.length + 2}`,
      [...catParams, PAGE_SIZE, offset],
    );

    const items: SwapTx[] = dataRes.rows.map((r) => ({
      hash:           r.hash,
      from:           r.from_addr,
      category:       r.category,
      asset_category: r.asset_category ?? "crypto",
      action:       r.action,
      detail:       r.detail,
      timestamp:    r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp),
      status:       r.status,
      gas_used:     r.gas_used,
      block_number: r.block_number,
      value:        r.value,
    }));

    // Volume in USD from all rows in DB (any category filter respected)
    const volRes = await pool.query(
      `SELECT COALESCE(SUM(value::numeric), 0) AS total_wei FROM explorer_txs ${catFilter}`,
      catParams,
    );
    const volumeEth = Number(volRes.rows[0].total_wei) / 1e18;
    const ethPrice  = getCryptoCache()?.find((q) => q.symbol === "ETH")?.price ?? null;
    const volumeUsd = ethPrice != null ? parseFloat((volumeEth * ethPrice).toFixed(2)) : null;

    // historyDone when both contracts have no more pages left
    const historyDone =
      (syncState[CONTRACTS.SPOT_ROUTER]?.historyDone ?? false) &&
      (syncState[CONTRACTS.PERP_ROUTER]?.historyDone ?? false);

    res.json({
      items,
      page,
      totalPages,
      total,
      hasMore: !historyDone,
      stats: {
        totalTxns: total,
        volumeEth: parseFloat(volumeEth.toFixed(4)),
        volumeUsd,
      },
    });
  } catch (err) {
    console.error("[explorer] error:", err);
    res.status(500).json({ error: String(err) });
  }
});

export default router;
