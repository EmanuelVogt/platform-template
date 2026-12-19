import "@tanstack/react-query"

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: { inlineError?: boolean; [key: string]: unknown }
  }
}
