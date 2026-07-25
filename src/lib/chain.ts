/**
 * Robinhood Chain (Chain ID 4663) — viem client factory and contract registry.
 * Uses ALCHEMY_RPC_URL env var if set, else falls back to public RPC.
 */
import { createPublicClient, createWalletClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const robinhoodChain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        process.env.ALCHEMY_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com",
      ],
    },
  },
  blockExplorers: {
    default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" },
  },
});

export function getPublicClient() {
  return createPublicClient({
    chain: robinhoodChain,
    transport: http(robinhoodChain.rpcUrls.default.http[0], { timeout: 15_000 }),
  });
}

export function getWalletClient(privateKey: `0x${string}`) {
  const account = privateKeyToAccount(privateKey);
  return {
    account,
    walletClient: createWalletClient({
      account,
      chain: robinhoodChain,
      transport: http(robinhoodChain.rpcUrls.default.http[0], { timeout: 15_000 }),
    }),
  };
}

/** Robinhood Chain contract addresses — set via env vars after deployment. */
export const CONTRACTS = {
  WETH:         "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as `0x${string}`,
  USDE:         "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34" as `0x${string}`,
  USDG:         "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as `0x${string}`,
  SPOT_FACTORY: (process.env.SPOT_FACTORY_ADDRESS ?? "") as `0x${string}`,
  SPOT_ROUTER:  (process.env.SPOT_ROUTER_ADDRESS  ?? "") as `0x${string}`,
  PERP_ORACLE:  (process.env.PERP_ORACLE_ADDRESS  ?? "") as `0x${string}`,
  PERP_NFT:     (process.env.PERP_NFT_ADDRESS     ?? "") as `0x${string}`,
  PERP_ROUTER:  (process.env.PERP_ROUTER_ADDRESS  ?? "") as `0x${string}`,
} as const;

/** Returns true when the spot contracts have been deployed. */
export function isSpotDeployed(): boolean {
  return CONTRACTS.SPOT_FACTORY.length > 5 && CONTRACTS.SPOT_ROUTER.length > 5;
}

/** Returns true when the perp contracts have been deployed. */
export function isPerpDeployed(): boolean {
  return CONTRACTS.PERP_ORACLE.length > 5 && CONTRACTS.PERP_ROUTER.length > 5;
}

/**
 * Resolve a spot asset's on-chain ERC-20 address from the factory.
 * Prefers the static address in tokens.ts; falls back to an on-chain read.
 * Returns null if the factory isn't deployed or the symbol isn't registered.
 */
export async function resolveSpotTokenAddress(
  symbol: string,
  hintAddress?: string | null,
): Promise<`0x${string}` | null> {
  const ZERO = "0x0000000000000000000000000000000000000000";
  if (hintAddress && hintAddress !== "native" && hintAddress !== null && hintAddress !== ZERO) {
    return hintAddress as `0x${string}`;
  }
  if (!isSpotDeployed()) return null;
  try {
    const addr = await getPublicClient().readContract({
      address: CONTRACTS.SPOT_FACTORY,
      abi:     SPOT_FACTORY_ABI,
      functionName: "tokenAddress",
      args: [symbol],
    }) as `0x${string}`;
    return addr && addr !== ZERO ? addr : null;
  } catch {
    return null;
  }
}

// ── ERC-20 minimal ABI ────────────────────────────────────────────────────────

export const ERC20_ABI = [
  { name: "balanceOf",  type: "function", stateMutability: "view",       inputs: [{ name: "account",  type: "address" }],                                                                     outputs: [{ type: "uint256" }] },
  { name: "decimals",   type: "function", stateMutability: "view",       inputs: [],                                                                                                            outputs: [{ type: "uint8"   }] },
  { name: "symbol",     type: "function", stateMutability: "view",       inputs: [],                                                                                                            outputs: [{ type: "string"  }] },
  { name: "allowance",  type: "function", stateMutability: "view",       inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }],                                   outputs: [{ type: "uint256" }] },
  { name: "approve",    type: "function", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }],                                  outputs: [{ type: "bool"    }] },
  { name: "transfer",   type: "function", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }],                                       outputs: [{ type: "bool"    }] },
  { name: "transferFrom", type: "function", stateMutability: "nonpayable", inputs: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool"    }] },
] as const;

// ── WETH ABI ──────────────────────────────────────────────────────────────────

export const WETH_ABI = [
  ...ERC20_ABI,
  { name: "deposit",  type: "function", stateMutability: "payable",    inputs: [],                                  outputs: [] },
  { name: "withdraw", type: "function", stateMutability: "nonpayable", inputs: [{ name: "wad", type: "uint256" }], outputs: [] },
] as const;

// ── CommoditexAssetFactory ABI ───────────────────────────────────────────────────

export const SPOT_FACTORY_ABI = [
  {
    name: "deployToken",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "symbol_", type: "string"  },
      { name: "name_",   type: "string"  },
      { name: "router_", type: "address" },
    ],
    outputs: [{ name: "addr", type: "address" }],
  },
  {
    name: "setPrice",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "symbol_", type: "string" }, { name: "price_", type: "uint256" }],
    outputs: [],
  },
  {
    name: "setPrices",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "symbols_", type: "string[]" }, { name: "prices_", type: "uint256[]" }],
    outputs: [],
  },
  {
    name: "getPrice",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "symbol_", type: "string" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "prices",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "", type: "string" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "tokenAddress",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "", type: "string" }],
    outputs: [{ type: "address" }],
  },
  {
    name: "allSymbols",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string[]" }],
  },
  {
    name: "assetCount",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

// ── CommoditexSpotRouter ABI ─────────────────────────────────────────────────────

export const SPOT_ROUTER_ABI = [
  // ── USDG canonical ──
  { name: "mint",  type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "symbol", type: "string" }, { name: "usdgAmount", type: "uint256" }, { name: "minTokenOut", type: "uint256" }],
    outputs: [{ name: "tokenOut", type: "uint256" }] },
  { name: "burn",  type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "symbol", type: "string" }, { name: "tokenAmount", type: "uint256" }, { name: "minUsdgOut", type: "uint256" }],
    outputs: [{ name: "usdgOut", type: "uint256" }] },
  { name: "quoteMint", type: "function", stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }, { name: "usdgAmount", type: "uint256" }],
    outputs: [{ name: "tokenOut", type: "uint256" }] },
  { name: "quoteBurn", type: "function", stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }, { name: "tokenAmount", type: "uint256" }],
    outputs: [{ name: "usdgOut", type: "uint256" }] },

  // ── Multi-collateral ERC-20 (WETH, USDE, etc.) ──
  { name: "mintWithCollateral", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "assetSymbol", type: "string" }, { name: "collateralToken", type: "address" }, { name: "collateralAmount", type: "uint256" }, { name: "minAssetOut", type: "uint256" }],
    outputs: [{ name: "assetOut", type: "uint256" }] },
  { name: "burnToCollateral", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "assetSymbol", type: "string" }, { name: "assetAmount", type: "uint256" }, { name: "collateralToken", type: "address" }, { name: "minCollateralOut", type: "uint256" }],
    outputs: [{ name: "collateralOut", type: "uint256" }] },
  { name: "quoteMintWithCollateral", type: "function", stateMutability: "view",
    inputs: [{ name: "assetSymbol", type: "string" }, { name: "collateralToken", type: "address" }, { name: "collateralAmount", type: "uint256" }],
    outputs: [{ name: "assetOut", type: "uint256" }] },
  { name: "quoteBurnToCollateral", type: "function", stateMutability: "view",
    inputs: [{ name: "assetSymbol", type: "string" }, { name: "assetAmount", type: "uint256" }, { name: "collateralToken", type: "address" }],
    outputs: [{ name: "collateralOut", type: "uint256" }] },

  // ── Native ETH ──
  { name: "mintWithEth", type: "function", stateMutability: "payable",
    inputs: [{ name: "symbol", type: "string" }, { name: "minAssetOut", type: "uint256" }],
    outputs: [{ name: "assetOut", type: "uint256" }] },
  { name: "burnToEth", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "symbol", type: "string" }, { name: "assetAmount", type: "uint256" }, { name: "minEthOut", type: "uint256" }],
    outputs: [{ name: "ethOut", type: "uint256" }] },
  { name: "quoteMintWithEth", type: "function", stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }, { name: "ethAmount", type: "uint256" }],
    outputs: [{ name: "assetOut", type: "uint256" }] },
  { name: "quoteBurnToEth", type: "function", stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }, { name: "assetAmount", type: "uint256" }],
    outputs: [{ name: "ethOut", type: "uint256" }] },

  // ── Atomic asset-to-asset swap ──
  { name: "swap", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "fromSymbol", type: "string" }, { name: "toSymbol", type: "string" }, { name: "fromAmount", type: "uint256" }, { name: "minToOut", type: "uint256" }],
    outputs: [{ name: "toOut", type: "uint256" }] },
  { name: "quoteSwap", type: "function", stateMutability: "view",
    inputs: [{ name: "fromSymbol", type: "string" }, { name: "toSymbol", type: "string" }, { name: "fromAmount", type: "uint256" }],
    outputs: [{ name: "toOut", type: "uint256" }] },

  // ── Admin / view ──
  { name: "addCollateral", type: "function", stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }, { name: "priceSymbol", type: "string" }],
    outputs: [] },
  { name: "isCollateral", type: "function", stateMutability: "view",
    inputs: [{ name: "token", type: "address" }], outputs: [{ type: "bool" }] },
  { name: "vaultBalance", type: "function", stateMutability: "view",
    inputs: [], outputs: [{ type: "uint256" }] },
  { name: "vaultEthBalance", type: "function", stateMutability: "view",
    inputs: [], outputs: [{ type: "uint256" }] },
  { name: "vaultCollateralBalance", type: "function", stateMutability: "view",
    inputs: [{ name: "collateralToken", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

// ── CommoditexPerpOracle ABI ─────────────────────────────────────────────────────

export const PERP_ORACLE_ABI = [
  {
    name: "updateMarketData",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "symbol",      type: "string"  },
      { name: "markPrice_",  type: "uint256" },
      { name: "fundingRate_",type: "int256"  },
    ],
    outputs: [],
  },
  {
    name: "batchUpdateMarketData",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "symbols_",      type: "string[]"  },
      { name: "markPrices_",   type: "uint256[]" },
      { name: "fundingRates_", type: "int256[]"  },
    ],
    outputs: [],
  },
  {
    name: "getMarkPrice",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "getFundingRate",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }],
    outputs: [{ type: "int256" }],
  },
  {
    name: "getRawMarketData",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "symbol", type: "string" }],
    outputs: [
      { name: "markPrice",   type: "uint256" },
      { name: "fundingRate", type: "int256"  },
      { name: "updatedAt",   type: "uint256" },
    ],
  },
] as const;

// ── CommoditexPerpNFT ABI ────────────────────────────────────────────────────────

export const PERP_NFT_ABI = [
  {
    name: "tokensOfOwner",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256[]" }],
  },
  {
    name: "getPosition",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{
      type: "tuple",
      components: [
        { name: "asset",        type: "string"  },
        { name: "size",         type: "uint256" },
        { name: "isLong",       type: "bool"    },
        { name: "leverage",     type: "uint8"   },
        { name: "entryPrice",   type: "uint256" },
        { name: "margin",       type: "uint256" },
        { name: "entryFunding", type: "int256"  },
        { name: "openedAt",     type: "uint256" },
      ],
    }],
  },
  {
    name: "ownerOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "address" }],
  },
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "tokenURI",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "string" }],
  },
] as const;

// ── CommoditexPerpRouter ABI ─────────────────────────────────────────────────────

export const PERP_ROUTER_ABI = [
  {
    name: "openPosition",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "asset",       type: "string"  },
      { name: "usdgMargin",  type: "uint256" },
      { name: "leverage",    type: "uint8"   },
      { name: "isLong",      type: "bool"    },
    ],
    outputs: [{ name: "tokenId", type: "uint256" }],
  },
  {
    name: "closePosition",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [],
  },
  {
    name: "liquidate",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [],
  },
  {
    name: "addMargin",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "tokenId", type: "uint256" }, { name: "additionalUsdg", type: "uint256" }],
    outputs: [],
  },
  {
    name: "getLiquidationPrice",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "uint256" }],
  },
  {
    name: "vaultBalance",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;
