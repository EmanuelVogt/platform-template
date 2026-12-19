import { Controller, HttpCode, HttpStatus, Param, Post } from "@nestjs/common"
import { ApiOperation, ApiTags } from "@nestjs/swagger"

import { RequirePermission } from "../../../../../shared/kernel/access/decorators"
import { Idempotent } from "../../../../../shared/kernel/idempotency/idempotent.decorator"
import { RateLimit } from "../../../../../shared/kernel/rate-limit/rate-limit.decorator"
import { ResendAccessLinkUseCase } from "../../../application/use-cases/resend-access-link/resend-access-link.use-case"
import { IdParamDto } from "../../contracts/identity.contract"

@ApiTags("Admin")
@Controller("admin/users")
export class ResendAccessLinkController {
  constructor(private readonly resendAccessLink: ResendAccessLinkUseCase) {}

  @ApiOperation({ operationId: "resendAccessLink" })
  @RequirePermission("admin.users.access_link.resend")
  @Post(":id/resend-access-link")
  @Idempotent({ ttlHours: 1 })
  @RateLimit({ limit: 10, windowSeconds: 60 })
  @HttpCode(HttpStatus.ACCEPTED)
  async handle(@Param() params: IdParamDto): Promise<void> {
    await this.resendAccessLink.execute({ userId: params.id })
  }
}
