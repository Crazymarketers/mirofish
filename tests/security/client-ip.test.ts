import { describe, it, expect } from "vitest";
import { clientIp } from "@/shared/security/client-ip";

const h = (o: Record<string, string>) => new Headers(o);

describe("clientIp (feeds sign-in lockout, sign-up and opt-out limits, and the audit log)", () => {
  it("uses the address Cloudflare saw, which the browser can't set", () => {
    expect(clientIp(h({ "cf-connecting-ip": "198.51.100.4", "x-forwarded-for": "1.2.3.4, 198.51.100.4" }))).toBe("198.51.100.4");
  });

  it("ignores a forged first X-Forwarded-For entry and takes the one the nearest proxy added", () => {
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("a fresh forged value each request does not give a fresh address", () => {
    const a = clientIp(h({ "x-forwarded-for": "10.0.0.1, 203.0.113.9" }));
    const b = clientIp(h({ "x-forwarded-for": "10.0.0.2, 203.0.113.9" }));
    expect(a).toBe(b);
  });

  it("falls back to X-Real-IP, then unknown", () => {
    expect(clientIp(h({ "x-real-ip": "203.0.113.5" }))).toBe("203.0.113.5");
    expect(clientIp(h({}))).toBe("unknown");
  });

  it("rejects values that aren't an IP address", () => {
    expect(clientIp(h({ "cf-connecting-ip": "<script>" }))).toBe("unknown");
    expect(clientIp(h({ "x-forwarded-for": "a".repeat(500) }))).toBe("unknown");
  });

  it("accepts IPv6", () => {
    expect(clientIp(h({ "cf-connecting-ip": "2001:db8::1" }))).toBe("2001:db8::1");
  });
});

describe("clientIp address checks", () => {
  it("rejects out-of-range IPv4 and junk with colons", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "300.1.1.1" }))).toBe("unknown");
    expect(clientIp(new Headers({ "cf-connecting-ip": "javascript:alert(1)" }))).toBe("unknown");
  });
});
