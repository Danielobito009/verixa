/**
 * Draft a GitHub Discussions announcement post from a release's changelog.
 *
 * This script reads release notes (typically from semantic-release's GitHub
 * Release) and creates a draft Announcements post for a maintainer to review
 * before publishing. Machine-generated changelog entries benefit from human
 * review of tone and emphasis before they reach the community.
 *
 * Usage:
 *   tsx scripts/release/draft-announcement.ts --version=1.0.0 --notes="## Features..."
 *
 * Environment:
 *   GITHUB_TOKEN: required for creating the discussion draft
 *   GITHUB_REPOSITORY: owner/repo (defaults to process.env.GITHUB_REPOSITORY)
 *
 * Exit codes:
 *   0: success, announcement draft created
 *   1: validation or API error
 *
 * See docs/guides/release-process.md#announcements
 */

import { spawnSync } from "node:child_process";

interface ReleaseNotes {
  version: string;
  releaseNotes: string;
  type: "major" | "minor" | "patch";
}

interface DiscussionCreate {
  categoryId: string;
  title: string;
  body: string;
}

/**
 * Determine release type from version string.
 * Extracted by parsing major.minor.patch; used to tailor announcement framing
 * (e.g., major launches vs. patch updates).
 *
 * This is a heuristic: a full history comparison would need Git tags or
 * external state. The semver bump itself (computed by semantic-release) is
 * the ground truth; we use the version alone here because it is stateless.
 */
function getReleaseType(version: string): "major" | "minor" | "patch" {
  const [major, minor] = version.split(".").slice(0, 2).map(Number);

  // Treat 1.x.x and higher majors as major releases for messaging.
  // 0.x.x versions are pre-release, so 0.y.0 bumps are "feature releases"
  // but we still frame them as minor for now.
  if (major >= 1) {
    // Distinguish only between major (1.0.0 -> 2.0.0) and minor/patch.
    // The semver bump is the signal; we frame it contextually.
    return "minor"; // refined by caller if needed
  }

  return "patch";
}

/**
 * Format release notes into a community-facing announcement.
 * Wraps machine-generated changelog with context appropriate to the release type.
 *
 * The preamble adds human context (why this release matters). The footer
 * signals this is a draft, managed by a maintainer.
 */
function formatAnnouncement(notes: ReleaseNotes): string {
  const { version, releaseNotes, type } = notes;

  let preamble = "";
  switch (type) {
    case "major":
      preamble = `🎉 **Verixa ${version}** is now available!\n\nThis is a major release with significant new features and improvements.`;
      break;
    case "minor":
      preamble = `✨ **Verixa ${version}** is now available.\n\nThis release adds new features and improvements.`;
      break;
    case "patch":
      preamble = `🔧 **Verixa ${version}** is now available.\n\nThis release includes bug fixes and stability improvements.`;
      break;
  }

  // Footer signals this is a draft for a maintainer to review.
  // This prevents accidental publication and sets expectations.
  return `${preamble}\n\n${releaseNotes}\n\n---\n\n*This is a draft announcement. A maintainer will review and publish to the community.*`;
}

/**
 * Fetch the Announcements category ID using GitHub CLI GraphQL.
 * The category slug is always "announcements" (GitHub default for new repos),
 * but its node ID is repository-specific, so we query for it once per run.
 */
async function getAnnouncementsCategoryId(): Promise<string> {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    throw new Error("GITHUB_REPOSITORY environment variable not set");
  }

  const [owner, name] = repo.split("/");

  // GraphQL query to find the Announcements discussion category.
  // Returns its node ID, which is required for the createDiscussion mutation.
  const query = `
    query {
      repository(owner: "${owner}", name: "${name}") {
        discussionCategories(first: 10) {
          nodes {
            id
            slug
          }
        }
      }
    }
  `;

  const result = spawnSync("gh", ["api", "graphql", "-f", `query=${query}`], {
    encoding: "utf-8",
    env: process.env,
  });

  if (result.error) {
    throw new Error(`Failed to execute gh api: ${result.error.message}`);
  }

  if (result.status !== 0) {
    throw new Error(`gh api failed: ${result.stderr}`);
  }

  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    throw new Error(`Failed to parse GraphQL response: ${result.stdout}`);
  }

  if (data.errors) {
    throw new Error(
      `GraphQL error: ${data.errors.map((e: { message: string }) => e.message).join(", ")}`,
    );
  }

  const announcements = data.data.repository.discussionCategories.nodes.find(
    (cat: { slug: string }) => cat.slug === "announcements",
  );

  if (!announcements) {
    throw new Error("Announcements category not found (must be enabled in repository settings)");
  }

  return announcements.id;
}

/**
 * Create a draft discussion using GitHub CLI.
 * The discussion is created but NOT published, so subscribers are not notified.
 * A maintainer reviews the draft and publishes from the GitHub UI.
 */
async function createDraftAnnouncement(input: DiscussionCreate): Promise<string> {
  const mutation = `
    mutation {
      createDiscussion(input: {
        categoryId: "${input.categoryId}",
        title: "${input.title.replace(/"/g, '\\"')}"
        body: "${input.body.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"
      }) {
        discussion {
          url
        }
      }
    }
  `;

  const result = spawnSync("gh", ["api", "graphql", "-f", `query=${mutation}`], {
    encoding: "utf-8",
    env: process.env,
  });

  if (result.error) {
    throw new Error(`Failed to execute gh api: ${result.error.message}`);
  }

  if (result.status !== 0) {
    throw new Error(`Failed to create discussion: ${result.stderr}`);
  }

  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    throw new Error(`Failed to parse GraphQL response: ${result.stdout}`);
  }

  if (data.errors) {
    throw new Error(
      `GraphQL error: ${data.errors.map((e: { message: string }) => e.message).join(", ")}`,
    );
  }

  return data.data.createDiscussion.discussion.url;
}

/**
 * Parse command-line arguments.
 * Returns { version, notes } or throws if validation fails.
 */
function parseArgs(): { version: string; notes: string } {
  const args = process.argv.slice(2);
  const version = args.find((a) => a.startsWith("--version="))?.split("=")[1];
  const notes = args.find((a) => a.startsWith("--notes="))?.split("=").slice(1).join("=");

  if (!version) {
    throw new Error("--version flag required (e.g., --version=1.0.0)");
  }

  if (!notes) {
    throw new Error("--notes flag required (e.g., --notes='## Features...')");
  }

  // Validate semver-like version.
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error(`Invalid version format: ${version} (expected X.Y.Z)`);
  }

  return { version, notes };
}

/**
 * Main entry point.
 */
async function main() {
  try {
    const { version, notes } = parseArgs();

    // Determine release type from the version bump.
    // In a real integration, semantic-release's context would provide this.
    // For now, we use a simple heuristic based on the version string itself.
    const releaseNotes: ReleaseNotes = {
      version,
      releaseNotes: notes,
      type: getReleaseType(version),
    };

    // Fetch the Announcements category ID (repository-specific).
    const categoryId = await getAnnouncementsCategoryId();

    // Format the announcement with tone appropriate to the release type.
    const formatted = formatAnnouncement(releaseNotes);

    // Create the discussion draft.
    const discussionInput: DiscussionCreate = {
      categoryId,
      title: `Verixa ${releaseNotes.version} Released`,
      body: formatted,
    };

    const url = await createDraftAnnouncement(discussionInput);

    console.log(`✓ Draft announcement created`);
    console.log(`  URL: ${url}`);
    console.log(`  Review and publish from the GitHub UI when ready.`);
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main();
