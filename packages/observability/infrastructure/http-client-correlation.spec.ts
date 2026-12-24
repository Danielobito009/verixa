import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isValidCorrelationId } from "../domain/correlation-id.js";

import { CORRELATION_ID_HEADER, createCorrelatedFetch } from "./http-client-correlation.js";
import { runWithRequestContext } from "./request-context.js";

const FIRST = "7fa98b5a-1b4d-44a3-83f1-4db52a829e1f";
const SECOND = "7fa98b5a-1b4d-44a3-83f1-4db52a829e20";

describe("createCorrelatedFetch", () => {
  let server: Server;
  let url: string;

  // Echoes the headers it received, so the assertions are about what crossed the wire.
  beforeAll(async () => {
    server = createServer((request, response) => {
      response.end(JSON.stringify(request.headers));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function received(response: Promise<Response>): Promise<Record<string, string>> {
    return (await (await response).json()) as Record<string, string>;
  }

  it("sends each request's own correlation ID from one shared client", async () => {
    const client = createCorrelatedFetch();
    const send = (correlationId: string) =>
      runWithRequestContext({ correlationId }, async () => {
        await Promise.resolve();
        return received(client(url, { headers: { Accept: "application/json" } }));
      });

    const [first, second] = await Promise.all([send(FIRST), send(SECOND)]);

    expect(first).toMatchObject({ [CORRELATION_ID_HEADER]: FIRST, accept: "application/json" });
    expect(second[CORRELATION_ID_HEADER]).toBe(SECOND);
  });

  it("sends a new ID per call when there is no request", async () => {
    const client = createCorrelatedFetch();
    const first = await received(client(url));
    const second = await received(client(url));

    expect(isValidCorrelationId(first[CORRELATION_ID_HEADER])).toBe(true);
    expect(isValidCorrelationId(second[CORRELATION_ID_HEADER])).toBe(true);
    expect(second[CORRELATION_ID_HEADER]).not.toBe(first[CORRELATION_ID_HEADER]);
  });

  it("keeps a header the caller set, and the headers of a Request", async () => {
    const client = createCorrelatedFetch();
    const headers = await runWithRequestContext({ correlationId: FIRST }, () =>
      received(
        client(new Request(url, { headers: { "X-Request-Id": SECOND, "X-Other": "kept" } })),
      ),
    );

    expect(headers).toMatchObject({ [CORRELATION_ID_HEADER]: SECOND, "x-other": "kept" });
  });
});
