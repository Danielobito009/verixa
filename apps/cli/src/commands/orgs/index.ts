import { requireFlag, type Command } from "../../context.js";

const ORG_COLUMNS = ["id", "name", "createdAt"] as const;

export const orgsList: Command = {
  name: "orgs list",
  summary: "List organizations",
  usage: "verixa orgs list [--limit <n>]",
  async run(context) {
    const limit = typeof context.flags["limit"] === "string" ? Number(context.flags["limit"]) : 100;
    const rows = [];
    for await (const org of context.client.organizations.list({ limit: 50 })) {
      rows.push(org);
      if (rows.length >= limit) break;
    }
    return { rows, columns: ORG_COLUMNS };
  },
};

export const orgsCreate: Command = {
  name: "orgs create",
  summary: "Create an organization",
  usage: "verixa orgs create --name <name>",
  async run(context) {
    const org = await context.client.organizations.create({ name: requireFlag(context, "name") });
    return { rows: [org], columns: ORG_COLUMNS };
  },
};
