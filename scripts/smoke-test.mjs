#!/usr/bin/env node

const baseUrl = (process.env.BASE_URL || process.argv[2] || "http://127.0.0.1:8787").replace(/\/+$/, "");

async function assertOk(path) {
  const res = await fetch(`${baseUrl}${path}`);
  if (res.status !== 200) {
    throw new Error(`Expected 200 on ${path}, got ${res.status}`);
  }
  return res;
}

function decodePaymentHeader(headerValue) {
  if (!headerValue) return null;
  try {
    return JSON.parse(headerValue);
  } catch {
    try {
      return JSON.parse(Buffer.from(headerValue, "base64").toString("utf8"));
    } catch {
      return null;
    }
  }
}

async function main() {
  console.log(`Running PreFlight402 smoke test against ${baseUrl}`);

  const freeJsonPaths = [
    "/",
    "/health",
    "/.well-known/x402",
    "/.well-known/x402.json",
    "/.well-known/mcp/server-card.json",
    "/.well-known/mcp.json",
    "/.well-known/agent-card.json",
    "/.well-known/agent.json",
    "/openapi.json",
    "/v1/sample/token-safety",
    "/v1/sample/dex-spread",
    "/v1/sample/wallet-profile",
    "/v1/sample/x402-audit",
    "/v1/sample/trade-preflight",
    "/v1/sample/token-batch",
    "/v1/sample/gas-oracle",
  ];

  for (const path of freeJsonPaths) {
    const res = await assertOk(path);
    await res.json();
    console.log(`  [PASS] GET ${path} -> 200 JSON`);
  }

  const llmsRes = await assertOk("/llms.txt");
  const llmsText = await llmsRes.text();
  if (!llmsText.includes("PreFlight402")) {
    throw new Error("/llms.txt missing PreFlight402 heading");
  }
  console.log("  [PASS] GET /llms.txt -> 200 text");

  const robotsRes = await assertOk("/robots.txt");
  const robotsText = await robotsRes.text();
  if (!robotsText.includes("sitemap.xml")) {
    throw new Error("/robots.txt missing sitemap.xml reference");
  }
  console.log("  [PASS] GET /robots.txt -> 200 text");

  const sitemapRes = await assertOk("/sitemap.xml");
  const sitemapXml = await sitemapRes.text();
  if (!sitemapXml.includes("<urlset")) {
    throw new Error("/sitemap.xml missing <urlset");
  }
  console.log("  [PASS] GET /sitemap.xml -> 200 XML");

  const htmlRes = await fetch(`${baseUrl}/`, {
    headers: { accept: "text/html,application/xhtml+xml" },
  });
  if (htmlRes.status !== 200 || !(htmlRes.headers.get("content-type") || "").includes("text/html")) {
    throw new Error(`Expected 200 text/html on GET /, got ${htmlRes.status}`);
  }
  const htmlBody = await htmlRes.text();
  if (!htmlBody.includes("PreFlight402")) {
    throw new Error("HTML landing page missing PreFlight402 title");
  }
  console.log("  [PASS] GET / (Accept: text/html) -> 200 HTML landing page");

  const paidPaths = [
    "/v1/token-safety?chain=base&address=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    "/v1/dex-spread?chain=base&address=0x4200000000000000000000000000000000000006",
    "/v1/wallet-profile?chain=base&address=0x1111111111111111111111111111111111111111",
    "/v1/x402-audit?url=https://api.example.com/v1/data",
    "/v1/trade-preflight?chain=base&address=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    "/v1/token-batch?chain=base&addresses=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913,0x4200000000000000000000000000000000000006",
    "/v1/gas-oracle?chain=all",
  ];

  for (const path of paidPaths) {
    const res = await fetch(`${baseUrl}${path}`);
    if (res.status !== 402) {
      const body = await res.text();
      throw new Error(`Expected 402 on ${path}, got ${res.status}: ${body}`);
    }
    const headerVal = res.headers.get("payment-required") || res.headers.get("x-payment-required");
    let payload = decodePaymentHeader(headerVal);
    if (!payload) {
      const text = await res.text();
      payload = decodePaymentHeader(text);
    }
    if (!payload || !Array.isArray(payload.accepts) || payload.accepts.length === 0) {
      throw new Error(`402 response on ${path} missing valid x402 accepts payload`);
    }
    console.log(`  [PASS] GET ${path} -> 402 x402 challenge (${payload.accepts[0].network})`);
  }

  const ssrfRes = await fetch(`${baseUrl}/v1/x402-audit?url=${encodeURIComponent("http://127.0.0.1/secret")}`);
  if (ssrfRes.status !== 400) {
    throw new Error(`Expected 400 SSRF rejection on /v1/x402-audit?url=http://127.0.0.1/secret, got ${ssrfRes.status}`);
  }
  console.log("  [PASS] GET /v1/x402-audit SSRF probe -> 400 rejected");

  const badBatchRes = await fetch(`${baseUrl}/v1/token-batch?addresses=bad`);
  if (badBatchRes.status !== 400) {
    throw new Error(`Expected 400 pre-billing rejection on /v1/token-batch?addresses=bad, got ${badBatchRes.status}`);
  }
  console.log("  [PASS] GET /v1/token-batch invalid addresses -> 400 rejected");

  async function postMcp(rpcBody) {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(rpcBody),
    });
    if (res.status !== 200) {
      throw new Error(`Expected 200 on POST /mcp (${rpcBody.method}), got ${res.status}`);
    }
    return res.json();
  }

  const mcpInit = await postMcp({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {} },
  });
  if (!mcpInit.result?.serverInfo?.name) {
    throw new Error("MCP initialize missing serverInfo");
  }
  console.log("  [PASS] POST /mcp initialize -> 200 JSON-RPC");

  const mcpList = await postMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  if (!Array.isArray(mcpList.result?.tools) || mcpList.result.tools.length !== 9) {
    throw new Error(`Expected 9 MCP tools, got ${mcpList.result?.tools?.length}`);
  }
  for (const tool of mcpList.result.tools) {
    if (tool.outputSchema?.type !== "object") {
      throw new Error(`MCP tool ${tool.name} missing outputSchema.type='object'`);
    }
  }
  console.log("  [PASS] POST /mcp tools/list -> 9 tools with outputSchema");

  const mcpCat = await postMcp({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "preflight_catalog", arguments: {} },
  });
  if (mcpCat.result?.isError !== false) {
    throw new Error("MCP preflight_catalog expected isError=false");
  }
  console.log("  [PASS] POST /mcp tools/call preflight_catalog -> free catalog");

  const mcpUnpaid = await postMcp({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "token_safety",
      arguments: { chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
    },
  });
  if (
    mcpUnpaid.result?.isError !== true ||
    mcpUnpaid.result?.structuredContent?.accepts?.[0]?.network !== "eip155:8453"
  ) {
    throw new Error("MCP token_safety unpaid challenge missing Base x402 accepts");
  }
  console.log("  [PASS] POST /mcp tools/call token_safety -> x402 over-MCP challenge (eip155:8453)");

  const mcpPreflightUnpaid = await postMcp({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "trade_preflight",
      arguments: { chain: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
    },
  });
  if (
    mcpPreflightUnpaid.result?.isError !== true ||
    mcpPreflightUnpaid.result?.structuredContent?.accepts?.[0]?.amount !== "25000"
  ) {
    throw new Error("MCP trade_preflight unpaid challenge missing expected 25000 USDC amount");
  }
  console.log("  [PASS] POST /mcp tools/call trade_preflight -> x402 over-MCP challenge ($0.025)");

  const mcpSsrf = await postMcp({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "x402_audit", arguments: { url: "http://127.0.0.1/secret" } },
  });
  if (mcpSsrf.result?.isError !== true || mcpSsrf.result?.structuredContent?.accepts) {
    throw new Error("MCP x402_audit SSRF probe should fail before billing without accepts");
  }
  console.log("  [PASS] POST /mcp tools/call x402_audit SSRF -> rejected before billing");

  console.log("All smoke checks passed.");
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
