import type { ChainConfig } from "../config/chains.js";
import { UpstreamHttpError, type FetchLike } from "../lib/http.js";
import { fetchDefiLlamaPricesBatch } from "../providers/defillama.js";
import { fetchDexScreenerPairs } from "../providers/dexscreener.js";
import { fetchGoPlusTokenSecurity } from "../providers/goplus.js";
import { fetchHoneypotCheck } from "../providers/honeypot.js";
import { fetchChainGasSnapshot, fetchTokenBytecodeInfo } from "../providers/rpc.js";
import {
  computeDexSpread,
  computeGasCostEstimates,
  computeTokenRisk,
  computeTradePreflight,
  type RiskVerdict,
  type TradePreflightVerdict,
} from "./scoring.js";

export interface TradePreflightReport {
  chain: string;
  chainId: number;
  address: string;
  symbol: string | null;
  amountUsd: number;
  maxSlippagePct: number;
  verdict: TradePreflightVerdict;
  safetyVerdict: RiskVerdict;
  riskScore: number;
  isHoneypot: boolean;
  buyTaxPct: number | null;
  sellTaxPct: number | null;
  liquidityUsd: number;
  oraclePriceUsd: number | null;
  oracleDeviationPct: number | null;
  grossSpreadPct: number;
  gasPriceGwei: number | null;
  estimatedPriceImpactPct: number | null;
  estimatedRoundTripCostPct: number | null;
  swapGasUsd: number | null;
  gasCostPctOfTrade: number | null;
  maxSafeTradeUsd: number;
  recommendedDex: string | null;
  recommendedPairAddress: string | null;
  blockReasons: string[];
  warnings: string[];
  flags: string[];
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  checkedAt: string;
}

export async function analyzeTradePreflight(
  chain: ChainConfig,
  address: string,
  amountUsd: number,
  maxSlippagePct: number,
  fetchImpl: FetchLike = fetch
): Promise<TradePreflightReport> {
  const normalized = address.toLowerCase();
  const tokenKey = `${chain.llamaPrefix}:${normalized}`;

  const [goplusRes, honeypotRes, dexRes, rpcRes, llamaRes, gasRes] = await Promise.allSettled([
    fetchGoPlusTokenSecurity(chain.chainId, normalized, fetchImpl),
    fetchHoneypotCheck(chain.chainId, normalized, fetchImpl),
    fetchDexScreenerPairs(chain.dexScreenerChainId, normalized, fetchImpl),
    fetchTokenBytecodeInfo(chain.rpcUrl, normalized, fetchImpl),
    fetchDefiLlamaPricesBatch([tokenKey, chain.nativeLlamaKey], fetchImpl),
    fetchChainGasSnapshot(chain.rpcUrl, fetchImpl),
  ]);

  const sourcesSucceeded: string[] = [];
  const sourcesFailed: string[] = [];

  const goplus = goplusRes.status === "fulfilled" ? goplusRes.value : null;
  if (goplus) sourcesSucceeded.push("goplus");
  else sourcesFailed.push("goplus");

  const honeypot = honeypotRes.status === "fulfilled" ? honeypotRes.value : null;
  if (honeypot) sourcesSucceeded.push("honeypot.is");
  else sourcesFailed.push("honeypot.is");

  const pairs = dexRes.status === "fulfilled" ? dexRes.value : null;
  if (pairs !== null) sourcesSucceeded.push("dexscreener");
  else sourcesFailed.push("dexscreener");

  const rpc = rpcRes.status === "fulfilled" ? rpcRes.value : null;
  if (rpc) sourcesSucceeded.push("rpc");
  else sourcesFailed.push("rpc");

  const coreSucceededCount = sourcesSucceeded.length;

  const llamaMap = llamaRes.status === "fulfilled" ? llamaRes.value : null;
  if (llamaMap) sourcesSucceeded.push("defillama");
  else sourcesFailed.push("defillama");

  const gas = gasRes.status === "fulfilled" ? gasRes.value : null;
  if (gas) sourcesSucceeded.push("rpc_gas");
  else sourcesFailed.push("rpc_gas");

  if (coreSucceededCount === 0 && !llamaMap) {
    throw new UpstreamHttpError("All upstream preflight sources failed.", 502);
  }

  const safePairs = pairs ?? [];
  const tokenRisk = computeTokenRisk({
    goplus,
    honeypot,
    pairs: safePairs,
    rpc,
    sourcesSucceededCount: coreSucceededCount,
  });

  const tokenPriceEntry = llamaMap?.[tokenKey];
  const nativePriceEntry = llamaMap?.[chain.nativeLlamaKey];
  const oraclePriceUsd = tokenPriceEntry?.priceUsd ?? null;
  const nativePriceUsd = nativePriceEntry?.priceUsd ?? null;

  const spread = computeDexSpread({
    pairs: safePairs,
    oraclePriceUsd,
  });

  const gasEstimates = gas
    ? computeGasCostEstimates(gas.gasPriceWei, nativePriceUsd)
    : { erc20TransferUsd: null, dexSwapUsd: null, complexArbUsd: null };

  const deepestPool = safePairs[0] ?? null;
  const execution = computeTradePreflight({
    tokenRisk,
    spread,
    deepestPool,
    amountUsd,
    maxSlippagePct,
    swapGasUsd: gasEstimates.dexSwapUsd,
  });

  return {
    chain: chain.slug,
    chainId: chain.chainId,
    address: normalized,
    symbol:
      goplus?.tokenSymbol ??
      honeypot?.tokenSymbol ??
      tokenPriceEntry?.symbol ??
      deepestPool?.baseSymbol ??
      null,
    amountUsd,
    maxSlippagePct,
    verdict: execution.verdict,
    safetyVerdict: tokenRisk.verdict,
    riskScore: tokenRisk.riskScore,
    isHoneypot: tokenRisk.isHoneypot,
    buyTaxPct: tokenRisk.buyTaxPct,
    sellTaxPct: tokenRisk.sellTaxPct,
    liquidityUsd: tokenRisk.liquidityUsd,
    oraclePriceUsd: spread.oraclePriceUsd,
    oracleDeviationPct: spread.oracleDeviationPct,
    grossSpreadPct: spread.grossSpreadPct,
    gasPriceGwei: gas ? gas.gasPriceGwei : null,
    estimatedPriceImpactPct: execution.estimatedPriceImpactPct,
    estimatedRoundTripCostPct: execution.estimatedRoundTripCostPct,
    swapGasUsd: execution.swapGasUsd,
    gasCostPctOfTrade: execution.gasCostPctOfTrade,
    maxSafeTradeUsd: execution.maxSafeTradeUsd,
    recommendedDex: execution.recommendedDex,
    recommendedPairAddress: execution.recommendedPairAddress,
    blockReasons: execution.blockReasons,
    warnings: execution.warnings,
    flags: tokenRisk.flags,
    sourcesSucceeded,
    sourcesFailed,
    checkedAt: new Date().toISOString(),
  };
}
