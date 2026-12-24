import { bindRequestContext, createContextualLogger } from "@verixa/observability";
import { describe, expect, it } from "vitest";

import { buildApp } from "./app.js";

const CORRELATION_ID = "7fa98b5a-1b4d-44a3-83f1-4db52a829e1f";

type LogRecord = Record<string, unknown>;

function capturingApp() {
  const records: LogRecord[] = [];
  const logger = createContextualLogger(
    {},
    { write: (line: string) => void records.push(JSON.parse(line) as LogRecord) },
  );
  return { app: buildApp({ logger }), logger, records };
}

describe("request logging", () => {
  it("puts the correlation ID and route on every record without the caller passing them", async () => {
    const { app, logger, records } = capturingApp();
    app.get<{ Params: { id: string } }>(
      "/widgets/:id",
      {
        schema: {
          params: { type: "object", properties: { id: { type: "string" } } },
          querystring: { type: "object", additionalProperties: true },
          response: { 200: { type: "object", properties: {} } },
        },
      },
      async (request) => {
        request.log.info("through the request");
        await Promise.resolve();
        // A use case or repository only has the application logger.
        logger.info("through the application logger");
        bindRequestContext({ actorId: "user-1" });
        return {};
      },
    );

    const response = await app.inject({
      url: "/widgets/42?token=abc",
      headers: { "x-request-id": CORRELATION_ID },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(records.map((record) => [record["msg"], record["req.id"], record["route"]])).toEqual([
      ["incoming request", CORRELATION_ID, "/widgets/:id"],
      ["through the request", CORRELATION_ID, "/widgets/:id"],
      ["through the application logger", CORRELATION_ID, "/widgets/:id"],
      ["request completed", CORRELATION_ID, "/widgets/:id"],
    ]);
    expect(records.map((record) => record["actor.id"])).toEqual([
      undefined,
      undefined,
      undefined,
      "user-1",
    ]);
  });

  it("logs an unmatched request under one route name", async () => {
    const { app, records } = capturingApp();
    await app.inject({ url: "/nope/1" });
    await app.close();

    expect(records.length).toBeGreaterThan(1);
    expect(new Set(records.map((record) => record["route"]))).toEqual(new Set([":unmatched"]));
  });
});
