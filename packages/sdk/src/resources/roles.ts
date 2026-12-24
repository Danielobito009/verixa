import { segment, type MutatingRequestClient } from "./admin.js";

export interface SdkRole {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly isSystemRole?: boolean | undefined;
}

export interface SdkRoleAssignment {
  readonly id: string;
  readonly userId: string;
  readonly roleId: string;
  readonly organizationId?: string | null | undefined;
}

export interface AssignRoleInput {
  readonly roleId: string;
  readonly organizationId?: string | undefined;
  readonly expiresAt?: string | undefined;
}

export interface RolesResourceOptions {
  /** The RBAC admin routes are mounted under `/admin` by the API's route registration. */
  readonly basePath?: string | undefined;
}

/** Wraps the RBAC admin routes (`packages/authorization/interface/admin-roles.routes.ts`). */
export class RolesResource {
  readonly #client: MutatingRequestClient;
  readonly #basePath: string;

  constructor(client: MutatingRequestClient, options: RolesResourceOptions = {}) {
    this.#client = client;
    this.#basePath = options.basePath ?? "/admin";
  }

  list(): Promise<SdkRole[]> {
    return this.#client.get<SdkRole[]>(`${this.#basePath}/roles`);
  }

  listAssignments(userId: string): Promise<SdkRoleAssignment[]> {
    return this.#client.get<SdkRoleAssignment[]>(
      `${this.#basePath}/users/${segment(userId)}/roles`,
    );
  }

  assign(userId: string, input: AssignRoleInput): Promise<SdkRoleAssignment> {
    return this.#client.request<SdkRoleAssignment>(
      `${this.#basePath}/users/${segment(userId)}/roles`,
      { method: "POST", body: input },
    );
  }

  /** Revokes by assignment id, not by (user, role): the server deletes one grant, never all of a role. */
  async revoke(assignmentId: string): Promise<void> {
    await this.#client.request<undefined>(
      `${this.#basePath}/user-role-assignments/${segment(assignmentId)}`,
      { method: "DELETE" },
    );
  }
}
