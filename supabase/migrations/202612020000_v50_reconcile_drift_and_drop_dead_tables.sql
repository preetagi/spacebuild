-- ============================================================================
-- Migration: 202612020000_v50_reconcile_drift_and_drop_dead_tables.sql
-- Ticket: PK-00 — Pre-Build Hygiene, Broken-File Fixes & 20-Table Schema Reconciliation
-- Description:
--   1. Drop dead tables:
--      - public.connector_credentials
--      - workspace_private.google_connector_tokens
--      - workspace_private.google_oauth_states
--   2. Reconcile all 20 active runtime tables present in src/db/schema.ts without
--      prior SQL migrations:
--      - public.users
--      - 10 V4.2 space tables (space_record_links, space_record_attachments,
--        space_calendar_rules, space_reminders, space_record_comments,
--        space_review_schedules, space_review_history, space_time_sessions,
--        space_runtime_artifacts, space_runtime_runs)
--      - 9 V5 Nebula tables (nebula_requests, nebula_jobs, nebula_request_events,
--        nebula_context_grants, nebula_derived_context, nebula_confirmations,
--        nebula_routines, nebula_routine_runs, nebula_usage_ledger)
--   3. Enable Row-Level Security (RLS) and create idempotent policies on all 20
--      public tables so RLS coverage stays at 100% across public.
-- ============================================================================

-- 1. Drop dead tables
DROP TABLE IF EXISTS public.connector_credentials CASCADE;
DROP TABLE IF EXISTS workspace_private.google_connector_tokens CASCADE;
DROP TABLE IF EXISTS workspace_private.google_oauth_states CASCADE;

-- ============================================================================
-- 2. public.users (Firebase Auth -> Cloud SQL user profile & deterministic actor UUID)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.users (
  id serial PRIMARY KEY,
  uid text NOT NULL UNIQUE,
  actor_uuid uuid NOT NULL UNIQUE,
  email text,
  display_name text,
  photo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_email_idx
  ON public.users (email);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'users' AND policyname = 'users_select_policy'
  ) THEN
    CREATE POLICY users_select_policy ON public.users
      FOR SELECT
      USING (
        actor_uuid = (SELECT auth.uid())
        OR uid = (SELECT auth.uid())::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'users' AND policyname = 'users_insert_policy'
  ) THEN
    CREATE POLICY users_insert_policy ON public.users
      FOR INSERT
      WITH CHECK (
        actor_uuid = (SELECT auth.uid())
        OR uid = (SELECT auth.uid())::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'users' AND policyname = 'users_update_policy'
  ) THEN
    CREATE POLICY users_update_policy ON public.users
      FOR UPDATE
      USING (
        actor_uuid = (SELECT auth.uid())
        OR uid = (SELECT auth.uid())::text
      )
      WITH CHECK (
        actor_uuid = (SELECT auth.uid())
        OR uid = (SELECT auth.uid())::text
      );
  END IF;
END $$;

-- ============================================================================
-- 3. V4.2 Space Runtime Tables (10 tables)
-- ============================================================================

-- 3.1 space_record_links
CREATE TABLE IF NOT EXISTS public.space_record_links (
  id text PRIMARY KEY DEFAULT concat('lnk_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  source_entity_id text NOT NULL,
  source_record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  field_id text NOT NULL,
  target_entity_id text NOT NULL,
  target_record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS space_record_links_unique_edge_uidx
  ON public.space_record_links (space_id, source_record_id, field_id, target_record_id);

CREATE INDEX IF NOT EXISTS space_record_links_source_idx
  ON public.space_record_links (space_id, source_record_id, field_id);

CREATE INDEX IF NOT EXISTS space_record_links_target_idx
  ON public.space_record_links (space_id, target_record_id);

ALTER TABLE public.space_record_links ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_links' AND policyname = 'space_record_links_select_policy'
  ) THEN
    CREATE POLICY space_record_links_select_policy ON public.space_record_links
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_links' AND policyname = 'space_record_links_insert_policy'
  ) THEN
    CREATE POLICY space_record_links_insert_policy ON public.space_record_links
      FOR INSERT
      WITH CHECK (
        created_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_links' AND policyname = 'space_record_links_delete_policy'
  ) THEN
    CREATE POLICY space_record_links_delete_policy ON public.space_record_links
      FOR DELETE
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          created_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;
END $$;

-- 3.2 space_record_attachments
CREATE TABLE IF NOT EXISTS public.space_record_attachments (
  id text PRIMARY KEY DEFAULT concat('att_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  field_id text NOT NULL DEFAULT 'attachments',
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  content_base64 text,
  status text NOT NULL DEFAULT 'pending',
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS space_record_attachments_record_idx
  ON public.space_record_attachments (space_id, record_id, status);

CREATE INDEX IF NOT EXISTS space_record_attachments_space_quota_idx
  ON public.space_record_attachments (space_id, status);

ALTER TABLE public.space_record_attachments ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_attachments' AND policyname = 'space_record_attachments_select_policy'
  ) THEN
    CREATE POLICY space_record_attachments_select_policy ON public.space_record_attachments
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_attachments' AND policyname = 'space_record_attachments_insert_policy'
  ) THEN
    CREATE POLICY space_record_attachments_insert_policy ON public.space_record_attachments
      FOR INSERT
      WITH CHECK (
        uploaded_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_attachments' AND policyname = 'space_record_attachments_update_policy'
  ) THEN
    CREATE POLICY space_record_attachments_update_policy ON public.space_record_attachments
      FOR UPDATE
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          uploaded_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      )
      WITH CHECK (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          uploaded_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_attachments' AND policyname = 'space_record_attachments_delete_policy'
  ) THEN
    CREATE POLICY space_record_attachments_delete_policy ON public.space_record_attachments
      FOR DELETE
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          uploaded_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;
END $$;

-- 3.3 space_calendar_rules
CREATE TABLE IF NOT EXISTS public.space_calendar_rules (
  id text PRIMARY KEY DEFAULT concat('cal_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  rrule text NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  dtstart_utc timestamptz NOT NULL,
  exceptions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  overrides_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS space_calendar_rules_space_record_uidx
  ON public.space_calendar_rules (space_id, record_id);

CREATE INDEX IF NOT EXISTS space_calendar_rules_space_idx
  ON public.space_calendar_rules (space_id, entity_id);

ALTER TABLE public.space_calendar_rules ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_calendar_rules' AND policyname = 'space_calendar_rules_select_policy'
  ) THEN
    CREATE POLICY space_calendar_rules_select_policy ON public.space_calendar_rules
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_calendar_rules' AND policyname = 'space_calendar_rules_insert_policy'
  ) THEN
    CREATE POLICY space_calendar_rules_insert_policy ON public.space_calendar_rules
      FOR INSERT
      WITH CHECK (
        updated_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_calendar_rules' AND policyname = 'space_calendar_rules_update_policy'
  ) THEN
    CREATE POLICY space_calendar_rules_update_policy ON public.space_calendar_rules
      FOR UPDATE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])))
      WITH CHECK (
        updated_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_calendar_rules' AND policyname = 'space_calendar_rules_delete_policy'
  ) THEN
    CREATE POLICY space_calendar_rules_delete_policy ON public.space_calendar_rules
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- 3.4 space_reminders
CREATE TABLE IF NOT EXISTS public.space_reminders (
  id text PRIMARY KEY DEFAULT concat('rem_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  remind_at_utc timestamptz NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  opt_in boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'scheduled',
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS space_reminders_due_idx
  ON public.space_reminders (space_id, status, remind_at_utc);

CREATE INDEX IF NOT EXISTS space_reminders_actor_idx
  ON public.space_reminders (actor_user_id, status);

ALTER TABLE public.space_reminders ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_reminders' AND policyname = 'space_reminders_select_policy'
  ) THEN
    CREATE POLICY space_reminders_select_policy ON public.space_reminders
      FOR SELECT
      USING (
        actor_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_reminders' AND policyname = 'space_reminders_insert_policy'
  ) THEN
    CREATE POLICY space_reminders_insert_policy ON public.space_reminders
      FOR INSERT
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_reminders' AND policyname = 'space_reminders_update_policy'
  ) THEN
    CREATE POLICY space_reminders_update_policy ON public.space_reminders
      FOR UPDATE
      USING (
        actor_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id))
      )
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_reminders' AND policyname = 'space_reminders_delete_policy'
  ) THEN
    CREATE POLICY space_reminders_delete_policy ON public.space_reminders
      FOR DELETE
      USING (
        actor_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id))
      );
  END IF;
END $$;

-- 3.5 space_record_comments
CREATE TABLE IF NOT EXISTS public.space_record_comments (
  id text PRIMARY KEY DEFAULT concat('cmt_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  author_user_id uuid NOT NULL,
  author_name text NOT NULL,
  body text NOT NULL,
  moderation_status text NOT NULL DEFAULT 'visible',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS space_record_comments_record_created_idx
  ON public.space_record_comments (space_id, record_id, created_at);

ALTER TABLE public.space_record_comments ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_comments' AND policyname = 'space_record_comments_select_policy'
  ) THEN
    CREATE POLICY space_record_comments_select_policy ON public.space_record_comments
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_comments' AND policyname = 'space_record_comments_insert_policy'
  ) THEN
    CREATE POLICY space_record_comments_insert_policy ON public.space_record_comments
      FOR INSERT
      WITH CHECK (
        author_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_comments' AND policyname = 'space_record_comments_update_policy'
  ) THEN
    CREATE POLICY space_record_comments_update_policy ON public.space_record_comments
      FOR UPDATE
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          author_user_id = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      )
      WITH CHECK (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          author_user_id = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_record_comments' AND policyname = 'space_record_comments_delete_policy'
  ) THEN
    CREATE POLICY space_record_comments_delete_policy ON public.space_record_comments
      FOR DELETE
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          author_user_id = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;
END $$;

-- 3.6 space_review_schedules
CREATE TABLE IF NOT EXISTS public.space_review_schedules (
  id text PRIMARY KEY DEFAULT concat('rvs_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  schedule_version integer NOT NULL DEFAULT 1,
  interval_days integer NOT NULL DEFAULT 0,
  ease_factor numeric NOT NULL DEFAULT 2.5,
  repetitions integer NOT NULL DEFAULT 0,
  due_at_utc timestamptz NOT NULL DEFAULT now(),
  last_reviewed_at_utc timestamptz,
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS space_review_schedules_space_record_uidx
  ON public.space_review_schedules (space_id, record_id);

CREATE INDEX IF NOT EXISTS space_review_schedules_due_idx
  ON public.space_review_schedules (space_id, archived, due_at_utc);

ALTER TABLE public.space_review_schedules ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_review_schedules' AND policyname = 'space_review_schedules_select_policy'
  ) THEN
    CREATE POLICY space_review_schedules_select_policy ON public.space_review_schedules
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_review_schedules' AND policyname = 'space_review_schedules_insert_policy'
  ) THEN
    CREATE POLICY space_review_schedules_insert_policy ON public.space_review_schedules
      FOR INSERT
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_review_schedules' AND policyname = 'space_review_schedules_update_policy'
  ) THEN
    CREATE POLICY space_review_schedules_update_policy ON public.space_review_schedules
      FOR UPDATE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])))
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_review_schedules' AND policyname = 'space_review_schedules_delete_policy'
  ) THEN
    CREATE POLICY space_review_schedules_delete_policy ON public.space_review_schedules
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- 3.7 space_review_history
CREATE TABLE IF NOT EXISTS public.space_review_history (
  id text PRIMARY KEY DEFAULT concat('rvh_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text NOT NULL REFERENCES public.space_records(id) ON DELETE CASCADE,
  schedule_version integer NOT NULL DEFAULT 1,
  rating integer NOT NULL,
  prior_interval_days integer NOT NULL,
  next_interval_days integer NOT NULL,
  prior_ease numeric NOT NULL,
  next_ease numeric NOT NULL,
  next_due_at_utc timestamptz NOT NULL,
  reviewed_by uuid NOT NULL,
  reviewed_at_utc timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS space_review_history_record_idx
  ON public.space_review_history (space_id, record_id, reviewed_at_utc);

ALTER TABLE public.space_review_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_review_history' AND policyname = 'space_review_history_select_policy'
  ) THEN
    CREATE POLICY space_review_history_select_policy ON public.space_review_history
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_review_history' AND policyname = 'space_review_history_insert_policy'
  ) THEN
    CREATE POLICY space_review_history_insert_policy ON public.space_review_history
      FOR INSERT
      WITH CHECK (
        reviewed_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;
END $$;

-- 3.8 space_time_sessions
CREATE TABLE IF NOT EXISTS public.space_time_sessions (
  id text PRIMARY KEY DEFAULT concat('tms_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  record_id text REFERENCES public.space_records(id) ON DELETE SET NULL,
  actor_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active',
  started_at_utc timestamptz NOT NULL DEFAULT now(),
  stopped_at_utc timestamptz,
  elapsed_seconds integer NOT NULL DEFAULT 0,
  start_idempotency_key text,
  stop_idempotency_key text,
  correction_seconds integer,
  correction_note text,
  corrected_by uuid,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS space_time_sessions_start_idem_uidx
  ON public.space_time_sessions (space_id, start_idempotency_key)
  WHERE start_idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS space_time_sessions_actor_status_idx
  ON public.space_time_sessions (space_id, actor_user_id, status);

CREATE INDEX IF NOT EXISTS space_time_sessions_record_idx
  ON public.space_time_sessions (space_id, record_id, started_at_utc);

ALTER TABLE public.space_time_sessions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_time_sessions' AND policyname = 'space_time_sessions_select_policy'
  ) THEN
    CREATE POLICY space_time_sessions_select_policy ON public.space_time_sessions
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_time_sessions' AND policyname = 'space_time_sessions_insert_policy'
  ) THEN
    CREATE POLICY space_time_sessions_insert_policy ON public.space_time_sessions
      FOR INSERT
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_time_sessions' AND policyname = 'space_time_sessions_update_policy'
  ) THEN
    CREATE POLICY space_time_sessions_update_policy ON public.space_time_sessions
      FOR UPDATE
      USING (
        (
          actor_user_id = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
        OR (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      )
      WITH CHECK (
        (
          actor_user_id = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
        OR (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_time_sessions' AND policyname = 'space_time_sessions_delete_policy'
  ) THEN
    CREATE POLICY space_time_sessions_delete_policy ON public.space_time_sessions
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- 3.9 space_runtime_artifacts
CREATE TABLE IF NOT EXISTS public.space_runtime_artifacts (
  id text PRIMARY KEY DEFAULT concat('rta_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  source_code text NOT NULL,
  source_sha256 text NOT NULL,
  base_revision_id text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS space_runtime_artifacts_space_name_ver_uidx
  ON public.space_runtime_artifacts (space_id, name, version);

CREATE INDEX IF NOT EXISTS space_runtime_artifacts_space_created_idx
  ON public.space_runtime_artifacts (space_id, created_at);

ALTER TABLE public.space_runtime_artifacts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_artifacts' AND policyname = 'space_runtime_artifacts_select_policy'
  ) THEN
    CREATE POLICY space_runtime_artifacts_select_policy ON public.space_runtime_artifacts
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_artifacts' AND policyname = 'space_runtime_artifacts_insert_policy'
  ) THEN
    CREATE POLICY space_runtime_artifacts_insert_policy ON public.space_runtime_artifacts
      FOR INSERT
      WITH CHECK (
        created_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_artifacts' AND policyname = 'space_runtime_artifacts_update_policy'
  ) THEN
    CREATE POLICY space_runtime_artifacts_update_policy ON public.space_runtime_artifacts
      FOR UPDATE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_artifacts' AND policyname = 'space_runtime_artifacts_delete_policy'
  ) THEN
    CREATE POLICY space_runtime_artifacts_delete_policy ON public.space_runtime_artifacts
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- 3.10 space_runtime_runs
CREATE TABLE IF NOT EXISTS public.space_runtime_runs (
  id text PRIMARY KEY DEFAULT concat('rtr_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  artifact_id text NOT NULL REFERENCES public.space_runtime_artifacts(id) ON DELETE CASCADE,
  artifact_version integer NOT NULL,
  base_revision_id text NOT NULL,
  requested_by uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued',
  snapshot_sha256 text,
  snapshot_bytes integer NOT NULL DEFAULT 0,
  output_json jsonb,
  diff_json jsonb,
  diff_hash text,
  approval_status text NOT NULL DEFAULT 'none',
  approval_token_hash text,
  error_code text,
  error_message text,
  cancel_requested_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  snapshot_expires_at timestamptz NOT NULL,
  logs_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS space_runtime_runs_space_status_idx
  ON public.space_runtime_runs (space_id, status, created_at);

CREATE INDEX IF NOT EXISTS space_runtime_runs_requester_day_idx
  ON public.space_runtime_runs (requested_by, created_at);

ALTER TABLE public.space_runtime_runs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_runs' AND policyname = 'space_runtime_runs_select_policy'
  ) THEN
    CREATE POLICY space_runtime_runs_select_policy ON public.space_runtime_runs
      FOR SELECT
      USING (
        (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
        OR (
          requested_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_runs' AND policyname = 'space_runtime_runs_insert_policy'
  ) THEN
    CREATE POLICY space_runtime_runs_insert_policy ON public.space_runtime_runs
      FOR INSERT
      WITH CHECK (
        requested_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_runtime_runs' AND policyname = 'space_runtime_runs_update_policy'
  ) THEN
    CREATE POLICY space_runtime_runs_update_policy ON public.space_runtime_runs
      FOR UPDATE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;

-- ============================================================================
-- 4. V5 Personal Nebula Assistant Tables (9 tables)
-- ============================================================================

-- 4.1 nebula_requests
CREATE TABLE IF NOT EXISTS public.nebula_requests (
  id text PRIMARY KEY DEFAULT concat('nreq_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  client_request_key text NOT NULL,
  payload_hash text NOT NULL,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  base_revision_id text,
  committed_revision_id text,
  intent text NOT NULL DEFAULT 'answer',
  status text NOT NULL DEFAULT 'queued',
  prompt_text text NOT NULL,
  result_json jsonb,
  error_json jsonb,
  cancel_requested_at timestamptz,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS nebula_requests_actor_client_key_uidx
  ON public.nebula_requests (actor_user_id, client_request_key);

CREATE INDEX IF NOT EXISTS nebula_requests_actor_created_idx
  ON public.nebula_requests (actor_user_id, created_at);

CREATE INDEX IF NOT EXISTS nebula_requests_space_status_idx
  ON public.nebula_requests (space_id, status);

ALTER TABLE public.nebula_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_requests' AND policyname = 'nebula_requests_select_policy'
  ) THEN
    CREATE POLICY nebula_requests_select_policy ON public.nebula_requests
      FOR SELECT
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_requests' AND policyname = 'nebula_requests_insert_policy'
  ) THEN
    CREATE POLICY nebula_requests_insert_policy ON public.nebula_requests
      FOR INSERT
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_requests' AND policyname = 'nebula_requests_update_policy'
  ) THEN
    CREATE POLICY nebula_requests_update_policy ON public.nebula_requests
      FOR UPDATE
      USING (actor_user_id = (SELECT auth.uid()))
      WITH CHECK (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_requests' AND policyname = 'nebula_requests_delete_policy'
  ) THEN
    CREATE POLICY nebula_requests_delete_policy ON public.nebula_requests
      FOR DELETE
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- 4.2 nebula_jobs
CREATE TABLE IF NOT EXISTS public.nebula_jobs (
  id text PRIMARY KEY DEFAULT concat('njob_', replace(gen_random_uuid()::text, '-', '')),
  request_id text NOT NULL REFERENCES public.nebula_requests(id) ON DELETE CASCADE,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  queue_lane text NOT NULL DEFAULT 'interactive',
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  lease_owner text,
  lease_generation integer NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  attempt integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  dedup_key text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  checkpoint_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  result_json jsonb,
  error_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS nebula_jobs_dedup_key_uidx
  ON public.nebula_jobs (dedup_key)
  WHERE dedup_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS nebula_jobs_lane_status_next_idx
  ON public.nebula_jobs (queue_lane, status, next_run_at);

CREATE INDEX IF NOT EXISTS nebula_jobs_request_idx
  ON public.nebula_jobs (request_id);

CREATE INDEX IF NOT EXISTS nebula_jobs_lease_exp_idx
  ON public.nebula_jobs (status, lease_expires_at)
  WHERE status IN ('leased', 'running');

ALTER TABLE public.nebula_jobs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_jobs' AND policyname = 'nebula_jobs_select_policy'
  ) THEN
    CREATE POLICY nebula_jobs_select_policy ON public.nebula_jobs
      FOR SELECT
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_jobs' AND policyname = 'nebula_jobs_insert_policy'
  ) THEN
    CREATE POLICY nebula_jobs_insert_policy ON public.nebula_jobs
      FOR INSERT
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_jobs' AND policyname = 'nebula_jobs_update_policy'
  ) THEN
    CREATE POLICY nebula_jobs_update_policy ON public.nebula_jobs
      FOR UPDATE
      USING (actor_user_id = (SELECT auth.uid()))
      WITH CHECK (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_jobs' AND policyname = 'nebula_jobs_delete_policy'
  ) THEN
    CREATE POLICY nebula_jobs_delete_policy ON public.nebula_jobs
      FOR DELETE
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- 4.3 nebula_request_events
CREATE TABLE IF NOT EXISTS public.nebula_request_events (
  id text PRIMARY KEY DEFAULT concat('nevt_', replace(gen_random_uuid()::text, '-', '')),
  request_id text NOT NULL REFERENCES public.nebula_requests(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  event_type text NOT NULL,
  stage text NOT NULL DEFAULT 'acknowledged',
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS nebula_request_events_req_seq_uidx
  ON public.nebula_request_events (request_id, seq);

CREATE INDEX IF NOT EXISTS nebula_request_events_req_created_idx
  ON public.nebula_request_events (request_id, created_at);

ALTER TABLE public.nebula_request_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_request_events' AND policyname = 'nebula_request_events_select_policy'
  ) THEN
    CREATE POLICY nebula_request_events_select_policy ON public.nebula_request_events
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1
          FROM public.nebula_requests nr
          WHERE nr.id = nebula_request_events.request_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_request_events' AND policyname = 'nebula_request_events_insert_policy'
  ) THEN
    CREATE POLICY nebula_request_events_insert_policy ON public.nebula_request_events
      FOR INSERT
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.nebula_requests nr
          WHERE nr.id = nebula_request_events.request_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
      );
  END IF;
END $$;

-- 4.4 nebula_context_grants
CREATE TABLE IF NOT EXISTS public.nebula_context_grants (
  id text PRIMARY KEY DEFAULT concat('ngrt_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL,
  recipient_user_id uuid NOT NULL,
  owner_share_enabled boolean NOT NULL DEFAULT true,
  recipient_assistant_enabled boolean NOT NULL DEFAULT true,
  revoked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS nebula_context_grants_space_recipient_uidx
  ON public.nebula_context_grants (space_id, recipient_user_id);

CREATE INDEX IF NOT EXISTS nebula_context_grants_recipient_idx
  ON public.nebula_context_grants (recipient_user_id);

ALTER TABLE public.nebula_context_grants ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_context_grants' AND policyname = 'nebula_context_grants_select_policy'
  ) THEN
    CREATE POLICY nebula_context_grants_select_policy ON public.nebula_context_grants
      FOR SELECT
      USING (
        owner_user_id = (SELECT auth.uid())
        OR recipient_user_id = (SELECT auth.uid())
        OR (SELECT private.is_space_member(space_id, ARRAY['owner']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_context_grants' AND policyname = 'nebula_context_grants_insert_policy'
  ) THEN
    CREATE POLICY nebula_context_grants_insert_policy ON public.nebula_context_grants
      FOR INSERT
      WITH CHECK (
        owner_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_context_grants' AND policyname = 'nebula_context_grants_update_policy'
  ) THEN
    CREATE POLICY nebula_context_grants_update_policy ON public.nebula_context_grants
      FOR UPDATE
      USING (
        (owner_user_id = (SELECT auth.uid()) AND (SELECT private.is_space_member(space_id, ARRAY['owner'])))
        OR (recipient_user_id = (SELECT auth.uid()) AND (SELECT private.is_space_member(space_id)))
      )
      WITH CHECK (
        (owner_user_id = (SELECT auth.uid()) AND (SELECT private.is_space_member(space_id, ARRAY['owner'])))
        OR (recipient_user_id = (SELECT auth.uid()) AND (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_context_grants' AND policyname = 'nebula_context_grants_delete_policy'
  ) THEN
    CREATE POLICY nebula_context_grants_delete_policy ON public.nebula_context_grants
      FOR DELETE
      USING (
        owner_user_id = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner']))
      );
  END IF;
END $$;

-- 4.5 nebula_derived_context
CREATE TABLE IF NOT EXISTS public.nebula_derived_context (
  id text PRIMARY KEY DEFAULT concat('nctx_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  source_space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  source_record_id text,
  ownership_kind text NOT NULL DEFAULT 'user_preference',
  summary_text text NOT NULL,
  provenance_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  invalidated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nebula_derived_context_user_active_idx
  ON public.nebula_derived_context (user_id, invalidated_at);

CREATE INDEX IF NOT EXISTS nebula_derived_context_source_space_idx
  ON public.nebula_derived_context (source_space_id, user_id);

ALTER TABLE public.nebula_derived_context ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_derived_context' AND policyname = 'nebula_derived_context_select_policy'
  ) THEN
    CREATE POLICY nebula_derived_context_select_policy ON public.nebula_derived_context
      FOR SELECT
      USING (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_derived_context' AND policyname = 'nebula_derived_context_insert_policy'
  ) THEN
    CREATE POLICY nebula_derived_context_insert_policy ON public.nebula_derived_context
      FOR INSERT
      WITH CHECK (
        user_id = (SELECT auth.uid())
        AND (source_space_id IS NULL OR (SELECT private.is_space_member(source_space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_derived_context' AND policyname = 'nebula_derived_context_update_policy'
  ) THEN
    CREATE POLICY nebula_derived_context_update_policy ON public.nebula_derived_context
      FOR UPDATE
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_derived_context' AND policyname = 'nebula_derived_context_delete_policy'
  ) THEN
    CREATE POLICY nebula_derived_context_delete_policy ON public.nebula_derived_context
      FOR DELETE
      USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- 4.6 nebula_confirmations
CREATE TABLE IF NOT EXISTS public.nebula_confirmations (
  id text PRIMARY KEY DEFAULT concat('ncfm_', replace(gen_random_uuid()::text, '-', '')),
  request_id text NOT NULL REFERENCES public.nebula_requests(id) ON DELETE CASCADE,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  action_kind text NOT NULL,
  target_ref text NOT NULL,
  payload_hash text NOT NULL,
  permission_snapshot_hash text NOT NULL,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nebula_confirmations_actor_status_idx
  ON public.nebula_confirmations (actor_user_id, status);

CREATE INDEX IF NOT EXISTS nebula_confirmations_request_idx
  ON public.nebula_confirmations (request_id);

ALTER TABLE public.nebula_confirmations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_confirmations' AND policyname = 'nebula_confirmations_select_policy'
  ) THEN
    CREATE POLICY nebula_confirmations_select_policy ON public.nebula_confirmations
      FOR SELECT
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_confirmations' AND policyname = 'nebula_confirmations_insert_policy'
  ) THEN
    CREATE POLICY nebula_confirmations_insert_policy ON public.nebula_confirmations
      FOR INSERT
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_confirmations' AND policyname = 'nebula_confirmations_update_policy'
  ) THEN
    CREATE POLICY nebula_confirmations_update_policy ON public.nebula_confirmations
      FOR UPDATE
      USING (actor_user_id = (SELECT auth.uid()))
      WITH CHECK (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_confirmations' AND policyname = 'nebula_confirmations_delete_policy'
  ) THEN
    CREATE POLICY nebula_confirmations_delete_policy ON public.nebula_confirmations
      FOR DELETE
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- 4.7 nebula_routines
CREATE TABLE IF NOT EXISTS public.nebula_routines (
  id text PRIMARY KEY DEFAULT concat('nrtn_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  name text NOT NULL,
  purpose text NOT NULL,
  schedule_expr text NOT NULL DEFAULT 'FREQ=DAILY;BYHOUR=9',
  timezone text NOT NULL DEFAULT 'UTC',
  enabled boolean NOT NULL DEFAULT false,
  notification_channel text NOT NULL DEFAULT 'in_app',
  last_run_at timestamptz,
  next_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nebula_routines_actor_enabled_idx
  ON public.nebula_routines (actor_user_id, enabled);

CREATE INDEX IF NOT EXISTS nebula_routines_space_idx
  ON public.nebula_routines (space_id);

ALTER TABLE public.nebula_routines ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_routines' AND policyname = 'nebula_routines_select_policy'
  ) THEN
    CREATE POLICY nebula_routines_select_policy ON public.nebula_routines
      FOR SELECT
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_routines' AND policyname = 'nebula_routines_insert_policy'
  ) THEN
    CREATE POLICY nebula_routines_insert_policy ON public.nebula_routines
      FOR INSERT
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_routines' AND policyname = 'nebula_routines_update_policy'
  ) THEN
    CREATE POLICY nebula_routines_update_policy ON public.nebula_routines
      FOR UPDATE
      USING (actor_user_id = (SELECT auth.uid()))
      WITH CHECK (
        actor_user_id = (SELECT auth.uid())
        AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_routines' AND policyname = 'nebula_routines_delete_policy'
  ) THEN
    CREATE POLICY nebula_routines_delete_policy ON public.nebula_routines
      FOR DELETE
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- 4.8 nebula_routine_runs
CREATE TABLE IF NOT EXISTS public.nebula_routine_runs (
  id text PRIMARY KEY DEFAULT concat('nrrn_', replace(gen_random_uuid()::text, '-', '')),
  routine_id text NOT NULL REFERENCES public.nebula_routines(id) ON DELETE CASCADE,
  request_id text REFERENCES public.nebula_requests(id) ON DELETE SET NULL,
  scheduled_for_utc timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  outcome_json jsonb,
  error_text text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS nebula_routine_runs_routine_occ_uidx
  ON public.nebula_routine_runs (routine_id, scheduled_for_utc);

CREATE INDEX IF NOT EXISTS nebula_routine_runs_routine_created_idx
  ON public.nebula_routine_runs (routine_id, created_at);

ALTER TABLE public.nebula_routine_runs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_routine_runs' AND policyname = 'nebula_routine_runs_select_policy'
  ) THEN
    CREATE POLICY nebula_routine_runs_select_policy ON public.nebula_routine_runs
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1
          FROM public.nebula_routines nr
          WHERE nr.id = nebula_routine_runs.routine_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_routine_runs' AND policyname = 'nebula_routine_runs_insert_policy'
  ) THEN
    CREATE POLICY nebula_routine_runs_insert_policy ON public.nebula_routine_runs
      FOR INSERT
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.nebula_routines nr
          WHERE nr.id = nebula_routine_runs.routine_id
            AND nr.actor_user_id = (SELECT auth.uid())
        )
      );
  END IF;
END $$;

-- 4.9 nebula_usage_ledger
CREATE TABLE IF NOT EXISTS public.nebula_usage_ledger (
  id text PRIMARY KEY DEFAULT concat('nusg_', replace(gen_random_uuid()::text, '-', '')),
  request_id text NOT NULL REFERENCES public.nebula_requests(id) ON DELETE CASCADE,
  job_id text REFERENCES public.nebula_jobs(id) ON DELETE SET NULL,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  intent text NOT NULL,
  provider text NOT NULL,
  model_id text NOT NULL,
  pricing_version text NOT NULL DEFAULT 'v1-2026-11',
  pricing_status text NOT NULL DEFAULT 'unknown',
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_microcents bigint NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  outcome text NOT NULL DEFAULT 'succeeded',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nebula_usage_ledger_request_idx
  ON public.nebula_usage_ledger (request_id);

CREATE INDEX IF NOT EXISTS nebula_usage_ledger_intent_created_idx
  ON public.nebula_usage_ledger (intent, created_at);

CREATE INDEX IF NOT EXISTS nebula_usage_ledger_actor_created_idx
  ON public.nebula_usage_ledger (actor_user_id, created_at);

ALTER TABLE public.nebula_usage_ledger ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_usage_ledger' AND policyname = 'nebula_usage_ledger_select_policy'
  ) THEN
    CREATE POLICY nebula_usage_ledger_select_policy ON public.nebula_usage_ledger
      FOR SELECT
      USING (actor_user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_usage_ledger' AND policyname = 'nebula_usage_ledger_insert_policy'
  ) THEN
    CREATE POLICY nebula_usage_ledger_insert_policy ON public.nebula_usage_ledger
      FOR INSERT
      WITH CHECK (actor_user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- ============================================================================
-- 5. Service-role grants (conditional for Supabase vs plain PostgreSQL)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON TABLE public.users TO service_role';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.users_id_seq TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_record_links TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_record_attachments TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_calendar_rules TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_reminders TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_record_comments TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_review_schedules TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_review_history TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_time_sessions TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_runtime_artifacts TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.space_runtime_runs TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_requests TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_jobs TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_request_events TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_context_grants TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_derived_context TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_confirmations TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_routines TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_routine_runs TO service_role';
    EXECUTE 'GRANT ALL ON TABLE public.nebula_usage_ledger TO service_role';
  END IF;
END $$;
