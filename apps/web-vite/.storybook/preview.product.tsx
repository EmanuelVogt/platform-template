import type { Decorator, Parameters } from "@storybook/react-vite"

/**
 * Seam do produto: decorators extras (providers, tema, fontes) aplicados depois
 * dos do template. Arquivo do produto — o template só entrega o no-op.
 */
export const productDecorators: Decorator[] = []

/**
 * Parameters do produto, mesclados em profundidade sobre os do template
 * (`docs.page` fica): `docs.theme`, backgrounds, viewport, layout.
 */
export const productParameters: Parameters = {}
