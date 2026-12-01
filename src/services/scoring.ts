import { isNonZeroEvmAddress, isValidEvmAddress } from "../config/chains.js";
import type { NormalizedDexPair } from "../providers/dexscreener.js";
import type { GoPlusAddressSecurity, GoPlusTokenSecurity } from "../providers/goplus.js";
import type { HoneypotCheckResult } from "../providers/honeypot.js";
import type { TokenBytecodeInfo, WalletRpcProfile } from "../providers/rpc.js";

export type RiskVerdict = "SAFE" | "CAUTION" | "DANGER";
export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

export interface TokenRiskComputation {
  verdict: RiskVerdict;
  riskScore: number;
  buyTaxPct: number | null;
  sellTaxPct: number | null;
  isHoneypot: boolean;
  liquidityUsd: number;
  flags: string[];
  confidence: ConfidenceLevel;
  recommendation: string;
}

export function verdictFromRiskScore(score: number): RiskVerdict {
  if (score >= 60) return "DANGER";
  if (score >= 25) return "CAUTION";
  return "SAFE";
}

function maxNullable(a: number | null | undefined, b: number | null | undefined): number | null {
  if (typeof a === "number" && typeof b === "number") return Math.max(a, b);
  if (typeof a === "number") return a;
  if (typeof b === "number") return b;
  return null;
}

/**
 * Pure deterministic risk scoring for EVM tokens aggregating GoPlus, Honeypot.is, DexScreener, and RPC bytecode checks.
 */
export function computeTokenRisk(input: {
  goplus?: GoPlusTokenSecurity | null;
  honeypot?: HoneypotCheckResult | null;
  pairs: NormalizedDexPair[];
  rpc?: TokenBytecodeInfo | null;
  sourcesSucceededCount: number;
}): TokenRiskComputation {
  const { goplus, honeypot, pairs, rpc, sourcesSucceededCount } = input;
  const flags: string[] = [];
  let score = 0;

  if (rpc && !rpc.hasBytecode) {
    score += 100;
    flags.push("NO_CONTRACT_BYTECODE");
  }

  const isHoneypot = goplus?.isHoneypot === true || honeypot?.isHoneypot === true;
  if (isHoneypot) {
    score += 85;
    flags.push("HONEYPOT_DETECTED");
  }

  if (honeypot?.simulationSuccess === false && !isHoneypot) {
    score += 30;
    flags.push("HONEYPOT_SIMULATION_FAILED");
  }

  if (goplus?.cannotBuy) {
    score += 40;
    flags.push("CANNOT_BUY");
  }
  if (goplus?.cannotSellAll) {
    score += 40;
    flags.push("CANNOT_SELL_ALL");
  }
  if (goplus?.selfdestruct) {
    score += 35;
    flags.push("SELFDESTRUCT_PRESENT");
  }
  if (goplus?.ownerChangeBalance) {
    score += 35;
    flags.push("OWNER_CAN_CHANGE_BALANCE");
  }
  if (goplus?.hiddenOwner) {
    score += 20;
    flags.push("HIDDEN_OWNER");
  }
  if (goplus?.canTakeBackOwnership) {
    score += 20;
    flags.push("CAN_RECLAIM_OWNERSHIP");
  }
  if (goplus?.isOpenSource === false) {
    score += 20;
    flags.push("UNVERIFIED_SOURCE_CODE");
  }
  if (goplus?.isProxy === true || Boolean(rpc?.eip1967Implementation)) {
    score += 10;
    flags.push("UPGRADEABLE_PROXY");
  }
  if (goplus?.isMintable) {
    score += 12;
    flags.push("MINTABLE_SUPPLY");
  }
  if (goplus?.transferPausable) {
    score += 12;
    flags.push("TRANSFER_PAUSABLE");
  }
  if (goplus?.isBlacklisted) {
    score += 10;
    flags.push("BLACKLIST_FUNCTION");
  }
  if (goplus?.tradingCooldown) {
    score += 8;
    flags.push("TRADING_COOLDOWN");
  }

  const buyTaxPct = maxNullable(goplus?.buyTaxPct, honeypot?.buyTaxPct);
  const sellTaxPct = maxNullable(goplus?.sellTaxPct, honeypot?.sellTaxPct);
  const maxTax = maxNullable(buyTaxPct, sellTaxPct) ?? 0;

  if (maxTax >= 25) {
    score += 45;
    flags.push("EXTREME_TAX");
  } else if (maxTax >= 10) {
    score += 20;
    flags.push("HIGH_TAX");
  } else if (maxTax >= 5) {
    score += 10;
    flags.push("MODERATE_TAX");
  }

  const dexTotalLiq = pairs.reduce((acc, p) => acc + p.liquidityUsd, 0);
  const liquidityUsd = Number(Math.max(dexTotalLiq, honeypot?.pairLiquidityUsd ?? 0).toFixed(2));

  if (pairs.length > 0 || honeypot?.pairLiquidityUsd !== null) {
    if (liquidityUsd < 1000) {
      score += 30;
      flags.push("CRITICALLY_LOW_LIQUIDITY");
    } else if (liquidityUsd < 10000) {
      score += 15;
      flags.push("LOW_LIQUIDITY");
    }
  } else if (sourcesSucceededCount > 0) {
    score += 20;
    flags.push("NO_DEX_LIQUIDITY_FOUND");
  }

  const clampedScore = Math.min(100, Math.max(0, Math.round(score)));
  const verdict = verdictFromRiskScore(clampedScore);
  const confidence: ConfidenceLevel =
    sourcesSucceededCount >= 3 ? "HIGH" : sourcesSucceededCount === 2 ? "MEDIUM" : "LOW";

  let recommendation = "Proceed with standard slippage and position sizing checks.";
  if (verdict === "DANGER") {
    recommendation = "ABORT: Critical safety flags detected; do not swap or approve token.";
  } else if (verdict === "CAUTION") {
    recommendation = "CAUTION: Elevated risk or thin liquidity; use tight limits or verify manually.";
  }

  return {
    verdict,
    riskScore: clampedScore,
    buyTaxPct,
    sellTaxPct,
    isHoneypot,
    liquidityUsd,
    flags,
    confidence,
    recommendation,
  };
}

export interface DexSpreadComputation {
  poolCount: number;
  bestBuyPool: NormalizedDexPair | null;
  bestSellPool: NormalizedDexPair | null;
  grossSpreadPct: number;
  minBottleneckLiquidityUsd: number;
  oraclePriceUsd: number | null;
  oracleDeviationPct: number | null;
  isActionable: boolean;
  reason: string;
}

/**
 * Computes cross-DEX arbitrage spread and oracle deviation across distinct liquidity pools.
 */
export function computeDexSpread(input: {
  pairs: NormalizedDexPair[];
  oraclePriceUsd: number | null;
}): DexSpreadComputation {
  const { pairs, oraclePriceUsd } = input;

  // Deduplicate by pairAddress and keep positive priced pools
  const seen = new Set<string>();
  const validPools: NormalizedDexPair[] = [];
  for (const pair of pairs) {
    const key = pair.pairAddress ? pair.pairAddress.toLowerCase() : `${pair.dexId}:${pair.quoteSymbol}:${pair.priceUsd}`;
    if (seen.has(key) || pair.priceUsd <= 0) continue;
    seen.add(key);
    validPools.push(pair);
  }

  const primaryPool = validPools[0] ?? null;
  const oracleDeviationPct =
    oraclePriceUsd && oraclePriceUsd > 0 && primaryPool
      ? Number(
          (Math.abs((primaryPool.priceUsd - oraclePriceUsd) / oraclePriceUsd) * 100).toFixed(4)
        )
      : null;

  if (validPools.length < 2) {
    return {
      poolCount: validPools.length,
      bestBuyPool: primaryPool,
      bestSellPool: primaryPool,
      grossSpreadPct: 0,
      minBottleneckLiquidityUsd: primaryPool ? Number(primaryPool.liquidityUsd.toFixed(2)) : 0,
      oraclePriceUsd,
      oracleDeviationPct,
      isActionable: false,
      reason: "Fewer than 2 distinct pools found on chain.",
    };
  }

  let bestBuy = validPools[0];
  let bestSell = validPools[0];
  for (const pool of validPools) {
    if (pool.priceUsd < bestBuy.priceUsd) bestBuy = pool;
    if (pool.priceUsd > bestSell.priceUsd) bestSell = pool;
  }

  const grossSpreadPct = Number(
    (((bestSell.priceUsd - bestBuy.priceUsd) / bestBuy.priceUsd) * 100).toFixed(4)
  );
  const minBottleneckLiquidityUsd = Number(
    Math.min(bestBuy.liquidityUsd, bestSell.liquidityUsd).toFixed(2)
  );

  const isActionable =
    grossSpreadPct >= 0.3 && minBottleneckLiquidityUsd >= 5000 && validPools.length >= 2;

  let reason = "Spread below 0.30% threshold or insufficient bottleneck liquidity (< $5,000).";
  if (isActionable) {
    reason = `Actionable spread of ${grossSpreadPct}% with $${minBottleneckLiquidityUsd} min pool liquidity.`;
  }

  return {
    poolCount: validPools.length,
    bestBuyPool: bestBuy,
    bestSellPool: bestSell,
    grossSpreadPct,
    minBottleneckLiquidityUsd,
    oraclePriceUsd,
    oracleDeviationPct,
    isActionable,
    reason,
  };
}

const WALLET_FLAG_WEIGHTS: Record<string, number> = {
  sanctioned: 90,
  stealing_attack: 80,
  phishing_activities: 80,
  cybercrime: 75,
  honeypot_related_address: 75,
  darkweb_transactions: 75,
  blackmail_activities: 75,
  money_laundering: 65,
  fake_standard_interface: 50,
  blacklist_doubt: 35,
  fake_kyc: 30,
  malicious_mining_activities: 30,
  mixer: 25,
  gas_abuse: 25,
  reinit: 20,
};

export interface WalletRiskComputation {
  verdict: RiskVerdict;
  riskScore: number;
  isContract: boolean;
  maliciousFlags: string[];
  recommendation: string;
}

/**
 * Pure deterministic counterparty risk scoring from GoPlus address intelligence + RPC state.
 */
export function computeWalletRisk(input: {
  goplus?: GoPlusAddressSecurity | null;
  rpc?: WalletRpcProfile | null;
}): WalletRiskComputation {
  const { goplus, rpc } = input;
  const maliciousFlags = [...(goplus?.maliciousFlags ?? [])];
  let score = 0;

  for (const flag of maliciousFlags) {
    score += WALLET_FLAG_WEIGHTS[flag] ?? 30;
  }

  const created = goplus?.maliciousContractsCreated ?? 0;
  if (created > 0) {
    score += Math.min(75, 40 + created * 10);
    maliciousFlags.push(`created_${created}_malicious_contracts`);
  }

  const isContract = rpc ? rpc.isContract : Boolean(goplus?.isContract);
  if (rpc && !rpc.isContract && rpc.txCount === 0) {
    score += 5;
  }

  const clampedScore = Math.min(100, Math.max(0, Math.round(score)));
  const verdict = verdictFromRiskScore(clampedScore);

  let recommendation = "No malicious flags found; standard counterparty risk.";
  if (verdict === "DANGER") {
    recommendation = "BLOCK: Address linked to high-severity illicit activity or exploits.";
  } else if (verdict === "CAUTION") {
    recommendation = "REVIEW: Moderate risk indicators detected; limit exposure or escrow funds.";
  }

  return {
    verdict,
    riskScore: clampedScore,
    isContract,
    maliciousFlags,
    recommendation,
  };
}

export interface X402AuditComputation {
  trustScore: number;
  isPayable: boolean;
  x402Version: number | null;
  acceptedNetworks: string[];
  payToAddresses: string[];
  hasWellKnownManifest: boolean;
  issues: string[];
}

const SOLANA_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidPayTo(addr: string): boolean {
  if (isNonZeroEvmAddress(addr)) return true;
  if (isValidEvmAddress(addr)) return false; // zero address
  return SOLANA_PUBKEY_RE.test(addr.trim());
}

function tryDecodeJsonOrBase64Json(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === "object") return direct as Record<string, unknown>;
  } catch {
    // try base64
  }
  try {
    const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = atob(normalized);
    const parsed = JSON.parse(decoded);
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  return null;
}

/**
 * Evaluates a live x402 HTTP probe + optional /.well-known/x402.json manifest.
 */
export function computeX402Audit(input: {
  targetStatus: number;
  targetHeaders: Headers;
  targetBodyText: string;
  targetRedirected: boolean;
  latencyMs: number;
  wellKnownStatus: number | null;
  wellKnownBodyText: string;
}): X402AuditComputation {
  const issues: string[] = [];
  let score = 0;

  if (input.targetRedirected) {
    issues.push("TARGET_REDIRECTED_MANUAL_PROBE");
  }

  if (input.targetStatus === 402) {
    score += 40;
  } else {
    issues.push(`EXPECTED_HTTP_402_GOT_${input.targetStatus}`);
  }

  const headerChallenge =
    input.targetHeaders.get("payment-required") ??
    input.targetHeaders.get("x-payment-required") ??
    "";
  const parsedHeader = headerChallenge ? tryDecodeJsonOrBase64Json(headerChallenge) : null;
  const parsedBody = input.targetBodyText ? tryDecodeJsonOrBase64Json(input.targetBodyText) : null;
  const envelope = parsedHeader ?? parsedBody;

  let x402Version: number | null = null;
  const acceptedNetworks = new Set<string>();
  const payToAddresses = new Set<string>();
  let invalidPayToFound = false;

  if (envelope) {
    if (typeof envelope.x402Version === "number") {
      x402Version = envelope.x402Version;
    }
    const accepts = Array.isArray(envelope.accepts) ? envelope.accepts : [];
    if (accepts.length > 0 && x402Version !== null) {
      score += 20;
    } else if (accepts.length > 0) {
      score += 15;
      issues.push("MISSING_X402_VERSION");
    } else {
      issues.push("MISSING_ACCEPTS_ARRAY");
    }

    for (const item of accepts) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.network === "string" && entry.network.trim()) {
        acceptedNetworks.add(entry.network.trim());
      }
      if (typeof entry.payTo === "string" && entry.payTo.trim()) {
        const candidate = entry.payTo.trim();
        if (isValidPayTo(candidate)) {
          payToAddresses.add(candidate);
        } else {
          invalidPayToFound = true;
        }
      }
    }
  } else if (input.targetStatus === 402) {
    issues.push("UNPARSEABLE_402_CHALLENGE");
  }

  if (invalidPayToFound) {
    issues.push("INVALID_OR_ZERO_PAYTO_ADDRESS");
  }

  if (payToAddresses.size > 0 && acceptedNetworks.size > 0) {
    score += 15;
  } else if (input.targetStatus === 402) {
    issues.push("INCOMPLETE_PAYMENT_PARAMETERS");
  }

  let hasWellKnownManifest = false;
  if (input.wellKnownStatus === 200) {
    const manifest = tryDecodeJsonOrBase64Json(input.wellKnownBodyText);
    if (manifest) {
      hasWellKnownManifest = true;
      score += 15;
    } else {
      issues.push("INVALID_WELL_KNOWN_MANIFEST_JSON");
    }
  } else {
    issues.push("MISSING_WELL_KNOWN_X402_MANIFEST");
  }

  if (input.latencyMs <= 1500 && !input.targetRedirected) {
    score += 10;
  } else if (input.latencyMs > 1500) {
    score += 5;
    issues.push("HIGH_ENDPOINT_LATENCY");
  }

  const trustScore = Math.min(100, Math.max(0, score));
  const isPayable =
    input.targetStatus === 402 && payToAddresses.size > 0 && acceptedNetworks.size > 0 && !invalidPayToFound;

  return {
    trustScore,
    isPayable,
    x402Version,
    acceptedNetworks: [...acceptedNetworks],
    payToAddresses: [...payToAddresses],
    hasWellKnownManifest,
    issues,
  };
}

export type TradePreflightVerdict = "GO" | "CAUTION" | "BLOCK";

export interface GasCostEstimates {
  erc20TransferUsd: number | null;
  dexSwapUsd: number | null;
  complexArbUsd: number | null;
}

/**
 * Estimates USD gas fees across standard EVM transaction complexity tiers.
 */
export function computeGasCostEstimates(
  gasPriceWei: string,
  nativePriceUsd: number | null
): GasCostEstimates {
  if (nativePriceUsd === null || !Number.isFinite(nativePriceUsd) || nativePriceUsd < 0) {
    return {
      erc20TransferUsd: null,
      dexSwapUsd: null,
      complexArbUsd: null,
    };
  }

  let gasPriceWeiNum = 0;
  try {
    gasPriceWeiNum = Number(BigInt(gasPriceWei));
  } catch {
    gasPriceWeiNum = 0;
  }

  const estimateForUnits = (units: number): number =>
    Number((((gasPriceWeiNum * units) / 1e18) * nativePriceUsd).toFixed(6));

  return {
    erc20TransferUsd: estimateForUnits(65_000),
    dexSwapUsd: estimateForUnits(180_000),
    complexArbUsd: estimateForUnits(350_000),
  };
}

export interface TradePreflightComputation {
  verdict: TradePreflightVerdict;
  estimatedPriceImpactPct: number | null;
  dexFeeEstimatePct: number;
  estimatedRoundTripCostPct: number | null;
  swapGasUsd: number | null;
  gasCostPctOfTrade: number | null;
  maxSafeTradeUsd: number;
  recommendedDex: string | null;
  recommendedPairAddress: string | null;
  blockReasons: string[];
  warnings: string[];
}

/**
 * Pure execution gate combining token safety, constant-product slippage impact, oracle deviation, and swap gas cost.
 */
export function computeTradePreflight(input: {
  tokenRisk: TokenRiskComputation;
  spread: DexSpreadComputation;
  deepestPool: NormalizedDexPair | null;
  amountUsd: number;
  maxSlippagePct: number;
  swapGasUsd: number | null;
}): TradePreflightComputation {
  const { tokenRisk, spread, deepestPool, amountUsd, maxSlippagePct, swapGasUsd } = input;

  let estimatedPriceImpactPct: number | null = null;
  let maxSafeTradeUsd = 0;

  if (deepestPool && deepestPool.liquidityUsd > 0) {
    const reserveUsd = deepestPool.liquidityUsd / 2;
    estimatedPriceImpactPct = Number(((amountUsd / (amountUsd + reserveUsd)) * 100).toFixed(4));
    const clampedSlip = Math.min(49, Math.max(0.05, maxSlippagePct));
    maxSafeTradeUsd = Number(
      ((reserveUsd * (clampedSlip / 100)) / (1 - clampedSlip / 100)).toFixed(2)
    );
  }

  const dexFeeEstimatePct = 0.3;
  const estimatedRoundTripCostPct =
    estimatedPriceImpactPct !== null
      ? Number(
          (
            (tokenRisk.buyTaxPct ?? 0) +
            (tokenRisk.sellTaxPct ?? 0) +
            estimatedPriceImpactPct * 2 +
            dexFeeEstimatePct * 2
          ).toFixed(4)
        )
      : null;

  const gasCostPctOfTrade =
    swapGasUsd !== null && amountUsd > 0
      ? Number(((swapGasUsd / amountUsd) * 100).toFixed(4))
      : null;

  const blockReasons: string[] = [];
  const warnings: string[] = [];

  if (tokenRisk.verdict === "DANGER") {
    blockReasons.push("SAFETY_VERDICT_DANGER");
  } else if (tokenRisk.verdict === "CAUTION") {
    warnings.push("SAFETY_VERDICT_CAUTION");
  }

  if (tokenRisk.isHoneypot) {
    blockReasons.push("HONEYPOT_DETECTED");
  }

  if (!deepestPool || deepestPool.liquidityUsd < 1000) {
    blockReasons.push("INSUFFICIENT_POOL_LIQUIDITY");
  }

  if (estimatedPriceImpactPct !== null) {
    if (estimatedPriceImpactPct > maxSlippagePct * 2) {
      blockReasons.push("PRICE_IMPACT_EXCEEDS_2X_MAX_SLIPPAGE");
    } else if (estimatedPriceImpactPct > maxSlippagePct) {
      warnings.push("PRICE_IMPACT_EXCEEDS_MAX_SLIPPAGE");
    }
  }

  if (estimatedRoundTripCostPct !== null && estimatedRoundTripCostPct >= 25) {
    blockReasons.push("EXCESSIVE_ROUND_TRIP_COST");
  }

  if (spread.oracleDeviationPct !== null && spread.oracleDeviationPct > 5) {
    warnings.push("HIGH_ORACLE_DEVIATION");
  }

  if (gasCostPctOfTrade !== null && gasCostPctOfTrade > 2) {
    warnings.push("HIGH_GAS_COST_SHARE");
  }

  const verdict: TradePreflightVerdict =
    blockReasons.length > 0 ? "BLOCK" : warnings.length > 0 ? "CAUTION" : "GO";

  return {
    verdict,
    estimatedPriceImpactPct,
    dexFeeEstimatePct,
    estimatedRoundTripCostPct,
    swapGasUsd,
    gasCostPctOfTrade,
    maxSafeTradeUsd,
    recommendedDex: deepestPool?.dexId ?? null,
    recommendedPairAddress: deepestPool?.pairAddress ?? null,
    blockReasons,
    warnings,
  };
}
