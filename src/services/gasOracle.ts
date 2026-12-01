import { CHAINS, type ChainConfig } from "../config/chains.js";
import { UpstreamHttpError, type FetchLike } from "../lib/http.js";
import { fetchDefiLlamaPricesBatch } from "../providers/defillama.js";
import { fetchChainGasSnapshot } from "../providers/rpc.js";
import { computeGasCostEstimates, type GasCostEstimates } from "./scoring.js";

export interface ChainGasEntry {
  chain: string;
  chainId: number;
  name: string;
  status: "ok" | "unavailable";
  nativeSymbol: string;
  nativePriceUsd: number | null;
  gasPriceWei: string | null;
  gasPriceGwei: number | null;
  blockNumber: number | null;
  estimates: GasCostEstimates;
}

export interface GasOracleReport {
  scope: string;
  cheapestChain: string | null;
  chains: ChainGasEntry[];
  sourcesSucceeded: string[];
  sourcesFailed: string[];
  checkedAt: string;
}

export async function analyzeGasOracle(
  target: ChainConfig | "all",
  fetchImpl: FetchLike = fetch
): Promise<GasOracleReport> {
  const chains = target === "all" ? Object.values(CHAINS) : [target];
  const uniqueNativeKeys = [...new Set(chains.map((c) => c.nativeLlamaKey))];

  const [llamaRes, ...rpcResults] = await Promise.allSettled([
    fetchDefiLlamaPricesBatch(uniqueNativeKeys, fetchImpl),
    ...chains.map((c) => fetchChainGasSnapshot(c.rpcUrl, fetchImpl)),
  ]);

  const sourcesSucceeded: string[] = [];
  const sourcesFailed: string[] = [];

  const llamaMap = llamaRes.status === "fulfilled" ? llamaRes.value : null;
  if (llamaMap) sourcesSucceeded.push("defillama");
  else sourcesFailed.push("defillama");

  let rpcSuccessCount = 0;
  const results: ChainGasEntry[] = chains.map((c, idx) => {
    const nativePriceUsd = llamaMap?.[c.nativeLlamaKey]?.priceUsd ?? null;
    const rpcOutcome = rpcResults[idx];

    if (rpcOutcome.status === "fulfilled") {
      rpcSuccessCount += 1;
      sourcesSucceeded.push(`rpc:${c.slug}`);
      const snapshot = rpcOutcome.value;
      return {
        chain: c.slug,
        chainId: c.chainId,
        name: c.name,
        status: "ok",
        nativeSymbol: c.nativeSymbol,
        nativePriceUsd,
        gasPriceWei: snapshot.gasPriceWei,
        gasPriceGwei: snapshot.gasPriceGwei,
        blockNumber: snapshot.blockNumber,
        estimates: computeGasCostEstimates(snapshot.gasPriceWei, nativePriceUsd),
      };
    }

    sourcesFailed.push(`rpc:${c.slug}`);
    return {
      chain: c.slug,
      chainId: c.chainId,
      name: c.name,
      status: "unavailable",
      nativeSymbol: c.nativeSymbol,
      nativePriceUsd,
      gasPriceWei: null,
      gasPriceGwei: null,
      blockNumber: null,
      estimates: { erc20TransferUsd: null, dexSwapUsd: null, complexArbUsd: null },
    };
  });

  if (rpcSuccessCount === 0) {
    throw new UpstreamHttpError("All upstream EVM RPC gas sources failed.", 502);
  }

  const okChains = results.filter((r) => r.status === "ok");
  const pricedChains = okChains.filter((r) => r.estimates.dexSwapUsd !== null);

  let cheapestChain: string | null = null;
  if (pricedChains.length > 0) {
    cheapestChain = pricedChains.reduce((best, cur) =>
      (cur.estimates.dexSwapUsd as number) < (best.estimates.dexSwapUsd as number) ? cur : best
    ).chain;
  } else if (okChains.length > 0) {
    cheapestChain = okChains.reduce((best, cur) =>
      (cur.gasPriceGwei as number) < (best.gasPriceGwei as number) ? cur : best
    ).chain;
  }

  return {
    scope: target === "all" ? "all" : target.slug,
    cheapestChain,
    chains: results,
    sourcesSucceeded,
    sourcesFailed,
    checkedAt: new Date().toISOString(),
  };
}
