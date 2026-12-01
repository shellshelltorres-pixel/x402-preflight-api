import type { ChainConfig } from "../config/chains.js";
import { UpstreamHttpError, type FetchLike } from "../lib/http.js";
import { fetchGoPlusAddressSecurity } from "../providers/goplus.js";
import { fetchWalletRpcProfile } from "../providers/rpc.js";
import { computeWalletRisk, type RiskVerdict } from "./scoring.js";

export interface WalletProfileReport {
  chain: string;
  chainId: number;
  address: string;
  verdict: RiskVerdict;
  riskScore: number;
  isContract: boolean;
  bytecodeSizeBytes: number | null;
  txCount: number | null;
  nativeBalanceWei: string | null;
  maliciousFlags: string[];
  dataSource: string | null;
  recommendation: string;
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  checkedAt: string;
}

export async function analyzeWalletProfile(
  chain: ChainConfig,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<WalletProfileReport> {
  const normalized = address.toLowerCase();
  const [goplusRes, rpcRes] = await Promise.allSettled([
    fetchGoPlusAddressSecurity(chain.chainId, normalized, fetchImpl),
    fetchWalletRpcProfile(chain.rpcUrl, normalized, fetchImpl),
  ]);

  const sourcesSucceeded: string[] = [];
  const sourcesFailed: string[] = [];

  const goplus = goplusRes.status === "fulfilled" ? goplusRes.value : null;
  if (goplus) sourcesSucceeded.push("goplus");
  else sourcesFailed.push("goplus");

  const rpc = rpcRes.status === "fulfilled" ? rpcRes.value : null;
  if (rpc) sourcesSucceeded.push("rpc");
  else sourcesFailed.push("rpc");

  if (sourcesSucceeded.length === 0) {
    throw new UpstreamHttpError("All upstream wallet profile sources failed.", 502);
  }

  const risk = computeWalletRisk({ goplus, rpc });

  return {
    chain: chain.slug,
    chainId: chain.chainId,
    address: normalized,
    verdict: risk.verdict,
    riskScore: risk.riskScore,
    isContract: risk.isContract,
    bytecodeSizeBytes: rpc ? rpc.bytecodeSizeBytes : null,
    txCount: rpc ? rpc.txCount : null,
    nativeBalanceWei: rpc ? rpc.nativeBalanceWei : null,
    maliciousFlags: risk.maliciousFlags,
    dataSource: goplus?.dataSource ?? null,
    recommendation: risk.recommendation,
    sourcesSucceeded,
    sourcesFailed,
    checkedAt: new Date().toISOString(),
  };
}
