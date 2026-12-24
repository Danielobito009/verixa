import { Writable } from "node:stream";

import { describe, expect, it } from "vitest";

import { createContextualLogger } from "./logger.js";
import { REDACTION_PATHS } from "./redaction-paths.js";
import { runWithRequestContext } from "./request-context.js";

type Json = Record<string, unknown>;

/** Logs through a real contextual logger and returns the raw serialized line. */
function logLine(
  write: (logger: ReturnType<typeof createContextualLogger>) => void,
  options: Parameters<typeof createContextualLogger>[0] = {},
): string {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  write(createContextualLogger(options, stream));
  return chunks.join("");
}

const SECRET = "s3cr3t-value-that-must-not-appear";

describe("log redaction for request-context fields", () => {
  it("redacts an authorization header carried in the request context, in the serialized output", () => {
    const line = logLine((logger) => {
      runWithRequestContext(
        {
          correlationId: "corr-1",
          traceId: "trace-1",
          headers: { authorization: `Bearer ${SECRET}` },
        },
        () => logger.info({ context: { headers: { authorization: `Bearer ${SECRET}` } } }, "hit"),
      );
    });

    expect(line).not.toContain(SECRET);
    expect(line).toContain("[REDACTED]");
  });

  it("keeps trace, span-adjacent and correlation identifiers readable", () => {
    const line = logLine((logger) => {
      runWithRequestContext(
        { correlationId: "corr-visible", traceId: "trace-visible", actorId: "actor-visible" },
        () => logger.info({ token: SECRET }, "hit"),
      );
    });
    const entry = JSON.parse(line) as Json;

    expect(entry["correlationId"]).toBe("corr-visible");
    expect(entry["traceId"]).toBe("trace-visible");
    expect(entry["actorId"]).toBe("actor-visible");
    expect(entry["token"]).toBe("[REDACTED]");
  });

  it.each([
    ["req.headers.x-api-key", { req: { headers: { "x-api-key": SECRET } } }],
    ["req.headers.proxy-authorization", { req: { headers: { "proxy-authorization": SECRET } } }],
    ["req.headers.x-csrf-token", { req: { headers: { "x-csrf-token": SECRET } } }],
    ["res.headers.set-cookie", { res: { headers: { "set-cookie": SECRET } } }],
    ["bare headers.authorization", { headers: { authorization: SECRET } }],
    ["bare headers.cookie", { headers: { cookie: SECRET } }],
    ["context.headers.authorization", { context: { headers: { authorization: SECRET } } }],
    ["context.token", { context: { token: SECRET } }],
    ["req.body.password", { req: { body: { password: SECRET } } }],
    ["req.body.newPassword", { req: { body: { newPassword: SECRET } } }],
    ["clientSecret", { clientSecret: SECRET }],
    ["nested idToken", { auth: { idToken: SECRET } }],
    ["privateKey", { keys: { privateKey: SECRET } }],
    ["csrfToken", { csrfToken: SECRET }],
  ])("never emits %s", (_name, payload) => {
    const line = logLine((logger) => logger.info(payload, "hit"));

    expect(line).not.toContain(SECRET);
  });

  it("redacts a sensitive field added by a custom mixin", () => {
    const line = logLine((logger) => logger.info("hit"), {
      mixin: () => ({ authorization: `Bearer ${SECRET}` }),
    });

    expect(line).not.toContain(SECRET);
  });

  it("still honours call-site redact paths alongside the defaults", () => {
    const line = logLine((logger) => logger.info({ ssn: SECRET, token: SECRET }, "hit"), {
      redact: ["ssn"],
    });

    expect(line).not.toContain(SECRET);
  });

  it("does not redact the identifiers it is meant to leave searchable", () => {
    const joined = REDACTION_PATHS.join("\n");

    expect(joined).not.toMatch(/correlationId|traceId|spanId|actorId/);
  });
});
