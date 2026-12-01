import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import {
  HTTPFacilitatorClient,
  getFacilitatorResponseError,
  type FacilitatorClient,
  type RoutesConfig,
} from "@x402/core/server";
import type { Network } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import {
  bazaarResourceServerExtension,
  declareDiscoveryExtension,
} from "@x402/extensions/bazaar";
import {
  paymentMiddlewareFromHTTPServer,
  x402HTTPResourceServer,
  x402ResourceServer,
} from "@x402/hono";
import {
  SUPPORTED_CHAIN_SLUGS,
  isNonZeroEvmAddress,
  isValidEvmAddress,
  resolveChain,
} from "./config/chains.js";
import {
  ENDPOINT_CATALOG,
  buildAgentCard,
  buildLlmsTxt,
  buildMcpServerCard,
  buildOpenApiSpec,
  buildWellKnownX402CompatManifest,
  buildWellKnownX402Manifest,
  findCatalogEntry,
  resolveUsdcAssetAddress,
  usdToUsdcAtomic,
} from "./config/catalog.js";
import { createMcpHandler } from "./mcp.js";
import {
  SsrfValidationError,
  UpstreamHttpError,
  validateAuditTargetUrl,
  type FetchLike,
} from "./lib/http.js";
import { analyzeDexSpread } from "./services/dexSpread.js";
import { analyzeTokenSafety } from "./services/tokenSafety.js";
import { analyzeWalletProfile } from "./services/walletProfile.js";
import { analyzeX402Endpoint } from "./services/x402Audit.js";

export interface AppConfig {
  payToAddress: string;
  network: string;
  facilitatorUrl: string;
  basePublicUrl?: string;
}

export interface AppDeps {
  fetchImpl?: FetchLike;
  facilitatorClient?: FacilitatorClient;
  paymentMiddlewareOverride?: MiddlewareHandler;
}

const PAID_PATHS = new Set<string>(ENDPOINT_CATALOG.map((entry) => entry.path));

const evmQuerySchema = z.object({
  chain: z.string().optional(),
  address: z
    .string({ required_error: "Query parameter 'address' is required." })
    .refine(isValidEvmAddress, "Query parameter 'address' must be a valid 0x EVM address."),
});

const auditQuerySchema = z.object({
  url: z.string({ required_error: "Query parameter 'url' is required." }).min(1),
});

function resolvePublicOrigin(requestUrl: string, configuredBaseUrl?: string): string {
  if (configuredBaseUrl && configuredBaseUrl.trim() !== "") {
    return configuredBaseUrl.trim().replace(/\/+$/, "");
  }
  return new URL(requestUrl).origin;
}

/**
 * Builds the exact-path x402 route configuration map (strictly without wildcard routes).
 */
export function buildX402RoutesConfig(config: AppConfig): RoutesConfig {
  const routes: Record<string, Exclude<RoutesConfig, { accepts: unknown }>[string]> = {};

  for (const entry of ENDPOINT_CATALOG) {
    const routeKey = `${entry.method} ${entry.path}`;
    routes[routeKey] = {
      accepts: {
        scheme: "exact",
        price: entry.price,
        network: config.network as Network,
        payTo: config.payToAddress,
      },
      description: entry.description,
      mimeType: "application/json",
      serviceName: entry.serviceName,
      tags: entry.tags.slice(0, 5),
      extensions: {
        ...declareDiscoveryExtension({
          input: entry.inputExample,
          inputSchema: entry.inputSchema,
          output: {
            example: entry.outputExample,
            schema: entry.outputSchema,
          },
        }),
      },
      unpaidResponseBody: (ctx) => {
        const origin = resolvePublicOrigin(ctx.adapter.getUrl(), config.basePublicUrl);
        return {
          contentType: "application/json",
          body: {
            x402Version: 2,
            error: "Payment required",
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
            sampleUrl: `${origin}/v1/sample/${entry.slug}`,
            discoveryUrl: `${origin}/.well-known/x402.json`,
          },
        };
      },
    };
  }

  return routes;
}

export function createApp(config: AppConfig, deps: AppDeps = {}) {
  const app = new Hono();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const walletConfigured = isNonZeroEvmAddress(config.payToAddress);

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        "Accept",
        "MCP-Protocol-Version",
        "Mcp-Session-Id",
        "PAYMENT-SIGNATURE",
        "X-PAYMENT",
      ],
      exposeHeaders: [
        "Mcp-Session-Id",
        "PAYMENT-REQUIRED",
        "PAYMENT-RESPONSE",
        "X-PAYMENT-RESPONSE",
      ],
    })
  );

  // Guard paid routes when PAY_TO_ADDRESS is unset or placeholder, and reject clearly invalid query params before billing.
  app.use("*", async (c, next) => {
    if (!PAID_PATHS.has(c.req.path)) {
      return next();
    }

    if (!walletConfigured) {
      return c.json(
        {
          error: "WALLET_NOT_CONFIGURED",
          message:
            "PAY_TO_ADDRESS is unset or placeholder 0x000...000. Configure a valid public Base EVM address before accepting payments.",
        },
        503
      );
    }

    if (c.req.path === "/v1/x402-audit") {
      const urlParam = c.req.query("url");
      if (urlParam !== undefined) {
        try {
          validateAuditTargetUrl(urlParam);
        } catch (error) {
          return c.json(
            {
              error: "INVALID_OR_UNSAFE_URL",
              message: error instanceof Error ? error.message : "Invalid target URL.",
            },
            400
          );
        }
      }
      return next();
    }

    const chainParam = c.req.query("chain");
    if (chainParam !== undefined && !resolveChain(chainParam)) {
      return c.json(
        {
          error: "INVALID_CHAIN",
          message: `Unsupported chain '${chainParam}'. Supported: ${SUPPORTED_CHAIN_SLUGS.join(", ")}.`,
        },
        400
      );
    }

    const addressParam = c.req.query("address");
    if (addressParam !== undefined && !isValidEvmAddress(addressParam)) {
      return c.json(
        {
          error: "INVALID_ADDRESS",
          message: "Query parameter 'address' must be a valid 0x EVM address.",
        },
        400
      );
    }

    return next();
  });

  if (deps.paymentMiddlewareOverride) {
    app.use("*", deps.paymentMiddlewareOverride);
  } else if (walletConfigured) {
    let readyPaymentMiddleware: MiddlewareHandler | null = null;

    app.use("*", async (c, next) => {
      if (!PAID_PATHS.has(c.req.path)) {
        return next();
      }

      if (readyPaymentMiddleware) {
        return readyPaymentMiddleware(c, next);
      }

      // Initialize strictly within the active paid request's I/O context so Cloudflare Workers
      // never rejects a cross-request promise when a free route ran earlier in the isolate.
      const facilitatorClient =
        deps.facilitatorClient ??
        new HTTPFacilitatorClient({
          url: config.facilitatorUrl,
        });

      const resourceServer = new x402ResourceServer(facilitatorClient)
        .register(config.network as Network, new ExactEvmScheme())
        .registerExtension(bazaarResourceServerExtension);

      const routesConfig = buildX402RoutesConfig(config);
      const httpServer = new x402HTTPResourceServer(resourceServer, routesConfig);

      try {
        await httpServer.initialize();
      } catch (error) {
        const facilitatorError = getFacilitatorResponseError(error);
        const detail = facilitatorError
          ? facilitatorError.message
          : error instanceof Error
            ? error.message
            : "Facilitator initialization failed";
        return c.json({ error: "FACILITATOR_UNAVAILABLE", message: detail }, 502);
      }

      const mw = paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false);
      const result = await mw(c, next);
      readyPaymentMiddleware = mw;
      return result;
    });
  }

  // --- Free Discovery & Documentation Routes ---

  app.get("/", (c) => {
    const origin = resolvePublicOrigin(c.req.url, config.basePublicUrl);
    return c.json({
      name: "PreFlight402",
      description:
        "Autonomous pre-trade Web3 risk, cross-DEX spread, counterparty screening, and x402 audit API paid per request in Base USDC.",
      network: config.network,
      asset: "USDC",
      walletConfigured,
      payTo: walletConfigured ? config.payToAddress : null,
      endpoints: ENDPOINT_CATALOG.map((item) => ({
        method: item.method,
        path: item.path,
        price: item.price,
        sampleUrl: `${origin}/v1/sample/${item.slug}`,
      })),
      discovery: {
        wellKnown: `${origin}/.well-known/x402.json`,
        wellKnownX402: `${origin}/.well-known/x402`,
        openapi: `${origin}/openapi.json`,
        llmsTxt: `${origin}/llms.txt`,
        health: `${origin}/health`,
        mcp: `${origin}/mcp`,
        mcpServerCard: `${origin}/.well-known/mcp/server-card.json`,
        agentCard: `${origin}/.well-known/agent-card.json`,
      },
    });
  });

  app.get("/health", (c) => {
    return c.json({
      ok: true,
      service: "PreFlight402",
      network: config.network,
      facilitatorUrl: config.facilitatorUrl,
      walletConfigured,
      payToConfigured: walletConfigured ? config.payToAddress : null,
      supportedChains: SUPPORTED_CHAIN_SLUGS,
      timestamp: new Date().toISOString(),
    });
  });

  const renderWellKnownCompat = (requestUrl: string) => {
    const origin = resolvePublicOrigin(requestUrl, config.basePublicUrl);
    return buildWellKnownX402CompatManifest({ origin });
  };

  const renderWellKnownManifest = (requestUrl: string) => {
    const origin = resolvePublicOrigin(requestUrl, config.basePublicUrl);
    return buildWellKnownX402Manifest({
      origin,
      network: config.network,
      facilitatorUrl: config.facilitatorUrl,
      payTo: config.payToAddress,
    });
  };

  app.get("/.well-known/x402", (c) => c.json(renderWellKnownCompat(c.req.url)));
  app.get("/.well-known/x402.json", (c) => c.json(renderWellKnownManifest(c.req.url)));

  const renderMcpServerCard = (requestUrl: string) => {
    const origin = resolvePublicOrigin(requestUrl, config.basePublicUrl);
    return buildMcpServerCard({
      origin,
      network: config.network,
      payTo: config.payToAddress,
    });
  };

  const renderAgentCard = (requestUrl: string) => {
    const origin = resolvePublicOrigin(requestUrl, config.basePublicUrl);
    return buildAgentCard({
      origin,
      network: config.network,
      payTo: config.payToAddress,
    });
  };

  app.get("/.well-known/mcp/server-card.json", (c) => c.json(renderMcpServerCard(c.req.url)));
  app.get("/.well-known/mcp.json", (c) => c.json(renderMcpServerCard(c.req.url)));
  app.get("/.well-known/agent-card.json", (c) => c.json(renderAgentCard(c.req.url)));
  app.get("/.well-known/agent.json", (c) => c.json(renderAgentCard(c.req.url)));

  const mcpHandler = createMcpHandler({
    config,
    walletConfigured,
    fetchImpl,
    facilitatorClient: deps.facilitatorClient,
    resolveOrigin: (requestUrl) => resolvePublicOrigin(requestUrl, config.basePublicUrl),
  });

  app.post("/mcp", mcpHandler);

  const mcpMethodNotAllowed = (requestUrl: string) => {
    const origin = resolvePublicOrigin(requestUrl, config.basePublicUrl);
    return {
      error: "METHOD_NOT_ALLOWED",
      message: "Use POST /mcp for stateless Streamable HTTP MCP JSON-RPC 2.0 requests.",
      serverCard: `${origin}/.well-known/mcp/server-card.json`,
    };
  };

  app.get("/mcp", (c) => {
    c.header("Allow", "POST, OPTIONS");
    return c.json(mcpMethodNotAllowed(c.req.url), 405);
  });

  app.delete("/mcp", (c) => {
    c.header("Allow", "POST, OPTIONS");
    return c.json(mcpMethodNotAllowed(c.req.url), 405);
  });

  const FAVICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f172a"/><text x="32" y="42" text-anchor="middle" font-family="monospace" font-size="24" font-weight="bold" fill="#38bdf8">402</text></svg>';

  app.get("/favicon.svg", (c) => {
    c.header("Content-Type", "image/svg+xml");
    c.header("Cache-Control", "public, max-age=86400");
    return c.body(FAVICON_SVG);
  });

  app.get("/favicon.ico", (c) => {
    c.header("Content-Type", "image/svg+xml");
    c.header("Cache-Control", "public, max-age=86400");
    return c.body(FAVICON_SVG);
  });

  app.get("/openapi.json", (c) => {
    const origin = resolvePublicOrigin(c.req.url, config.basePublicUrl);
    return c.json(
      buildOpenApiSpec({
        origin,
        network: config.network,
        payTo: config.payToAddress,
      })
    );
  });

  app.get("/llms.txt", (c) => {
    const origin = resolvePublicOrigin(c.req.url, config.basePublicUrl);
    return c.text(
      buildLlmsTxt({
        origin,
        network: config.network,
        facilitatorUrl: config.facilitatorUrl,
        payTo: config.payToAddress,
      })
    );
  });

  app.get("/v1/sample/:tool", (c) => {
    const tool = c.req.param("tool");
    const entry = findCatalogEntry(tool);
    if (!entry) {
      return c.json(
        {
          error: "SAMPLE_NOT_FOUND",
          availableTools: ENDPOINT_CATALOG.map((item) => item.slug),
        },
        404
      );
    }
    return c.json({
      sample: true,
      tool: entry.slug,
      endpoint: entry.path,
      price: entry.price,
      priceUsd: entry.priceUsd,
      network: config.network,
      data: entry.outputExample,
    });
  });

  // --- Paid x402 API Endpoints ---

  app.get("/v1/token-safety", async (c) => {
    const parsed = evmQuerySchema.safeParse({
      chain: c.req.query("chain"),
      address: c.req.query("address"),
    });
    if (!parsed.success) {
      return c.json(
        {
          error: "INVALID_QUERY",
          details: parsed.error.flatten().fieldErrors,
        },
        400
      );
    }

    const chain = resolveChain(parsed.data.chain);
    if (!chain) {
      return c.json(
        {
          error: "INVALID_CHAIN",
          message: `Unsupported chain '${parsed.data.chain}'.`,
        },
        400
      );
    }

    try {
      const report = await analyzeTokenSafety(chain, parsed.data.address, fetchImpl);
      return c.json(report);
    } catch (error) {
      if (error instanceof UpstreamHttpError) {
        return c.json({ error: "UPSTREAM_UNAVAILABLE", message: error.message }, 502);
      }
      throw error;
    }
  });

  app.get("/v1/dex-spread", async (c) => {
    const parsed = evmQuerySchema.safeParse({
      chain: c.req.query("chain"),
      address: c.req.query("address"),
    });
    if (!parsed.success) {
      return c.json(
        {
          error: "INVALID_QUERY",
          details: parsed.error.flatten().fieldErrors,
        },
        400
      );
    }

    const chain = resolveChain(parsed.data.chain);
    if (!chain) {
      return c.json(
        {
          error: "INVALID_CHAIN",
          message: `Unsupported chain '${parsed.data.chain}'.`,
        },
        400
      );
    }

    try {
      const report = await analyzeDexSpread(chain, parsed.data.address, fetchImpl);
      return c.json(report);
    } catch (error) {
      if (error instanceof UpstreamHttpError) {
        return c.json({ error: "UPSTREAM_UNAVAILABLE", message: error.message }, 502);
      }
      throw error;
    }
  });

  app.get("/v1/wallet-profile", async (c) => {
    const parsed = evmQuerySchema.safeParse({
      chain: c.req.query("chain"),
      address: c.req.query("address"),
    });
    if (!parsed.success) {
      return c.json(
        {
          error: "INVALID_QUERY",
          details: parsed.error.flatten().fieldErrors,
        },
        400
      );
    }

    const chain = resolveChain(parsed.data.chain);
    if (!chain) {
      return c.json(
        {
          error: "INVALID_CHAIN",
          message: `Unsupported chain '${parsed.data.chain}'.`,
        },
        400
      );
    }

    try {
      const report = await analyzeWalletProfile(chain, parsed.data.address, fetchImpl);
      return c.json(report);
    } catch (error) {
      if (error instanceof UpstreamHttpError) {
        return c.json({ error: "UPSTREAM_UNAVAILABLE", message: error.message }, 502);
      }
      throw error;
    }
  });

  app.get("/v1/x402-audit", async (c) => {
    const parsed = auditQuerySchema.safeParse({
      url: c.req.query("url"),
    });
    if (!parsed.success) {
      return c.json(
        {
          error: "INVALID_QUERY",
          details: parsed.error.flatten().fieldErrors,
        },
        400
      );
    }

    try {
      const report = await analyzeX402Endpoint(parsed.data.url, fetchImpl);
      return c.json(report);
    } catch (error) {
      if (error instanceof SsrfValidationError) {
        return c.json({ error: "INVALID_OR_UNSAFE_URL", message: error.message }, 400);
      }
      if (error instanceof UpstreamHttpError) {
        return c.json({ error: "UPSTREAM_UNAVAILABLE", message: error.message }, 502);
      }
      throw error;
    }
  });

  return app;
}
