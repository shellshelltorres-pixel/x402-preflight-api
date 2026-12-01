import { describe, expect, it } from "vitest";
import { parseBatchEvmAddresses } from "../src/config/chains.js";
import {
  computeDexSpread,
  computeGasCostEstimates,
  computeTokenRisk,
  computeTradePreflight,
  computeWalletRisk,
  computeX402Audit,
} from "../src/services/scoring.js";
import type { NormalizedDexPair } from "../src/providers/dexscreener.js";

function makePair(overrides: Partial<NormalizedDexPair> = {}): NormalizedDexPair {
  return {
    chainId: "base",
    dexId: "uniswap",
    pairAddress: "0xpair1",
    url: "https://dexscreener.com/base/0xpair1",
    baseSymbol: "TOKEN",
    quoteSymbol: "WETH",
    priceUsd: 1.0,
    liquidityUsd: 100000,
    volume24hUsd: 250000,
    txns24h: 1200,
    fdvUsd: 1000000,
    pairCreatedAtMs: 1700000000000,
    ...overrides,
  };
}

describe("computeTokenRisk", () => {
  it("classifies a clean liquid verified token as SAFE", () => {
    const result = computeTokenRisk({
      goplus: {
        tokenName: "CleanCoin",
        tokenSymbol: "CLEAN",
        isOpenSource: true,
        isProxy: false,
        isMintable: false,
        canTakeBackOwnership: false,
        ownerChangeBalance: false,
        hiddenOwner: false,
        selfdestruct: false,
        externalCall: false,
        isHoneypot: false,
        transferPausable: false,
        tradingCooldown: false,
        isBlacklisted: false,
        isAntiWhale: false,
        cannotBuy: false,
        cannotSellAll: false,
        buyTaxPct: 0,
        sellTaxPct: 0,
        holderCount: 15000,
        lpHolderCount: 12,
        ownerAddress: "0x0000000000000000000000000000000000000000",
      },
      honeypot: {
        isHoneypot: false,
        simulationSuccess: true,
        buyTaxPct: 0,
        sellTaxPct: 0,
        transferTaxPct: 0,
        tokenName: "CleanCoin",
        tokenSymbol: "CLEAN",
        riskLabel: "low",
        riskLevel: 1,
        pairLiquidityUsd: 150000,
      },
      pairs: [makePair({ liquidityUsd: 200000 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 5120, eip1967Implementation: null },
      sourcesSucceededCount: 4,
    });

    expect(result.verdict).toBe("SAFE");
    expect(result.riskScore).toBe(0);
    expect(result.isHoneypot).toBe(false);
    expect(result.confidence).toBe("HIGH");
    expect(result.flags).toEqual([]);
  });

  it("classifies a honeypot token as DANGER with riskScore >= 85", () => {
    const result = computeTokenRisk({
      goplus: null,
      honeypot: {
        isHoneypot: true,
        simulationSuccess: false,
        buyTaxPct: 5,
        sellTaxPct: 99,
        transferTaxPct: 0,
        tokenName: "RugToken",
        tokenSymbol: "RUG",
        riskLabel: "honeypot",
        riskLevel: 100,
        pairLiquidityUsd: 2000,
      },
      pairs: [makePair({ liquidityUsd: 2000 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 1200, eip1967Implementation: null },
      sourcesSucceededCount: 3,
    });

    expect(result.verdict).toBe("DANGER");
    expect(result.isHoneypot).toBe(true);
    expect(result.riskScore).toBe(100);
    expect(result.flags).toContain("HONEYPOT_DETECTED");
    expect(result.flags).toContain("EXTREME_TAX");
  });

  it("classifies high tax + low liquidity as CAUTION/DANGER appropriately", () => {
    const result = computeTokenRisk({
      goplus: {
        tokenName: "TaxCoin",
        tokenSymbol: "TAX",
        isOpenSource: true,
        isProxy: false,
        isMintable: false,
        canTakeBackOwnership: false,
        ownerChangeBalance: false,
        hiddenOwner: false,
        selfdestruct: false,
        externalCall: false,
        isHoneypot: false,
        transferPausable: false,
        tradingCooldown: false,
        isBlacklisted: false,
        isAntiWhale: false,
        cannotBuy: false,
        cannotSellAll: false,
        buyTaxPct: 12,
        sellTaxPct: 12,
        holderCount: 250,
        lpHolderCount: 2,
        ownerAddress: "0x1111111111111111111111111111111111111111",
      },
      honeypot: null,
      pairs: [makePair({ liquidityUsd: 4500 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 2400, eip1967Implementation: null },
      sourcesSucceededCount: 3,
    });

    expect(result.verdict).toBe("CAUTION");
    expect(result.riskScore).toBe(35); // 20 high tax + 15 low liquidity
    expect(result.flags).toEqual(["HIGH_TAX", "LOW_LIQUIDITY"]);
  });
});

describe("computeDexSpread", () => {
  it("marks spread >= 0.3% and min bottleneck liquidity >= $5000 across >= 2 pools as actionable", () => {
    const result = computeDexSpread({
      pairs: [
        makePair({ dexId: "uniswap", pairAddress: "0x1", priceUsd: 1.0, liquidityUsd: 50000 }),
        makePair({ dexId: "aerodrome", pairAddress: "0x2", priceUsd: 1.012, liquidityUsd: 12000 }),
      ],
      oraclePriceUsd: 1.005,
    });

    expect(result.isActionable).toBe(true);
    expect(result.grossSpreadPct).toBeCloseTo(1.2, 2);
    expect(result.minBottleneckLiquidityUsd).toBe(12000);
    expect(result.bestBuyPool?.dexId).toBe("uniswap");
    expect(result.bestSellPool?.dexId).toBe("aerodrome");
    expect(result.oracleDeviationPct).toBeCloseTo(0.4975, 3);
  });

  it("rejects spreads with thin bottleneck liquidity (< $5000)", () => {
    const result = computeDexSpread({
      pairs: [
        makePair({ dexId: "uniswap", pairAddress: "0x1", priceUsd: 1.0, liquidityUsd: 50000 }),
        makePair({ dexId: "thin-dex", pairAddress: "0x2", priceUsd: 1.05, liquidityUsd: 1800 }),
      ],
      oraclePriceUsd: 1.0,
    });

    expect(result.isActionable).toBe(false);
    expect(result.minBottleneckLiquidityUsd).toBe(1800);
  });

  it("rejects when fewer than 2 distinct pools exist", () => {
    const result = computeDexSpread({
      pairs: [makePair({ dexId: "uniswap", pairAddress: "0x1", priceUsd: 1.0, liquidityUsd: 50000 })],
      oraclePriceUsd: 1.0,
    });

    expect(result.isActionable).toBe(false);
    expect(result.poolCount).toBe(1);
  });
});

describe("computeWalletRisk", () => {
  it("scores clean active EOA as SAFE", () => {
    const result = computeWalletRisk({
      goplus: {
        isContract: false,
        maliciousFlags: [],
        maliciousContractsCreated: 0,
        dataSource: "GoPlus",
      },
      rpc: {
        isContract: false,
        bytecodeSizeBytes: 0,
        txCount: 15,
        nativeBalanceWei: "1000000000000000",
      },
    });

    expect(result.verdict).toBe("SAFE");
    expect(result.riskScore).toBe(0);
    expect(result.maliciousFlags).toEqual([]);
  });

  it("scores phishing / sanctioned address as DANGER", () => {
    const result = computeWalletRisk({
      goplus: {
        isContract: false,
        maliciousFlags: ["phishing_activities", "stealing_attack"],
        maliciousContractsCreated: 2,
        dataSource: "SlowMist,GoPlus",
      },
      rpc: {
        isContract: false,
        bytecodeSizeBytes: 0,
        txCount: 120,
        nativeBalanceWei: "0",
      },
    });

    expect(result.verdict).toBe("DANGER");
    expect(result.riskScore).toBe(100);
    expect(result.maliciousFlags).toContain("phishing_activities");
    expect(result.maliciousFlags).toContain("created_2_malicious_contracts");
  });
});

describe("computeX402Audit", () => {
  it("scores a compliant x402 v2 endpoint with manifest as 100 and isPayable true", () => {
    const payload = {
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "eip155:8453",
          payTo: "0x1234567890123456789012345678901234567890",
        },
      ],
    };
    const headers = new Headers({
      "payment-required": btoa(JSON.stringify(payload)),
    });

    const result = computeX402Audit({
      targetStatus: 402,
      targetHeaders: headers,
      targetBodyText: "",
      targetRedirected: false,
      latencyMs: 120,
      wellKnownStatus: 200,
      wellKnownBodyText: JSON.stringify({ x402Version: 2, services: [] }),
    });

    expect(result.trustScore).toBe(100);
    expect(result.isPayable).toBe(true);
    expect(result.x402Version).toBe(2);
    expect(result.acceptedNetworks).toEqual(["eip155:8453"]);
    expect(result.payToAddresses).toEqual(["0x1234567890123456789012345678901234567890"]);
    expect(result.hasWellKnownManifest).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("flags HTTP 200 (missing 402 paywall) and zero payTo as non-payable", () => {
    const result = computeX402Audit({
      targetStatus: 200,
      targetHeaders: new Headers(),
      targetBodyText: JSON.stringify({
        x402Version: 1,
        accepts: [
          {
            network: "eip155:8453",
            payTo: "0x0000000000000000000000000000000000000000",
          },
        ],
      }),
      targetRedirected: false,
      latencyMs: 250,
      wellKnownStatus: 404,
      wellKnownBodyText: "",
    });

    expect(result.isPayable).toBe(false);
    expect(result.issues).toContain("EXPECTED_HTTP_402_GOT_200");
    expect(result.issues).toContain("INVALID_OR_ZERO_PAYTO_ADDRESS");
    expect(result.issues).toContain("MISSING_WELL_KNOWN_X402_MANIFEST");
  });
});

describe("computeGasCostEstimates & computeTradePreflight", () => {
  it("computes USD gas fee estimates across transfer, swap, and arb tiers", () => {
    const est = computeGasCostEstimates("1000000000", 2000); // 1 gwei, ETH = $2000
    expect(est.erc20TransferUsd).toBeCloseTo(0.13, 6);
    expect(est.dexSwapUsd).toBeCloseTo(0.36, 6);
    expect(est.complexArbUsd).toBeCloseTo(0.7, 6);

    const nullEst = computeGasCostEstimates("1000000000", null);
    expect(nullEst).toEqual({
      erc20TransferUsd: null,
      dexSwapUsd: null,
      complexArbUsd: null,
    });
  });

  it("returns GO for safe liquid token within slippage and gas thresholds", () => {
    const tokenRisk = computeTokenRisk({
      goplus: null,
      honeypot: null,
      pairs: [makePair({ liquidityUsd: 500000 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 2048, eip1967Implementation: null },
      sourcesSucceededCount: 3,
    });
    const pair = makePair({ dexId: "uniswap", pairAddress: "0xdeep", liquidityUsd: 500000 });
    const spread = computeDexSpread({ pairs: [pair], oraclePriceUsd: 1.0 });

    const preflight = computeTradePreflight({
      tokenRisk,
      spread,
      deepestPool: pair,
      amountUsd: 1000,
      maxSlippagePct: 2.0,
      swapGasUsd: 0.01,
    });

    expect(preflight.verdict).toBe("GO");
    expect(preflight.blockReasons).toEqual([]);
    expect(preflight.warnings).toEqual([]);
    expect(preflight.estimatedPriceImpactPct).toBeCloseTo(0.3984, 3);
    expect(preflight.maxSafeTradeUsd).toBeGreaterThan(5000);
    expect(preflight.recommendedDex).toBe("uniswap");
  });

  it("returns CAUTION when impact exceeds maxSlippagePct (up to 2x) or gas share is high", () => {
    const tokenRisk = computeTokenRisk({
      goplus: null,
      honeypot: null,
      pairs: [makePair({ liquidityUsd: 100000 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 2048, eip1967Implementation: null },
      sourcesSucceededCount: 3,
    });
    const pair = makePair({ liquidityUsd: 100000 }); // reserveUsd = 50000
    const spread = computeDexSpread({ pairs: [pair], oraclePriceUsd: 1.0 });

    const preflight = computeTradePreflight({
      tokenRisk,
      spread,
      deepestPool: pair,
      amountUsd: 1200, // impact ~ 1200 / 51200 = 2.3438% -> > 2.0%, <= 4.0%
      maxSlippagePct: 2.0,
      swapGasUsd: 0.05,
    });

    expect(preflight.verdict).toBe("CAUTION");
    expect(preflight.warnings).toContain("PRICE_IMPACT_EXCEEDS_MAX_SLIPPAGE");
    expect(preflight.blockReasons).toEqual([]);
  });

  it("returns BLOCK on honeypot or excessive price impact (> 2x maxSlippagePct)", () => {
    const honeypotRisk = computeTokenRisk({
      goplus: null,
      honeypot: {
        isHoneypot: true,
        simulationSuccess: false,
        buyTaxPct: 0,
        sellTaxPct: 99,
        transferTaxPct: 0,
        tokenName: "Scam",
        tokenSymbol: "SCAM",
        riskLabel: "honeypot",
        riskLevel: 100,
        pairLiquidityUsd: 200000,
      },
      pairs: [makePair({ liquidityUsd: 200000 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 2000, eip1967Implementation: null },
      sourcesSucceededCount: 3,
    });
    const pair = makePair({ liquidityUsd: 200000 });
    const spread = computeDexSpread({ pairs: [pair], oraclePriceUsd: 1.0 });

    const blockedHoneypot = computeTradePreflight({
      tokenRisk: honeypotRisk,
      spread,
      deepestPool: pair,
      amountUsd: 500,
      maxSlippagePct: 2.0,
      swapGasUsd: 0.01,
    });
    expect(blockedHoneypot.verdict).toBe("BLOCK");
    expect(blockedHoneypot.blockReasons).toContain("HONEYPOT_DETECTED");

    const cleanRisk = computeTokenRisk({
      goplus: null,
      honeypot: null,
      pairs: [makePair({ liquidityUsd: 20000 })],
      rpc: { hasBytecode: true, bytecodeSizeBytes: 2000, eip1967Implementation: null },
      sourcesSucceededCount: 3,
    });
    const smallPair = makePair({ liquidityUsd: 20000 }); // reserveUsd = 10000
    const blockedImpact = computeTradePreflight({
      tokenRisk: cleanRisk,
      spread: computeDexSpread({ pairs: [smallPair], oraclePriceUsd: 1.0 }),
      deepestPool: smallPair,
      amountUsd: 1000, // impact ~ 9.09% > 2 * 2%
      maxSlippagePct: 2.0,
      swapGasUsd: 0.01,
    });
    expect(blockedImpact.verdict).toBe("BLOCK");
    expect(blockedImpact.blockReasons).toContain("PRICE_IMPACT_EXCEEDS_2X_MAX_SLIPPAGE");
  });
});

describe("parseBatchEvmAddresses", () => {
  it("deduplicates valid addresses and rejects invalid or out-of-range inputs", () => {
    const a1 = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
    const a2 = "0x4200000000000000000000000000000000000006";
    const valid = parseBatchEvmAddresses(`${a1}, ${a2}, ${a1.toLowerCase()}`);
    expect(valid).toEqual({
      ok: true,
      addresses: [a1.toLowerCase(), a2.toLowerCase()],
    });

    expect(parseBatchEvmAddresses(a1).ok).toBe(false);
    expect(parseBatchEvmAddresses(`${a1},not-valid`).ok).toBe(false);
    expect(
      parseBatchEvmAddresses([
        a1,
        a2,
        "0x1111111111111111111111111111111111111111",
        "0x2222222222222222222222222222222222222222",
        "0x3333333333333333333333333333333333333333",
        "0x4444444444444444444444444444444444444444",
      ]).ok
    ).toBe(false);
  });
});
