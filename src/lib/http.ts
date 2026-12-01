export type FetchLike = typeof fetch;

export class UpstreamHttpError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly url?: string
  ) {
    super(message);
    this.name = "UpstreamHttpError";
  }
}

export class SsrfValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfValidationError";
  }
}

const DEFAULT_TIMEOUT_MS = 4500;
const DEFAULT_UPSTREAM_MAX_BYTES = 256 * 1024;
const DEFAULT_PROBE_MAX_BYTES = 64 * 1024;

/**
 * Reads a response body safely up to `maxBytes` so oversized upstream payloads cannot exhaust Worker memory.
 */
export async function readBoundedText(
  response: Response,
  maxBytes: number
): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new UpstreamHttpError(
        `Response exceeded max allowed size (${declaredLength} > ${maxBytes} bytes)`,
        response.status,
        response.url
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    const byteLength = new TextEncoder().encode(text).byteLength;
    if (byteLength > maxBytes) {
      throw new UpstreamHttpError(
        `Response exceeded max allowed size (${byteLength} > ${maxBytes} bytes)`,
        response.status,
        response.url
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new UpstreamHttpError(
          `Response exceeded max allowed size (> ${maxBytes} bytes)`,
          response.status,
          response.url
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

/**
 * Performs an HTTP fetch with a strict timeout and returns parsed JSON bounded to `maxBytes`.
 */
export async function fetchJsonWithTimeout<T>(
  url: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl: FetchLike = fetch,
  maxBytes = DEFAULT_UPSTREAM_MAX_BYTES
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      ...options,
      signal: controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": "PreFlight402/1.0",
        ...options.headers,
      },
    });

    if (!response.ok) {
      throw new UpstreamHttpError(
        `Upstream HTTP ${response.status} from ${url}`,
        response.status,
        url
      );
    }

    const text = await readBoundedText(response, maxBytes);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new UpstreamHttpError(
        `Invalid JSON returned by ${url}`,
        response.status,
        url
      );
    }
  } catch (error) {
    if (error instanceof UpstreamHttpError) {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw new UpstreamHttpError(`Timeout after ${timeoutMs}ms calling ${url}`, 504, url);
    }
    const msg = error instanceof Error ? error.message : String(error);
    throw new UpstreamHttpError(`Request failed for ${url}: ${msg}`, undefined, url);
  } finally {
    clearTimeout(timer);
  }
}

export interface BoundedProbeResult {
  status: number;
  headers: Headers;
  bodyText: string;
  latencyMs: number;
  redirected: boolean;
}

/**
 * Performs a manual-redirect, bounded-body HTTP probe used by the x402 endpoint auditor.
 */
export async function fetchBoundedProbe(
  url: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl: FetchLike = fetch,
  maxBytes = DEFAULT_PROBE_MAX_BYTES
): Promise<BoundedProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetchImpl(url, {
      ...options,
      redirect: "manual",
      signal: controller.signal,
      headers: {
        accept: "application/json, text/plain, */*",
        "user-agent": "PreFlight402-Auditor/1.0",
        ...options.headers,
      },
    });

    const latencyMs = Math.max(0, Date.now() - startedAt);
    let bodyText = "";
    try {
      bodyText = await readBoundedText(response, maxBytes);
    } catch (error) {
      if (error instanceof UpstreamHttpError) {
        bodyText = "";
      } else {
        throw error;
      }
    }

    return {
      status: response.status,
      headers: response.headers,
      bodyText,
      latencyMs,
      redirected: response.status >= 300 && response.status < 400,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new UpstreamHttpError(`Timeout after ${timeoutMs}ms probing ${url}`, 504, url);
    }
    const msg = error instanceof Error ? error.message : String(error);
    throw new UpstreamHttpError(`Probe failed for ${url}: ${msg}`, undefined, url);
  } finally {
    clearTimeout(timer);
  }
}

const IPV4_LITERAL_RE = /^(\d{1,3}\.){3}\d{1,3}$/;
const NUMERIC_OR_HEX_HOST_RE = /^(0x[0-9a-f]+|\d+|(\d+\.){1,3}(0x[0-9a-f]+|\d+))$/i;
const FORBIDDEN_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".home.arpa",
  ".lan",
  ".corp",
];

function isIpLiteralHostname(host: string): boolean {
  if (host.includes(":")) {
    return true;
  }
  if (IPV4_LITERAL_RE.test(host) || NUMERIC_OR_HEX_HOST_RE.test(host)) {
    return true;
  }
  return false;
}

/**
 * Validates that an audit target URL is strictly public HTTPS with no credentials,
 * no local/internal domains, and no IPv4/IPv6 literals (SSRF protection).
 */
export function validateAuditTargetUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new SsrfValidationError("Target URL is required.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SsrfValidationError("Malformed URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new SsrfValidationError("Only https:// target URLs are permitted.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new SsrfValidationError("URLs containing embedded credentials are not permitted.");
  }

  const rawHost = parsed.hostname.toLowerCase();
  const hostWithoutBrackets =
    rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  const host = hostWithoutBrackets.replace(/\.+$/, "");

  if (!host) {
    throw new SsrfValidationError("Target URL must include a valid public hostname.");
  }

  if (host === "localhost" || FORBIDDEN_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new SsrfValidationError(`Local or internal hostname "${host}" is not permitted.`);
  }

  if (isIpLiteralHostname(host)) {
    throw new SsrfValidationError(`Direct IP address literal "${host}" is not permitted.`);
  }

  if (!host.includes(".") || host.startsWith(".") || host.includes("..")) {
    throw new SsrfValidationError(`Hostname "${host}" must be a valid public domain.`);
  }

  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld)) {
    throw new SsrfValidationError(`Invalid top-level domain in "${host}".`);
  }

  return parsed;
}
