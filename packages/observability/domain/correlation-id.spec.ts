import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { isValidCorrelationId } from "./correlation-id.js";

describe("isValidCorrelationId", () => {
  it.each([
    ["v4", randomUUID()],
    ["v7", "01890a5d-ac96-774b-bcce-b302099a8057"],
    ["upper case", "7FA98B5A-1B4D-44A3-83F1-4DB52A829E1F"],
  ])("accepts a %s UUID", (_name, value) => {
    expect(isValidCorrelationId(value)).toBe(true);
  });

  it.each([
    ["nothing", undefined],
    ["an empty string", ""],
    ["free text", "custom-client-id"],
    ["a trailing newline", `${randomUUID()}\n`],
    ["a UUID followed by a forged field", `${randomUUID()}","level":60`],
    ["two IDs joined from repeated headers", `${randomUUID()}, ${randomUUID()}`],
    ["the wrong length", "7fa98b5a-1b4d-44a3-83f1-4db52a829e1"],
    ["a list", [randomUUID()]],
  ])("refuses %s", (_name, value) => {
    expect(isValidCorrelationId(value)).toBe(false);
  });
});
