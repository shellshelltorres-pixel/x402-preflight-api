import type { ChainConfig } from "../config/chains.js";
import { UpstreamHttpError, type FetchLike } from "../lib/http.js";
import { fetchDefiLlamaPrice } from "../providers/defillama.js";
import { fetchDexScreenerPairs, type NormalizedDexPair } from "../providers/dexscreener.js";
import { computeDexSpread } from "./scoring.js";

export interface DexSpreadReport {
  chain: string;
  chainId: number;
  address: string;
  symbol: string | null;
  poolCount: number;
  bestBuyPool: NormalizedDexPair | null;
  bestSellPool: NormalizedDexPair | null;
  grossSpreadPct: number;
  minBottleneckLiquidityUsd: number;
  oraclePriceUsd: number | null;
  oracleDeviationPct: number | null;
  isActionable: boolean;
  reason: string;
  pools: NormalizedDexPair[];
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  checkedAt: string;
}

export async function analyzeDexSpread(
  chain: ChainConfig,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<DexSpreadReport> {
  const normalized = address.toLowerCase();
  const [dexRes, llamaRes] = await Promise.allSettled([
    fetchDexScreenerPairs(chain.dexScreenerChainId, normalized, fetchImpl),
    fetchDefiLlamaPrice(chain.llamaPrefix, normalized, fetchImpl),
  ]);

  const sourcesSucceeded: string[] = [];
  const sourcesFailed: string[] = [];

  const pairs = dexRes.status === "fulfilled" ? dexRes.value : null;
  if (pairs !== null) sourcesSucceeded.push("dexscreener");
  else sourcesFailed.push("dexscreener");

  const llama = llamaRes.status === "fulfilled" ? llamaRes.value : null;
  if (llama !== null) sourcesSucceeded.push("defillama");
  else sourcesFailed.push("defillama");

  if (sourcesSucceeded.length === 0) {
    throw new UpstreamHttpError("All upstream DEX & oracle sources failed.", 502);
  }

  const safePairs = pairs ?? [];
  const spread = computeDexSpread({
    pairs: safePairs,
    oraclePriceUsd: llama?.priceUsd ?? null,
  });

  return {
    chain: chain.slug,
    chainId: chain.chainId,
    address: normalized,
    symbol: llama?.symbol ?? safePairs[0]?.baseSymbol ?? null,
    poolCount: spread.poolCount,
    bestBuyPool: spread.bestBuyPool,
    bestSellPool: spread.bestSellPool,
    grossSpreadPct: spread.grossSpreadPct,
    minBottleneckLiquidityUsd: spread.minBottleneckLiquidityUsd,
    oraclePriceUsd: spread.oraclePriceUsd,
    oracleDeviationPct: spread.oracleDeviationPct,
    isActionable: spread.isActionable,
    reason: spread.reason,
    pools: safePairs.slice(0, 8),
    sourcesSucceeded,
    sourcesFailed,
    checkedAt: new Date().toISOString(),
  };
}
