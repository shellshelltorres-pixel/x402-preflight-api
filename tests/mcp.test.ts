import type { FacilitatorClient } from "@x402/core/server";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { FetchLike } from "../src/lib/http.js";

const TEST_COLD_WALLET = "0x1234567890abcdef1234567890abcdef12345678";
const TEST_TOKEN = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

interface TrackingFacilitator {
  client: FacilitatorClient;
  counts: { getSupported: number; verify: number; settle: number };
}

function createTrackingFacilitator(options?: {
  network?: string;
  verifyValid?: boolean;
  verifyReason?: string;
  settleSuccess?: boolean;
  settleTx?: string;
  settleReason?: string;
}): TrackingFacilitator {
  const network = (options?.network ?? "eip155:8453") as `${string}:${string}`;
  const counts = { getSupported: 0, verify: 0, settle: 0 };

  const client: FacilitatorClient = {
    getSupported: async () => {
      counts.getSupported += 1;
      return {
        kinds: [
          {
            x402Version: 2,
            scheme: "exact",
            network,
          },
        ],
        extensions: ["bazaar"],
        signers: {},
      };
    },
    verify: async () => {
      counts.verify += 1;
      return {
        isValid: options?.verifyValid ?? true,
        invalidReason: options?.verifyValid === false ? (options?.verifyReason ?? "invalid_sig") : undefined,
      };
    },
    settle: async () => {
      counts.settle += 1;
      return {
        success: options?.settleSuccess ?? true,
        transaction: options?.settleTx ?? "0xabc123def456",
        network,
        errorReason: options?.settleSuccess === false ? (options?.settleReason ?? "settle_failed") : undefined,
      };
    },
  };

  return { client, counts };
}

async function postMcp(
  app: ReturnType<typeof createApp>,
  payload: unknown,
  headers: Record<string, string> = {}
) {
  return app.request("https://preflight.example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

function buildValidPaymentMeta(amount = "5000") {
  return {
    "x402/payment": {
      x402Version: 2,
      accepted: {
        scheme: "exact",
        network: "eip155:8453",
        amount,
        asset: BASE_USDC,
        payTo: TEST_COLD_WALLET,
        maxTimeoutSeconds: 300,
        extra: {
          name: "USD Coin",
          version: "2",
        },
      },
      payload: {
        signature: "0xdeadbeef",
      },
    },
  };
}

describe("PreFlight402 Streamable HTTP MCP Server & Discovery Cards", () => {
  it("serves MCP Server Card and A2A Agent Card .well-known routes", async () => {
    const { client } = createTrackingFacilitator();
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client }
    );

    for (const path of ["/.well-known/mcp/server-card.json", "/.well-known/mcp.json"]) {
      const res = await app.request(`https://preflight.example.com${path}`);
      expect(res.status).toBe(200);
      const card = (await res.json()) as {
        transport: { type: string; endpoint: string };
        authentication: { x402: { payTo: string; network: string } };
        tools: Array<{ name: string; paid: boolean }>;
      };
      expect(card.transport.type).toBe("streamable-http");
      expect(card.transport.endpoint).toBe("https://preflight.example.com/mcp");
      expect(card.authentication.x402.payTo).toBe(TEST_COLD_WALLET);
      expect(card.authentication.x402.network).toBe("eip155:8453");
      expect(card.tools.map((t) => t.name)).toEqual([
        "preflight_catalog",
        "preflight_sample",
        "token_safety",
        "dex_spread",
        "wallet_profile",
        "x402_audit",
        "trade_preflight",
        "token_batch",
        "gas_oracle",
      ]);
    }

    for (const path of ["/.well-known/agent-card.json", "/.well-known/agent.json"]) {
      const res = await app.request(`https://preflight.example.com${path}`);
      expect(res.status).toBe(200);
      const card = (await res.json()) as {
        name: string;
        interfaces: { mcp: string; openapi: string };
        payment: { protocol: string; network: string; payTo: string };
        skills: Array<{ id: string }>;
      };
      expect(card.name).toBe("PreFlight402");
      expect(card.interfaces.mcp).toBe("https://preflight.example.com/mcp");
      expect(card.interfaces.openapi).toBe("https://preflight.example.com/openapi.json");
      expect(card.payment.protocol).toBe("x402");
      expect(card.payment.network).toBe("eip155:8453");
      expect(card.payment.payTo).toBe(TEST_COLD_WALLET);
      expect(card.skills.map((s) => s.id)).toEqual([
        "token-safety",
        "dex-spread",
        "wallet-profile",
        "x402-audit",
        "trade-preflight",
        "token-batch",
        "gas-oracle",
      ]);
    }
  });

  it("handles HTTP methods and CORS preflight on /mcp", async () => {
    const { client } = createTrackingFacilitator();
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client }
    );

    const getRes = await app.request("https://preflight.example.com/mcp");
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toContain("POST");

    const delRes = await app.request("https://preflight.example.com/mcp", { method: "DELETE" });
    expect(delRes.status).toBe(405);

    const optRes = await app.request("https://preflight.example.com/mcp", {
      method: "OPTIONS",
      headers: {
        origin: "https://client.example.com",
        "access-control-request-method": "POST",
      },
    });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("handles JSON-RPC initialize, notifications, ping, tools/list, and protocol errors", async () => {
    const { client, counts } = createTrackingFacilitator();
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client }
    );

    const initRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {} },
    });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      jsonrpc: string;
      id: number;
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initJson.id).toBe(1);
    expect(initJson.result.protocolVersion).toBe("2025-06-18");
    expect(initJson.result.serverInfo.name).toBe("preflight402");

    const notifyRes = await postMcp(app, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notifyRes.status).toBe(202);

    const pingRes = await postMcp(app, { jsonrpc: "2.0", id: 2, method: "ping" });
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ jsonrpc: "2.0", id: 2, result: {} });

    const listRes = await postMcp(app, { jsonrpc: "2.0", id: 3, method: "tools/list" });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          annotations: { readOnlyHint: boolean };
          outputSchema?: { type?: string; properties?: Record<string, unknown> };
        }>;
      };
    };
    expect(listJson.result.tools).toHaveLength(9);
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      "preflight_catalog",
      "preflight_sample",
      "token_safety",
      "dex_spread",
      "wallet_profile",
      "x402_audit",
      "trade_preflight",
      "token_batch",
      "gas_oracle",
    ]);
    for (const tool of listJson.result.tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.outputSchema?.type).toBe("object");
      expect(Object.keys(tool.outputSchema?.properties ?? {}).length).toBeGreaterThan(0);
    }

    const parseErrRes = await postMcp(app, "{broken json");
    expect(parseErrRes.status).toBe(400);
    expect(((await parseErrRes.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const invalidReqRes = await postMcp(app, [{ jsonrpc: "2.0", id: 1, method: "ping" }]);
    expect(invalidReqRes.status).toBe(400);
    expect(((await invalidReqRes.json()) as { error: { code: number } }).error.code).toBe(-32600);

    const unknownMethodRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 4,
      method: "resources/list",
    });
    expect(unknownMethodRes.status).toBe(200);
    expect(((await unknownMethodRes.json()) as { error: { code: number } }).error.code).toBe(-32601);

    const unknownToolRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "nonexistent_tool", arguments: {} },
    });
    expect(unknownToolRes.status).toBe(200);
    expect(((await unknownToolRes.json()) as { error: { code: number } }).error.code).toBe(-32602);
    expect(counts.getSupported).toBe(0);
  });

  it("executes free tools preflight_catalog and preflight_sample with zero facilitator calls", async () => {
    const { client, counts } = createTrackingFacilitator();
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client }
    );

    const catRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "preflight_catalog", arguments: {} },
    });
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { payTo: string; tools: Array<{ mcpTool: string }> };
      };
    };
    expect(catJson.result.isError).toBe(false);
    expect(catJson.result.structuredContent.payTo).toBe(TEST_COLD_WALLET);
    expect(catJson.result.structuredContent.tools).toHaveLength(7);

    const sampleRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "preflight_sample", arguments: { tool: "token-safety" } },
    });
    expect(sampleRes.status).toBe(200);
    const sampleJson = (await sampleRes.json()) as {
      result: { isError: boolean; structuredContent: { sample: boolean; tool: string } };
    };
    expect(sampleJson.result.isError).toBe(false);
    expect(sampleJson.result.structuredContent.sample).toBe(true);
    expect(sampleJson.result.structuredContent.tool).toBe("token-safety");
    expect(counts.getSupported).toBe(0);
    expect(counts.verify).toBe(0);
    expect(counts.settle).toBe(0);
  });

  it("returns x402 PaymentRequired on unpaid calls for all 4 paid tools without contacting facilitator", async () => {
    const { client, counts } = createTrackingFacilitator();
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client }
    );

    const cases = [
      { name: "token_safety", arguments: { address: TEST_TOKEN, chain: "base" }, expectedAmount: "15000" },
      { name: "dex_spread", arguments: { address: TEST_TOKEN, chain: "base" }, expectedAmount: "10000" },
      { name: "wallet_profile", arguments: { address: TEST_COLD_WALLET, chain: "base" }, expectedAmount: "10000" },
      { name: "x402_audit", arguments: { url: "https://api.example.com/v1/data" }, expectedAmount: "5000" },
      { name: "trade_preflight", arguments: { address: TEST_TOKEN, chain: "base", amountUsd: 1000 }, expectedAmount: "25000" },
      {
        name: "token_batch",
        arguments: {
          addresses: [TEST_TOKEN, "0x4200000000000000000000000000000000000006"],
          chain: "base",
        },
        expectedAmount: "25000",
      },
      { name: "gas_oracle", arguments: { chain: "all" }, expectedAmount: "5000" },
    ];

    for (const tc of cases) {
      const res = await postMcp(app, {
        jsonrpc: "2.0",
        id: tc.name,
        method: "tools/call",
        params: { name: tc.name, arguments: tc.arguments },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        result: {
          isError: boolean;
          structuredContent: {
            x402Version: number;
            accepts: Array<{ network: string; payTo: string; amount: string }>;
          };
        };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.x402Version).toBe(2);
      expect(body.result.structuredContent.accepts[0].network).toBe("eip155:8453");
      expect(body.result.structuredContent.accepts[0].payTo).toBe(TEST_COLD_WALLET);
      expect(body.result.structuredContent.accepts[0].amount).toBe(tc.expectedAmount);
    }

    expect(counts.getSupported).toBe(0);
    expect(counts.verify).toBe(0);
    expect(counts.settle).toBe(0);
  });

  it("rejects invalid addresses, unsupported chains, and SSRF URLs before payment challenge", async () => {
    const { client, counts } = createTrackingFacilitator();
    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client }
    );

    const badPayloads = [
      { name: "token_safety", arguments: { address: "not-an-address" } },
      { name: "dex_spread", arguments: { address: TEST_TOKEN, chain: "solana" } },
      { name: "x402_audit", arguments: { url: "http://127.0.0.1/secret" } },
      { name: "trade_preflight", arguments: { address: TEST_TOKEN, amountUsd: -10 } },
      { name: "token_batch", arguments: { addresses: [TEST_TOKEN] } },
      { name: "gas_oracle", arguments: { chain: "solana" } },
    ];

    for (const params of badPayloads) {
      const res = await postMcp(app, {
        jsonrpc: "2.0",
        id: 99,
        method: "tools/call",
        params,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        result: {
          isError: boolean;
          structuredContent?: { accepts?: unknown };
          content: Array<{ text: string }>;
        };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent?.accepts).toBeUndefined();
      expect(body.result.content[0].text).not.toContain("accepts");
    }

    expect(counts.verify).toBe(0);
    expect(counts.settle).toBe(0);
  });

  it("verifies and settles valid _meta['x402/payment'] on x402_audit and returns receipt", async () => {
    const { client, counts } = createTrackingFacilitator({
      verifyValid: true,
      settleSuccess: true,
      settleTx: "0xabc123def456",
    });

    const fetchMock: FetchLike = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://paid.example.com/.well-known/x402.json") {
        return new Response(
          JSON.stringify({ x402Version: 2, resources: [{ url: "https://paid.example.com/v1/data" }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          x402Version: 2,
          accepts: [{ scheme: "exact", network: "eip155:8453", payTo: TEST_COLD_WALLET }],
        }),
        { status: 402, headers: { "content-type": "application/json" } }
      );
    };

    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client, fetchImpl: fetchMock }
    );

    const res = await postMcp(app, {
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: {
        name: "x402_audit",
        arguments: { url: "https://paid.example.com/v1/data" },
        _meta: buildValidPaymentMeta("5000"),
      },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: {
        isError: boolean;
        structuredContent: { targetUrl: string; isPayable: boolean; hasWellKnownManifest: boolean };
        _meta: { "x402/payment-response": { success: boolean; transaction: string } };
      };
    };

    expect(body.result.isError).toBe(false);
    expect(body.result.structuredContent.targetUrl).toBe("https://paid.example.com/v1/data");
    expect(body.result.structuredContent.isPayable).toBe(true);
    expect(body.result.structuredContent.hasWellKnownManifest).toBe(true);
    expect(body.result._meta["x402/payment-response"].transaction).toBe("0xabc123def456");
    expect(counts.verify).toBe(1);
    expect(counts.settle).toBe(1);
  });

  it("does not settle when upstream probe fails after valid payment verification", async () => {
    const { client, counts } = createTrackingFacilitator({ verifyValid: true });
    const failingFetch: FetchLike = async () => {
      throw new Error("Upstream connection refused");
    };

    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client, fetchImpl: failingFetch }
    );

    const res = await postMcp(app, {
      jsonrpc: "2.0",
      id: 50,
      method: "tools/call",
      params: {
        name: "x402_audit",
        arguments: { url: "https://paid.example.com/v1/data" },
        _meta: buildValidPaymentMeta("5000"),
      },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("UPSTREAM_UNAVAILABLE");
    expect(counts.verify).toBe(1);
    expect(counts.settle).toBe(0);
  });

  it("rejects verification failures without calling service or settling", async () => {
    const { client, counts } = createTrackingFacilitator({
      verifyValid: false,
      verifyReason: "invalid_signature",
    });
    let fetchCalled = 0;
    const trackingFetch: FetchLike = async () => {
      fetchCalled += 1;
      return new Response("{}", { status: 402 });
    };

    const app = createApp(
      {
        payToAddress: TEST_COLD_WALLET,
        network: "eip155:8453",
        facilitatorUrl: "https://facilitator.payai.network",
      },
      { facilitatorClient: client, fetchImpl: trackingFetch }
    );

    const res = await postMcp(app, {
      jsonrpc: "2.0",
      id: 51,
      method: "tools/call",
      params: {
        name: "x402_audit",
        arguments: { url: "https://paid.example.com/v1/data" },
        _meta: buildValidPaymentMeta("5000"),
      },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: {
        isError: boolean;
        structuredContent: { error: string; accepts: unknown[] };
      };
    };
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent.error).toBe("invalid_signature");
    expect(body.result.structuredContent.accepts).toHaveLength(1);
    expect(fetchCalled).toBe(0);
    expect(counts.verify).toBe(1);
    expect(counts.settle).toBe(0);
  });

  it("guards paid MCP tools with WALLET_NOT_CONFIGURED when PAY_TO_ADDRESS is placeholder while keeping preflight_catalog working", async () => {
    const app = createApp({
      payToAddress: "0x0000000000000000000000000000000000000000",
      network: "eip155:8453",
      facilitatorUrl: "https://facilitator.payai.network",
    });

    const catRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 60,
      method: "tools/call",
      params: { name: "preflight_catalog", arguments: {} },
    });
    expect(catRes.status).toBe(200);
    expect(((await catRes.json()) as { result: { isError: boolean } }).result.isError).toBe(false);

    const paidRes = await postMcp(app, {
      jsonrpc: "2.0",
      id: 61,
      method: "tools/call",
      params: { name: "token_safety", arguments: { address: TEST_TOKEN } },
    });
    expect(paidRes.status).toBe(200);
    const paidJson = (await paidRes.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(paidJson.result.isError).toBe(true);
    expect(paidJson.result.content[0].text).toContain("WALLET_NOT_CONFIGURED");
  });
});
