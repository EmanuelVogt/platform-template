// Next 16 tipa `ImportMeta` sem `glob` genérico: `import.meta.glob<T>(...)`
// nos stories e docs do Storybook (rodam sob Vite) falharia no `tsc`. Este
// overload ambiente espelha o contrato do Vite só para o typecheck.
interface ImportMeta {
  glob<Module = unknown>(
    pattern: string | readonly string[],
    options?: {
      eager?: boolean
      query?: string
      import?: string
    }
  ): Record<string, Module>
}
