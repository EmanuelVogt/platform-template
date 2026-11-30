import type { addons } from "storybook/manager-api"

/**
 * Product seam for the Storybook manager (sidebar and toolbar): set `theme` here.
 * The template leaves it a no-op and never overwrites it on update.
 */
export const productManagerConfig: Parameters<typeof addons.setConfig>[0] = {}
