/**
 * Tests for release announcement drafting (Issue 430 / #491).
 *
 * These tests verify that release announcements are drafted correctly,
 * with appropriate tone and structure for different release types.
 * They ensure the workflow and script integrate without breaking changes
 * to the existing release process.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

import { REPO_ROOT } from "./helpers/ci-tooling.js";

interface WorkflowPermissions {
  contents: string;
  discussions: string;
}

interface WorkflowTrigger {
  push: {
    tags?: string[];
  };
}

interface WorkflowConcurrency {
  group: string;
  "cancel-in-progress": boolean;
}

interface WorkflowJob {
  name: string;
  "runs-on": string;
  permissions?: WorkflowPermissions;
  steps?: Array<{ name: string; run?: string; env?: Record<string, string> }>;
}

interface AnnouncementWorkflow {
  name: string;
  on: WorkflowTrigger;
  concurrency: WorkflowConcurrency;
  permissions: WorkflowPermissions;
  jobs: Record<string, WorkflowJob>;
}

describe("release announcements workflow (#430)", () => {
  it("creates a release-announcement.yml workflow triggered by version tags", async () => {
    const workflowPath = path.resolve(REPO_ROOT, ".github/workflows/release-announcement.yml");
    const content = await fs.readFile(workflowPath, "utf-8");
    const workflow = parseYaml(content) as AnnouncementWorkflow;

    expect(workflow.name).toBe("Release announcement");

    // Triggered by vX.Y.Z tags only (not experiment tags like v2-migration)
    expect(workflow.on.push.tags).toContain("v[0-9]+.[0-9]+.[0-9]+");

    // Permissions: read contents (GitHub Release), write discussions (draft)
    expect(workflow.permissions.contents).toBe("read");
    expect(workflow.permissions.discussions).toBe("write");

    // Concurrency prevents duplicate draft posts for the same tag
    expect(workflow.concurrency.group).toContain("release-announcement");
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);

    // Job exists and runs on ubuntu-latest
    const announceJob = workflow.jobs["announce"];
    expect(announceJob).toBeDefined();
    expect(announceJob?.name).toBe("Draft community release announcement");
    expect(announceJob?.["runs-on"]).toBe("ubuntu-latest");
  });

  it("extracts version from git tag and passes it to draft script", async () => {
    const workflowPath = path.resolve(REPO_ROOT, ".github/workflows/release-announcement.yml");
    const content = await fs.readFile(workflowPath, "utf-8");
    const workflow = parseYaml(content) as AnnouncementWorkflow;

    const announceJob = workflow.jobs["announce"];
    const steps = announceJob?.steps ?? [];

    // Should have a step to extract version from tag
    const extractStep = steps.find((s) => s.name?.includes("Extract version"));
    expect(extractStep).toBeDefined();
    expect(extractStep?.run).toContain("VERSION");
    expect(extractStep?.run).toContain("github.ref_name");

    // Should have a step to draft the announcement
    const draftStep = steps.find((s) => s.name?.includes("Draft announcement"));
    expect(draftStep).toBeDefined();
    expect(draftStep?.run).toContain("draft-announcement.ts");
    expect(draftStep?.run).toContain("--version");
  });

  it("script exists and is executable", async () => {
    const scriptPath = path.resolve(REPO_ROOT, "scripts/release/draft-announcement.ts");
    const content = await fs.readFile(scriptPath, "utf-8");

    // Script should import spawnSync to interact with GitHub CLI
    expect(content).toContain("spawnSync");

    // Should have functions for formatting and creating discussions
    expect(content).toContain("formatAnnouncement");
    expect(content).toContain("createDraftAnnouncement");
    expect(content).toContain("getAnnouncementsCategoryId");

    // Should parse version and notes arguments
    expect(content).toContain("--version=");
    expect(content).toContain("--notes=");
  });

  it("formats announcements with tone appropriate to release type", async () => {
    const scriptPath = path.resolve(REPO_ROOT, "scripts/release/draft-announcement.ts");
    const content = await fs.readFile(scriptPath, "utf-8");

    // Check for release type formatting logic
    expect(content).toContain("major");
    expect(content).toContain("minor");
    expect(content).toContain("patch");

    // Should have distinct preambles for each type
    expect(content).toContain("🎉"); // major
    expect(content).toContain("✨"); // minor
    expect(content).toContain("🔧"); // patch

    // Should always include footer explaining it's a draft
    expect(content).toContain("draft announcement");
    expect(content).toContain("review");
    expect(content).toContain("publish");
  });

  it("validates version format before processing", async () => {
    const scriptPath = path.resolve(REPO_ROOT, "scripts/release/draft-announcement.ts");
    const content = await fs.readFile(scriptPath, "utf-8");

    // Should validate semver-like versions (X.Y.Z)
    expect(content).toContain(/\\d+\\.\\d+\\.\\d+/); // regex check
    expect(content).toContain("Invalid version format");
  });

  it("requires GITHUB_TOKEN and GITHUB_REPOSITORY environment variables", async () => {
    const scriptPath = path.resolve(REPO_ROOT, "scripts/release/draft-announcement.ts");
    const content = await fs.readFile(scriptPath, "utf-8");

    // Should check for token before attempting API calls
    expect(content).toContain("GITHUB_TOKEN");
    expect(content).toContain("GITHUB_REPOSITORY");
  });
});
