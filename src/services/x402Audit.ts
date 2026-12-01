import {
  UpstreamHttpError,
  fetchBoundedProbe,
  validateAuditTargetUrl,
  type FetchLike,
} from "../lib/http.js";
import { computeX402Audit } from "./scoring.js";

export interface X402AuditReport {
  targetUrl: string;
  httpStatus: number;
  trustScore: number;
  isPayable: boolean;
  x402Version: number | null;
  acceptedNetworks: string[];
  payToAddresses: string[];
  hasWellKnownManifest: boolean;
  latencyMs: number;
  issues: string[];
  checkedAt: string;
}

export async function analyzeX402Endpoint(
  rawUrl: string,
  fetchImpl: FetchLike = fetch
): Promise<X402AuditReport> {
  // Always enforce strict public-HTTPS SSRF guard before touching the network
  const safeUrl = validateAuditTargetUrl(rawUrl);
  const wellKnownUrl = `${safeUrl.origin}/.well-known/x402.json`;

  const [targetRes, wellKnownRes] = await Promise.allSettled([
    fetchBoundedProbe(safeUrl.toString(), { method: "GET" }, 4500, fetchImpl),
    fetchBoundedProbe(wellKnownUrl, { method: "GET" }, 3500, fetchImpl),
  ]);

  if (targetRes.status === "rejected") {
    throw new UpstreamHttpError(
      `Unable to probe target endpoint: ${
        targetRes.reason instanceof Error ? targetRes.reason.message : String(targetRes.reason)
      }`,
      502,
      safeUrl.toString()
    );
  }

  const target = targetRes.value;
  const wellKnown = wellKnownRes.status === "fulfilled" ? wellKnownRes.value : null;

  const audit = computeX402Audit({
    targetStatus: target.status,
    targetHeaders: target.headers,
    targetBodyText: target.bodyText,
    targetRedirected: target.redirected,
    latencyMs: target.latencyMs,
    wellKnownStatus: wellKnown ? wellKnown.status : null,
    wellKnownBodyText: wellKnown ? wellKnown.bodyText : "",
  });

  return {
    targetUrl: safeUrl.toString(),
    httpStatus: target.status,
    trustScore: audit.trustScore,
    isPayable: audit.isPayable,
    x402Version: audit.x402Version,
    acceptedNetworks: audit.acceptedNetworks,
    payToAddresses: audit.payToAddresses,
    hasWellKnownManifest: audit.hasWellKnownManifest,
    latencyMs: target.latencyMs,
    issues: audit.issues,
    checkedAt: new Date().toISOString(),
  };
}
