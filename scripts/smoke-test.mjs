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
    "/openapi.json",
    "/v1/sample/token-safety",
    "/v1/sample/dex-spread",
    "/v1/sample/wallet-profile",
    "/v1/sample/x402-audit",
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

  const paidPaths = [
    "/v1/token-safety?chain=base&address=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    "/v1/dex-spread?chain=base&address=0x4200000000000000000000000000000000000006",
    "/v1/wallet-profile?chain=base&address=0x1111111111111111111111111111111111111111",
    "/v1/x402-audit?url=https://api.example.com/v1/data",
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

  console.log("All smoke checks passed.");
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
