import { type INestApplication, VersioningType } from "@nestjs/common"

/** Versionamento URI `/v1`: única definição, usada no boot, no export e no e2e. */
export function applyVersioning(app: INestApplication): void {
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" })
}
