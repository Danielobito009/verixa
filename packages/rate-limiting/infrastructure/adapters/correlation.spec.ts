import { CORRELATION_ID_HEADER, runWithRequestContext } from "@verixa/observability";
import { describe, expect, it } from "vitest";

import { HttpCaptchaVerifier } from "./http-captcha-verifier.js";
import { HttpGeoIpResolver } from "./http-geo-ip-resolver.js";

const CORRELATION_ID = "7fa98b5a-1b4d-44a3-83f1-4db52a829e1f";

describe("outbound correlation ID", () => {
  it("is sent by the CAPTCHA and GeoIP clients alongside their own headers", async () => {
    const sent: Headers[] = [];
    const fetchFn: typeof fetch = (_url, init) => {
      sent.push(new Headers(init?.headers));
      return Promise.resolve(Response.json({ success: true }));
    };

    await runWithRequestContext({ correlationId: CORRELATION_ID }, async () => {
      await new HttpCaptchaVerifier({ secretKey: "s", fetchFn }).verify("token");
      await new HttpGeoIpResolver({ apiKey: "k", fetchFn }).resolve("203.0.113.7");
    });

    expect(sent.map((headers) => headers.get(CORRELATION_ID_HEADER))).toEqual([
      CORRELATION_ID,
      CORRELATION_ID,
    ]);
    expect(sent[0]?.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(sent[1]?.get("authorization")).toBe("Bearer k");
  });
});
