-- ============================================================================
-- Migration: 202612010004_v41_due_at_index.sql
-- Description: Space Mango V4.1 Cross-Space Briefing & due_at Index (V41-18)
--   1. Additive tenant_id and due_at columns on public.space_records
--   2. Safe trigger to sync tenant_id from spaces and extract due_at from values_json
--   3. Partial index (tenant_id, due_at) WHERE NOT archived AND due_at IS NOT NULL
-- Non-destructive DDL only: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO DROP POLICY
-- ============================================================================

ALTER TABLE public.space_records
  ADD COLUMN IF NOT EXISTS tenant_id text,
  ADD COLUMN IF NOT EXISTS due_at timestamptz;

-- Safe parser for ISO-8601 / timestamp strings inside values_json
CREATE OR REPLACE FUNCTION public.try_parse_timestamptz(raw text)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF raw IS NULL OR btrim(raw) = '' THEN
    RETURN NULL;
  END IF;
  IF raw !~ '^\d{4}-\d{2}-\d{2}' THEN
    RETURN NULL;
  END IF;
  RETURN raw::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- Trigger function to keep tenant_id and due_at in sync on insert/update
CREATE OR REPLACE FUNCTION public.space_records_sync_briefing_cols()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  raw_due text;
BEGIN
  IF NEW.tenant_id IS NULL AND NEW.space_id IS NOT NULL THEN
    SELECT s.tenant_id INTO NEW.tenant_id
    FROM public.spaces s
    WHERE s.id = NEW.space_id;
  END IF;

  IF (
    (TG_OP = 'INSERT' AND NEW.due_at IS NULL)
    OR (
      TG_OP = 'UPDATE'
      AND NEW.due_at IS NOT DISTINCT FROM OLD.due_at
      AND NEW.values_json IS DISTINCT FROM OLD.values_json
    )
  ) AND NEW.values_json IS NOT NULL THEN
    raw_due := COALESCE(
      NEW.values_json->>'due_at',
      NEW.values_json->>'dueDate',
      NEW.values_json->>'due',
      NEW.values_json->>'deadline',
      NEW.values_json->>'targetDate',
      NEW.values_json->>'date'
    );
    NEW.due_at := public.try_parse_timestamptz(raw_due);
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER space_records_sync_briefing_cols_trg
  BEFORE INSERT OR UPDATE OF space_id, values_json, due_at
  ON public.space_records
  FOR EACH ROW
  EXECUTE FUNCTION public.space_records_sync_briefing_cols();

-- Backfill existing rows idempotently
UPDATE public.space_records r
SET
  tenant_id = COALESCE(r.tenant_id, s.tenant_id),
  due_at = COALESCE(
    r.due_at,
    public.try_parse_timestamptz(
      COALESCE(
        r.values_json->>'due_at',
        r.values_json->>'dueDate',
        r.values_json->>'due',
        r.values_json->>'deadline',
        r.values_json->>'targetDate',
        r.values_json->>'date'
      )
    )
  )
FROM public.spaces s
WHERE r.space_id = s.id
  AND (r.tenant_id IS NULL OR r.due_at IS NULL);

-- Partial indexes for bounded 1-query cross-Space briefings (LIMIT 50)
CREATE INDEX IF NOT EXISTS space_records_tenant_due_at_idx
  ON public.space_records (tenant_id, due_at)
  WHERE NOT archived AND due_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS space_records_space_due_at_idx
  ON public.space_records (space_id, due_at)
  WHERE NOT archived AND due_at IS NOT NULL;
