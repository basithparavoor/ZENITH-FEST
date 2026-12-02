-- =========================================================================
-- FestOS Enterprise Migration: Multi-Tenant Stages Unique Constraint Fix
-- Target Platform: Supabase PostgreSQL
-- Epoch: 2026-12-02
-- Mode: Safe, Idempotent & Non-Destructive
-- =========================================================================
-- Problem:
--   Legacy single-tenant constraint "stages_stage_no_key" enforces UNIQUE(stage_no)
--   globally across all festivals, causing a 409 Conflict when two different fests
--   both try to create Stage #1 (or any identical stage number).
--
-- Solution:
--   1. Ensure fest_id exists and backfill NULL rows.
--   2. Drop any global single-column unique constraint/index on stages(stage_no).
--   3. Create composite unique index stages_fest_id_stage_no_key ON (fest_id, stage_no)
--      so each festival maintains its own independent Stage 1, 2, 3... sequence.
-- =========================================================================

-- 1. Ensure fest_id column exists and backfill any legacy untagged stages
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS fest_id TEXT;
UPDATE public.stages SET fest_id = 'fest_zenith_2026' WHERE fest_id IS NULL;

-- 2. Dynamically drop legacy global unique constraints on stages(stage_no) or stages(name)
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE nsp.nspname = 'public'
          AND rel.relname = 'stages'
          AND con.contype = 'u'
          AND array_length(con.conkey, 1) = 1
          AND EXISTS (
              SELECT 1
              FROM pg_attribute att
              WHERE att.attrelid = rel.oid
                AND att.attnum = con.conkey[1]
                AND att.attname IN ('stage_no', 'name')
          )
    ) LOOP
        EXECUTE 'ALTER TABLE public.stages DROP CONSTRAINT IF EXISTS ' || quote_ident(r.conname);
    END LOOP;
END $$;

-- Fallback drops in case standalone unique indexes exist outside pg_constraint
DROP INDEX IF EXISTS public.stages_stage_no_key;
DROP INDEX IF EXISTS public.stages_name_key;

-- 3. Enforce per-festival uniqueness on (fest_id, stage_no)
CREATE UNIQUE INDEX IF NOT EXISTS stages_fest_id_stage_no_key
    ON public.stages (fest_id, stage_no);

SELECT 'Multi-tenant stage numbering constraint (fest_id, stage_no) successfully deployed!' AS result;
