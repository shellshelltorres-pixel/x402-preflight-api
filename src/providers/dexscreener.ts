import { FetchLike, fetchJsonWithTimeout } from "../lib/http.js";

export interface NormalizedDexPair {
  chainId: string;
  dexId: string;
  pairAddress: string;
  url: string | null;
  baseSymbol: string;
  quoteSymbol: string;
  priceUsd: number;
  liquidityUsd: number;
  volume24hUsd: number;
  txns24h: number;
  fdvUsd: number | null;
  pairCreatedAtMs: number | null;
}

interface RawDexScreenerPair {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  url?: string;
  baseToken?: { address?: string; symbol?: string };
  quoteToken?: { address?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
  fdv?: number;
  pairCreatedAt?: number;
}

export async function fetchDexScreenerPairs(
  dexScreenerChainId: string,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<NormalizedDexPair[]> {
  const url = `https://api.dexscreener.com/latest/dex/tokens/${address.toLowerCase()}`;
  const json = await fetchJsonWithTimeout<{ pairs?: RawDexScreenerPair[] | null }>(
    url,
    {},
    4500,
    fetchImpl
  );

  const rawPairs = Array.isArray(json.pairs) ? json.pairs : [];
  const targetChain = dexScreenerChainId.toLowerCase();
  const targetAddr = address.toLowerCase();

  const normalized: NormalizedDexPair[] = [];
  for (const p of rawPairs) {
    if (!p.chainId || p.chainId.toLowerCase() !== targetChain) continue;
    // Keep pools where the requested token is the base token when possible so prices align directly
    if (p.baseToken?.address && p.baseToken.address.toLowerCase() !== targetAddr) continue;

    const priceUsd = Number(p.priceUsd);
    const liquidityUsd = Number(p.liquidity?.usd ?? 0);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;

    const buys = Number(p.txns?.h24?.buys ?? 0);
    const sells = Number(p.txns?.h24?.sells ?? 0);

    normalized.push({
      chainId: p.chainId,
      dexId: p.dexId ?? "unknown",
      pairAddress: p.pairAddress ?? "",
      url: p.url ?? null,
      baseSymbol: p.baseToken?.symbol ?? "TOKEN",
      quoteSymbol: p.quoteToken?.symbol ?? "QUOTE",
      priceUsd,
      liquidityUsd: Number.isFinite(liquidityUsd) && liquidityUsd >= 0 ? liquidityUsd : 0,
      volume24hUsd: Number.isFinite(Number(p.volume?.h24)) ? Number(p.volume?.h24) : 0,
      txns24h: (Number.isFinite(buys) ? buys : 0) + (Number.isFinite(sells) ? sells : 0),
      fdvUsd: typeof p.fdv === "number" && Number.isFinite(p.fdv) ? p.fdv : null,
      pairCreatedAtMs:
        typeof p.pairCreatedAt === "number" && Number.isFinite(p.pairCreatedAt)
          ? p.pairCreatedAt
          : null,
    });
  }

  return normalized.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}
