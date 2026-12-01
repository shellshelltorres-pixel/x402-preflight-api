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

function normalizeDexPair(
  p: RawDexScreenerPair,
  targetChain: string,
  allowedBaseAddresses?: Set<string>
): NormalizedDexPair | null {
  if (!p.chainId || p.chainId.toLowerCase() !== targetChain) return null;

  const baseAddr = p.baseToken?.address?.toLowerCase();
  if (allowedBaseAddresses) {
    if (!baseAddr || !allowedBaseAddresses.has(baseAddr)) return null;
  }

  const priceUsd = Number(p.priceUsd);
  const liquidityUsd = Number(p.liquidity?.usd ?? 0);
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return null;

  const buys = Number(p.txns?.h24?.buys ?? 0);
  const sells = Number(p.txns?.h24?.sells ?? 0);

  return {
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
  };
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
  const allowed = new Set([address.toLowerCase()]);

  const normalized: NormalizedDexPair[] = [];
  for (const p of rawPairs) {
    const pair = normalizeDexPair(p, targetChain, allowed);
    if (pair) normalized.push(pair);
  }

  return normalized.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

export async function fetchDexScreenerPairsBatch(
  dexScreenerChainId: string,
  addresses: string[],
  fetchImpl: FetchLike = fetch
): Promise<Record<string, NormalizedDexPair[]>> {
  const targetChain = dexScreenerChainId.toLowerCase();
  const uniqueNormalized = Array.from(
    new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean))
  );
  const grouped: Record<string, NormalizedDexPair[]> = {};
  for (const addr of uniqueNormalized) {
    grouped[addr] = [];
  }
  if (uniqueNormalized.length === 0) {
    return grouped;
  }

  const url = `https://api.dexscreener.com/tokens/v1/${targetChain}/${uniqueNormalized.join(",")}`;
  const json = await fetchJsonWithTimeout<
    RawDexScreenerPair[] | { pairs?: RawDexScreenerPair[] | null }
  >(url, {}, 4500, fetchImpl);

  const rawPairs = Array.isArray(json) ? json : Array.isArray(json?.pairs) ? json.pairs : [];
  const allowed = new Set(uniqueNormalized);

  for (const p of rawPairs) {
    const pair = normalizeDexPair(p, targetChain, allowed);
    const baseAddr = p.baseToken?.address?.toLowerCase();
    if (pair && baseAddr && grouped[baseAddr]) {
      grouped[baseAddr].push(pair);
    }
  }

  for (const addr of uniqueNormalized) {
    grouped[addr].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  }

  return grouped;
}
