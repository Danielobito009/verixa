import { paginate, type Page } from "../pagination.js";

import { segment, type MutatingRequestClient } from "./admin.js";
import { type ListUsersOptions, type SdkUser } from "./identity.js";

export interface CreateUserInput {
  readonly email: string;
}

export interface UsersResourceOptions {
  /** Override when the deployment publishes the collection under another path. */
  readonly basePath?: string | undefined;
}

/**
 * Admin operations on users. The identity routes for create and disable are
 * not served by the API yet (`IdentityResource` has the same caveat for
 * listing), so the path is configurable and the client is injectable: tests
 * and the CLI exercise the same protocol the HTTP routes will implement.
 */
export class UsersResource {
  readonly #client: MutatingRequestClient;
  readonly #basePath: string;

  constructor(client: MutatingRequestClient, options: UsersResourceOptions = {}) {
    this.#client = client;
    this.#basePath = options.basePath ?? "/v1/identity/users";
  }

  list(options: ListUsersOptions = {}): AsyncIterableIterator<SdkUser> {
    const { filter, ...pagination } = options;
    return paginate(
      ({ cursor, limit }) =>
        this.#client.get<Page<SdkUser>>(this.#basePath, {
          ...filter,
          cursor,
          limit: String(limit),
        }),
      pagination,
    );
  }

  create(input: CreateUserInput): Promise<SdkUser> {
    return this.#client.request<SdkUser>(this.#basePath, { method: "POST", body: input });
  }

  disable(userId: string): Promise<SdkUser> {
    return this.#client.request<SdkUser>(`${this.#basePath}/${segment(userId)}/disable`, {
      method: "POST",
    });
  }
}
