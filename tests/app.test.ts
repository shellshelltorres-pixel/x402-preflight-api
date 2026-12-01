import type { MiddlewareHandler } from "hono";
import type { FacilitatorClient } from "@x402/core/server";
import { describe, expect, it } from "vitest";
import { buildX402RoutesConfig, createApp } from "../src/app.js";

const TEST_COLD_WALLET = "0x1234567890abcdef1234567890abcdef12345678";
const TEST_TOKEN = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

function createOfflineFacilitatorMock(network = "eip155:8453"): FacilitatorClient {
  return {
    getSupported: async () => ({
      kinds: [
        {
          x402Version: 2,
          scheme: "exact",
          network: network as `${string}:${string}`,
        },
      ],
      extensions: ["bazaar"],
      signers: {},
    }),
    verify: async () => ({ isValid: false, invalidReason: "mock" }),
    settle: async () => ({
      success: false,
      transaction: "",
      network: network as `${string}:${string}`,
      errorReason: "mock",
    }),
  };
}

function decodeBase64Json(value: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as Record<string, unknown>;
}

const passThroughPaymentMiddleware: MiddlewareHandler = async (_c, next) => next();

describe("PreFlight402 Hono App & x402 Integration", () => {
  it("serves all free discovery, OpenAPI, llms.txt, and sample routes with 200", async () => {
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: createOfflineFacilitatorMock() }
    );

    const rootRes = await app.request("https://preflight.example.com/");
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("content-type")).toContain("application/json");
    const rootJson = (await rootRes.json()) as { walletConfigured: boolean; payTo: string };
    expect(rootJson.walletConfigured).toBe(true);
    expect(rootJson.payTo).toBe(TEST_COLD_WALLET);

    const htmlRes = await app.request("https://preflight.example.com/", {
      headers: { accept: "text/html,application/xhtml+xml" },
    });
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toContain("text/html");
    expect(htmlRes.headers.get("vary")).toContain("Accept");
    const htmlBody = await htmlRes.text();
    expect(htmlBody).toContain("PreFlight402");
    expect(htmlBody).toContain("application/ld+json");
    expect(htmlBody).toContain("/mcp");

    const robotsRes = await app.request("https://preflight.example.com/robots.txt");
    expect(robotsRes.status).toBe(200);
    expect(await robotsRes.text()).toContain("Sitemap: https://preflight.example.com/sitemap.xml");

    const sitemapRes = await app.request("https://preflight.example.com/sitemap.xml");
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get("content-type")).toContain("application/xml");
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain("/llms.txt");
    expect(sitemapXml).toContain("/openapi.json");
    expect(sitemapXml).toContain("/.well-known/mcp/server-card.json");

    const healthRes = await app.request("https://preflight.example.com/health");
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; walletConfigured: boolean };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.walletConfigured).toBe(true);

    const compatRes = await app.request("https://preflight.example.com/.well-known/x402");
    expect(compatRes.status).toBe(200);
    const compatJson = (await compatRes.json()) as {
      version: number;
      resources: string[];
    };
    expect(compatJson.version).toBe(1);
    expect(compatJson.resources).toEqual([
      "https://preflight.example.com/v1/token-safety",
      "https://preflight.example.com/v1/dex-spread",
      "https://preflight.example.com/v1/wallet-profile",
      "https://preflight.example.com/v1/x402-audit",
      "https://preflight.example.com/v1/trade-preflight",
      "https://preflight.example.com/v1/token-batch",
      "https://preflight.example.com/v1/gas-oracle",
    ]);

    const manifestRes = await app.request("https://preflight.example.com/.well-known/x402.json");
    expect(manifestRes.status).toBe(200);
    const manifestJson = (await manifestRes.json()) as {
      x402Version: number;
      payTo: string;
      services: Array<{ path: string }>;
      resources: Array<{
        path: string;
        url: string;
        accepts: Array<{ amount: string; asset: string; network: string; payTo: string }>;
      }>;
    };
    expect(manifestJson.x402Version).toBe(2);
    expect(manifestJson.payTo).toBe(TEST_COLD_WALLET);
    expect(manifestJson.services).toHaveLength(7);
    expect(manifestJson.resources).toHaveLength(7);
    expect(manifestJson.resources.map((r) => r.accepts[0].amount)).toEqual([
      "15000",
      "10000",
      "10000",
      "5000",
      "25000",
      "25000",
      "5000",
    ]);
    expect(manifestJson.resources[0].accepts[0].asset).toBe(
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    );
    expect(manifestJson.resources[0].accepts[0].payTo).toBe(TEST_COLD_WALLET);

    const openApiRes = await app.request("https://preflight.example.com/openapi.json");
    expect(openApiRes.status).toBe(200);
    const openApiJson = (await openApiRes.json()) as {
      openapi: string;
      info: { contact?: { url?: string }; "x-guidance"?: string };
      paths: Record<
        string,
        {
          get?: {
            security?: unknown[];
            "x-payment-info"?: {
              protocols?: Array<Record<string, unknown>>;
              price?: { mode?: string };
            };
          };
        }
      >;
    };
    expect(openApiJson.openapi).toBe("3.1.0");
    expect(openApiJson.info.contact?.url).toBeTruthy();
    expect(openApiJson.info["x-guidance"]).toBeTruthy();
    expect(openApiJson.paths["/health"]?.get?.security).toEqual([]);
    expect(openApiJson.paths["/v1/sample/token-safety"]?.get?.security).toEqual([]);
    expect(openApiJson.paths["/v1/token-safety"]?.get?.["x-payment-info"]?.protocols).toEqual([
      { x402: {} },
    ]);
    expect(openApiJson.paths["/v1/token-safety"]?.get?.["x-payment-info"]?.price?.mode).toBe(
      "fixed"
    );

    const faviconSvg = await app.request("https://preflight.example.com/favicon.svg");
    expect(faviconSvg.status).toBe(200);
    const faviconIco = await app.request("https://preflight.example.com/favicon.ico");
    expect(faviconIco.status).toBe(200);

    const llmsRes = await app.request("https://preflight.example.com/llms.txt");
    expect(llmsRes.status).toBe(200);
    expect(await llmsRes.text()).toContain("PreFlight402");

    for (const tool of [
      "token-safety",
      "dex-spread",
      "wallet-profile",
      "x402-audit",
      "trade-preflight",
      "token-batch",
      "gas-oracle",
    ]) {
      const sampleRes = await app.request(`https://preflight.example.com/v1/sample/${tool}`);
      expect(sampleRes.status).toBe(200);
      const sampleJson = (await sampleRes.json()) as { sample: boolean; tool: string };
      expect(sampleJson.sample).toBe(true);
      expect(sampleJson.tool).toBe(tool);
    }

    const unknownSample = await app.request("https://preflight.example.com/v1/sample/nonexistent");
    expect(unknownSample.status).toBe(404);
  });

  it("declares exact non-wildcard routes for Bazaar & x402 paymentMiddleware", () => {
    const routes = buildX402RoutesConfig({
      payToAddress: TEST_COLD_WALLET,
      network: "eip155:8453",
      facilitatorUrl: "https://facilitator.payai.network",
    }) as Record<string, unknown>;

    const keys = Object.keys(routes);
    expect(keys).toEqual([
      "GET /v1/token-safety",
      "GET /v1/dex-spread",
      "GET /v1/wallet-profile",
      "GET /v1/x402-audit",
      "GET /v1/trade-preflight",
      "GET /v1/token-batch",
      "GET /v1/gas-oracle",
    ]);
    for (const key of keys) {
      expect(key).not.toContain("*");
    }
  });

  it("returns real HTTP 402 with PAY_TO_ADDRESS, Base network, and Bazaar metadata on unpaid calls", async () => {
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: createOfflineFacilitatorMock() }
    );

    const paidUrls = [
      `https://preflight.example.com/v1/token-safety?chain=base&address=${TEST_TOKEN}`,
      `https://preflight.example.com/v1/dex-spread?chain=base&address=${TEST_TOKEN}`,
      `https://preflight.example.com/v1/wallet-profile?chain=base&address=${TEST_COLD_WALLET}`,
      `https://preflight.example.com/v1/x402-audit?url=${encodeURIComponent("https://api.example.com/v1/data")}`,
      `https://preflight.example.com/v1/trade-preflight?chain=base&address=${TEST_TOKEN}&amountUsd=1000`,
      `https://preflight.example.com/v1/token-batch?chain=base&addresses=${TEST_TOKEN},0x4200000000000000000000000000000000000006`,
      `https://preflight.example.com/v1/gas-oracle?chain=all`,
      `https://preflight.example.com/v1/trade-preflight`,
      `https://preflight.example.com/v1/token-batch`,
      `https://preflight.example.com/v1/gas-oracle`,
    ];

    for (const url of paidUrls) {
      const res = await app.request(url, {
        headers: { accept: "application/json" },
      });
      expect(res.status).toBe(402);

      const header = res.headers.get("payment-required");
      expect(header).toBeTruthy();

      const decoded = decodeBase64Json(header as string) as {
        x402Version: number;
        accepts: Array<{ network: string; payTo: string }>;
        extensions?: { bazaar?: { info?: unknown; schema?: unknown } };
      };
      expect(decoded.x402Version).toBe(2);
      expect(decoded.accepts[0].network).toBe("eip155:8453");
      expect(decoded.accepts[0].payTo).toBe(TEST_COLD_WALLET);
      expect(decoded.extensions?.bazaar?.info).toBeDefined();
      expect(decoded.extensions?.bazaar?.schema).toBeDefined();

      const bodyJson = (await res.json()) as {
        x402Version: number;
        accepts: Array<{ network: string; payTo: string; amount: string }>;
      };
      expect(bodyJson.x402Version).toBe(2);
      expect(bodyJson.accepts[0].payTo).toBe(TEST_COLD_WALLET);
      expect(bodyJson.accepts[0].network).toBe("eip155:8453");
      expect(Number(bodyJson.accepts[0].amount)).toBeGreaterThan(0);
    }
  });

  it("defers facilitator initialization until the first paid request and reuses it across paid routes", async () => {
    let getSupportedCalls = 0;
    const baseMock = createOfflineFacilitatorMock();
    const trackingFacilitator: FacilitatorClient = {
      ...baseMock,
      getSupported: async () => {
        getSupportedCalls += 1;
        return baseMock.getSupported();
      },
    };

    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: trackingFacilitator }
    );

    const freeRes = await app.request("https://preflight.example.com/");
    expect(freeRes.status).toBe(200);
    expect(getSupportedCalls).toBe(0);

    const firstPaid = await app.request(
      `https://preflight.example.com/v1/token-safety?chain=base&address=${TEST_TOKEN}`,
      { headers: { accept: "application/json" } }
    );
    expect(firstPaid.status).toBe(402);
    expect(getSupportedCalls).toBe(1);

    const secondPaid = await app.request(
      `https://preflight.example.com/v1/dex-spread?chain=base&address=${TEST_TOKEN}`,
      { headers: { accept: "application/json" } }
    );
    expect(secondPaid.status).toBe(402);
    expect(getSupportedCalls).toBe(1);
  });

  it("rejects SSRF target URLs with 400 before charging payment", async () => {
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: createOfflineFacilitatorMock() }
    );

    const res = await app.request(
      `https://preflight.example.com/v1/x402-audit?url=${encodeURIComponent("http://169.254.169.254/latest/meta-data/")}`
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("INVALID_OR_UNSAFE_URL");

    const invalidRequests = [
      "/v1/token-batch?addresses=0xbad",
      `/v1/trade-preflight?address=${TEST_TOKEN}&amountUsd=-5`,
      `/v1/trade-preflight?address=${TEST_TOKEN}&maxSlippagePct=75`,
      "/v1/gas-oracle?chain=solana",
    ];
    for (const path of invalidRequests) {
      const badRes = await app.request(`https://preflight.example.com${path}`);
      expect(badRes.status).toBe(400);
    }
  });

  it("returns 503 on paid routes when PAY_TO_ADDRESS is placeholder 0x000...000, while free routes stay 200", async () => {
    const app = createApp({
      payToAddress: "0x0000000000000000000000000000000000000000",
      network: "eip155:8453",
      facilitatorUrl: "https://facilitator.payai.network",
    });

    const healthRes = await app.request("https://preflight.example.com/health");
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { walletConfigured: boolean };
    expect(healthJson.walletConfigured).toBe(false);

    const sampleRes = await app.request("https://preflight.example.com/v1/sample/token-safety");
    expect(sampleRes.status).toBe(200);

    for (const path of [
      `/v1/token-safety?chain=base&address=${TEST_TOKEN}`,
      `/v1/dex-spread?chain=base&address=${TEST_TOKEN}`,
      `/v1/wallet-profile?chain=base&address=${TEST_COLD_WALLET}`,
      `/v1/x402-audit?url=${encodeURIComponent("https://api.example.com/v1/data")}`,
      `/v1/trade-preflight?chain=base&address=${TEST_TOKEN}`,
      `/v1/token-batch?chain=base&addresses=${TEST_TOKEN},0x4200000000000000000000000000000000000006`,
      "/v1/gas-oracle?chain=all",
    ]) {
      const paidRes = await app.request(`https://preflight.example.com${path}`);
      expect(paidRes.status).toBe(503);
      const body = (await paidRes.json()) as { error: string };
      expect(body.error).toBe("WALLET_NOT_CONFIGURED");
    }
  });

  it("executes all 4 paid handlers with mocked upstreams and degrades gracefully on partial failure", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith("https://api.gopluslabs.io/api/v1/token_security/")) {
        return new Response(
          JSON.stringify({
            code: 1,
            message: "ok",
            result: {
              [TEST_TOKEN]: {
                token_name: "USD Coin",
                token_symbol: "USDC",
                is_open_source: "1",
                is_proxy: "1",
                is_honeypot: "0",
                buy_tax: "0",
                sell_tax: "0",
                holder_count: "500000",
              },
              "0x4200000000000000000000000000000000000006": {
                token_name: "Wrapped Ether",
                token_symbol: "WETH",
                is_open_source: "1",
                is_proxy: "0",
                is_honeypot: "0",
                buy_tax: "0",
                sell_tax: "0",
                holder_count: "900000",
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.startsWith("https://api.gopluslabs.io/api/v1/address_security/")) {
        return new Response(
          JSON.stringify({
            code: 1,
            message: "ok",
            result: {
              contract_address: "0",
              phishing_activities: "0",
              sanctioned: "0",
              data_source: "GoPlus",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.startsWith("https://api.honeypot.is/v2/IsHoneypot")) {
        // Simulate partial upstream failure on Honeypot.is to verify graceful degradation!
        return new Response("upstream timeout", { status: 504 });
      }

      if (url.startsWith("https://api.dexscreener.com/tokens/v1/base/")) {
        return new Response(
          JSON.stringify([
            {
              chainId: "base",
              dexId: "uniswap",
              pairAddress: "0xpoolA",
              baseToken: { address: TEST_TOKEN, symbol: "USDC" },
              quoteToken: { address: "0x4200000000000000000000000000000000000006", symbol: "WETH" },
              priceUsd: "1.000",
              liquidity: { usd: 250000 },
              volume: { h24: 1000000 },
              txns: { h24: { buys: 500, sells: 500 } },
            },
            {
              chainId: "base",
              dexId: "aerodrome",
              pairAddress: "0xpoolWeth",
              baseToken: { address: "0x4200000000000000000000000000000000000006", symbol: "WETH" },
              quoteToken: { address: TEST_TOKEN, symbol: "USDC" },
              priceUsd: "2500",
              liquidity: { usd: 900000 },
              volume: { h24: 3000000 },
              txns: { h24: { buys: 900, sells: 800 } },
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.startsWith("https://api.dexscreener.com/latest/dex/tokens/")) {
        return new Response(
          JSON.stringify({
            pairs: [
              {
                chainId: "base",
                dexId: "uniswap",
                pairAddress: "0xpoolA",
                baseToken: { address: TEST_TOKEN, symbol: "USDC" },
                quoteToken: { address: "0x4200000000000000000000000000000000000006", symbol: "WETH" },
                priceUsd: "1.000",
                liquidity: { usd: 250000 },
                volume: { h24: 1000000 },
                txns: { h24: { buys: 500, sells: 500 } },
              },
              {
                chainId: "base",
                dexId: "aerodrome",
                pairAddress: "0xpoolB",
                baseToken: { address: TEST_TOKEN, symbol: "USDC" },
                quoteToken: { address: "0x4200000000000000000000000000000000000006", symbol: "WETH" },
                priceUsd: "1.008",
                liquidity: { usd: 90000 },
                volume: { h24: 400000 },
                txns: { h24: { buys: 200, sells: 180 } },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.startsWith("https://coins.llama.fi/prices/current/")) {
        return new Response(
          JSON.stringify({
            coins: {
              [`base:${TEST_TOKEN}`]: { price: 1.0, symbol: "USDC", decimals: 6, confidence: 0.99 },
              "base:0x4200000000000000000000000000000000000006": {
                price: 2500,
                symbol: "WETH",
                decimals: 18,
                confidence: 0.99,
              },
              "coingecko:ethereum": { price: 2500, symbol: "ETH", confidence: 0.99 },
              "coingecko:polygon-ecosystem-token": { price: 0.5, symbol: "POL", confidence: 0.99 },
              "coingecko:binancecoin": { price: 600, symbol: "BNB", confidence: 0.99 },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (
        url === "https://mainnet.base.org" ||
        url === "https://ethereum-rpc.publicnode.com" ||
        url === "https://arb1.arbitrum.io/rpc" ||
        url === "https://polygon-bor-rpc.publicnode.com" ||
        url === "https://bsc-dataseed.binance.org" ||
        url === "https://mainnet.optimism.io"
      ) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string; params?: string[] };
        const target = body.params?.[0]?.toLowerCase();
        if (body.method === "eth_getCode") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: target === TEST_TOKEN ? "0x60806040" : "0x",
            }),
            { status: 200 }
          );
        }
        if (body.method === "eth_getStorageAt") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x0000000000000000000000001111111111111111111111111111111111111111",
            }),
            { status: 200 }
          );
        }
        if (body.method === "eth_getTransactionCount") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x2a" }), {
            status: 200,
          });
        }
        if (body.method === "eth_getBalance") {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xde0b6b3a7640000" }),
            { status: 200 }
          );
        }
        if (body.method === "eth_gasPrice") {
          const hexGas =
            url === "https://mainnet.base.org"
              ? "0xf4240" // 0.001 gwei ($0.00045 swap)
              : "0x4a817c800"; // 20 gwei ($0.0018 on Polygon, higher on others)
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: hexGas }), {
            status: 200,
          });
        }
        if (body.method === "eth_blockNumber") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1b2e644" }), {
            status: 200,
          });
        }
      }

      if (url === "https://api.example.com/v1/data") {
        const challenge = btoa(
          JSON.stringify({
            x402Version: 2,
            accepts: [{ scheme: "exact", network: "eip155:8453", payTo: TEST_COLD_WALLET }],
          })
        );
        return new Response("{}", {
          status: 402,
          headers: { "payment-required": challenge, "content-type": "application/json" },
        });
      }

      if (url === "https://api.example.com/.well-known/x402.json") {
        return new Response(JSON.stringify({ x402Version: 2, services: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("not found", { status: 404 });
    };

    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      {
        fetchImpl: mockFetch,
        paymentMiddlewareOverride: passThroughPaymentMiddleware,
      }
    );

    const tokenRes = await app.request(
      `https://preflight.example.com/v1/token-safety?chain=base&address=${TEST_TOKEN}`
    );
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as {
      verdict: string;
      sourcesSucceeded: string[];
      sourcesFailed: string[];
      symbol: string;
    };
    expect(tokenJson.verdict).toBe("SAFE");
    expect(tokenJson.symbol).toBe("USDC");
    expect(tokenJson.sourcesSucceeded).toContain("goplus");
    expect(tokenJson.sourcesFailed).toEqual(["honeypot.is"]);

    const spreadRes = await app.request(
      `https://preflight.example.com/v1/dex-spread?chain=base&address=${TEST_TOKEN}`
    );
    expect(spreadRes.status).toBe(200);
    const spreadJson = (await spreadRes.json()) as {
      isActionable: boolean;
      grossSpreadPct: number;
      minBottleneckLiquidityUsd: number;
    };
    expect(spreadJson.isActionable).toBe(true);
    expect(spreadJson.grossSpreadPct).toBeCloseTo(0.8, 2);
    expect(spreadJson.minBottleneckLiquidityUsd).toBe(90000);

    const walletRes = await app.request(
      `https://preflight.example.com/v1/wallet-profile?chain=base&address=${TEST_COLD_WALLET}`
    );
    expect(walletRes.status).toBe(200);
    const walletJson = (await walletRes.json()) as {
      verdict: string;
      txCount: number;
      nativeBalanceWei: string;
    };
    expect(walletJson.verdict).toBe("SAFE");
    expect(walletJson.txCount).toBe(42);
    expect(walletJson.nativeBalanceWei).toBe("1000000000000000000");

    const auditRes = await app.request(
      `https://preflight.example.com/v1/x402-audit?url=${encodeURIComponent("https://api.example.com/v1/data")}`
    );
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as {
      trustScore: number;
      isPayable: boolean;
      hasWellKnownManifest: boolean;
    };
    expect(auditJson.trustScore).toBe(100);
    expect(auditJson.isPayable).toBe(true);
    expect(auditJson.hasWellKnownManifest).toBe(true);

    const preflightRes = await app.request(
      `https://preflight.example.com/v1/trade-preflight?chain=base&address=${TEST_TOKEN}&amountUsd=1000&maxSlippagePct=2`
    );
    expect(preflightRes.status).toBe(200);
    const preflightJson = (await preflightRes.json()) as {
      verdict: string;
      safetyVerdict: string;
      recommendedDex: string;
      swapGasUsd: number;
    };
    expect(preflightJson.verdict).toBe("GO");
    expect(preflightJson.safetyVerdict).toBe("SAFE");
    expect(preflightJson.recommendedDex).toBe("uniswap");
    expect(preflightJson.swapGasUsd).toBeGreaterThan(0);

    const batchRes = await app.request(
      `https://preflight.example.com/v1/token-batch?chain=base&addresses=${TEST_TOKEN},0x4200000000000000000000000000000000000006`
    );
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as {
      requestedCount: number;
      safeCount: number;
      rankedTokens: Array<{ symbol: string }>;
    };
    expect(batchJson.requestedCount).toBe(2);
    expect(batchJson.safeCount).toBe(2);
    expect(batchJson.rankedTokens).toHaveLength(2);

    const gasRes = await app.request("https://preflight.example.com/v1/gas-oracle?chain=all");
    expect(gasRes.status).toBe(200);
    const gasJson = (await gasRes.json()) as {
      scope: string;
      cheapestChain: string;
      chains: Array<{ chain: string; status: string }>;
    };
    expect(gasJson.scope).toBe("all");
    expect(gasJson.cheapestChain).toBe("base");
    expect(gasJson.chains).toHaveLength(6);
  });

  it("returns 502 when all upstream sources fail", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("network down");
    };

    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      {
        fetchImpl: failingFetch,
        paymentMiddlewareOverride: passThroughPaymentMiddleware,
      }
    );

    const res = await app.request(
      `https://preflight.example.com/v1/token-safety?chain=base&address=${TEST_TOKEN}`
    );
    expect(res.status).toBe(502);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("UPSTREAM_UNAVAILABLE");
  });
});
