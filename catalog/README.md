# Índice do catálogo

Entradas do catálogo disponíveis para `pnpm platform module add <name> [--variant]`.
Cada entrada mora em `catalog/<name>[/<variant>]/` e segue o modelo descrito em
[`docs/catalog/catalog.md`](../docs/catalog/catalog.md); o README de cada entrada segue o
contrato fixo de seções em [`docs/platform/README-contract.md`](../docs/platform/README-contract.md).

## Entradas

`ls catalog/` lista as entradas. Nome, variante e versão estão no `module.json` de cada uma
(`catalog/<name>[/<variant>]/module.json`) e a descrição no README da entrada; este arquivo
não repete esses dados.

## Como adicionar uma entrada a um app filho

```bash
pnpm platform module add <name> [--variant <variant>]
```

O comando copia o código da entrada para dentro do app filho, resolve `dependsOn`, gera
migrações via `drizzle-kit generate` e registra a versão adicionada em
`.platform-modules.lock`.

## Como autorar uma nova entrada

Ver [`docs/catalog/catalog.md`](../docs/catalog/catalog.md) para o modelo completo de uma
entrada, a regra raw-web da parte web, os gates de lint/check e o fluxo de advisories.
