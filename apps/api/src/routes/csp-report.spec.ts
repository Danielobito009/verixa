import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import { registerCspReportRoute } from "./csp-report.js";

/** Builds the route on an app whose JSON log lines are collected for inspection. */
function setup() {
  const lines: { msg?: string; cspReport?: Record<string, unknown> }[] = [];
  const app = Fastify({
    logger: {
      level: "info",
      stream: {
        write(chunk: string) {
          lines.push(JSON.parse(chunk) as (typeof lines)[number]);
        },
      },
    },
  });
  registerCspReportRoute(app);
  const reports = () =>
    lines.filter((line) => line.msg === "content security policy violation reported");
  return { app, reports };
}

function post(app: ReturnType<typeof setup>["app"], payload: string) {
  return app.inject({
    method: "POST",
    url: "/csp-report",
    headers: { "content-type": "application/csp-report" },
    payload,
  });
}

describe("POST /csp-report", () => {
  it("logs only the named fields, preferring the modern effective-directive", async () => {
    const { app, reports } = setup();

    const response = await post(
      app,
      JSON.stringify({
        "csp-report": {
          "document-uri": "https://verixa.example/docs",
          "effective-directive": "script-src-elem",
          "violated-directive": "script-src",
          "blocked-uri": "https://cdn.example/x.js",
          disposition: "enforce",
          "source-file": "https://verixa.example/app.js",
          "status-code": 200,
          "original-policy": "default-src 'self'",
        },
      }),
    );

    expect(response.statusCode).toBe(204);
    expect(reports()[0]?.cspReport).toEqual({
      documentUri: "https://verixa.example/docs",
      directive: "script-src-elem",
      blockedUri: "https://cdn.example/x.js",
      disposition: "enforce",
      sourceFile: "https://verixa.example/app.js",
      statusCode: 200,
    });
    await app.close();
  });

  it("falls back to the legacy violated-directive and omits fields that were not sent", async () => {
    const { app, reports } = setup();

    await post(
      app,
      JSON.stringify({
        "csp-report": { "document-uri": "about:blank", "violated-directive": "img-src" },
      }),
    );

    expect(reports()[0]?.cspReport).toEqual({ documentUri: "about:blank", directive: "img-src" });
    await app.close();
  });

  it("rejects a body that is not well-formed JSON with a fixed message", async () => {
    const { app, reports } = setup();

    const response = await post(app, "{not json");

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("CSP report body is not well-formed JSON.");
    expect(reports()).toHaveLength(0);
    await app.close();
  });
});
