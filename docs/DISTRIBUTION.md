# PreFlight402 — Guia de Distribuição Gratuita ($0) / Zero-Cost Discovery Kit

Guia prático para publicar o **PreFlight402** em diretórios abertos de agentes de IA e servidores MCP sem gastar nada (`$0`).

---

## Dados Prontos para Copiar e Colar

- **Nome / Title:** `PreFlight402 — Web3 Risk & x402 Audit`
- **URL Base (API + OpenAPI + `.well-known`):** `https://x402-preflight-api.shellshelltorres.workers.dev`
- **URL MCP Remota (Streamable HTTP):** `https://x402-preflight-api.shellshelltorres.workers.dev/mcp`
- **Repositório GitHub:** `https://github.com/shellshelltorres-pixel/x402-preflight-api`
- **Descrição curta (EN):** `Keyless pre-trade EVM token safety, cross-DEX spread, wallet screening, and x402 audit tools (HTTP 402 + Streamable HTTP MCP, paid in Base USDC).`
- **Discovery cards:**
  - `https://x402-preflight-api.shellshelltorres.workers.dev/.well-known/x402.json`
  - `https://x402-preflight-api.shellshelltorres.workers.dev/.well-known/mcp/server-card.json`
  - `https://x402-preflight-api.shellshelltorres.workers.dev/.well-known/agent-card.json`

---

## Diretórios Gratuitos ($0)

### 1. x402scan (Ativo — 11 recursos)
- **Link:** `https://www.x402scan.com/resources/register`
- **Status:** Já indexado com 11 rotas (`4` pagas em Base USDC + `7` rotas gratuitas de descoberta/exemplos).

### 2. Glama MCP Directory (`glama.ai`)
- **Link:** `https://glama.ai/mcp/servers`
- **Passo a passo no celular:**
  1. Entre com sua conta GitHub em `https://glama.ai/mcp/servers`.
  2. Toque em **Add Server** → aba **Hosted endpoint**.
  3. Cole a URL MCP: `https://x402-preflight-api.shellshelltorres.workers.dev/mcp`
  4. Preencha nome e descrição curta acima e envie.

### 3. Smithery (`smithery.ai`)
- **Link:** `https://smithery.ai/new`
- **Passo a passo no celular:**
  1. Faça login em `https://smithery.ai/new`.
  2. Selecione servidor remoto / **Streamable HTTP**.
  3. Cole `https://x402-preflight-api.shellshelltorres.workers.dev/mcp` e vincule ao repositório `shellshelltorres-pixel/x402-preflight-api`.

### 4. PulseMCP (`pulsemcp.com`)
- **Link:** `https://www.pulsemcp.com`
- **Passo a passo:** Acesse o formulário de envio de servidor remoto no rodapé/menu e informe a URL MCP (`https://x402-preflight-api.shellshelltorres.workers.dev/mcp`) e o GitHub (`https://github.com/shellshelltorres-pixel/x402-preflight-api`).

### 5. Official MCP Registry (`registry.modelcontextprotocol.io`)
- O arquivo `server.json` na raiz deste repositório já segue o schema oficial `2025-12-11` apontando para `https://x402-preflight-api.shellshelltorres.workers.dev/mcp`.
- Como publicar (usando `mcp-publisher` com autenticação GitHub):
  ```bash
  mcp-publisher login github
  mcp-publisher publish
  ```
  Diretórios como Glama e PulseMCP sincronizam automaticamente entradas publicadas no registro oficial.

### 6. Listas Curadas no GitHub (Pull Requests Gratuitos)
Envie um Pull Request adicionando uma linha com os dados abaixo:

- **xpaysh/awesome-x402** (`https://github.com/xpaysh/awesome-x402`):
  ```markdown
  - [PreFlight402](https://github.com/shellshelltorres-pixel/x402-preflight-api) — Pre-trade EVM token safety, cross-DEX spread, wallet screening, and x402 endpoint audit API + Streamable HTTP MCP server on Base USDC ([Live](https://x402-preflight-api.shellshelltorres.workers.dev)).
  ```
- **Merit-Systems/awesome-agentic-commerce** (`https://github.com/Merit-Systems/awesome-agentic-commerce`):
  ```markdown
  - [PreFlight402](https://x402-preflight-api.shellshelltorres.workers.dev) — Permissionless x402 v2 & MCP Web3 risk/arbitrage intelligence paid in Base Mainnet USDC ([GitHub](https://github.com/shellshelltorres-pixel/x402-preflight-api)).
  ```
- **coinbase/x402** (`https://github.com/coinbase/x402`):
  Consulte `CONTRIBUTING.md` do repositório e adicione o serviço na lista do ecossistema apontando para `https://x402-preflight-api.shellshelltorres.workers.dev` e `https://github.com/shellshelltorres-pixel/x402-preflight-api`.
