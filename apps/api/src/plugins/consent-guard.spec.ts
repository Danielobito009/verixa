import {
  ConsentGuard,
  InMemoryConsentRecordRepository,
  RecordConsent,
  WithdrawConsent,
} from "@verixa/compliance";
import { InMemoryEventPublisher } from "@verixa/shared-kernel";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";

import { registerConsentGuard } from "./consent-guard.js";

describe("consent guard plugin", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  async function build() {
    const repository = new InMemoryConsentRecordRepository();
    const publisher = new InMemoryEventPublisher();
    app = Fastify();
    app.decorateRequest("principal", undefined);
    app.addHook("onRequest", (request, _reply, done) => {
      const user = request.headers["x-user"];
      if (typeof user === "string") request.principal = { userId: user };
      done();
    });
    registerConsentGuard(app, new ConsentGuard(repository));
    app.get("/gated", { preHandler: app.requireConsent("marketing_notifications") }, () => ({
      ok: true,
    }));
    app.get("/open", () => ({ ok: true }));
    await app.ready();
    return {
      record: new RecordConsent(repository, publisher),
      withdraw: new WithdrawConsent(repository, publisher),
    };
  }

  const get = (url: string, user?: string) =>
    app.inject({
      method: "GET",
      url,
      ...(user === undefined ? {} : { headers: { "x-user": user } }),
    });

  it("blocks a gated route until consent is granted, then allows it", async () => {
    const { record } = await build();

    const denied = await get("/gated", "u1");
    expect(denied.statusCode).toBe(403);
    expect(denied.json<{ error: unknown }>().error).toMatchObject({
      code: "CONSENT_REQUIRED",
      details: { purpose: "marketing_notifications" },
    });

    await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: "marketing_notifications",
    });
    expect((await get("/gated", "u1")).statusCode).toBe(200);
  });

  it("blocks the very next request after a withdrawal", async () => {
    const { record, withdraw } = await build();
    await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: "marketing_notifications",
    });
    expect((await get("/gated", "u1")).statusCode).toBe(200);

    await withdraw.execute({ subjectId: "u1", purpose: "marketing_notifications" });
    expect((await get("/gated", "u1")).statusCode).toBe(403);
  });

  it("does not affect ungated routes", async () => {
    await build();
    expect((await get("/open", "u1")).statusCode).toBe(200);
    expect((await get("/open")).statusCode).toBe(200);
  });

  it("requires an authenticated subject for a gated route", async () => {
    await build();
    expect((await get("/gated")).statusCode).toBe(401);
  });

  it("scopes consent to the subject", async () => {
    const { record } = await build();
    await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: "marketing_notifications",
    });
    expect((await get("/gated", "u2")).statusCode).toBe(403);
  });
});
