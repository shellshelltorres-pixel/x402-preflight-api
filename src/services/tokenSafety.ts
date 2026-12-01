import type { ChainConfig } from "../config/chains.js";
import { UpstreamHttpError, type FetchLike } from "../lib/http.js";
import { fetchDexScreenerPairs, type NormalizedDexPair } from "../providers/dexscreener.js";
import { fetchGoPlusTokenSecurity } from "../providers/goplus.js";
import { fetchHoneypotCheck } from "../providers/honeypot.js";
import { fetchTokenBytecodeInfo } from "../providers/rpc.js";
import { computeTokenRisk, type RiskVerdict, type ConfidenceLevel } from "./scoring.js";

export interface TokenSafetyReport {
  chain: string;
  chainId: number;
  address: string;
  name: string | null;
  symbol: string | null;
  verdict: RiskVerdict;
  riskScore: number;
  buyTaxPct: number | null;
  sellTaxPct: number | null;
  isHoneypot: boolean;
  liquidityUsd: number;
  flags: string[];
  topPairs: NormalizedDexPair[];
  contract: {
    hasBytecode: boolean | null;
    bytecodeSizeBytes: number | null;
    isOpenSource: boolean | null;
    isProxy: boolean | null;
    eip1967Implementation: string | null;
    holderCount: number | null;
  };
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  confidence: ConfidenceLevel;
  recommendation: string;
  checkedAt: string;
}

export async function analyzeTokenSafety(
  chain: ChainConfig,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<TokenSafetyReport> {
  const normalized = address.toLowerCase();
  const [goplusRes, honeypotRes, dexRes, rpcRes] = await Promise.allSettled([
    fetchGoPlusTokenSecurity(chain.chainId, normalized, fetchImpl),
    fetchHoneypotCheck(chain.chainId, normalized, fetchImpl),
    fetchDexScreenerPairs(chain.dexScreenerChainId, normalized, fetchImpl),
    fetchTokenBytecodeInfo(chain.rpcUrl, normalized, fetchImpl),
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

  if (sourcesSucceeded.length === 0) {
    throw new UpstreamHttpError("All upstream token safety sources failed.", 502);
  }

  const safePairs = pairs ?? [];
  const risk = computeTokenRisk({
    goplus,
    honeypot,
    pairs: safePairs,
    rpc,
    sourcesSucceededCount: sourcesSucceeded.length,
  });

  const primaryPair = safePairs[0];

  return {
    chain: chain.slug,
    chainId: chain.chainId,
    address: normalized,
    name: goplus?.tokenName ?? honeypot?.tokenName ?? null,
    symbol: goplus?.tokenSymbol ?? honeypot?.tokenSymbol ?? primaryPair?.baseSymbol ?? null,
    verdict: risk.verdict,
    riskScore: risk.riskScore,
    buyTaxPct: risk.buyTaxPct,
    sellTaxPct: risk.sellTaxPct,
    isHoneypot: risk.isHoneypot,
    liquidityUsd: risk.liquidityUsd,
    flags: risk.flags,
    topPairs: safePairs.slice(0, 5),
    contract: {
      hasBytecode: rpc ? rpc.hasBytecode : null,
      bytecodeSizeBytes: rpc ? rpc.bytecodeSizeBytes : null,
      isOpenSource: goplus?.isOpenSource ?? null,
      isProxy: goplus?.isProxy ?? (rpc?.eip1967Implementation ? true : null),
      eip1967Implementation: rpc?.eip1967Implementation ?? null,
      holderCount: goplus?.holderCount ?? null,
    },
    sourcesSucceeded,
    sourcesFailed,
    confidence: risk.confidence,
    recommendation: risk.recommendation,
    checkedAt: new Date().toISOString(),
  };
}
