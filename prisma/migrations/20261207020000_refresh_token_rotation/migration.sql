-- Renovação de sessão com detecção de reuso: o token trocado fica marcado (used_at)
-- e todos os tokens de uma mesma sessão compartilham o family_id.
ALTER TABLE "refresh_tokens" ADD COLUMN "family_id" TEXT;
ALTER TABLE "refresh_tokens" ADD COLUMN "used_at" TIMESTAMP(3);

-- Sessões abertas antes desta mudança: cada token vira a própria sessão
UPDATE "refresh_tokens" SET "family_id" = "id";
ALTER TABLE "refresh_tokens" ALTER COLUMN "family_id" SET NOT NULL;

CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");