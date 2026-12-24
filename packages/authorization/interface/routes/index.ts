export {
  registerAuthorizationRoutes,
  type AuthorizationRouteDependencies,
  type PermissionCatalogReader,
} from "./authorization-routes.js";
export type { CallerIdentity, PermissionCheckFn, StandardErrorBody } from "./helpers.js";
export { AUTHORIZATION_ROUTE_SCHEMAS } from "./schemas.js";
