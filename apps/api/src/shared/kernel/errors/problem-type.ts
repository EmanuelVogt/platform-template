/** Única casa do host dos `type` RFC 7807; o produto troca aqui. */
export const PROBLEM_TYPE_BASE = "https://errors.example.com"

export const problemType = (slug: string): string =>
  `${PROBLEM_TYPE_BASE}/${slug}`
