export type SupportedChainSlug =
  | "base"
  | "ethereum"
  | "arbitrum"
  | "polygon"
  | "bsc"
  | "optimism";

export interface ChainConfig {
  slug: SupportedChainSlug;
  chainId: number;
  name: string;
  rpcUrl: string;
  llamaPrefix: string;
  dexScreenerChainId: string;
  caip2: string;
}

export const CHAINS: Record<SupportedChainSlug, ChainConfig> = {
  base: {
    slug: "base",
    chainId: 8453,
    name: "Base",
    rpcUrl: "https://mainnet.base.org",
    llamaPrefix: "base",
    dexScreenerChainId: "base",
    caip2: "eip155:8453",
  },
  ethereum: {
    slug: "ethereum",
    chainId: 1,
    name: "Ethereum",
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    llamaPrefix: "ethereum",
    dexScreenerChainId: "ethereum",
    caip2: "eip155:1",
  },
  arbitrum: {
    slug: "arbitrum",
    chainId: 42161,
    name: "Arbitrum One",
    rpcUrl: "https://arb1.arbitrum.io/rpc",
    llamaPrefix: "arbitrum",
    dexScreenerChainId: "arbitrum",
    caip2: "eip155:42161",
  },
  polygon: {
    slug: "polygon",
    chainId: 137,
    name: "Polygon",
    rpcUrl: "https://polygon-bor-rpc.publicnode.com",
    llamaPrefix: "polygon",
    dexScreenerChainId: "polygon",
    caip2: "eip155:137",
  },
  bsc: {
    slug: "bsc",
    chainId: 56,
    name: "BNB Smart Chain",
    rpcUrl: "https://bsc-dataseed.binance.org",
    llamaPrefix: "bsc",
    dexScreenerChainId: "bsc",
    caip2: "eip155:56",
  },
  optimism: {
    slug: "optimism",
    chainId: 10,
    name: "OP Mainnet",
    rpcUrl: "https://mainnet.optimism.io",
    llamaPrefix: "optimism",
    dexScreenerChainId: "optimism",
    caip2: "eip155:10",
  },
};

const CHAIN_ALIASES: Record<string, SupportedChainSlug> = {
  base: "base",
  "8453": "base",
  "eip155:8453": "base",
  ethereum: "ethereum",
  eth: "ethereum",
  mainnet: "ethereum",
  "1": "ethereum",
  "eip155:1": "ethereum",
  arbitrum: "arbitrum",
  arb: "arbitrum",
  "42161": "arbitrum",
  "eip155:42161": "arbitrum",
  polygon: "polygon",
  matic: "polygon",
  pol: "polygon",
  "137": "polygon",
  "eip155:137": "polygon",
  bsc: "bsc",
  bnb: "bsc",
  "56": "bsc",
  "eip155:56": "bsc",
  optimism: "optimism",
  op: "optimism",
  "10": "optimism",
  "eip155:10": "optimism",
};

export const SUPPORTED_CHAIN_SLUGS = Object.keys(CHAINS) as SupportedChainSlug[];

/**
 * Resolves a chain slug, alias, numeric chain ID, or CAIP-2 string into a ChainConfig.
 * Defaults to Base Mainnet when input is omitted or blank.
 */
export function resolveChain(input?: string | null): ChainConfig | null {
  if (!input || input.trim() === "") {
    return CHAINS.base;
  }
  const normalized = input.trim().toLowerCase();
  const slug = CHAIN_ALIASES[normalized];
  return slug ? CHAINS[slug] : null;
}

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const ZERO_EVM_ADDRESS_RE = /^0x0{40}$/i;

export function isValidEvmAddress(address: string): boolean {
  return EVM_ADDRESS_RE.test(address.trim());
}

export function isNonZeroEvmAddress(address: string): boolean {
  const trimmed = address.trim();
  return EVM_ADDRESS_RE.test(trimmed) && !ZERO_EVM_ADDRESS_RE.test(trimmed);
}
