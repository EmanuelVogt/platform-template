import { Controller, Delete, HttpCode, HttpStatus, Param } from "@nestjs/common"
import { ApiOperation, ApiTags } from "@nestjs/swagger"

import { RequirePermission } from "../../../../../shared/kernel/access/decorators"
import { NotIdempotent } from "../../../../../shared/kernel/idempotency/idempotent.decorator"
import { RateLimit } from "../../../../../shared/kernel/rate-limit/rate-limit.decorator"
import { DeleteUserUseCase } from "../../../application/use-cases/delete-user/delete-user.use-case"
import { IdParamDto } from "../../contracts/identity.contract"

@ApiTags("Admin")
@Controller("admin/users")
export class DeleteUserController {
  constructor(private readonly deleteUser: DeleteUserUseCase) {}

  @ApiOperation({ operationId: "deleteUser" })
  @RequirePermission("admin.users.delete")
  @Delete(":id")
  @NotIdempotent(
    "DELETE naturalmente idempotente: repetir mantém o usuário na lixeira"
  )
  @RateLimit({ limit: 20, windowSeconds: 60 })
  @HttpCode(HttpStatus.NO_CONTENT)
  async handle(@Param() params: IdParamDto): Promise<void> {
    await this.deleteUser.execute({ userId: params.id })
  }
}
