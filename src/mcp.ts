import type { Context } from "hono";
import {
  HTTPFacilitatorClient,
  getFacilitatorResponseError,
  type FacilitatorClient,
} from "@x402/core/server";
import type { Network, PaymentPayload } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { x402ResourceServer } from "@x402/hono";
import type { AppConfig } from "./app.js";
import {
  ENDPOINT_CATALOG,
  findCatalogEntry,
  resolveUsdcAssetAddress,
  usdToUsdcAtomic,
  type EndpointCatalogEntry,
  type ToolSlug,
} from "./config/catalog.js";
import {
  SUPPORTED_CHAIN_SLUGS,
  isValidEvmAddress,
  parseBatchEvmAddresses,
  resolveChain,
  type ChainConfig,
} from "./config/chains.js";
import {
  SsrfValidationError,
  UpstreamHttpError,
  validateAuditTargetUrl,
  type FetchLike,
} from "./lib/http.js";
import { analyzeDexSpread } from "./services/dexSpread.js";
import { analyzeGasOracle } from "./services/gasOracle.js";
import { analyzeTokenBatch } from "./services/tokenBatch.js";
import { analyzeTokenSafety } from "./services/tokenSafety.js";
import { analyzeTradePreflight } from "./services/tradePreflight.js";
import { analyzeWalletProfile } from "./services/walletProfile.js";
import { analyzeX402Endpoint } from "./services/x402Audit.js";

export const SUPPORTED_MCP_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const DEFAULT_MCP_VERSION = "2025-03-26";

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

const CHAIN_ENUM = [...SUPPORTED_CHAIN_SLUGS];

const PAID_TOOL_SLUGS: Record<string, ToolSlug> = {
  token_safety: "token-safety",
  dex_spread: "dex-spread",
  wallet_profile: "wallet-profile",
  x402_audit: "x402-audit",
  trade_preflight: "trade-preflight",
  token_batch: "token-batch",
  gas_oracle: "gas-oracle",
};

function catalogOutputSchema(slug: ToolSlug): Record<string, unknown> {
  return findCatalogEntry(slug)?.outputSchema ?? { type: "object", properties: {} };
}

export const MCP_TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: "preflight_catalog",
    title: "PreFlight402 Free Service Catalog",
    description:
      "Free tool: returns the full PreFlight402 catalog, supported EVM chains, Base Mainnet USDC pricing, and discovery URLs.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "API name" },
        network: { type: "string", description: "CAIP-2 payment network ID" },
        asset: { type: "string", description: "Settlement token symbol (USDC)" },
        payTo: { type: ["string", "null"], description: "Cold wallet payout address" },
        supportedChains: { type: "array", items: { type: "string" } },
        mcpEndpoint: { type: "string" },
        openapiUrl: { type: "string" },
        tools: { type: "array", items: { type: "object" } },
      },
      required: [
        "name",
        "network",
        "asset",
        "payTo",
        "supportedChains",
        "mcpEndpoint",
        "openapiUrl",
        "tools",
      ],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "preflight_sample",
    title: "PreFlight402 Free Sample Inspector",
    description:
      "Free tool: returns a deterministic sample JSON report for any paid PreFlight402 tool before spending USDC.",
    inputSchema: {
      type: "object",
      properties: {
        tool: {
          type: "string",
          enum: [
            "token-safety",
            "dex-spread",
            "wallet-profile",
            "x402-audit",
            "trade-preflight",
            "token-batch",
            "gas-oracle",
          ],
          description: "Slug of the PreFlight402 tool to preview.",
        },
      },
      required: ["tool"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        sample: { type: "boolean", description: "Always true for sample responses" },
        tool: { type: "string", description: "Catalog slug of the previewed tool" },
        endpoint: { type: "string", description: "Full paid HTTP GET endpoint URL" },
        price: { type: "string", description: "Formatted USD price" },
        priceUsd: { type: "number", description: "Numeric USD price per call" },
        network: { type: "string", description: "CAIP-2 payment network ID" },
        data: { type: "object", description: "Sample JSON report payload" },
      },
      required: ["sample", "tool", "endpoint", "price", "priceUsd", "network", "data"],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "token_safety",
    title: "Pre-Trade EVM Token Safety & Honeypot Audit ($0.015 USDC)",
    description:
      "Paid via x402 ($0.015 USDC on Base): aggregates GoPlus token_security, Honeypot.is v2 simulation, DexScreener liquidity, and EVM RPC bytecode/proxy checks into a 0-100 risk score.",
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "0x-prefixed EVM token contract address.",
        },
        chain: {
          type: "string",
          enum: CHAIN_ENUM,
          default: "base",
          description: "EVM chain slug (defaults to base).",
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("token-safety"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "dex_spread",
    title: "Cross-DEX Pool Spread & Depth Arbitrage ($0.010 USDC)",
    description:
      "Paid via x402 ($0.010 USDC on Base): compares active DEX pool prices and DefiLlama oracle pricing to return best buy/sell pools, gross spread %, and liquidity.",
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "0x-prefixed EVM token contract address.",
        },
        chain: {
          type: "string",
          enum: CHAIN_ENUM,
          default: "base",
          description: "EVM chain slug (defaults to base).",
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("dex-spread"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "wallet_profile",
    title: "Counterparty Wallet Security & Bytecode Profile ($0.010 USDC)",
    description:
      "Paid via x402 ($0.010 USDC on Base): screens an EVM address via GoPlus address_security and live EVM RPC bytecode/nonce/native balance inspection.",
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "0x-prefixed EVM wallet or contract address.",
        },
        chain: {
          type: "string",
          enum: CHAIN_ENUM,
          default: "base",
          description: "EVM chain slug (defaults to base).",
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("wallet-profile"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "x402_audit",
    title: "Live x402 Endpoint Compliance & Latency Audit ($0.005 USDC)",
    description:
      "Paid via x402 ($0.005 USDC on Base): SSRF-hardened probe verifying HTTP 402 payment challenge validity, payTo/network configuration, /.well-known/x402.json, and latency.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          format: "uri",
          description: "Public HTTPS URL of an x402 endpoint to audit.",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("x402-audit"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "trade_preflight",
    title: "All-in-One Trade Execution Preflight & Slippage Gate ($0.025 USDC)",
    description:
      "Paid via x402 ($0.025 USDC on Base): combines token safety, honeypot simulation, constant-product price impact, swap gas USD fee, oracle deviation, and GO/CAUTION/BLOCK verdict.",
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "0x-prefixed EVM token contract address.",
        },
        chain: {
          type: "string",
          enum: CHAIN_ENUM,
          default: "base",
          description: "EVM chain slug (defaults to base).",
        },
        amountUsd: {
          type: "number",
          default: 1000,
          minimum: 1,
          maximum: 10000000,
          description: "Intended trade size in USD (defaults to 1000).",
        },
        maxSlippagePct: {
          type: "number",
          default: 2.0,
          description: "Maximum allowed price impact percentage (greater than 0 and less than 50, defaults to 2.0).",
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("trade-preflight"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "token_batch",
    title: "Batch EVM Token Safety & Liquidity Screener (2-5 Tokens) ($0.025 USDC)",
    description:
      "Paid via x402 ($0.025 USDC on Base): screens 2 to 5 EVM tokens in parallel using GoPlus, DexScreener batch pools, and DefiLlama pricing ranked by risk score.",
    inputSchema: {
      type: "object",
      properties: {
        addresses: {
          type: "array",
          items: { type: "string" },
          minItems: 2,
          maxItems: 5,
          description:
            "2 to 5 0x-prefixed EVM token contract addresses (also accepts comma-separated string).",
        },
        chain: {
          type: "string",
          enum: CHAIN_ENUM,
          default: "base",
          description: "EVM chain slug (defaults to base).",
        },
      },
      required: ["addresses"],
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("token-batch"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "gas_oracle",
    title: "Live Multi-Chain EVM Gas Price & Swap Fee USD Oracle ($0.005 USDC)",
    description:
      "Paid via x402 ($0.005 USDC on Base): fetches live RPC gas prices across Base, Ethereum, Arbitrum, Polygon, BSC, and Optimism with USD swap fee estimates.",
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["all", ...CHAIN_ENUM],
          default: "all",
          description: "Target chain slug or 'all' for all 6 EVM chains (defaults to all).",
        },
      },
      additionalProperties: false,
    },
    outputSchema: catalogOutputSchema("gas-oracle"),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
];

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

interface McpToolResult {
  isError: boolean;
  structuredContent?: unknown;
  content: Array<{ type: "text"; text: string }>;
  _meta?: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function jsonRpcResult(c: Context, id: string | number | null, result: unknown) {
  return c.json({ jsonrpc: "2.0", id, result });
}

function jsonRpcError(
  c: Context,
  id: string | number | null,
  code: number,
  message: string,
  status: 200 | 400 = 200
) {
  return c.json({ jsonrpc: "2.0", id, error: { code, message } }, status);
}

function toolJsonError(payload: Record<string, unknown>): McpToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

function paymentChallengeError(
  paymentRequired: Record<string, unknown>,
  meta?: Record<string, unknown>
): McpToolResult {
  const result: McpToolResult = {
    isError: true,
    structuredContent: paymentRequired,
    content: [{ type: "text", text: JSON.stringify(paymentRequired) }],
  };
  if (meta) {
    result._meta = meta;
  }
  return result;
}

function negotiateProtocolVersion(params: unknown): string {
  if (isPlainObject(params) && typeof params.protocolVersion === "string") {
    const requested = params.protocolVersion;
    if ((SUPPORTED_MCP_VERSIONS as readonly string[]).includes(requested)) {
      return requested;
    }
  }
  return DEFAULT_MCP_VERSION;
}

function parseOptionalChainArg(
  rawChain: unknown
): { ok: true; chain: ChainConfig } | { ok: false; error: McpToolResult } {
  if (rawChain !== undefined && typeof rawChain !== "string") {
    return {
      ok: false,
      error: toolJsonError({
        error: "INVALID_ARGUMENTS",
        message: `Unsupported chain. Supported: ${SUPPORTED_CHAIN_SLUGS.join(", ")}.`,
      }),
    };
  }

  const chain = resolveChain(typeof rawChain === "string" ? rawChain : undefined);
  if (!chain) {
    return {
      ok: false,
      error: toolJsonError({
        error: "INVALID_ARGUMENTS",
        message: `Unsupported chain '${String(rawChain)}'. Supported: ${SUPPORTED_CHAIN_SLUGS.join(", ")}.`,
      }),
    };
  }

  return { ok: true, chain };
}

function preparePaidToolRunner(
  slug: ToolSlug,
  args: Record<string, unknown>,
  fetchImpl: FetchLike
): { ok: true; run: () => Promise<unknown> } | { ok: false; error: McpToolResult } {
  if (slug === "x402-audit") {
    if (typeof args.url !== "string" || args.url.trim().length === 0) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_OR_UNSAFE_URL",
          message: "Argument 'url' must be a non-empty public HTTPS URL.",
        }),
      };
    }

    try {
      const normalizedUrl = validateAuditTargetUrl(args.url).toString();
      return { ok: true, run: () => analyzeX402Endpoint(normalizedUrl, fetchImpl) };
    } catch (error) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_OR_UNSAFE_URL",
          message: error instanceof Error ? error.message : "Invalid target URL.",
        }),
      };
    }
  }

  if (slug === "gas-oracle") {
    if (args.chain !== undefined && typeof args.chain !== "string") {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_ARGUMENTS",
          message: `Unsupported chain. Use 'all' or one of: ${SUPPORTED_CHAIN_SLUGS.join(", ")}.`,
        }),
      };
    }
    if (
      args.chain === undefined ||
      args.chain.trim() === "" ||
      args.chain.trim().toLowerCase() === "all"
    ) {
      return { ok: true, run: () => analyzeGasOracle("all", fetchImpl) };
    }
    const resolved = resolveChain(args.chain);
    if (!resolved) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_ARGUMENTS",
          message: `Unsupported chain '${args.chain}'. Use 'all' or one of: ${SUPPORTED_CHAIN_SLUGS.join(", ")}.`,
        }),
      };
    }
    return { ok: true, run: () => analyzeGasOracle(resolved, fetchImpl) };
  }

  const resolvedChain = parseOptionalChainArg(args.chain);
  if (!resolvedChain.ok) {
    return resolvedChain;
  }
  const chain = resolvedChain.chain;

  if (slug === "token-batch") {
    const validAddressesArg =
      typeof args.addresses === "string" ||
      (Array.isArray(args.addresses) && args.addresses.every((item) => typeof item === "string"));
    if (!validAddressesArg) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_ARGUMENTS",
          message:
            "Argument 'addresses' must be an array or comma-separated string of 2 to 5 0x EVM addresses.",
        }),
      };
    }
    const parsedBatch = parseBatchEvmAddresses(args.addresses as string | string[]);
    if (!parsedBatch.ok) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_ARGUMENTS",
          message: parsedBatch.message,
        }),
      };
    }
    return { ok: true, run: () => analyzeTokenBatch(chain, parsedBatch.addresses, fetchImpl) };
  }

  if (typeof args.address !== "string" || !isValidEvmAddress(args.address)) {
    return {
      ok: false,
      error: toolJsonError({
        error: "INVALID_ARGUMENTS",
        message: "Argument 'address' must be a valid 0x EVM address.",
      }),
    };
  }

  const address = args.address;
  if (slug === "trade-preflight") {
    const amountUsd = args.amountUsd === undefined ? 1000 : args.amountUsd;
    if (
      typeof amountUsd !== "number" ||
      !Number.isFinite(amountUsd) ||
      amountUsd < 1 ||
      amountUsd > 10_000_000
    ) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_ARGUMENTS",
          message: "Argument 'amountUsd' must be a finite number between 1 and 10000000.",
        }),
      };
    }
    const maxSlippagePct = args.maxSlippagePct === undefined ? 2.0 : args.maxSlippagePct;
    if (
      typeof maxSlippagePct !== "number" ||
      !Number.isFinite(maxSlippagePct) ||
      maxSlippagePct <= 0 ||
      maxSlippagePct >= 50
    ) {
      return {
        ok: false,
        error: toolJsonError({
          error: "INVALID_ARGUMENTS",
          message:
            "Argument 'maxSlippagePct' must be a finite number greater than 0 and less than 50.",
        }),
      };
    }
    return {
      ok: true,
      run: () => analyzeTradePreflight(chain, address, amountUsd, maxSlippagePct, fetchImpl),
    };
  }

  if (slug === "token-safety") {
    return { ok: true, run: () => analyzeTokenSafety(chain, address, fetchImpl) };
  }
  if (slug === "dex-spread") {
    return { ok: true, run: () => analyzeDexSpread(chain, address, fetchImpl) };
  }
  return { ok: true, run: () => analyzeWalletProfile(chain, address, fetchImpl) };
}

/**
 * Creates a stateless Streamable HTTP MCP handler with native x402 v2 over-MCP payment support.
 */
export function createMcpHandler(params: {
  config: AppConfig;
  walletConfigured: boolean;
  fetchImpl: FetchLike;
  facilitatorClient?: FacilitatorClient;
  resolveOrigin: (requestUrl: string) => string;
}) {
  const { config, walletConfigured, fetchImpl, resolveOrigin } = params;
  let readyMcpResourceServer: x402ResourceServer | null = null;

  // Lazily initialize x402ResourceServer strictly inside an active paid request's I/O context
  // so Cloudflare Workers never rejects cross-request promise resolution.
  async function getMcpResourceServer(): Promise<x402ResourceServer> {
    if (readyMcpResourceServer) {
      return readyMcpResourceServer;
    }

    const facilitatorClient =
      params.facilitatorClient ??
      new HTTPFacilitatorClient({
        url: config.facilitatorUrl,
      });

    const server = new x402ResourceServer(facilitatorClient)
      .register(config.network as Network, new ExactEvmScheme())
      .registerExtension(bazaarResourceServerExtension);

    await server.initialize();
    readyMcpResourceServer = server;
    return server;
  }

  function buildPaymentRequired(
    entry: EndpointCatalogEntry,
    origin: string,
    errorMessage: string
  ): Record<string, unknown> {
    return {
      x402Version: 2,
      error: errorMessage,
      resource: {
        url: `${origin}${entry.path}`,
        description: entry.description,
        mimeType: "application/json",
      },
      accepts: [
        {
          scheme: "exact",
          network: config.network,
          amount: usdToUsdcAtomic(entry.priceUsd),
          asset: resolveUsdcAssetAddress(config.network),
          payTo: config.payToAddress,
          maxTimeoutSeconds: 300,
          extra: {
            name: "USD Coin",
            version: "2",
          },
        },
      ],
    };
  }

  async function executePaidTool(
    entry: EndpointCatalogEntry,
    args: Record<string, unknown>,
    meta: unknown,
    origin: string
  ): Promise<McpToolResult> {
    if (!walletConfigured) {
      return toolJsonError({
        error: "WALLET_NOT_CONFIGURED",
        message: "PAY_TO_ADDRESS is unset or placeholder 0x000...000.",
      });
    }

    const prepared = preparePaidToolRunner(entry.slug, args, fetchImpl);
    if (!prepared.ok) {
      return prepared.error;
    }

    const rawPayment = isPlainObject(meta) ? meta["x402/payment"] : undefined;
    if (!isPlainObject(rawPayment)) {
      return paymentChallengeError(buildPaymentRequired(entry, origin, "Payment required"));
    }

    let resourceServer: x402ResourceServer;
    try {
      resourceServer = await getMcpResourceServer();
    } catch (error) {
      const facilitatorError = getFacilitatorResponseError(error);
      const detail = facilitatorError
        ? facilitatorError.message
        : error instanceof Error
          ? error.message
          : "Facilitator initialization failed";
      return toolJsonError({ error: "FACILITATOR_UNAVAILABLE", message: detail });
    }

    const paymentPayload = rawPayment as unknown as PaymentPayload;
    const requirements = await resourceServer.buildPaymentRequirements({
      scheme: "exact",
      price: entry.price,
      network: config.network as Network,
      payTo: config.payToAddress,
    });

    let matched;
    try {
      matched = resourceServer.findMatchingRequirements(requirements, paymentPayload);
    } catch {
      matched = undefined;
    }

    if (!matched) {
      return paymentChallengeError(
        buildPaymentRequired(entry, origin, "Payment payload does not match accepted requirements")
      );
    }

    const verifyResult = await resourceServer.verifyPayment(paymentPayload, matched);
    if (!verifyResult.isValid) {
      return paymentChallengeError(
        buildPaymentRequired(entry, origin, verifyResult.invalidReason ?? "Payment verification failed")
      );
    }

    let report: unknown;
    try {
      report = await prepared.run();
    } catch (error) {
      if (error instanceof SsrfValidationError) {
        return toolJsonError({ error: "INVALID_OR_UNSAFE_URL", message: error.message });
      }
      if (error instanceof UpstreamHttpError) {
        return toolJsonError({ error: "UPSTREAM_UNAVAILABLE", message: error.message });
      }
      return toolJsonError({
        error: "UPSTREAM_UNAVAILABLE",
        message: error instanceof Error ? error.message : "Service execution failed",
      });
    }

    const settleResult = await resourceServer.settlePayment(paymentPayload, matched);
    if (!settleResult.success) {
      return paymentChallengeError(
        buildPaymentRequired(entry, origin, settleResult.errorReason ?? "Payment settlement failed"),
        { "x402/payment-response": settleResult }
      );
    }

    return {
      isError: false,
      structuredContent: report,
      content: [{ type: "text", text: JSON.stringify(report) }],
      _meta: { "x402/payment-response": settleResult },
    };
  }

  return async (c: Context): Promise<Response> => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return jsonRpcError(c, null, -32700, "Parse error: invalid JSON", 400);
    }

    if (
      !isPlainObject(rawBody) ||
      rawBody.jsonrpc !== "2.0" ||
      typeof rawBody.method !== "string"
    ) {
      return jsonRpcError(c, null, -32600, "Invalid Request", 400);
    }

    const body = rawBody as unknown as JsonRpcRequest;

    if (!Object.prototype.hasOwnProperty.call(body, "id") || body.id === undefined) {
      return c.body(null, 202);
    }

    const id = body.id ?? null;

    if (body.method === "initialize") {
      const protocolVersion = negotiateProtocolVersion(body.params);
      return jsonRpcResult(c, id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: "preflight402",
          title: "PreFlight402 Web3 Risk & x402 Audit",
          version: "1.0.0",
        },
        instructions:
          "PreFlight402 provides Web3 trade execution preflight, batch token screening, multi-chain gas oracle, DEX spread, wallet screening, and x402 endpoint audit tools. Call preflight_catalog or preflight_sample for free. Paid tools (trade_preflight $0.025, token_batch $0.025, token_safety $0.015, dex_spread $0.010, wallet_profile $0.010, gas_oracle $0.005, x402_audit $0.005) accept Base Mainnet USDC payments via _meta['x402/payment'] or direct HTTP GET with PAYMENT-SIGNATURE.",
      });
    }

    if (body.method === "ping") {
      return jsonRpcResult(c, id, {});
    }

    if (body.method === "tools/list") {
      return jsonRpcResult(c, id, { tools: MCP_TOOL_DEFINITIONS });
    }

    if (body.method === "tools/call") {
      const callParams = isPlainObject(body.params) ? body.params : {};
      const toolName = callParams.name;
      if (typeof toolName !== "string") {
        return jsonRpcError(c, id, -32602, "Missing tool name");
      }

      const args = isPlainObject(callParams.arguments) ? callParams.arguments : {};
      const origin = resolveOrigin(c.req.url);

      if (toolName === "preflight_catalog") {
        const payload = {
          name: "PreFlight402",
          network: config.network,
          asset: "USDC",
          payTo: walletConfigured ? config.payToAddress : null,
          supportedChains: SUPPORTED_CHAIN_SLUGS,
          mcpEndpoint: `${origin}/mcp`,
          openapiUrl: `${origin}/openapi.json`,
          tools: ENDPOINT_CATALOG.map((item) => ({
            mcpTool: item.slug.replace(/-/g, "_"),
            slug: item.slug,
            httpEndpoint: `${origin}${item.path}`,
            price: item.price,
            priceUsd: item.priceUsd,
            description: item.description,
            sampleUrl: `${origin}/v1/sample/${item.slug}`,
          })),
        };
        return jsonRpcResult(c, id, {
          isError: false,
          structuredContent: payload,
          content: [{ type: "text", text: JSON.stringify(payload) }],
        });
      }

      if (toolName === "preflight_sample") {
        const requestedTool = typeof args.tool === "string" ? args.tool : "";
        const entry = findCatalogEntry(requestedTool);
        if (!entry) {
          return jsonRpcResult(
            c,
            id,
            toolJsonError({
              error: "SAMPLE_NOT_FOUND",
              availableTools: ENDPOINT_CATALOG.map((e) => e.slug),
            })
          );
        }

        const samplePayload = {
          sample: true,
          tool: entry.slug,
          endpoint: `${origin}${entry.path}`,
          price: entry.price,
          priceUsd: entry.priceUsd,
          network: config.network,
          data: entry.outputExample,
        };
        return jsonRpcResult(c, id, {
          isError: false,
          structuredContent: samplePayload,
          content: [{ type: "text", text: JSON.stringify(samplePayload) }],
        });
      }

      const paidSlug = PAID_TOOL_SLUGS[toolName];
      const entry = paidSlug ? findCatalogEntry(paidSlug) : undefined;
      if (entry) {
        const result = await executePaidTool(entry, args, callParams._meta, origin);
        return jsonRpcResult(c, id, result);
      }

      return jsonRpcError(c, id, -32602, `Unknown tool: ${toolName}`);
    }

    return jsonRpcError(c, id, -32601, `Method not found: ${body.method}`);
  };
}
