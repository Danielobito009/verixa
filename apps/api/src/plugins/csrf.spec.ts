import { CSRF_COOKIE_NAME, REFRESH_COOKIE_NAME } from "@verixa/sessions";
import Fastify from "fastify";
import supertest from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  CSRF_HEADER_NAME,
  generateCsrfToken,
  parseCookieHeader,
  registerCsrfProtection,
  type CsrfProtectionOptions,
} from "./csrf.js";

interface ErrorJson {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}

function buildTestApp(options?: CsrfProtectionOptions) {
  const handler = vi.fn(() => Promise.resolve({ ok: true }));
  const app = Fastify({ logger: false });
  registerCsrfProtection(app, options);
  app.get("/resource", handler);
  app.post("/resource", handler);
  app.put("/resource", handler);
  app.patch("/resource", handler);
  app.delete("/resource", handler);
  app.post("/webhooks/stripe", handler);
  return { app, handler };
}

describe("CSRF protection plugin", () => {
  const csrfToken = generateCsrfToken();
  const cookieWithBoth = `${REFRESH_COOKIE_NAME}=refresh-tok; ${CSRF_COOKIE_NAME}=${csrfToken}`;
  const cookieSessionOnly = `${REFRESH_COOKIE_NAME}=refresh-tok`;

  it("generates distinct base64url tokens suitable for cookie values", () => {
    const a = generateCsrfToken();
    const b = generateCsrfToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("parses Cookie headers safely including base64 padding", () => {
    expect(parseCookieHeader("a=1; b=abc==; malformed; c=hello=world")).toEqual({
      a: "1",
      b: "abc==",
      c: "hello=world",
    });
    expect(parseCookieHeader(undefined)).toEqual({});
  });

  it("keeps a cookie named __proto__ as plain data instead of changing the prototype", () => {
    const cookies = parseCookieHeader("__proto__=polluted; a=1");

    expect(Object.getPrototypeOf(cookies)).toBe(Object.prototype);
    expect(Object.hasOwn(cookies, "__proto__")).toBe(true);
    expect(cookies).toMatchObject({ a: "1" });
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it.each(["post", "put", "patch", "delete"] as const)(
    "rejects %s from a cookie-authenticated session when CSRF header is missing",
    async (method) => {
      const { app, handler } = buildTestApp();
      await app.ready();

      const res = await supertest(app.server)[method]("/resource").set("Cookie", cookieWithBoth);

      expect(res.status).toBe(403);
      const body = res.body as ErrorJson;
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.requestId).toBeDefined();
      expect(handler).not.toHaveBeenCalled();
      await app.close();
    },
  );

  it("rejects a cookie-authenticated POST when the CSRF cookie is missing", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const res = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieSessionOnly)
      .set(CSRF_HEADER_NAME, csrfToken);

    expect(res.status).toBe(403);
    expect((res.body as ErrorJson).error.code).toBe("FORBIDDEN");
    expect(handler).not.toHaveBeenCalled();
    await app.close();
  });

  it("rejects a cookie-authenticated POST when the CSRF header does not match", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const res = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieWithBoth)
      .set(CSRF_HEADER_NAME, "wrong-token");

    expect(res.status).toBe(403);
    expect((res.body as ErrorJson).error.code).toBe("FORBIDDEN");
    expect(res.text).not.toContain(csrfToken);
    expect(handler).not.toHaveBeenCalled();
    await app.close();
  });

  it("rejects a cookie-authenticated POST when the CSRF header has the same length but differs", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const tampered = csrfToken[0] === "A" ? `B${csrfToken.slice(1)}` : `A${csrfToken.slice(1)}`;
    const res = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieWithBoth)
      .set(CSRF_HEADER_NAME, tampered);

    expect(res.status).toBe(403);
    expect((res.body as ErrorJson).error.code).toBe("FORBIDDEN");
    expect(handler).not.toHaveBeenCalled();
    await app.close();
  });

  it("allows a cookie-authenticated POST when the CSRF header matches the cookie", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const res = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieWithBoth)
      .set(CSRF_HEADER_NAME, csrfToken);

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("allows safe GET requests on cookie-authenticated sessions without a CSRF token", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const res = await supertest(app.server).get("/resource").set("Cookie", cookieWithBoth);

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("exempts Bearer-authenticated requests even if a session cookie is present", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const res = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieWithBoth)
      .set("Authorization", "Bearer eyJhbGciOiJFZERTQSJ9.payload.sig");

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("exempts ApiKey and X-API-Key requests", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const viaAuth = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieWithBoth)
      .set("Authorization", "ApiKey vrx_test_key");
    const viaHeader = await supertest(app.server)
      .post("/resource")
      .set("Cookie", cookieWithBoth)
      .set("X-API-Key", "vrx_test_key");

    expect(viaAuth.status).toBe(200);
    expect(viaHeader.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(2);
    await app.close();
  });

  it("allows state-changing requests with no session cookie", async () => {
    const { app, handler } = buildTestApp();
    await app.ready();

    const res = await supertest(app.server).post("/resource");

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("honors explicitly configured exempt paths", async () => {
    const { app, handler } = buildTestApp({ exemptPaths: ["/webhooks/stripe"] });
    await app.ready();

    const res = await supertest(app.server).post("/webhooks/stripe").set("Cookie", cookieWithBoth);

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
