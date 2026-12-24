import { requireConfirmation } from "../../confirm.js";
import { requireArg, requireFlag, type Command } from "../../context.js";

const USER_COLUMNS = ["id", "email", "createdAt"] as const;

export const usersList: Command = {
  name: "users list",
  summary: "List users",
  usage: "verixa users list [--limit <n>]",
  async run(context) {
    const limit = typeof context.flags["limit"] === "string" ? Number(context.flags["limit"]) : 100;
    const rows = [];
    for await (const user of context.client.users.list({ limit: 50 })) {
      rows.push(user);
      if (rows.length >= limit) break;
    }
    return { rows, columns: USER_COLUMNS };
  },
};

export const usersCreate: Command = {
  name: "users create",
  summary: "Create a user",
  usage: "verixa users create --email <email>",
  async run(context) {
    const user = await context.client.users.create({ email: requireFlag(context, "email") });
    return { rows: [user], columns: USER_COLUMNS };
  },
};

export const usersDisable: Command = {
  name: "users disable",
  summary: "Disable a user (destructive; needs --confirm)",
  usage: "verixa users disable <user-id> --confirm",
  async run(context) {
    const userId = requireArg(context, 0, "user-id");
    await requireConfirmation({
      confirmFlag: context.flags["confirm"] === true,
      description: `disable user ${userId}`,
      interactive: context.interactive,
      prompt: context.prompt,
    });
    const user = await context.client.users.disable(userId);
    return { rows: [user], columns: USER_COLUMNS };
  },
};
