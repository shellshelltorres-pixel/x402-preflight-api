import { FetchLike, fetchJsonWithTimeout } from "../lib/http.js";

export interface HoneypotCheckResult {
  isHoneypot: boolean | null;
  simulationSuccess: boolean | null;
  buyTaxPct: number | null;
  sellTaxPct: number | null;
  transferTaxPct: number | null;
  tokenName: string | null;
  tokenSymbol: string | null;
  riskLabel: string | null;
  riskLevel: number | null;
  pairLiquidityUsd: number | null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export async function fetchHoneypotCheck(
  chainId: number,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<HoneypotCheckResult> {
  const url = `https://api.honeypot.is/v2/IsHoneypot?address=${address.toLowerCase()}&chainID=${chainId}`;
  const json = await fetchJsonWithTimeout<{
    token?: { name?: string; symbol?: string };
    simulationSuccess?: boolean;
    honeypotResult?: { isHoneypot?: boolean };
    simulationResult?: { buyTax?: number; sellTax?: number; transferTax?: number };
    summary?: { risk?: string; riskLevel?: number };
    pair?: { liquidity?: number };
  }>(url, {}, 4500, fetchImpl);

  const buyTax = toFiniteNumber(json.simulationResult?.buyTax);
  const sellTax = toFiniteNumber(json.simulationResult?.sellTax);
  const transferTax = toFiniteNumber(json.simulationResult?.transferTax);

  return {
    isHoneypot: typeof json.honeypotResult?.isHoneypot === "boolean" ? json.honeypotResult.isHoneypot : null,
    simulationSuccess: typeof json.simulationSuccess === "boolean" ? json.simulationSuccess : null,
    buyTaxPct: buyTax !== null ? Number(buyTax.toFixed(2)) : null,
    sellTaxPct: sellTax !== null ? Number(sellTax.toFixed(2)) : null,
    transferTaxPct: transferTax !== null ? Number(transferTax.toFixed(2)) : null,
    tokenName: json.token?.name ?? null,
    tokenSymbol: json.token?.symbol ?? null,
    riskLabel: json.summary?.risk ?? null,
    riskLevel: toFiniteNumber(json.summary?.riskLevel),
    pairLiquidityUsd: toFiniteNumber(json.pair?.liquidity),
  };
}
