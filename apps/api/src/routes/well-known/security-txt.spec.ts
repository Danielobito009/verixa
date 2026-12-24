import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import {
  buildSecurityTxt,
  registerSecurityTxtRoute,
  securityTxtExpiresAt,
} from "./security-txt.js";

const NOW = new Date("2026-03-15T10:20:30.456Z");

describe("securityTxtExpiresAt", () => {
  it("expires on the next 1 January when it is at least 60 days away", () => {
    expect(securityTxtExpiresAt(NOW).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("skips to the following 1 January when the next one is inside the horizon", () => {
    const december = new Date("2026-12-01T00:00:00.000Z");
    expect(securityTxtExpiresAt(december).toISOString()).toBe("2028-01-01T00:00:00.000Z");
  });
});

describe("buildSecurityTxt", () => {
  it("renders the RFC 9116 fields with a second-precision Z timestamp and a canonical URL", () => {
    const body = buildSecurityTxt("api.example.com:8443", NOW);

    expect(body).toBe(
      [
        "Contact: https://github.com/Kyvera-Labs/verixa/security/advisories/new",
        "Expires: 2027-01-01T00:00:00Z",
        "Preferred-Languages: en",
        "Policy: https://github.com/Kyvera-Labs/verixa/blob/master/SECURITY.md",
        "Canonical: https://api.example.com:8443/.well-known/security.txt",
        "",
      ].join("\n"),
    );
  });

  it.each([
    ["no host header", undefined],
    ["a host with an injected line", "evil.example\nContact: mailto:attacker@example.com"],
    ["a bare IPv6 literal", "::1"],
    ["a non-numeric port", "api.example.com:https"],
    ["an empty host before the port", ":8080"],
  ])("omits Canonical for %s", (_label, host) => {
    const body = buildSecurityTxt(host, NOW);

    expect(body).not.toContain("Canonical:");
    expect(body.split("\n")).toHaveLength(5);
  });
});

describe("GET /.well-known/security.txt", () => {
  it("serves the document as UTF-8 plain text", async () => {
    const app = Fastify();
    registerSecurityTxtRoute(app);

    const response = await app.inject({
      method: "GET",
      url: "/.well-known/security.txt",
      headers: { host: "api.example.com" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(response.body).toContain("Canonical: https://api.example.com/.well-known/security.txt");
    await app.close();
  });
});
