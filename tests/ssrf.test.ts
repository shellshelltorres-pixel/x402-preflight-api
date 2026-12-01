import { describe, expect, it } from "vitest";
import { SsrfValidationError, validateAuditTargetUrl } from "../src/lib/http.js";

describe("validateAuditTargetUrl (SSRF protection)", () => {
  it("allows valid public HTTPS URLs", () => {
    const parsed = validateAuditTargetUrl("https://api.example.com/v1/price?pair=eth");
    expect(parsed.hostname).toBe("api.example.com");
    expect(parsed.protocol).toBe("https:");
  });

  const blockedUrls = [
    "http://api.example.com/v1/price",
    "https://localhost/admin",
    "https://sub.localhost/secret",
    "https://127.0.0.1/metrics",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.1/internal",
    "https://172.16.0.10/internal",
    "https://192.168.1.1/router",
    "https://0.0.0.0/",
    "https://[::1]/",
    "https://[fc00::1]/",
    "https://[fe80::1]/",
    "https://user:pass@api.example.com/v1/price",
    "https://metadata.google.internal/computeMetadata/v1/",
    "https://printer.local/status",
    "ftp://api.example.com/file",
    "not-a-url",
    "",
  ];

  it.each(blockedUrls)("rejects unsafe URL: %s", (unsafeUrl) => {
    expect(() => validateAuditTargetUrl(unsafeUrl)).toThrow(SsrfValidationError);
  });
});
