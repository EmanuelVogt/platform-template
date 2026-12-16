import "reflect-metadata"

/**
 * Copia os metadados Reflect de um método para o wrapper que o substitui.
 * Um decorator de método que troca `descriptor.value` descarta, sem aviso, o
 * que os decorators aplicados ANTES dele (os de baixo) gravaram na função
 * original: `@OnEvent`, `@Get`, `@MaintenanceJob`... deixam de registrar.
 * Todo decorator do kernel que embrulha o método chama isto.
 */
export function copyMethodMetadata(original: object, wrapper: object): void {
  for (const key of Reflect.getMetadataKeys(original)) {
    Reflect.defineMetadata(key, Reflect.getMetadata(key, original), wrapper)
  }
}
