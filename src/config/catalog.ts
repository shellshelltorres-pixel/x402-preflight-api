export type ToolSlug =
  | "token-safety"
  | "dex-spread"
  | "wallet-profile"
  | "x402-audit"
  | "trade-preflight"
  | "token-batch"
  | "gas-oracle";

export interface EndpointCatalogEntry {
  slug: ToolSlug;
  method: "GET";
  path: `/v1/${ToolSlug}`;
  price: string;
  priceUsd: number;
  serviceName: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  queryParams: Array<{
    name: string;
    required: boolean;
    description: string;
    example: string;
  }>;
  inputExample: Record<string, unknown>;
  inputSchema: Record<string, unknown>;
  outputExample: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export const ENDPOINT_CATALOG: EndpointCatalogEntry[] = [
  {
    slug: "token-safety",
    method: "GET",
    path: "/v1/token-safety",
    price: "$0.015",
    priceUsd: 0.015,
    serviceName: "PreFlight402 Token Safety",
    title: "Pre-Trade EVM Token Safety & Honeypot Audit",
    description:
      "Aggregates GoPlus token_security, Honeypot.is v2 simulation, DexScreener liquidity, and live EVM RPC bytecode/proxy checks into a normalized 0-100 risk score and SAFE/CAUTION/DANGER verdict.",
    category: "security",
    tags: ["web3", "security", "honeypot", "token-audit", "base", "defi"],
    queryParams: [
      {
        name: "chain",
        required: false,
        description: "EVM chain slug or ID (base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to base.",
        example: "base",
      },
      {
        name: "address",
        required: true,
        description: "0x-prefixed EVM token contract address.",
        example: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      },
    ],
    inputExample: {
      chain: "base",
      address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    },
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          description: "Chain slug or ID (base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to base.",
        },
        address: {
          type: "string",
          description: "0x-prefixed EVM token contract address.",
          pattern: "^0x[a-fA-F0-9]{40}$",
        },
      },
      required: ["address"],
    },
    outputExample: {
      chain: "base",
      chainId: 8453,
      address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      name: "USD Coin",
      symbol: "USDC",
      verdict: "SAFE",
      riskScore: 10,
      buyTaxPct: 0,
      sellTaxPct: 0,
      isHoneypot: false,
      liquidityUsd: 42500000,
      flags: ["UPGRADEABLE_PROXY"],
      confidence: "HIGH",
      recommendation: "Proceed with standard slippage and position sizing checks.",
    },
    outputSchema: {
      type: "object",
      properties: {
        chain: { type: "string" },
        chainId: { type: "number" },
        address: { type: "string" },
        verdict: { type: "string", enum: ["SAFE", "CAUTION", "DANGER"] },
        riskScore: { type: "number" },
        buyTaxPct: { type: ["number", "null"] },
        sellTaxPct: { type: ["number", "null"] },
        isHoneypot: { type: "boolean" },
        liquidityUsd: { type: "number" },
        flags: { type: "array", items: { type: "string" } },
        confidence: { type: "string", enum: ["HIGH", "MEDIUM", "LOW"] },
      },
    },
  },
  {
    slug: "dex-spread",
    method: "GET",
    path: "/v1/dex-spread",
    price: "$0.010",
    priceUsd: 0.01,
    serviceName: "PreFlight402 DEX Spread",
    title: "Cross-DEX Arbitrage Spread & Oracle Deviation",
    description:
      "Compares live DEX liquidity pools from DexScreener against DefiLlama oracle price to compute best buy/sell pools, gross spread %, bottleneck liquidity, and actionability.",
    category: "market-data",
    tags: ["defi", "arbitrage", "dex", "spread", "oracle", "base"],
    queryParams: [
      {
        name: "chain",
        required: false,
        description: "EVM chain slug or ID (base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to base.",
        example: "base",
      },
      {
        name: "address",
        required: true,
        description: "0x-prefixed EVM token contract address.",
        example: "0x4200000000000000000000000000000000000006",
      },
    ],
    inputExample: {
      chain: "base",
      address: "0x4200000000000000000000000000000000000006",
    },
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "EVM chain slug or ID. Defaults to base." },
        address: {
          type: "string",
          description: "0x-prefixed EVM token contract address.",
          pattern: "^0x[a-fA-F0-9]{40}$",
        },
      },
      required: ["address"],
    },
    outputExample: {
      chain: "base",
      chainId: 8453,
      address: "0x4200000000000000000000000000000000000006",
      symbol: "WETH",
      poolCount: 4,
      grossSpreadPct: 0.42,
      minBottleneckLiquidityUsd: 250000,
      oraclePriceUsd: 3250.15,
      oracleDeviationPct: 0.08,
      isActionable: true,
      reason: "Actionable spread of 0.42% with $250000 min pool liquidity.",
    },
    outputSchema: {
      type: "object",
      properties: {
        chain: { type: "string" },
        poolCount: { type: "number" },
        grossSpreadPct: { type: "number" },
        minBottleneckLiquidityUsd: { type: "number" },
        oraclePriceUsd: { type: ["number", "null"] },
        oracleDeviationPct: { type: ["number", "null"] },
        isActionable: { type: "boolean" },
        reason: { type: "string" },
      },
    },
  },
  {
    slug: "wallet-profile",
    method: "GET",
    path: "/v1/wallet-profile",
    price: "$0.010",
    priceUsd: 0.01,
    serviceName: "PreFlight402 Wallet Risk",
    title: "Counterparty Wallet & Contract Risk Profile",
    description:
      "Checks GoPlus address_security sanctions/phishing/exploit labels alongside live EVM RPC bytecode, nonce, and native balance for safe agent counterparty screening.",
    category: "security",
    tags: ["aml", "kyc-free", "wallet-screening", "security", "base"],
    queryParams: [
      {
        name: "chain",
        required: false,
        description: "EVM chain slug or ID (base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to base.",
        example: "base",
      },
      {
        name: "address",
        required: true,
        description: "0x-prefixed wallet or contract address.",
        example: "0x1111111111111111111111111111111111111111",
      },
    ],
    inputExample: {
      chain: "base",
      address: "0x1111111111111111111111111111111111111111",
    },
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "EVM chain slug or ID. Defaults to base." },
        address: {
          type: "string",
          description: "0x-prefixed EVM wallet or contract address.",
          pattern: "^0x[a-fA-F0-9]{40}$",
        },
      },
      required: ["address"],
    },
    outputExample: {
      chain: "base",
      chainId: 8453,
      address: "0x1111111111111111111111111111111111111111",
      verdict: "SAFE",
      riskScore: 0,
      isContract: false,
      bytecodeSizeBytes: 0,
      txCount: 42,
      nativeBalanceWei: "150000000000000000",
      maliciousFlags: [],
      recommendation: "No malicious flags found; standard counterparty risk.",
    },
    outputSchema: {
      type: "object",
      properties: {
        chain: { type: "string" },
        verdict: { type: "string", enum: ["SAFE", "CAUTION", "DANGER"] },
        riskScore: { type: "number" },
        isContract: { type: "boolean" },
        txCount: { type: ["number", "null"] },
        maliciousFlags: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    slug: "x402-audit",
    method: "GET",
    path: "/v1/x402-audit",
    price: "$0.005",
    priceUsd: 0.005,
    serviceName: "PreFlight402 Endpoint Audit",
    title: "Live x402 Endpoint Health & Compliance Audit",
    description:
      "SSRF-hardened probe verifying an external HTTPS endpoint returns a valid HTTP 402 x402 challenge, non-zero payTo address, network ID, /.well-known/x402.json manifest, and latency.",
    category: "infrastructure",
    tags: ["x402", "health-check", "compliance", "audit", "agents"],
    queryParams: [
      {
        name: "url",
        required: true,
        description: "Public https:// URL of the target x402 endpoint to audit.",
        example: "https://api.example.com/v1/data",
      },
    ],
    inputExample: {
      url: "https://api.example.com/v1/data",
    },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          pattern: "^https://",
          description: "Public https:// URL of the x402 endpoint to audit.",
        },
      },
      required: ["url"],
    },
    outputExample: {
      targetUrl: "https://api.example.com/v1/data",
      httpStatus: 402,
      trustScore: 100,
      isPayable: true,
      x402Version: 2,
      acceptedNetworks: ["eip155:8453"],
      payToAddresses: ["0x1234567890123456789012345678901234567890"],
      hasWellKnownManifest: true,
      latencyMs: 142,
      issues: [],
    },
    outputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
        httpStatus: { type: "number" },
        trustScore: { type: "number" },
        isPayable: { type: "boolean" },
        x402Version: { type: ["number", "null"] },
        acceptedNetworks: { type: "array", items: { type: "string" } },
        payToAddresses: { type: "array", items: { type: "string" } },
        hasWellKnownManifest: { type: "boolean" },
        latencyMs: { type: "number" },
        issues: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    slug: "trade-preflight",
    method: "GET",
    path: "/v1/trade-preflight",
    price: "$0.025",
    priceUsd: 0.025,
    serviceName: "PreFlight402 Trade Preflight",
    title: "All-in-One Trade Execution Preflight & Slippage Gate",
    description:
      "Single-call execution gate combining token safety, honeypot simulation, constant-product price impact, gas USD cost, oracle deviation, and GO/CAUTION/BLOCK verdict.",
    category: "defi-execution",
    tags: ["web3", "trading", "slippage", "preflight", "base", "defi"],
    queryParams: [
      {
        name: "address",
        required: true,
        description: "0x-prefixed EVM token contract address.",
        example: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      },
      {
        name: "chain",
        required: false,
        description: "EVM chain slug or ID (base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to base.",
        example: "base",
      },
      {
        name: "amountUsd",
        required: false,
        description: "Intended swap size in USD (1 to 10000000). Defaults to 1000.",
        example: "1000",
      },
      {
        name: "maxSlippagePct",
        required: false,
        description: "Maximum acceptable price impact percentage (greater than 0 and less than 50). Defaults to 2.0.",
        example: "2.0",
      },
    ],
    inputExample: {
      chain: "base",
      address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      amountUsd: 1000,
      maxSlippagePct: 2.0,
    },
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string", description: "0x-prefixed EVM token contract address" },
        chain: { type: "string", default: "base" },
        amountUsd: { type: "number", default: 1000 },
        maxSlippagePct: { type: "number", default: 2.0 },
      },
      required: ["address"],
    },
    outputExample: {
      chain: "base",
      chainId: 8453,
      address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      symbol: "USDC",
      amountUsd: 1000,
      maxSlippagePct: 2.0,
      verdict: "GO",
      safetyVerdict: "SAFE",
      riskScore: 0,
      isHoneypot: false,
      buyTaxPct: 0,
      sellTaxPct: 0,
      liquidityUsd: 42000000,
      oraclePriceUsd: 0.9999,
      oracleDeviationPct: 0.01,
      grossSpreadPct: 0.04,
      gasPriceGwei: 0.0085,
      estimatedPriceImpactPct: 0.0048,
      estimatedRoundTripCostPct: 0.6096,
      swapGasUsd: 0.003,
      gasCostPctOfTrade: 0.0003,
      maxSafeTradeUsd: 428571.43,
      recommendedDex: "uniswap",
      recommendedPairAddress: "0xd0b53d9277642d899df5c87a3966a349a798f224",
      blockReasons: [],
      warnings: [],
      flags: [],
    },
    outputSchema: {
      type: "object",
      properties: {
        chain: { type: "string" },
        verdict: { type: "string", enum: ["GO", "CAUTION", "BLOCK"] },
        safetyVerdict: { type: "string", enum: ["SAFE", "CAUTION", "DANGER"] },
        riskScore: { type: "number" },
        isHoneypot: { type: "boolean" },
        estimatedPriceImpactPct: { type: ["number", "null"] },
        estimatedRoundTripCostPct: { type: ["number", "null"] },
        swapGasUsd: { type: ["number", "null"] },
        maxSafeTradeUsd: { type: "number" },
        recommendedDex: { type: ["string", "null"] },
        blockReasons: { type: "array", items: { type: "string" } },
        warnings: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    slug: "token-batch",
    method: "GET",
    path: "/v1/token-batch",
    price: "$0.025",
    priceUsd: 0.025,
    serviceName: "PreFlight402 Batch Token Screener",
    title: "Batch EVM Token Safety & Liquidity Screener (2-5 Tokens)",
    description:
      "Screens 2 to 5 EVM tokens in parallel using GoPlus, DexScreener batch pools, and DefiLlama pricing, returning safety verdicts and liquidity ranked by risk.",
    category: "security",
    tags: ["web3", "batch", "screener", "token-safety", "base", "defi"],
    queryParams: [
      {
        name: "addresses",
        required: true,
        description: "Comma-separated list of 2 to 5 0x-prefixed EVM token contract addresses.",
        example:
          "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913,0x4200000000000000000000000000000000000006",
      },
      {
        name: "chain",
        required: false,
        description: "EVM chain slug or ID (base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to base.",
        example: "base",
      },
    ],
    inputExample: {
      chain: "base",
      addresses:
        "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913,0x4200000000000000000000000000000000000006",
    },
    inputSchema: {
      type: "object",
      properties: {
        addresses: {
          type: "string",
          description: "Comma-separated 2 to 5 0x EVM contract addresses",
        },
        chain: { type: "string", default: "base" },
      },
      required: ["addresses"],
    },
    outputExample: {
      chain: "base",
      chainId: 8453,
      requestedCount: 2,
      safeCount: 2,
      cautionCount: 0,
      dangerCount: 0,
      rankedTokens: [
        {
          address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          symbol: "USDC",
          name: "USD Coin",
          verdict: "SAFE",
          riskScore: 0,
          isHoneypot: false,
          buyTaxPct: 0,
          sellTaxPct: 0,
          priceUsd: 0.9999,
          liquidityUsd: 42000000,
          volume24hUsd: 85000000,
          poolCount: 8,
          flags: [],
        },
      ],
    },
    outputSchema: {
      type: "object",
      properties: {
        chain: { type: "string" },
        requestedCount: { type: "number" },
        safeCount: { type: "number" },
        cautionCount: { type: "number" },
        dangerCount: { type: "number" },
        rankedTokens: { type: "array", items: { type: "object" } },
      },
    },
  },
  {
    slug: "gas-oracle",
    method: "GET",
    path: "/v1/gas-oracle",
    price: "$0.005",
    priceUsd: 0.005,
    serviceName: "PreFlight402 Multi-Chain Gas Oracle",
    title: "Live Multi-Chain EVM Gas Price & Swap Fee USD Oracle",
    description:
      "Fetches live RPC gas prices across Base, Ethereum, Arbitrum, Polygon, BSC, and Optimism with USD fee estimates for transfers, DEX swaps, and arbitrage.",
    category: "infrastructure",
    tags: ["web3", "gas", "oracle", "multichain", "base", "defi"],
    queryParams: [
      {
        name: "chain",
        required: false,
        description:
          "Target chain slug ('all' for all 6 EVM chains, or base, ethereum, arbitrum, polygon, bsc, optimism). Defaults to all.",
        example: "all",
      },
    ],
    inputExample: {
      chain: "all",
    },
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", default: "all" },
      },
    },
    outputExample: {
      scope: "all",
      cheapestChain: "base",
      chains: [
        {
          chain: "base",
          chainId: 8453,
          name: "Base",
          status: "ok",
          nativeSymbol: "ETH",
          nativePriceUsd: 2500,
          gasPriceWei: "8500000",
          gasPriceGwei: 0.0085,
          blockNumber: 28500100,
          estimates: {
            erc20TransferUsd: 0.001381,
            dexSwapUsd: 0.003825,
            complexArbUsd: 0.007438,
          },
        },
      ],
    },
    outputSchema: {
      type: "object",
      properties: {
        scope: { type: "string" },
        cheapestChain: { type: ["string", "null"] },
        chains: { type: "array", items: { type: "object" } },
      },
    },
  },
];

export function findCatalogEntry(slug: string): EndpointCatalogEntry | undefined {
  return ENDPOINT_CATALOG.find((entry) => entry.slug === slug);
}

const USDC_ASSET_BY_CAIP2: Record<string, string> = {
  "eip155:8453": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "eip155:84532": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
};

export function resolveUsdcAssetAddress(network: string): string {
  return USDC_ASSET_BY_CAIP2[network] ?? USDC_ASSET_BY_CAIP2["eip155:8453"];
}

export function usdToUsdcAtomic(priceUsd: number): string {
  return String(Math.round(priceUsd * 1_000_000));
}

export function buildWellKnownX402CompatManifest(params: { origin: string }) {
  return {
    version: 1,
    resources: ENDPOINT_CATALOG.map((item) => `${params.origin}${item.path}`),
    instructions:
      "PreFlight402: pay-per-request Web3 token safety, cross-DEX spread, wallet screening & x402 endpoint audit API on Base Mainnet (USDC). OpenAPI spec at /openapi.json.",
  };
}

export function buildWellKnownX402Manifest(params: {
  origin: string;
  network: string;
  facilitatorUrl: string;
  payTo: string;
}) {
  const usdcAsset = resolveUsdcAssetAddress(params.network);
  return {
    x402Version: 2,
    name: "PreFlight402",
    description:
      "Pre-trade token safety, cross-DEX spread, counterparty wallet screening, and x402 endpoint auditor paid per request in Base USDC.",
    origin: params.origin,
    network: params.network,
    facilitator: params.facilitatorUrl,
    payTo: params.payTo,
    docs: {
      openapi: `${params.origin}/openapi.json`,
      llms: `${params.origin}/llms.txt`,
    },
    resources: ENDPOINT_CATALOG.map((item) => ({
      method: item.method,
      path: item.path,
      url: `${params.origin}${item.path}`,
      description: item.description,
      accepts: [
        {
          scheme: "exact",
          network: params.network,
          asset: usdcAsset,
          amount: usdToUsdcAtomic(item.priceUsd),
          payTo: params.payTo,
          extra: {
            name: "USD Coin",
            version: "2",
          },
        },
      ],
      extensions: {
        bazaar: {
          discoverable: true,
        },
      },
    })),
    services: ENDPOINT_CATALOG.map((item) => ({
      method: item.method,
      path: item.path,
      title: item.title,
      description: item.description,
      amount: item.priceUsd.toFixed(3),
      price: item.price,
      asset: "USDC",
      network: params.network,
      sampleUrl: `${params.origin}/v1/sample/${item.slug}`,
      extensions: {
        bazaar: {
          discoverable: true,
          category: item.category,
          tags: item.tags,
        },
      },
    })),
  };
}

export function buildOpenApiSpec(params: {
  origin: string;
  network: string;
  payTo: string;
}) {
  const paths: Record<string, unknown> = {
    "/health": {
      get: {
        summary: "Health & Configuration Status",
        security: [],
        responses: {
          "200": { description: "Worker is online" },
        },
      },
    },
    "/.well-known/x402": {
      get: {
        summary: "x402 Discovery Fan-Out Manifest",
        security: [],
        responses: {
          "200": { description: "x402scan-compatible discovery manifest JSON" },
        },
      },
    },
    "/.well-known/x402.json": {
      get: {
        summary: "x402 v2 Static Discovery Manifest",
        security: [],
        responses: {
          "200": { description: "Discovery manifest JSON" },
        },
      },
    },
  };

  for (const item of ENDPOINT_CATALOG) {
    paths[item.path] = {
      get: {
        summary: item.title,
        description: `${item.description} Requires x402 micropayment of ${item.price} USDC on ${params.network} to ${params.payTo}.`,
        "x-payment-info": {
          price: {
            mode: "fixed",
            currency: "USD",
            amount: item.priceUsd.toFixed(3),
          },
          protocols: [{ x402: {} }],
        },
        parameters: item.queryParams.map((q) => ({
          name: q.name,
          in: "query",
          required: q.required,
          description: q.description,
          schema: { type: "string" },
          example: q.example,
        })),
        responses: {
          "200": {
            description: "Successful analysis payload",
            content: {
              "application/json": {
                schema: item.outputSchema,
                example: item.outputExample,
              },
            },
          },
          "400": { description: "Invalid query parameters" },
          "402": {
            description: "x402 Payment Required challenge",
            content: {
              "application/json": {
                schema: { type: "object" },
              },
            },
          },
        },
      },
    };
    paths[`/v1/sample/${item.slug}`] = {
      get: {
        summary: `Free sample output for ${item.slug}`,
        security: [],
        responses: {
          "200": {
            description: "Deterministic sample JSON",
            content: {
              "application/json": {
                example: item.outputExample,
              },
            },
          },
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "PreFlight402 API",
      version: "1.0.0",
      description:
        "Keyless, permissionless pre-trade token safety, cross-DEX spread, counterparty screening, and x402 endpoint auditor monetized via Base USDC micropayments.",
      contact: {
        name: "PreFlight402",
        url: "https://github.com/shellshelltorres-pixel/x402-preflight-api",
      },
      "x-guidance":
        "Pay per request using x402 exact USDC on Base Mainnet (eip155:8453). Supported EVM chains: base, ethereum, arbitrum, polygon, bsc, optimism. Inspect free sample outputs via /v1/sample/{tool} before calling paid endpoints.",
    },
    servers: [{ url: params.origin }],
    paths,
  };
}

export function buildMcpServerCard(params: {
  origin: string;
  network: string;
  payTo: string;
}) {
  return {
    serverInfo: {
      name: "preflight402",
      title: "PreFlight402 Web3 Risk & x402 Audit",
      version: "1.0.0",
    },
    description:
      "Pre-trade EVM token safety, cross-DEX spread, wallet screening, and x402 endpoint audit tools via Streamable HTTP MCP and Base Mainnet USDC micropayments.",
    transport: {
      type: "streamable-http",
      endpoint: `${params.origin}/mcp`,
    },
    capabilities: {
      tools: true,
      resources: false,
      prompts: false,
    },
    authentication: {
      required: false,
      x402: {
        version: 2,
        network: params.network,
        asset: "USDC",
        assetAddress: resolveUsdcAssetAddress(params.network),
        payTo: params.payTo,
      },
    },
    documentationUrl: `${params.origin}/llms.txt`,
    repository: "https://github.com/shellshelltorres-pixel/x402-preflight-api",
    tools: [
      {
        name: "preflight_catalog",
        description:
          "List all PreFlight402 tools, supported EVM chains, USDC pricing, and discovery links (free).",
        paid: false,
      },
      {
        name: "preflight_sample",
        description:
          "Inspect a deterministic sample JSON response for any PreFlight402 tool before paying (free).",
        paid: false,
      },
      ...ENDPOINT_CATALOG.map((item) => ({
        name: item.slug.replace(/-/g, "_"),
        description: item.description,
        paid: true,
        price: item.price,
        priceUsd: item.priceUsd,
        httpEndpoint: `${params.origin}${item.path}`,
      })),
    ],
  };
}

export function buildAgentCard(params: {
  origin: string;
  network: string;
  payTo: string;
}) {
  return {
    name: "PreFlight402",
    description:
      "Autonomous pre-trade Web3 token safety, cross-DEX spread, counterparty wallet screening, and x402 endpoint auditing paid per request in Base USDC.",
    url: params.origin,
    version: "1.0.0",
    documentationUrl: `${params.origin}/llms.txt`,
    provider: {
      organization: "PreFlight402",
      url: "https://github.com/shellshelltorres-pixel/x402-preflight-api",
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    interfaces: {
      openapi: `${params.origin}/openapi.json`,
      mcp: `${params.origin}/mcp`,
      mcpServerCard: `${params.origin}/.well-known/mcp/server-card.json`,
      x402: `${params.origin}/.well-known/x402.json`,
    },
    payment: {
      protocol: "x402",
      version: 2,
      network: params.network,
      asset: "USDC",
      assetAddress: resolveUsdcAssetAddress(params.network),
      payTo: params.payTo,
    },
    skills: ENDPOINT_CATALOG.map((item) => ({
      id: item.slug,
      name: item.title,
      description: `${item.description} (${item.price} USDC on ${params.network})`,
      tags: item.tags,
      inputSchema: item.inputSchema,
      outputSchema: item.outputSchema,
      examples: [item.inputExample],
    })),
  };
}

export function buildLlmsTxt(params: {
  origin: string;
  network: string;
  facilitatorUrl: string;
  payTo: string;
}): string {
  const lines = [
    "# PreFlight402 — Agentic Pre-Trade & x402 Audit API",
    "",
    `Base URL: ${params.origin}`,
    `Network: ${params.network} (USDC)`,
    `PayTo: ${params.payTo}`,
    `Facilitator: ${params.facilitatorUrl}`,
    `OpenAPI: ${params.origin}/openapi.json`,
    `Discovery: ${params.origin}/.well-known/x402.json`,
    `MCP Endpoint (Streamable HTTP): ${params.origin}/mcp`,
    `MCP Server Card: ${params.origin}/.well-known/mcp/server-card.json`,
    `A2A Agent Card: ${params.origin}/.well-known/agent-card.json`,
    "",
    "## Paid Endpoints (x402 HTTP 402 Micropayments)",
    ...ENDPOINT_CATALOG.map(
      (item) =>
        `- ${item.method} ${item.path} (${item.price} USDC): ${item.description} | Free sample: ${params.origin}/v1/sample/${item.slug}`
    ),
    "",
    "## Quickstart for Autonomous Agents (@x402/fetch)",
    "```ts",
    "import { wrapFetchWithPayment } from '@x402/fetch';",
    `const res = await fetchWithPay('${params.origin}/v1/token-safety?chain=base&address=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');`,
    "const report = await res.json();",
    "```",
    "",
    "## Inspect HTTP 402 Challenge via curl",
    `curl -i "${params.origin}/v1/token-safety?chain=base&address=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"`,
  ];
  return lines.join("\n");
}
