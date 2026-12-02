-- Declara as tabelas desta entrada que vão para a trilha da entrada `audit`. Mesmo mecanismo do
-- `professional/migrations/custom/01_audit_attach_professional.sql` (AD-032): a entrada auditada
-- só DECLARA a lista, numa função idempotente; quem a executa é
-- `audit/migrations/custom/02_attach_module_hooks.sql`, que descobre cada `<schema>.attach_audit()`
-- via `pg_proc`. A chamada direta a `audit.attach` dependeria da ordem de instalação (tag e audit
-- dependem só de identity) e deixaria a trilha vazia sem erro. O `PERFORM` final cobre o produto
-- que já tem audit instalado.
CREATE OR REPLACE FUNCTION tag.attach_audit()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF to_regprocedure('audit.attach(text,text,text[],text[])') IS NULL THEN
    RAISE NOTICE 'entrada audit ausente: tabela tags nao anexada a trilha';
    RETURN;
  END IF;

  PERFORM audit.attach('tag', 'tags', '{id}', '{}');
END;
$$;
--> statement-breakpoint

DO $$
BEGIN
  PERFORM tag.attach_audit();
END;
$$;
