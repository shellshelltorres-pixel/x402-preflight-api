import type { ChainConfig } from "../config/chains.js";
import { UpstreamHttpError, type FetchLike } from "../lib/http.js";
import { fetchDefiLlamaPricesBatch } from "../providers/defillama.js";
import { fetchDexScreenerPairsBatch } from "../providers/dexscreener.js";
import { fetchGoPlusTokenSecurityBatch } from "../providers/goplus.js";
import { computeTokenRisk, type RiskVerdict } from "./scoring.js";

export interface TokenBatchItem {
  address: string;
  symbol: string | null;
  name: string | null;
  verdict: RiskVerdict;
  riskScore: number;
  isHoneypot: boolean;
  buyTaxPct: number | null;
  sellTaxPct: number | null;
  priceUsd: number | null;
  liquidityUsd: number;
  volume24hUsd: number;
  poolCount: number;
  flags: string[];
}

export interface TokenBatchReport {
  chain: string;
  chainId: number;
  requestedCount: number;
  safeCount: number;
  cautionCount: number;
  dangerCount: number;
  rankedTokens: TokenBatchItem[];
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  checkedAt: string;
}

export async function analyzeTokenBatch(
  chain: ChainConfig,
  addresses: string[],
  fetchImpl: FetchLike = fetch
): Promise<TokenBatchReport> {
  const normalizedAddresses = addresses.map((a) => a.toLowerCase());
  const llamaKeys = normalizedAddresses.map((addr) => `${chain.llamaPrefix}:${addr}`);

  const [goplusRes, dexRes, llamaRes] = await Promise.allSettled([
    fetchGoPlusTokenSecurityBatch(chain.chainId, normalizedAddresses, fetchImpl),
    fetchDexScreenerPairsBatch(chain.dexScreenerChainId, normalizedAddresses, fetchImpl),
    fetchDefiLlamaPricesBatch(llamaKeys, fetchImpl),
  ]);

  const sourcesSucceeded: string[] = [];
  const sourcesFailed: string[] = [];

  const goplusMap = goplusRes.status === "fulfilled" ? goplusRes.value : null;
  if (goplusMap) sourcesSucceeded.push("goplus");
  else sourcesFailed.push("goplus");

  const dexMap = dexRes.status === "fulfilled" ? dexRes.value : null;
  if (dexMap) sourcesSucceeded.push("dexscreener");
  else sourcesFailed.push("dexscreener");

  const llamaMap = llamaRes.status === "fulfilled" ? llamaRes.value : null;
  if (llamaMap) sourcesSucceeded.push("defillama");
  else sourcesFailed.push("defillama");

  if (sourcesSucceeded.length === 0) {
    throw new UpstreamHttpError("All upstream batch token sources failed.", 502);
  }

  let safeCount = 0;
  let cautionCount = 0;
  let dangerCount = 0;

  const items: TokenBatchItem[] = normalizedAddresses.map((addr) => {
    const goplus = goplusMap?.[addr] ?? null;
    const pairs = dexMap?.[addr] ?? [];
    const llama = llamaMap?.[`${chain.llamaPrefix}:${addr}`] ?? null;

    const risk = computeTokenRisk({
      goplus,
      honeypot: null,
      pairs,
      rpc: null,
      sourcesSucceededCount: sourcesSucceeded.length,
    });

    if (risk.verdict === "SAFE") safeCount += 1;
    else if (risk.verdict === "CAUTION") cautionCount += 1;
    else dangerCount += 1;

    const primaryPair = pairs[0] ?? null;
    const volume24hUsd = Number(pairs.reduce((acc, p) => acc + p.volume24hUsd, 0).toFixed(2));

    return {
      address: addr,
      symbol: goplus?.tokenSymbol ?? llama?.symbol ?? primaryPair?.baseSymbol ?? null,
      name: goplus?.tokenName ?? null,
      verdict: risk.verdict,
      riskScore: risk.riskScore,
      isHoneypot: risk.isHoneypot,
      buyTaxPct: risk.buyTaxPct,
      sellTaxPct: risk.sellTaxPct,
      priceUsd: llama?.priceUsd ?? primaryPair?.priceUsd ?? null,
      liquidityUsd: risk.liquidityUsd,
      volume24hUsd,
      poolCount: pairs.length,
      flags: risk.flags,
    };
  });

  const rankedTokens = items.sort(
    (a, b) => a.riskScore - b.riskScore || b.liquidityUsd - a.liquidityUsd
  );

  return {
    chain: chain.slug,
    chainId: chain.chainId,
    requestedCount: normalizedAddresses.length,
    safeCount,
    cautionCount,
    dangerCount,
    rankedTokens,
    sourcesSucceeded,
    sourcesFailed,
    checkedAt: new Date().toISOString(),
  };
}
