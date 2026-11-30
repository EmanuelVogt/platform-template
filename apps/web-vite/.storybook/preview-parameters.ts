const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype

/**
 * Deep-merges the product parameters over the template's: nested plain objects
 * merge key by key (so `docs.theme` joins `docs.page`), anything else is replaced.
 */
export function mergePreviewParameters(
  base: Record<string, unknown>,
  product: Record<string, unknown>
): Record<string, unknown> {
  const merged = { ...base }
  for (const [key, value] of Object.entries(product)) {
    const current = merged[key]
    merged[key] =
      isPlainObject(current) && isPlainObject(value)
        ? mergePreviewParameters(current, value)
        : value
  }
  return merged
}
