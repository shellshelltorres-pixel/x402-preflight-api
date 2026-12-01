import { FetchLike, fetchJsonWithTimeout } from "../lib/http.js";

export interface DefiLlamaPriceResult {
  priceUsd: number | null;
  symbol: string | null;
  decimals: number | null;
  confidence: number | null;
  timestamp: number | null;
}

interface RawLlamaCoinEntry {
  price?: number;
  symbol?: string;
  decimals?: number;
  confidence?: number;
  timestamp?: number;
}

function normalizeLlamaEntry(entry?: RawLlamaCoinEntry): DefiLlamaPriceResult {
  return {
    priceUsd: typeof entry?.price === "number" && Number.isFinite(entry.price) ? entry.price : null,
    symbol: entry?.symbol ?? null,
    decimals: typeof entry?.decimals === "number" ? entry.decimals : null,
    confidence: typeof entry?.confidence === "number" ? entry.confidence : null,
    timestamp: typeof entry?.timestamp === "number" ? entry.timestamp : null,
  };
}

export async function fetchDefiLlamaPrice(
  llamaPrefix: string,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<DefiLlamaPriceResult> {
  const coinKey = `${llamaPrefix}:${address.toLowerCase()}`;
  const results = await fetchDefiLlamaPricesBatch([coinKey], fetchImpl);
  return results[coinKey] ?? normalizeLlamaEntry(undefined);
}

export async function fetchDefiLlamaPricesBatch(
  coinKeys: string[],
  fetchImpl: FetchLike = fetch
): Promise<Record<string, DefiLlamaPriceResult>> {
  const uniqueKeys = Array.from(new Set(coinKeys.map((k) => k.trim()).filter(Boolean)));
  if (uniqueKeys.length === 0) {
    return {};
  }

  const url = `https://coins.llama.fi/prices/current/${uniqueKeys.join(",")}`;
  const json = await fetchJsonWithTimeout<{
    coins?: Record<string, RawLlamaCoinEntry>;
  }>(url, {}, 4500, fetchImpl);

  const coins = json.coins ?? {};
  const byLowerKey: Record<string, RawLlamaCoinEntry> = {};
  for (const [k, entry] of Object.entries(coins)) {
    byLowerKey[k.toLowerCase()] = entry;
  }

  const out: Record<string, DefiLlamaPriceResult> = {};
  for (const key of uniqueKeys) {
    out[key] = normalizeLlamaEntry(coins[key] ?? byLowerKey[key.toLowerCase()]);
  }
  return out;
}
