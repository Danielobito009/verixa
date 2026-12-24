/**
 * Every log call in shipped code uses field names from `packages/observability/domain/log-fields.ts`.
 * Reads the source, so a call on a path no test runs is still checked.
 */

import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CONTEXT_LOG_FIELDS,
  CONTEXT_LOG_FIELD_ALIASES,
  EVENT_LOG_FIELDS,
  isLogField,
} from "../../packages/observability/domain/log-fields.js";

import { REPO_ROOT } from "./helpers/ci-tooling.js";
import { findLogCallProblems } from "./helpers/log-call-fields.js";

const problemsIn = (source: string) =>
  findLogCallProblems(source, isLogField).map(({ problem }) => problem);

describe("log field taxonomy", () => {
  it.each([
    `logger.info("started");`,
    `app.log.error(error);`,
    `request.log.warn({ err: error, "event.name": "session.revoked" }, "revoked");`,
    `this.logger.info({ "actor.id": id, signal }, \`stopping \${name}\`);`,
    `console.log({ anything: true });`,
    `Math.log(value); audit.info({ userId });`,
  ])("accepts %s", (source) => {
    expect(problemsIn(source)).toEqual([]);
  });

  it.each([
    [`logger.info({ userId }, "registered");`, `"userId" is not in the log field taxonomy`],
    [`request.log.error({ "user_id": id });`, `"user_id" is not in the log field taxonomy`],
    [`this.deps.dbLogger.debug({ err, ms: 1 });`, `"ms" is not in the log field taxonomy`],
    [`log.info({ correlationId });`, `"correlationId" is not in the log field taxonomy`],
    [`logger.info({ ...event });`, "field name is hidden by a spread or computed key"],
    [`logger.info({ [key]: 1 });`, "field name is hidden by a spread or computed key"],
    [`logger.info(fields, "done");`, "fields are not written as an object literal"],
  ])("flags %s", (source, problem) => {
    expect(problemsIn(source)).toEqual([problem]);
  });

  it("is followed by every log call in shipped code", () => {
    const files = globSync("{apps,packages}/**/*.ts", {
      cwd: REPO_ROOT,
      exclude: (path) => /(?:^|\/)(?:node_modules|dist|coverage)$|\.(?:spec|d)\.ts$/.test(path),
    });
    const problems = files.flatMap((path) =>
      findLogCallProblems(readFileSync(join(REPO_ROOT, path), "utf8"), isLogField).map(
        ({ line, problem }) => `${path}:${line} ${problem}`,
      ),
    );

    expect(files).toContain("apps/api/src/shutdown.ts");
    expect(problems).toEqual([]);
  });

  it("is documented field by field in the observability guide", () => {
    const guide = readFileSync(join(REPO_ROOT, "docs/guides/observability.md"), "utf8");
    const names = [CONTEXT_LOG_FIELDS, CONTEXT_LOG_FIELD_ALIASES, EVENT_LOG_FIELDS].flatMap(
      (fields) => Object.keys(fields),
    );

    expect(names.filter((name) => !guide.includes(`\`${name}\``))).toEqual([]);
  });
});
