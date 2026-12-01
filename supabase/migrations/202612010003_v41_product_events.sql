-- ============================================================================
-- Migration: 202612010003_v41_product_events.sql
-- Description: Space Mango V4.1 Privacy-Safe Product Telemetry (WAS & Funnel)
--   1. public.product_events (tenant-scoped, zero PII/record values)
--   2. Composite index (tenant_id, event_name, created_at DESC)
--   3. Strict tenant/user RLS policies
-- Non-destructive DDL only: ZERO DROP TABLE, ZERO DROP POLICY
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.product_events (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id uuid,
  space_id text,
  event_name text NOT NULL,
  props_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_events_tenant_event_created_idx
  ON public.product_events (tenant_id, event_name, created_at DESC);

CREATE INDEX IF NOT EXISTS product_events_space_created_idx
  ON public.product_events (space_id, created_at DESC)
  WHERE space_id IS NOT NULL;

ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'product_events'
      AND policyname = 'product_events_select_policy'
  ) THEN
    CREATE POLICY product_events_select_policy ON public.product_events
      FOR SELECT
      TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        OR (SELECT private.is_tenant_owner(tenant_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'product_events'
      AND policyname = 'product_events_insert_policy'
  ) THEN
    CREATE POLICY product_events_insert_policy ON public.product_events
      FOR INSERT
      TO authenticated
      WITH CHECK (
        user_id = (SELECT auth.uid())
        OR (SELECT private.is_tenant_owner(tenant_id))
      );
  END IF;
END $$;

GRANT ALL ON TABLE public.product_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.product_events_id_seq TO service_role;
