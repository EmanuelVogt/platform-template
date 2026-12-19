# Changelog — `attachment`

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.0.0/).

## [4.0.1]

### Fixed

- `putStream` enforces an idle deadline (`STORAGE_REQUEST_TIMEOUT_MS` without a byte moving) instead of a total one, so a large, healthy upload is no longer cut at 30 s.
- `head()` maps only a 404 to "not found"; 403 is rethrown and 5xx becomes `StorageUnavailableError` (503) instead of reading as a missing object.
- The download e2e binds its own listener to `127.0.0.1` instead of the wildcard, so the address it probes is the one it bound. Test-only, no runtime change.

### Changed

- The upload route declares `@NotIdempotent(reason)` (multipart body streamed by the handler), as the kernel `idempotency-coverage` spec now requires. No runtime change. Requires a kernel from template v8.0.0 (the `NotIdempotent` decorator); there is no `kernelRange` field since v5.0.0, so the requirement lives here.

## [4.0.0]

### Breaking

- The object storage moves out of the kernel into this entry: port `domain/ports/object-storage.port` (`OBJECT_STORAGE`, `ObjectStoragePort`), S3-compat and null adapters in `infrastructure/storage/`, `STORAGE_*` validated by `attachment.config.ts` and declared in `module.json`. Same variables, same behaviour (none set → boot proceeds, each storage call answers 503; one set → all five required). A kernel without `shared/infra/storage` (template v6) needs this version. Advisory: ADV-20261202-04.
- The storage-down 503 is `StorageUnavailableError` in `domain/errors.ts` with `type` `https://errors.example.com/attachment/storage-unavailable` (was the kernel-wide `service-unavailable`). Status and `Retry-After: 5` unchanged.

### Changed

- `dependsOn` widens `identity` to `>=3.0.0 <5.0.0` (identity 4.0.0 only removes web exports this entry never used); no functional change.

## [3.1.3]

### Changed

- The entry sets the Node `requestTimeout` (30 minutes) for long uploads on boot; the kernel no longer sets it globally. A product that installs the entry keeps the same behaviour; one without it gets Node's default.

## [3.1.2]

### Fixed

- The three upload use cases declare `@NonTransactional("reason")` (storage IO outside the tx, short explicit tx for the write) instead of relying on `txManager.run(` in the transactional-coverage guard. No behaviour change.

## [3.1.1]

### Changed

- `kernelRange` removed from `module.json`; no functional change.

## [3.1.0]

### Changed

- Open kernelRange for kernel 4.x (`>=4.0.0 <5.0.0`); no functional change.

## [3.0.0]

### Breaking

- Requer o kernel 3.x: a entrada deixa de suportar o kernel 2.x — o `kernelRange` abre
  para `>=3.0.0 <4.0.0` no corte da `v3.0.0`, e um child em kernel 2.x não instala mais
  esta versão.
- Exige pares 3.x: os `dependsOn` de `identity` e `notification` abrem para
  `>=3.0.0 <4.0.0`. As cinco entradas se movem juntas na `v3.0.0`, então um child não
  instala mais esta versão ao lado de um par 2.x.
- Nenhuma mudança de código nesta entrada: a versão se move só por esses motivos.

## [2.1.1]

### Changed

- `README.md`: § Paridade passa a dizer onde vivem os helpers de teste da entrada
  (`api/testing/` — `inMemoryStorage`, `makeAttachment`, `PNG_1PX`, `seedAttachment`) e quem os
  importa hoje (ninguém; o e2e desta entrada consome `identity/api/testing/` para sessão). Sem
  mudança de código; a versão sobe porque REL-04 exige que qualquer mudança no diretório da
  entrada desde a tag anterior mova a versão, inclusive uma mudança só de documentação.

## [2.1.0]

### Added

- Barril `testing/index.ts`: `inMemoryStorage()` (implementação completa de `ObjectStoragePort`,
  incluindo `getStream`, com `objects` exposto pra assert), `PNG_1PX` (único arquivo com o
  literal de bytes) e `seedAttachment` (semeia attachment `ready` + ACL direto no banco).
  `makeAttachment` (entidade `Attachment` pronta pra spec) também sai daqui. Os quatro e2e da
  entrada passam a importar do barril em vez de cada um redefinir o próprio storage em memória.

### Changed

- Os quatro e2e (`access-link-avatar-ownership`, `attachment-delete`, `attachment-download`,
  `attachment-upload`) migrados para o harness de e2e do kernel
  (`createE2eApp`/`withE2ePool`/`resetDb`) em vez do bootstrap manual ou do
  `test/setup/app-factory` local.

## [2.0.2]

### Changed

- Sem mudança de código. Corrige o `affects` de `ADV-20260822-02` para
  `>=1.0.0 <2.0.1` e registra por que `2.0.1` é o primeiro endereço inequívoco.
  A versão sobe porque REL-04 exige que qualquer mudança no diretório da entrada
  desde a tag anterior mova a versão — inclusive uma mudança apenas de changelog.

## [2.0.1]

### Changed

- Reformatação mecânica pelo `prettier` (config reparada em `prettier-format-gate`). Sem
  mudança de comportamento, versão de dependência ou conteúdo do manifesto.
- Esta versão também passa a ser o limite superior do `affects` de `ADV-20260822-02` (CAT-01):
  antes dela, `2.0.0` desta entrada endereçava duas árvores de código diferentes — uma
  sob a tag do template `v2.0.0`, outra sob `v2.1.0` (183 arquivos divergem entre elas em
  `catalog/`). `2.0.1` é a primeira versão com endereço inequívoco.

## [2.0.0]

### Breaking

- Specs migradas de Jest para Vitest via `node scripts/platform/jest-to-vitest.mjs
catalog/attachment` (ADV-20260821-01): `jest.*` → `vi.*`, `jest.requireActual` →
  `await vi.importActual`, tipos `jest.Mock*`/`jest.SpyInstance` → `Mock`/`Mocked`/
  `MockedFunction`/`MockInstance` de `"vitest"`. `dependsOn` identity sobe para
  `>=2.0.0 <3.0.0`. Filhos em `>=1.0.0 <2.0.0` precisam rodar o codemod antes de atualizar.

### Fixed

- `module.json` `schemaExports` não listava `tables/attachment.schema` (a declaração
  `pgSchema("attachment")`): o snapshot do drizzle-kit gerava `"schemas": {}` e a migração
  baseline não emitia `CREATE SCHEMA "attachment"`, quebrando `pnpm catalog:check` em bancos novos.
- `drizzle-attachment.repository.int-spec.ts` referenciava
  `drizzle/migrations/0005_attachment_generic_upload_profiles.sql` — arquivo removido do kernel
  em `e30648f` (módulos migraram para o catálogo) e nunca recriado dentro da entrada.
  `module.json.customMigrations` ganha `01_generic_upload_profiles.sql`; o teste passa a achar o
  arquivo pelo sufixo do nome (a numeração de customMigrations é sequencial pela ordem de install
  do child, não fixa).
- Cross e2e teste "avatar de OUTRO user é rejeitado" migrado de `identity/single-tenant` para cá
  (`api/__e2e__/access-link-avatar-ownership.e2e-spec.ts`): exercitava
  `POST /v1/auth/access-link/avatar`, que só resolve `PROFILE_IMAGE_STORE` com `attachment`
  instalado — nunca o caso de um `catalog:check identity` standalone.
- `module.json` `dependsOn` não declarava `notification`: o e2e relocado sobrepõe a porta
  `MAILER` de `notification` para interceptar o e-mail de convite e extrair o token do
  access-link (o fluxo de convite de `identity` publica pela porta real), um acoplamento de
  produção genuíno que o guard `catalog-custom-migrations.test.mjs` cobra. `dependsOn` ganha
  `notification` em `>=2.0.0 <3.0.0`, mesma faixa declarada por `identity` — o grafo continua
  acíclico (`notification.dependsOn` é `[]`) (ADV-20260821-01).

### Security

- `GetAttachmentForDownloadUseCase.execute` (`DownloadResult`, superfície pública da facade) passa
  a devolver `profile: UploadProfileName | "legacy"` junto com o stream — mudança de forma
  aditiva usada para decidir a política de exibição por perfil, não só pelo `content_type`
  gravado.
- `DownloadAttachmentController` passa a decidir `inline` vs. `attachment` por uma allowlist
  fechada de `content_type` (`image/jpeg`, `image/png`, `image/webp`) checada pelos magic bytes
  do arquivo (`content-type-sniff.ts`), nunca pelo header enviado no upload — corrige a XSS
  refletida por upload de HTML/SVG disfarçado de imagem servido inline (UPLOAD-3/4).
- `UploadAttachmentsBatchUseCase` passa a rodar a mesma sniffagem de magic bytes que o upload
  simples já fazia — o lote era o caminho que ainda confiava no `Content-Type` declarado pelo
  cliente.
- Nova `ATTACHMENT_MAX_CONCURRENT_UPLOADS`: `multipart-files.ts` limita, por um
  `InFlightGate` do kernel, quantos uploads multipart esta entrada processa ao mesmo tempo na
  instância — parte da correção do vazamento de sockets do storage, cujo outro lado
  (`STORAGE_MAX_SOCKETS` + `keepAlive` no `httpsAgent` do adapter R2) é do kernel
  (`shared/infra/storage/storage.config.ts`, fora do Touches desta entrada).
- Nova `ATTACHMENT_PENDING_QUOTA_BYTES`: teto de bytes pendentes (upload iniciado, nunca
  confirmado) por dono, cota contra esgotar o storage com lixo nunca finalizado.

## [1.0.0]

### Adicionado

- Entrada inicial do catálogo, extraída de `apps/api/src/modules/attachment/**`: upload,
  download e log de acesso de anexos, com os perfis genéricos `avatar`, `access-link-avatar`,
  `document`, `image` e `multi` (AD-010).
- `api/domain/upload/**` — perfis de upload de produto dobrados para dentro da entrada
  (antes no kernel, em `kernel/upload/**`, que permanece lá apenas para módulos que não os
  usam mais).
- Testes de paridade (`parity/*.parity.spec.ts` + `contract.snapshot.json`) cobrindo o contrato
  HTTP (`uploadAttachments`, `downloadAttachment`), as regras dos perfis de upload e o contrato
  de `AttachmentFacade.listAccessLog`.

### Alterado

- Passa a implementar (bind) a porta `PROFILE_IMAGE_STORE`/`ProfileImageStore` do kernel para o
  avatar de perfil do `identity`, invertendo a dependência direta que a entrada tinha em
  `AttachmentFacade` (AD-024, T17c).
