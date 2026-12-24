import { requireConfirmation } from "../../confirm.js";
import { requireArg, requireFlag, type Command } from "../../context.js";

export const rolesList: Command = {
  name: "roles list",
  summary: "List roles, or a user's role assignments with --user",
  usage: "verixa roles list [--user <user-id>]",
  async run(context) {
    const user = context.flags["user"];
    if (typeof user === "string" && user !== "") {
      return {
        rows: await context.client.roles.listAssignments(user),
        columns: ["id", "userId", "roleId", "organizationId"],
      };
    }
    return {
      rows: await context.client.roles.list(),
      columns: ["id", "name", "description", "isSystemRole"],
    };
  },
};

export const rolesAssign: Command = {
  name: "roles assign",
  summary: "Assign a role to a user",
  usage: "verixa roles assign <user-id> --role <role-id> [--organization <org-id>]",
  async run(context) {
    const organization = context.flags["organization"];
    const assignment = await context.client.roles.assign(requireArg(context, 0, "user-id"), {
      roleId: requireFlag(context, "role"),
      ...(typeof organization === "string" ? { organizationId: organization } : {}),
    });
    return { rows: [assignment], columns: ["id", "userId", "roleId", "organizationId"] };
  },
};

export const rolesRevoke: Command = {
  name: "roles revoke",
  summary: "Revoke a role assignment (destructive; needs --confirm)",
  usage: "verixa roles revoke <assignment-id> --confirm",
  async run(context) {
    const assignmentId = requireArg(context, 0, "assignment-id");
    await requireConfirmation({
      confirmFlag: context.flags["confirm"] === true,
      description: `revoke role assignment ${assignmentId}`,
      interactive: context.interactive,
      prompt: context.prompt,
    });
    await context.client.roles.revoke(assignmentId);
    return { rows: [{ revoked: assignmentId }], columns: ["revoked"] };
  },
};
