import { createZodValidationPipe } from "nestjs-zod"

import type { ArgumentMetadata, PipeTransform } from "@nestjs/common"

const StrictZodPipe: new () => PipeTransform = createZodValidationPipe({
  strictSchemaDeclaration: true,
})

/**
 * Pipe global de validação. `@Body()/@Query()/@Param()` tipados com algo que não
 * é DTO Zod (`string`, interface, `any`) falham com 500 em vez de passar sem
 * validação. Parâmetros `custom` (`@UploadedFile()`, decorators de produto) não
 * têm schema Zod por natureza e seguem direto.
 */
export class StrictZodValidationPipe extends StrictZodPipe {
  override transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type === "custom") {
      return value
    }
    return super.transform(value, metadata)
  }
}
