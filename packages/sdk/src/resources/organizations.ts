import { paginate, type Page, type PaginationOptions } from "../pagination.js";

import { type MutatingRequestClient } from "./admin.js";

export interface SdkOrganization {
  readonly id: string;
  readonly name: string;
  readonly createdAt?: string | undefined;
}

export interface CreateOrganizationInput {
  readonly name: string;
}

export interface OrganizationsResourceOptions {
  readonly basePath?: string | undefined;
}

/** Organization admin. Like `UsersResource`, the route is not served yet; the path is configurable. */
export class OrganizationsResource {
  readonly #client: MutatingRequestClient;
  readonly #basePath: string;

  constructor(client: MutatingRequestClient, options: OrganizationsResourceOptions = {}) {
    this.#client = client;
    this.#basePath = options.basePath ?? "/v1/identity/organizations";
  }

  list(options: PaginationOptions = {}): AsyncIterableIterator<SdkOrganization> {
    return paginate(
      ({ cursor, limit }) =>
        this.#client.get<Page<SdkOrganization>>(this.#basePath, {
          cursor,
          limit: String(limit),
        }),
      options,
    );
  }

  create(input: CreateOrganizationInput): Promise<SdkOrganization> {
    return this.#client.request<SdkOrganization>(this.#basePath, { method: "POST", body: input });
  }
}
