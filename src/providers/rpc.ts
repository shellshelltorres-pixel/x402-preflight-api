import { FetchLike, UpstreamHttpError, fetchJsonWithTimeout } from "../lib/http.js";

// EIP-1967 implementation slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1)
const EIP1967_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

export interface TokenBytecodeInfo {
  hasBytecode: boolean;
  bytecodeSizeBytes: number;
  eip1967Implementation: string | null;
}

export interface WalletRpcProfile {
  isContract: boolean;
  bytecodeSizeBytes: number;
  txCount: number;
  nativeBalanceWei: string;
}

export interface ChainGasSnapshot {
  gasPriceWei: string;
  gasPriceGwei: number;
  blockNumber: number;
}

async function rpcCall(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchImpl: FetchLike
): Promise<string> {
  const json = await fetchJsonWithTimeout<{
    result?: string;
    error?: { code?: number; message?: string };
  }>(
    rpcUrl,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    },
    4500,
    fetchImpl
  );

  if (json.error || typeof json.result !== "string") {
    throw new UpstreamHttpError(
      `JSON-RPC ${method} failed: ${json.error?.message ?? "invalid result"}`,
      undefined,
      rpcUrl
    );
  }
  return json.result;
}

function bytecodeByteSize(codeHex: string): number {
  const clean = codeHex.startsWith("0x") ? codeHex.slice(2) : codeHex;
  return clean.length === 0 ? 0 : Math.floor(clean.length / 2);
}

function extractSlotAddress(slotHex: string): string | null {
  const clean = slotHex.startsWith("0x") ? slotHex.slice(2) : slotHex;
  if (clean.length !== 64) return null;
  const addrHex = clean.slice(24);
  if (/^0{40}$/i.test(addrHex)) return null;
  return `0x${addrHex.toLowerCase()}`;
}

export async function fetchTokenBytecodeInfo(
  rpcUrl: string,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<TokenBytecodeInfo> {
  const normalized = address.toLowerCase();
  const [codeHex, slotHex] = await Promise.all([
    rpcCall(rpcUrl, "eth_getCode", [normalized, "latest"], fetchImpl),
    rpcCall(
      rpcUrl,
      "eth_getStorageAt",
      [normalized, EIP1967_IMPLEMENTATION_SLOT, "latest"],
      fetchImpl
    ).catch(() => "0x"),
  ]);

  const size = bytecodeByteSize(codeHex);
  return {
    hasBytecode: size > 0,
    bytecodeSizeBytes: size,
    eip1967Implementation: extractSlotAddress(slotHex),
  };
}

export async function fetchWalletRpcProfile(
  rpcUrl: string,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<WalletRpcProfile> {
  const normalized = address.toLowerCase();
  const [codeHex, nonceHex, balanceHex] = await Promise.all([
    rpcCall(rpcUrl, "eth_getCode", [normalized, "latest"], fetchImpl),
    rpcCall(rpcUrl, "eth_getTransactionCount", [normalized, "latest"], fetchImpl),
    rpcCall(rpcUrl, "eth_getBalance", [normalized, "latest"], fetchImpl),
  ]);

  const size = bytecodeByteSize(codeHex);
  const txCount = Number.parseInt(nonceHex, 16);
  const balanceWei = BigInt(balanceHex).toString(10);

  return {
    isContract: size > 0,
    bytecodeSizeBytes: size,
    txCount: Number.isFinite(txCount) ? txCount : 0,
    nativeBalanceWei: balanceWei,
  };
}

export async function fetchChainGasSnapshot(
  rpcUrl: string,
  fetchImpl: FetchLike = fetch
): Promise<ChainGasSnapshot> {
  const [gasPriceHex, blockHex] = await Promise.all([
    rpcCall(rpcUrl, "eth_gasPrice", [], fetchImpl),
    rpcCall(rpcUrl, "eth_blockNumber", [], fetchImpl),
  ]);

  const gasPriceWeiBig = BigInt(gasPriceHex);
  const blockNumber = Number.parseInt(blockHex, 16);

  return {
    gasPriceWei: gasPriceWeiBig.toString(10),
    gasPriceGwei: Number((Number(gasPriceWeiBig) / 1e9).toFixed(6)),
    blockNumber: Number.isFinite(blockNumber) ? blockNumber : 0,
  };
}
