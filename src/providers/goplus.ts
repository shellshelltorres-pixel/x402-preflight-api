import { FetchLike, UpstreamHttpError, fetchJsonWithTimeout } from "../lib/http.js";

export interface GoPlusTokenSecurity {
  tokenName: string | null;
  tokenSymbol: string | null;
  isOpenSource: boolean | null;
  isProxy: boolean | null;
  isMintable: boolean | null;
  canTakeBackOwnership: boolean | null;
  ownerChangeBalance: boolean | null;
  hiddenOwner: boolean | null;
  selfdestruct: boolean | null;
  externalCall: boolean | null;
  isHoneypot: boolean | null;
  transferPausable: boolean | null;
  tradingCooldown: boolean | null;
  isBlacklisted: boolean | null;
  isAntiWhale: boolean | null;
  cannotBuy: boolean | null;
  cannotSellAll: boolean | null;
  buyTaxPct: number | null;
  sellTaxPct: number | null;
  holderCount: number | null;
  lpHolderCount: number | null;
  ownerAddress: string | null;
}

export interface GoPlusAddressSecurity {
  isContract: boolean | null;
  maliciousFlags: string[];
  maliciousContractsCreated: number;
  dataSource: string | null;
}

function parseBoolFlag(value: unknown): boolean | null {
  if (value === "1" || value === 1 || value === true) return true;
  if (value === "0" || value === 0 || value === false) return false;
  return null;
}

function parsePercentFromFraction(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Number((num * 100).toFixed(2));
}

function parseNonNegativeInt(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
}

function normalizeGoPlusTokenEntry(entry: Record<string, unknown>): GoPlusTokenSecurity {
  return {
    tokenName: typeof entry.token_name === "string" && entry.token_name ? entry.token_name : null,
    tokenSymbol: typeof entry.token_symbol === "string" && entry.token_symbol ? entry.token_symbol : null,
    isOpenSource: parseBoolFlag(entry.is_open_source),
    isProxy: parseBoolFlag(entry.is_proxy),
    isMintable: parseBoolFlag(entry.is_mintable),
    canTakeBackOwnership: parseBoolFlag(entry.can_take_back_ownership),
    ownerChangeBalance: parseBoolFlag(entry.owner_change_balance),
    hiddenOwner: parseBoolFlag(entry.hidden_owner),
    selfdestruct: parseBoolFlag(entry.selfdestruct),
    externalCall: parseBoolFlag(entry.external_call),
    isHoneypot: parseBoolFlag(entry.is_honeypot),
    transferPausable: parseBoolFlag(entry.transfer_pausable),
    tradingCooldown: parseBoolFlag(entry.trading_cooldown),
    isBlacklisted: parseBoolFlag(entry.is_blacklisted),
    isAntiWhale: parseBoolFlag(entry.is_anti_whale),
    cannotBuy: parseBoolFlag(entry.cannot_buy),
    cannotSellAll: parseBoolFlag(entry.cannot_sell_all),
    buyTaxPct: parsePercentFromFraction(entry.buy_tax),
    sellTaxPct: parsePercentFromFraction(entry.sell_tax),
    holderCount: parseNonNegativeInt(entry.holder_count),
    lpHolderCount: parseNonNegativeInt(entry.lp_holder_count),
    ownerAddress: typeof entry.owner_address === "string" && entry.owner_address ? entry.owner_address : null,
  };
}

export async function fetchGoPlusTokenSecurity(
  chainId: number,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<GoPlusTokenSecurity> {
  const normalized = address.toLowerCase();
  const url = `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${normalized}`;
  const json = await fetchJsonWithTimeout<{
    code?: number;
    message?: string;
    result?: Record<string, Record<string, unknown>>;
  }>(url, {}, 4500, fetchImpl);

  if (json.code !== 1 || !json.result) {
    throw new UpstreamHttpError(`GoPlus token_security error: ${json.message ?? "no result"}`, undefined, url);
  }

  const entry = json.result[normalized] ?? json.result[address] ?? Object.values(json.result)[0];
  if (!entry) {
    throw new UpstreamHttpError("GoPlus token_security returned empty token entry", 404, url);
  }

  return normalizeGoPlusTokenEntry(entry);
}

export async function fetchGoPlusTokenSecurityBatch(
  chainId: number,
  addresses: string[],
  fetchImpl: FetchLike = fetch
): Promise<Record<string, GoPlusTokenSecurity>> {
  const normalized = Array.from(new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean)));
  if (normalized.length === 0) {
    return {};
  }

  const url = `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${normalized.join(",")}`;
  const json = await fetchJsonWithTimeout<{
    code?: number;
    message?: string;
    result?: Record<string, Record<string, unknown>>;
  }>(url, {}, 4500, fetchImpl);

  if (json.code !== 1 || !json.result) {
    throw new UpstreamHttpError(`GoPlus token_security batch error: ${json.message ?? "no result"}`, undefined, url);
  }

  const mapped: Record<string, GoPlusTokenSecurity> = {};
  for (const [key, entry] of Object.entries(json.result)) {
    if (entry && typeof entry === "object") {
      mapped[key.toLowerCase()] = normalizeGoPlusTokenEntry(entry);
    }
  }
  return mapped;
}

const ADDRESS_SECURITY_FLAG_KEYS = [
  "cybercrime",
  "money_laundering",
  "phishing_activities",
  "blackmail_activities",
  "stealing_attack",
  "fake_kyc",
  "malicious_mining_activities",
  "darkweb_transactions",
  "sanctioned",
  "honeypot_related_address",
  "blacklist_doubt",
  "reinit",
  "mixer",
  "fake_standard_interface",
  "gas_abuse",
] as const;

export async function fetchGoPlusAddressSecurity(
  chainId: number,
  address: string,
  fetchImpl: FetchLike = fetch
): Promise<GoPlusAddressSecurity> {
  const normalized = address.toLowerCase();
  const url = `https://api.gopluslabs.io/api/v1/address_security/${normalized}?chain_id=${chainId}`;
  const json = await fetchJsonWithTimeout<{
    code?: number;
    message?: string;
    result?: Record<string, unknown>;
  }>(url, {}, 4500, fetchImpl);

  if (json.code !== 1 || !json.result) {
    throw new UpstreamHttpError(`GoPlus address_security error: ${json.message ?? "no result"}`, undefined, url);
  }

  const maliciousFlags: string[] = [];
  for (const key of ADDRESS_SECURITY_FLAG_KEYS) {
    if (parseBoolFlag(json.result[key]) === true) {
      maliciousFlags.push(key);
    }
  }

  const created = parseNonNegativeInt(json.result.number_of_malicious_contracts_created) ?? 0;

  return {
    isContract: parseBoolFlag(json.result.contract_address),
    maliciousFlags,
    maliciousContractsCreated: created,
    dataSource: typeof json.result.data_source === "string" && json.result.data_source ? json.result.data_source : null,
  };
}
