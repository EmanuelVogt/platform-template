import { Controller, HttpCode, HttpStatus, Param, Post } from "@nestjs/common"
import { ApiNoContentResponse, ApiOperation, ApiTags } from "@nestjs/swagger"

import { SelfService } from "../../../../../shared/kernel/access/decorators"
import { NotIdempotent } from "../../../../../shared/kernel/idempotency/idempotent.decorator"
import { ArchiveNotificationUseCase } from "../../../application/use-cases/archive-notification/archive-notification.use-case"
import { NotificationIdParamsDto } from "../../contracts/notification.contract"

@ApiTags("Notifications")
@Controller("notifications")
export class ArchiveNotificationController {
  constructor(
    private readonly archiveNotification: ArchiveNotificationUseCase
  ) {}

  @ApiOperation({ operationId: "archiveNotification" })
  @SelfService()
  @Post(":id/archive")
  @NotIdempotent(
    "arquivar é uma sobrescrita de estado; repetir mantém o mesmo resultado"
  )
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async handle(@Param() params: NotificationIdParamsDto): Promise<void> {
    await this.archiveNotification.execute({ id: params.id })
  }
}
