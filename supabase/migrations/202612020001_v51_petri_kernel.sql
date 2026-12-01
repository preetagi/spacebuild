-- ============================================================================
-- Migration: 202612020001_v51_petri_kernel.sql
-- Ticket: PK-01 — Postgres Migration, Drizzle Schema & Zod Contracts
-- Description:
--   Idempotent V5.1 Unified Petri Kernel + Asset Catalog + Paid Entitlements:
--     1. public.space_blocks
--     2. public.petri_transitions
--     3. public.space_event_log + notify_space_event() trigger
--     4. public.asset_catalog & public.board_lineage
--     5. public.tenant_entitlements
--     6. public.nebula_usage_ledger compute/GPU/artifact extension columns
--     7. 100% RLS + idempotent policies on all 6 new public tables
-- ============================================================================

-- ============================================================================
-- 1. public.space_blocks
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.space_blocks (
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  block_id text NOT NULL,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  card_id text,
  type text NOT NULL,
  props_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  data_ref_json jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  tombstone boolean NOT NULL DEFAULT false,
  provenance_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, block_id)
);

CREATE INDEX IF NOT EXISTS space_blocks_space_tombstone_updated_idx
  ON public.space_blocks (space_id, tombstone, updated_at);

ALTER TABLE public.space_blocks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_blocks' AND policyname = 'space_blocks_select_policy'
  ) THEN
    CREATE POLICY space_blocks_select_policy ON public.space_blocks
      FOR SELECT
      USING (
        (SELECT private.is_space_member(space_id))
        AND (card_id IS NULL OR (SELECT private.can_access_card(space_id, card_id, 'view')))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_blocks' AND policyname = 'space_blocks_insert_policy'
  ) THEN
    CREATE POLICY space_blocks_insert_policy ON public.space_blocks
      FOR INSERT
      WITH CHECK (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        AND (card_id IS NULL OR (SELECT private.can_access_card(space_id, card_id, 'use')))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_blocks' AND policyname = 'space_blocks_update_policy'
  ) THEN
    CREATE POLICY space_blocks_update_policy ON public.space_blocks
      FOR UPDATE
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        AND (card_id IS NULL OR (SELECT private.can_access_card(space_id, card_id, 'use')))
      )
      WITH CHECK (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        AND (card_id IS NULL OR (SELECT private.can_access_card(space_id, card_id, 'use')))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_blocks' AND policyname = 'space_blocks_delete_policy'
  ) THEN
    CREATE POLICY space_blocks_delete_policy ON public.space_blocks
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- ============================================================================
-- 2. public.petri_transitions
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.petri_transitions (
  transition_id text PRIMARY KEY DEFAULT concat('ptr_', replace(gen_random_uuid()::text, '-', '')),
  run_id text NOT NULL REFERENCES public.nebula_requests(id) ON DELETE CASCADE,
  space_id text REFERENCES public.spaces(id) ON DELETE CASCADE,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id text NOT NULL,
  join_key text,
  lane text NOT NULL DEFAULT 'interactive' CHECK (lane IN ('interactive', 'build', 'compute_paid', 'ontology_paid')),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'done', 'failed', 'timeout', 'cancelled')),
  lease_owner text,
  lease_generation integer NOT NULL DEFAULT 0,
  input_token_json jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (octet_length(input_token_json::text) <= 16384),
  output_token_json jsonb CHECK (output_token_json IS NULL OR octet_length(output_token_json::text) <= 16384),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS petri_transitions_claim_idx
  ON public.petri_transitions (lane, status, created_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS petri_transitions_sweep_idx
  ON public.petri_transitions (status, expires_at)
  WHERE status IN ('pending', 'claimed');

CREATE INDEX IF NOT EXISTS petri_transitions_run_join_idx
  ON public.petri_transitions (run_id, join_key, status);

CREATE UNIQUE INDEX IF NOT EXISTS petri_transitions_join_commit_uidx
  ON public.petri_transitions (run_id, join_key, name)
  WHERE name = 'join_commit' AND join_key IS NOT NULL;

ALTER TABLE public.petri_transitions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'petri_transitions' AND policyname = 'petri_transitions_select_policy'
  ) THEN
    CREATE POLICY petri_transitions_select_policy ON public.petri_transitions
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1
          FROM public.nebula_requests nr
          WHERE nr.id = petri_transitions.run_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
        OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
        OR (SELECT private.is_tenant_owner(tenant_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'petri_transitions' AND policyname = 'petri_transitions_insert_policy'
  ) THEN
    CREATE POLICY petri_transitions_insert_policy ON public.petri_transitions
      FOR INSERT
      WITH CHECK (
        (
          EXISTS (
            SELECT 1
            FROM public.nebula_requests nr
            WHERE nr.id = petri_transitions.run_id
              AND nr.actor_user_id = (SELECT auth.uid())
          )
          OR (SELECT private.is_tenant_owner(tenant_id))
        )
        AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'petri_transitions' AND policyname = 'petri_transitions_update_policy'
  ) THEN
    CREATE POLICY petri_transitions_update_policy ON public.petri_transitions
      FOR UPDATE
      USING (
        EXISTS (
          SELECT 1
          FROM public.nebula_requests nr
          WHERE nr.id = petri_transitions.run_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
        OR (SELECT private.is_tenant_owner(tenant_id))
      )
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.nebula_requests nr
          WHERE nr.id = petri_transitions.run_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
        OR (SELECT private.is_tenant_owner(tenant_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'petri_transitions' AND policyname = 'petri_transitions_delete_policy'
  ) THEN
    CREATE POLICY petri_transitions_delete_policy ON public.petri_transitions
      FOR DELETE
      USING (
        EXISTS (
          SELECT 1
          FROM public.nebula_requests nr
          WHERE nr.id = petri_transitions.run_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
        OR (SELECT private.is_tenant_owner(tenant_id))
      );
  END IF;
END $$;

-- ============================================================================
-- 3. public.space_event_log + pg_notify trigger
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.space_event_log (
  event_seq bigserial PRIMARY KEY,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  run_id text REFERENCES public.nebula_requests(id) ON DELETE SET NULL,
  actor_user_id uuid,
  target_block_id text,
  event_type text NOT NULL,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS space_event_log_space_seq_idx
  ON public.space_event_log (space_id, event_seq);

CREATE OR REPLACE FUNCTION public.notify_space_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_notify(
    'space_events',
    json_build_object('spaceId', NEW.space_id, 'eventSeq', NEW.event_seq)::text
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_space_event_log_notify ON public.space_event_log;
CREATE TRIGGER trg_space_event_log_notify
  AFTER INSERT ON public.space_event_log
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_space_event();

ALTER TABLE public.space_event_log ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_event_log' AND policyname = 'space_event_log_select_policy'
  ) THEN
    CREATE POLICY space_event_log_select_policy ON public.space_event_log
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_event_log' AND policyname = 'space_event_log_insert_policy'
  ) THEN
    CREATE POLICY space_event_log_insert_policy ON public.space_event_log
      FOR INSERT
      WITH CHECK (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        AND (actor_user_id IS NULL OR actor_user_id = (SELECT auth.uid()))
      );
  END IF;
END $$;

-- ============================================================================
-- 4. public.asset_catalog & public.board_lineage
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.asset_catalog (
  asset_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text REFERENCES public.spaces(id) ON DELETE CASCADE,
  canonical_name text NOT NULL,
  competing_group_key text,
  definition_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  definition_hash text NOT NULL,
  provider_source text NOT NULL DEFAULT 'catalog' CHECK (provider_source IN ('catalog', 'nvidia_auto_ontology')),
  rebac_scope_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS asset_catalog_tenant_space_name_idx
  ON public.asset_catalog (tenant_id, space_id, canonical_name);

CREATE INDEX IF NOT EXISTS asset_catalog_tenant_competing_group_idx
  ON public.asset_catalog (tenant_id, competing_group_key);

ALTER TABLE public.asset_catalog ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'asset_catalog' AND policyname = 'asset_catalog_select_policy'
  ) THEN
    CREATE POLICY asset_catalog_select_policy ON public.asset_catalog
      FOR SELECT
      USING (
        (SELECT private.is_tenant_owner(tenant_id))
        OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'asset_catalog' AND policyname = 'asset_catalog_insert_policy'
  ) THEN
    CREATE POLICY asset_catalog_insert_policy ON public.asset_catalog
      FOR INSERT
      WITH CHECK (
        (SELECT private.is_tenant_owner(tenant_id))
        OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'asset_catalog' AND policyname = 'asset_catalog_update_policy'
  ) THEN
    CREATE POLICY asset_catalog_update_policy ON public.asset_catalog
      FOR UPDATE
      USING (
        (SELECT private.is_tenant_owner(tenant_id))
        OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      )
      WITH CHECK (
        (SELECT private.is_tenant_owner(tenant_id))
        OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'asset_catalog' AND policyname = 'asset_catalog_delete_policy'
  ) THEN
    CREATE POLICY asset_catalog_delete_policy ON public.asset_catalog
      FOR DELETE
      USING (
        (SELECT private.is_tenant_owner(tenant_id))
        OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.board_lineage (
  lineage_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  block_id text NOT NULL,
  asset_id uuid NOT NULL REFERENCES public.asset_catalog(asset_id) ON DELETE CASCADE,
  transform_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS board_lineage_space_block_asset_uidx
  ON public.board_lineage (space_id, block_id, asset_id);

ALTER TABLE public.board_lineage ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'board_lineage' AND policyname = 'board_lineage_select_policy'
  ) THEN
    CREATE POLICY board_lineage_select_policy ON public.board_lineage
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'board_lineage' AND policyname = 'board_lineage_insert_policy'
  ) THEN
    CREATE POLICY board_lineage_insert_policy ON public.board_lineage
      FOR INSERT
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'board_lineage' AND policyname = 'board_lineage_update_policy'
  ) THEN
    CREATE POLICY board_lineage_update_policy ON public.board_lineage
      FOR UPDATE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'board_lineage' AND policyname = 'board_lineage_delete_policy'
  ) THEN
    CREATE POLICY board_lineage_delete_policy ON public.board_lineage
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- ============================================================================
-- 5. public.tenant_entitlements + public.nebula_usage_ledger extension
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tenant_entitlements (
  tenant_id text PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_tier text NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'enterprise')),
  features_json jsonb NOT NULL DEFAULT '{"core_spaces":true,"serverless_notebooks":false,"nvidia_auto_ontology":false}'::jsonb,
  monthly_compute_budget_microcents bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_entitlements ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_entitlements' AND policyname = 'tenant_entitlements_select_policy'
  ) THEN
    CREATE POLICY tenant_entitlements_select_policy ON public.tenant_entitlements
      FOR SELECT
      USING (
        (SELECT private.is_tenant_owner(tenant_id))
        OR EXISTS (
          SELECT 1
          FROM public.spaces s
          WHERE s.tenant_id = tenant_entitlements.tenant_id
            AND (SELECT private.is_space_member(s.id))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_entitlements' AND policyname = 'tenant_entitlements_insert_policy'
  ) THEN
    CREATE POLICY tenant_entitlements_insert_policy ON public.tenant_entitlements
      FOR INSERT
      WITH CHECK ((SELECT private.is_tenant_owner(tenant_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_entitlements' AND policyname = 'tenant_entitlements_update_policy'
  ) THEN
    CREATE POLICY tenant_entitlements_update_policy ON public.tenant_entitlements
      FOR UPDATE
      USING ((SELECT private.is_tenant_owner(tenant_id)))
      WITH CHECK ((SELECT private.is_tenant_owner(tenant_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_entitlements' AND policyname = 'tenant_entitlements_delete_policy'
  ) THEN
    CREATE POLICY tenant_entitlements_delete_policy ON public.tenant_entitlements
      FOR DELETE
      USING ((SELECT private.is_tenant_owner(tenant_id)));
  END IF;
END $$;

ALTER TABLE public.nebula_usage_ledger
  ADD COLUMN IF NOT EXISTS compute_cpu_ms integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS compute_mem_mb_sec integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gpu_ms integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS artifact_uri text;

-- ============================================================================
-- 6. Service-role grants (conditional for Supabase vs plain PostgreSQL)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON TABLE public.space_blocks TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.petri_transitions TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_event_log TO service_role';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.space_event_log_event_seq_seq TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.asset_catalog TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.board_lineage TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.tenant_entitlements TO service_role';
  END IF;
END $$;
