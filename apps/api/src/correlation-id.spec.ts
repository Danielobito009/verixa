import { describe, expect, it } from "vitest";

import { buildApp, type BuildAppOptions } from "./app.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SUPPLIED = "7fa98b5a-1b4d-44a3-83f1-4db52a829e1f";

async function withApp<T>(
  options: BuildAppOptions,
  run: (app: ReturnType<typeof buildApp>) => Promise<T>,
): Promise<T> {
  const app = buildApp(options);
  try {
    return await run(app);
  } finally {
    await app.close();
  }
}

describe("X-Request-Id", () => {
  it("is generated when the caller sends none, and differs per request", async () => {
    await withApp({}, async (app) => {
      const first = await app.inject({ url: "/health" });
      const second = await app.inject({ url: "/health" });

      expect(first.headers["x-request-id"]).toMatch(UUID);
      expect(second.headers["x-request-id"]).toMatch(UUID);
      expect(second.headers["x-request-id"]).not.toBe(first.headers["x-request-id"]);
    });
  });

  it("reuses a UUID the caller supplies", async () => {
    await withApp({}, async (app) => {
      const response = await app.inject({
        url: "/health",
        headers: { "x-request-id": SUPPLIED },
      });

      expect(response.headers["x-request-id"]).toBe(SUPPLIED);
    });
  });

  it.each([
    ["free text", "custom-client-id"],
    ["a forged log field", `${SUPPLIED}","level":60`],
    ["an oversized value", "a".repeat(4096)],
    ["a repeated header", [SUPPLIED, "7fa98b5a-1b4d-44a3-83f1-4db52a829e20"]],
  ])("replaces %s instead of trusting it", async (_name, supplied) => {
    await withApp({}, async (app) => {
      const response = await app.inject({
        url: "/health",
        headers: { "x-request-id": supplied },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers["x-request-id"]).toMatch(UUID);
      expect(supplied).not.toContain(response.headers["x-request-id"]);
    });
  });

  it("is on responses no route produced", async () => {
    const cors = { allowedOrigins: ["https://app.example.com"], allowCredentials: false };

    await withApp({ cors }, async (app) => {
      const headers = { "x-request-id": SUPPLIED };
      const responses = {
        "unknown route": await app.inject({ url: "/nope", headers }),
        "undecodable URL": await app.inject({ url: "/%zz", headers }),
        "refused origin": await app.inject({
          url: "/health",
          headers: { ...headers, origin: "https://evil.example.com" },
        }),
        "CORS preflight": await app.inject({
          method: "OPTIONS",
          url: "/health",
          headers: {
            ...headers,
            origin: "https://app.example.com",
            "access-control-request-method": "GET",
          },
        }),
      };

      expect(
        Object.entries(responses).map(([name, response]) => [
          name,
          response.statusCode,
          response.headers["x-request-id"],
        ]),
      ).toEqual([
        ["unknown route", 404, SUPPLIED],
        ["undecodable URL", 400, SUPPLIED],
        ["refused origin", 403, SUPPLIED],
        ["CORS preflight", 204, SUPPLIED],
      ]);
    });
  });

  it("is on a rate-limited response", async () => {
    await withApp({ rateLimit: { defaultMax: 1 } }, async (app) => {
      const headers = { "x-request-id": SUPPLIED };
      await app.inject({ url: "/nope", headers });
      const limited = await app.inject({ url: "/nope", headers });

      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-request-id"]).toBe(SUPPLIED);
    });
  });
});
