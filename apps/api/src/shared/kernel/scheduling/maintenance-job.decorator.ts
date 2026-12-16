import { Cron } from "@nestjs/schedule"

import { copyMethodMetadata } from "../decorators/copy-method-metadata"

import {
  maintenanceRegistry,
  type MaintenanceJobName,
} from "./maintenance-registry"
import { getActiveMaintenanceRuntime } from "./maintenance-runtime"

type AsyncJob = (...args: unknown[]) => Promise<void>

/**
 * Marca um método como job de manutenção. Horário e advisory lock vêm do
 * `MaintenanceRegistry` pela `name`, que precisa ter sido registrada antes
 * desta classe ser avaliada. O método roda dentro do envelope do
 * `MaintenanceRuntime` (contexto + tx + lock + isolamento), alcançado por
 * registry estático — mesmo idioma do `@Transactional`. Sem runtime registrado
 * (ex.: unit test sem DI) executa o corpo direto.
 */
export function MaintenanceJob(name: MaintenanceJobName): MethodDecorator {
  const spec = maintenanceRegistry.require(name)
  // Sem fuso declarado o cron usaria o fuso do host; UTC mantém o horário
  // igual em qualquer deploy.
  const cronOptions = { name, timeZone: spec.timeZone ?? "UTC" }
  return (target, propertyKey, descriptor: PropertyDescriptor): void => {
    const original = descriptor.value as AsyncJob
    descriptor.value = function (
      this: unknown,
      ...args: unknown[]
    ): Promise<void> {
      const body = (): Promise<void> => original.apply(this, args)
      return getActiveMaintenanceRuntime()?.run(name, body) ?? body()
    }
    copyMethodMetadata(original, descriptor.value as object)
    Cron(spec.cron, cronOptions)(target, propertyKey, descriptor)
  }
}
