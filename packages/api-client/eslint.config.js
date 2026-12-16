import config from "@workspace/eslint-config/base"
import { vitestNodeConfig } from "@workspace/eslint-config/vitest"

// O código gerado pelo Kubb (`generated/`) fica fora do lint: é saída de máquina,
// regenerada pelo `contract:check`. O transporte escrito à mão mora em `src/`.
export default [
  { ignores: ["generated/**", "dist/**"] },
  ...config,
  ...vitestNodeConfig,
  {
    files: ["src/client.ts"],
    rules: {
      // O Kubb chama `client<TData, TError, TVariables>(...)` com três argumentos de
      // tipo; `_TError` fica na assinatura só para a chamada gerada compilar.
      "@typescript-eslint/no-unnecessary-type-parameters": "off",
    },
  },
]
