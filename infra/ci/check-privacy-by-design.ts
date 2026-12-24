#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * Privacy-by-design pull request gate.
 *
 * Fails when a change adds a Prisma field, or a whole model, that has no entry in the field
 * classification registry. A new column is the moment personal data enters the system, so this is
 * where classification, retention and consent get decided: the checklist in
 * `docs/privacy/privacy-by-design-checklist.md` explains the questions, and this check makes the
 * first one impossible to skip.
 *
 * Only fields the change *adds* are flagged. The runtime registry assertion already fails when any
 * field is unclassified, but only once the application starts and with no indication of which pull
 * request introduced the gap. Comparing against the base branch puts the finding on the PR that
 * caused it, and keeps a pre-existing gap from blaming an unrelated change.
 */

export const SCHEMA_PATH = "packages/database/prisma/schema.prisma";
export const REGISTRY_PATH = "packages/compliance/infrastructure/classification-registry.ts";

/** Model name to its scalar (non-relation) field names. */
export type PrismaFieldMap = ReadonlyMap<string, ReadonlySet<string>>;

export interface UnclassifiedField {
  readonly model: string;
  readonly field: string;
  /** True when the whole model is new, so the registry needs a model entry rather than a field. */
  readonly newModel: boolean;
}

const MODEL_START = /^model\s+(\w+)\s*\{/;
const FIELD_LINE = /^\s*([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(\[\])?(\?)?(?:\s|$)/;

/**
 * Extracts scalar fields per model from Prisma schema text. Relation fields are skipped because
 * they are not columns and the registry (built from Prisma's scalar field enums) never lists them.
 * Enum-typed fields are columns, so they are kept.
 */
export function parsePrismaScalarFields(schema: string): PrismaFieldMap {
  const lines = schema.split(/\r?\n/);
  const modelNames = new Set<string>();
  for (const line of lines) {
    const match = MODEL_START.exec(line);
    if (match) modelNames.add(match[1]!);
  }

  const models = new Map<string, Set<string>>();
  let current: Set<string> | undefined;
  for (const line of lines) {
    const start = MODEL_START.exec(line);
    if (start) {
      current = new Set();
      models.set(start[1]!, current);
      continue;
    }
    if (current === undefined) continue;
    const trimmed = line.trim();
    if (trimmed.startsWith("}")) {
      current = undefined;
      continue;
    }
    if (trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("@@")) continue;

    const field = FIELD_LINE.exec(line);
    if (field && !modelNames.has(field[2]!)) {
      current.add(field[1]!);
    }
  }
  return models;
}

/** Reads the model and field names declared with `defineModel(...)` in the registry source. */
export function parseRegistryFields(registrySource: string): PrismaFieldMap {
  const models = new Map<string, Set<string>>();
  let current: Set<string> | undefined;
  for (const line of registrySource.split(/\r?\n/)) {
    const start = /^\s*defineModel\(\s*"(\w+)"/.exec(line);
    if (start) {
      current = new Set();
      models.set(start[1]!, current);
      continue;
    }
    if (current === undefined) continue;
    if (/^\s*\}\)/.test(line)) {
      current = undefined;
      continue;
    }
    const field = /^\s{4}(\w+):/.exec(line);
    if (field) current.add(field[1]!);
  }
  return models;
}

/**
 * Fields present in `head` but not in `base` that the registry does not classify. Removing or
 * leaving a field alone is never flagged.
 */
export function findUnclassifiedAdditions(input: {
  readonly baseSchema: string;
  readonly headSchema: string;
  readonly registrySource: string;
}): readonly UnclassifiedField[] {
  const base = parsePrismaScalarFields(input.baseSchema);
  const head = parsePrismaScalarFields(input.headSchema);
  const registry = parseRegistryFields(input.registrySource);

  const findings: UnclassifiedField[] = [];
  for (const [model, fields] of head) {
    const baseFields = base.get(model);
    const registered = registry.get(model);
    for (const field of [...fields].sort()) {
      if (baseFields?.has(field) === true) continue;
      if (registered?.has(field) === true) continue;
      findings.push({ model, field, newModel: baseFields === undefined });
    }
  }
  return findings;
}

export function formatFindings(findings: readonly UnclassifiedField[]): string {
  if (findings.length === 0) {
    return "Privacy-by-design check passed: every added Prisma field is classified.";
  }
  const lines = findings.map((finding) =>
    finding.newModel
      ? `  - ${finding.model}.${finding.field} (new model ${finding.model} has no classification entries)`
      : `  - ${finding.model}.${finding.field}`,
  );
  return [
    `Privacy-by-design check failed: ${String(findings.length)} added Prisma field(s) have no classification-registry entry.`,
    ...lines,
    "",
    `Add each field to ${REGISTRY_PATH} (classification, whether it is personal data, and its subject scope),`,
    "then work through docs/privacy/privacy-by-design-checklist.md for retention and consent.",
  ].join("\n");
}

function readAtRef(ref: string, path: string): string {
  try {
    // execFileSync with an argument array: the ref comes from CI and must never reach a shell.
    return execFileSync("git", ["show", `${ref}:${path}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    // The file did not exist at the base, so every field in it is an addition.
    return "";
  }
}

function main(): void {
  const args = process.argv.slice(2);
  let baseRef = "origin/main";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--base-ref" && args[i + 1] !== undefined) {
      baseRef = args[++i]!;
    }
  }

  const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const headSchemaPath = resolve(root, SCHEMA_PATH);
  const registryPath = resolve(root, REGISTRY_PATH);
  if (!existsSync(headSchemaPath) || !existsSync(registryPath)) {
    console.error("Privacy-by-design check could not find the Prisma schema or the registry.");
    process.exit(2);
  }

  const findings = findUnclassifiedAdditions({
    baseSchema: readAtRef(baseRef, SCHEMA_PATH),
    headSchema: readFileSync(headSchemaPath, "utf8"),
    registrySource: readFileSync(registryPath, "utf8"),
  });

  console.log(formatFindings(findings));
  for (const finding of findings) {
    // GitHub Actions workflow command: surfaces as an annotation on the pull request.
    console.log(
      `::error file=${SCHEMA_PATH}::${finding.model}.${finding.field} has no classification-registry entry`,
    );
  }
  process.exit(findings.length === 0 ? 0 : 1);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
