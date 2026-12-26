-- Ordem estrita por aggregate no outbox. O `ADD COLUMN ... IDENTITY` que o
-- drizzle-kit gera numera as linhas existentes pela posição física, que muda a
-- cada UPDATE: evento pendente sairia fora de ordem. Aqui a numeração segue
-- `occurred_at`, e só depois a coluna vira identity.
DROP INDEX "_kernel"."outbox_unpublished_idx";--> statement-breakpoint
ALTER TABLE "_kernel"."outbox" ADD COLUMN "seq" bigint;--> statement-breakpoint
UPDATE "_kernel"."outbox" AS o SET "seq" = r.n
  FROM (
    SELECT "event_id", row_number() OVER (ORDER BY "occurred_at", "event_id") AS n
    FROM "_kernel"."outbox"
  ) AS r
  WHERE r."event_id" = o."event_id";--> statement-breakpoint
ALTER TABLE "_kernel"."outbox" ALTER COLUMN "seq" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "_kernel"."outbox" ALTER COLUMN "seq" ADD GENERATED ALWAYS AS IDENTITY (sequence name "_kernel"."outbox_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1);--> statement-breakpoint
SELECT setval('"_kernel"."outbox_seq_seq"', (SELECT coalesce(max("seq"), 0) + 1 FROM "_kernel"."outbox"), false);--> statement-breakpoint
CREATE INDEX "outbox_aggregate_head_idx" ON "_kernel"."outbox" USING btree ("aggregate_type","aggregate_id","seq") WHERE "_kernel"."outbox"."published_at" is null;--> statement-breakpoint
CREATE INDEX "outbox_due_idx" ON "_kernel"."outbox" USING btree ("next_attempt_at","seq") WHERE "_kernel"."outbox"."published_at" is null;
