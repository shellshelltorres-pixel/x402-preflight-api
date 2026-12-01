import { FetchLike, fetchJsonWithTimeout } from "../lib/http.js";

export interface DefiLlamaPriceResult {
  priceUsd: number | null;
  symbol: string | null;
  decimals: number | null;
  confidence: number | null;
  timestamp: number | null;
}

export async function fetchDefiLlamaPrice(
  llamaPrefix: string,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<DefiLlamaPriceResult> {
  const coinKey = `${llamaPrefix}:${address.toLowerCase()}`;
  const url = `https://coins.llama.fi/prices/current/${coinKey}`;
  const json = await fetchJsonWithTimeout<{
    coins?: Record<
      string,
      {
        price?: number;
        symbol?: string;
        decimals?: number;
        confidence?: number;
        timestamp?: number;
      }
    >;
  }>(url, {}, 4500, fetchImpl);

  const coins = json.coins ?? {};
  const entry =
    coins[coinKey] ??
    Object.entries(coins).find(([k]) => k.toLowerCase() === coinKey)?.[1];

  return {
    priceUsd: typeof entry?.price === "number" && Number.isFinite(entry.price) ? entry.price : null,
    symbol: entry?.symbol ?? null,
    decimals: typeof entry?.decimals === "number" ? entry.decimals : null,
    confidence: typeof entry?.confidence === "number" ? entry.confidence : null,
    timestamp: typeof entry?.timestamp === "number" ? entry.timestamp : null,
  };
}
