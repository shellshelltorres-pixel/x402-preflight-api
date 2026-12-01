import { ENDPOINT_CATALOG } from "./config/catalog.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeJsonLd(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export function buildRobotsTxt(origin: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

export function buildSitemapXml(origin: string): string {
  const urls = [
    `${origin}/`,
    `${origin}/llms.txt`,
    `${origin}/openapi.json`,
    `${origin}/.well-known/x402.json`,
    `${origin}/.well-known/mcp/server-card.json`,
    `${origin}/.well-known/agent-card.json`,
    ...ENDPOINT_CATALOG.map((item) => `${origin}/v1/sample/${item.slug}`),
  ];

  const entries = urls
    .map((u) => `  <url>\n    <loc>${escapeHtml(u)}</loc>\n  </url>`)
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries,
    "</urlset>",
    "",
  ].join("\n");
}

export function buildLandingHtml(params: {
  origin: string;
  network: string;
  payTo: string | null;
}): string {
  const safeOrigin = escapeHtml(params.origin);
  const safeNetwork = escapeHtml(params.network);
  const safePayTo = escapeHtml(params.payTo ?? "Not configured");
  const title = "PreFlight402 — Web3 Token Safety, Trade Preflight & Gas Oracle (x402 + MCP)";
  const description =
    "Keyless pre-trade EVM token safety, execution preflight, batch screening, cross-DEX spread, wallet screening, and gas oracle API + Streamable HTTP MCP server paid per request in Base USDC via x402.";

  const structuredData = safeJsonLd({
    "@context": "https://schema.org",
    "@type": "WebAPI",
    name: "PreFlight402",
    description,
    url: `${params.origin}/`,
    documentation: `${params.origin}/llms.txt`,
    termsOfService: "https://github.com/shellshelltorres-pixel/x402-preflight-api/blob/main/LICENSE",
    provider: {
      "@type": "Organization",
      name: "PreFlight402",
      url: "https://github.com/shellshelltorres-pixel/x402-preflight-api",
    },
  });

  const rows = ENDPOINT_CATALOG.map((item) => {
    const safePath = escapeHtml(item.path);
    const safePrice = escapeHtml(item.price);
    const safeDesc = escapeHtml(item.description);
    const safeSlug = escapeHtml(item.slug);
    return `<tr>
      <td><code>${escapeHtml(item.method)} ${safePath}</code></td>
      <td><strong>${safePrice}</strong> USDC</td>
      <td>${safeDesc}</td>
      <td><a href="${safeOrigin}/v1/sample/${safeSlug}">Free sample</a></td>
    </tr>`;
  }).join("\n");

  const mcpSnippet = escapeHtml(
    JSON.stringify(
      {
        mcpServers: {
          preflight402: {
            type: "streamable-http",
            url: `${params.origin}/mcp`,
          },
        },
      },
      null,
      2
    )
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${safeOrigin}/" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${safeOrigin}/" />
  <link rel="icon" href="${safeOrigin}/favicon.svg" type="image/svg+xml" />
  <script type="application/ld+json">${structuredData}</script>
  <style>
    :root { color-scheme: dark; --bg: #0b1120; --card: #111827; --border: #1f2937; --text: #e5e7eb; --muted: #9ca3af; --accent: #38bdf8; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.55; padding: 24px 16px 48px; }
    main { max-width: 920px; margin: 0 auto; }
    header, section { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 16px; }
    h1 { margin: 0 0 8px; font-size: 1.65rem; }
    h2 { margin: 0 0 12px; font-size: 1.15rem; }
    p { margin: 0 0 10px; color: var(--muted); }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88rem; }
    pre { background: #030712; border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow-x: auto; color: #f3f4f6; }
    table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-weight: 600; }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .meta { display: flex; flex-wrap: wrap; gap: 12px; font-size: 0.88rem; color: var(--muted); margin-top: 8px; }
    .links { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>PreFlight402</h1>
      <p>${escapeHtml(description)}</p>
      <div class="meta">
        <span>Network: <code>${safeNetwork}</code> (USDC)</span>
        <span>PayTo: <code>${safePayTo}</code></span>
        <span>Supported chains: <code>base</code>, <code>ethereum</code>, <code>arbitrum</code>, <code>polygon</code>, <code>bsc</code>, <code>optimism</code></span>
      </div>
    </header>

    <section>
      <h2>Paid x402 API Endpoints</h2>
      <table>
        <thead>
          <tr><th>Endpoint</th><th>Price</th><th>Description</th><th>Preview</th></tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>
    </section>

    <section>
      <h2>Remote MCP Server (Streamable HTTP + x402 v2)</h2>
      <p>Connect directly with 9 tools (2 free discovery/sample tools + 7 x402-payable tools):</p>
      <pre>${mcpSnippet}</pre>
    </section>

    <section>
      <h2>Machine-Readable Discovery &amp; Docs</h2>
      <div class="links">
        <a href="${safeOrigin}/openapi.json">OpenAPI 3.1</a>
        <a href="${safeOrigin}/.well-known/x402.json">x402 Manifest</a>
        <a href="${safeOrigin}/.well-known/mcp/server-card.json">MCP Server Card</a>
        <a href="${safeOrigin}/.well-known/agent-card.json">A2A Agent Card</a>
        <a href="${safeOrigin}/llms.txt">llms.txt</a>
        <a href="${safeOrigin}/health">Health</a>
        <a href="${safeOrigin}/sitemap.xml">Sitemap</a>
        <a href="https://github.com/shellshelltorres-pixel/x402-preflight-api" rel="noopener">GitHub (MIT)</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}
