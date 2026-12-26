-- À passer AVANT monter.sql, et avant la mise en ligne :
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f prisma/evolutions/2026-12-faits/monter-index.sql
--
-- Ces index portent sur des tables déjà pleines. Posés ici avec CONCURRENTLY,
-- hors transaction, ils ne bloquent ni les lectures ni les écritures. Oubliés,
-- « prisma db push » les créerait à la mise en ligne en suspendant les écritures
-- des boutiques pendant quelques secondes (4,7 s mesurées sur 200 000 lignes).
SET statement_timeout = 0;

-- Une construction interrompue laisse un index inutilisable que « IF NOT EXISTS »
-- ne répare pas : on l'écarte d'abord. Seuls les index de ce fichier sont visés.
SELECT format('DROP INDEX CONCURRENTLY %I;', c.relname)
FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
WHERE c.relname IN ('Boutique_domaine_trgm_idx', 'Boutique_nom_trgm_idx') AND NOT i.indisvalid
\gexec

-- ▼ engendré, ne pas modifier à la main
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Boutique_domaine_trgm_idx" ON "Boutique" USING GIN ("domaine" gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Boutique_nom_trgm_idx" ON "Boutique" USING GIN ("nom" gin_trgm_ops);
