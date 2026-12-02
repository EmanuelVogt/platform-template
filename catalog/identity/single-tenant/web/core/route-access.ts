import type { PermissionKey } from "./permissions"

/** Espelha `apps/web/src/shared/config/route-access.types.ts` do kernel. A
 *  duplicação é deliberada: a allow-list de imports de `web/core` só admite
 *  `zod`, `@platform/api-client` e relativos, então a entrada não pode importar
 *  do app que a hospeda. */
export type RouteAccess =
  | { kind: "public" }
  | { kind: "authenticated" }
  | { kind: "permission"; key: PermissionKey }

/** Paths que a entrada precisa conhecer — os do `ROUTES` do app (no Vite, vindos
 *  de `VITE_ROUTE_*`). A entrada não os fixa: o app é a fonte. */
export type IdentityRoutes = {
  HOME: string
  LOGIN: string
  INICIO: string
}

/** Fragmento do mapa rota → acesso que a entrada identity contribui, chaveado
 *  pelos paths do app (`identityRouteAccess(ROUTES)`). O app filho mescla este
 *  objeto com os fragmentos das outras entradas e com as rotas de produto. */
export function identityRouteAccess(
  routes: IdentityRoutes
): Record<string, RouteAccess> {
  return {
    [routes.HOME]: { kind: "public" },
    [routes.LOGIN]: { kind: "public" },
    [routes.INICIO]: { kind: "authenticated" },
  }
}
