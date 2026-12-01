-- Space Mango v3.1 Multi-Tenant Postgres Schema & Row-Level Security
-- Idempotent migration for Postgres 15+ / Supabase

CREATE SCHEMA IF NOT EXISTS private;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END
$$;

-- ============================================================================
-- 1. tenants
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tenants (
  id text PRIMARY KEY DEFAULT concat('ten_', replace(gen_random_uuid()::text, '-', '')),
  kind text NOT NULL CHECK (kind IN ('personal', 'org')),
  name text NOT NULL,
  owner_user_id uuid NOT NULL,
  plan_tier text NOT NULL DEFAULT 'free',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tenants_owner_user_id_idx
  ON public.tenants (owner_user_id);

-- ============================================================================
-- 2. spaces
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.spaces (
  id text PRIMARY KEY DEFAULT concat('spc_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  icon text NOT NULL DEFAULT 'sparkles',
  theme text NOT NULL DEFAULT 'mango',
  published_revision_id text,
  draft_revision_id text,
  archived_at timestamptz,
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS spaces_tenant_id_idx
  ON public.spaces (tenant_id);

CREATE INDEX IF NOT EXISTS spaces_created_by_idx
  ON public.spaces (created_by);

CREATE INDEX IF NOT EXISTS spaces_published_revision_id_idx
  ON public.spaces (published_revision_id);

CREATE INDEX IF NOT EXISTS spaces_draft_revision_id_idx
  ON public.spaces (draft_revision_id);

-- ============================================================================
-- 3. space_revisions
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.space_revisions (
  id text PRIMARY KEY DEFAULT concat('rev_', replace(gen_random_uuid()::text, '-', '')),
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  revision_number integer NOT NULL CHECK (revision_number >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  document_json jsonb NOT NULL,
  created_by uuid NOT NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, revision_number)
);

CREATE INDEX IF NOT EXISTS space_revisions_space_id_status_idx
  ON public.space_revisions (space_id, status);

CREATE INDEX IF NOT EXISTS space_revisions_created_by_idx
  ON public.space_revisions (created_by);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'spaces_published_revision_id_fkey'
  ) THEN
    ALTER TABLE public.spaces
      ADD CONSTRAINT spaces_published_revision_id_fkey
      FOREIGN KEY (published_revision_id)
      REFERENCES public.space_revisions(id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'spaces_draft_revision_id_fkey'
  ) THEN
    ALTER TABLE public.spaces
      ADD CONSTRAINT spaces_draft_revision_id_fkey
      FOREIGN KEY (draft_revision_id)
      REFERENCES public.space_revisions(id)
      ON DELETE SET NULL;
  END IF;
END
$$;

-- ============================================================================
-- 4. space_members
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.space_members (
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'member', 'viewer')),
  invited_by uuid,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);

CREATE INDEX IF NOT EXISTS space_members_user_id_space_id_idx
  ON public.space_members (user_id, space_id);

CREATE INDEX IF NOT EXISTS space_members_invited_by_idx
  ON public.space_members (invited_by);

-- ============================================================================
-- 5. card_permissions
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.card_permissions (
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  card_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'member', 'viewer')),
  access text NOT NULL CHECK (access IN ('none', 'view', 'use', 'shape')),
  PRIMARY KEY (space_id, card_id, role)
);

CREATE INDEX IF NOT EXISTS card_permissions_space_id_role_idx
  ON public.card_permissions (space_id, role);

-- ============================================================================
-- 6. share_links
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.share_links (
  id text PRIMARY KEY DEFAULT concat('shl_', replace(gen_random_uuid()::text, '-', '')),
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  card_id text,
  token_hash text NOT NULL UNIQUE,
  access text NOT NULL CHECK (access IN ('view', 'use', 'shape')),
  remixable boolean NOT NULL DEFAULT false,
  requires_auth boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  revoked_at timestamptz,
  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS share_links_space_id_idx
  ON public.share_links (space_id);

CREATE INDEX IF NOT EXISTS share_links_created_by_idx
  ON public.share_links (created_by);

-- ============================================================================
-- 7. space_entities
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.space_entities (
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  slug text NOT NULL,
  schema_json jsonb NOT NULL,
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, entity_id)
);

CREATE INDEX IF NOT EXISTS space_entities_space_id_slug_idx
  ON public.space_entities (space_id, slug);

-- ============================================================================
-- 8. space_records
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.space_records (
  id text PRIMARY KEY DEFAULT concat('rec_', replace(gen_random_uuid()::text, '-', '')),
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  values_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  retained_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  record_version integer NOT NULL DEFAULT 1 CHECK (record_version >= 1),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT space_records_space_entity_fkey
    FOREIGN KEY (space_id, entity_id)
    REFERENCES public.space_entities(space_id, entity_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS space_records_space_id_entity_id_idx
  ON public.space_records (space_id, entity_id);

CREATE INDEX IF NOT EXISTS space_records_active_lookup_idx
  ON public.space_records (space_id, entity_id, updated_at DESC)
  WHERE archived = false;

CREATE INDEX IF NOT EXISTS space_records_values_gin_idx
  ON public.space_records USING gin (values_json jsonb_path_ops);

CREATE INDEX IF NOT EXISTS space_records_created_by_idx
  ON public.space_records (created_by);

CREATE INDEX IF NOT EXISTS space_records_updated_by_idx
  ON public.space_records (updated_by);

-- ============================================================================
-- 9. card_reactions
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.card_reactions (
  id text PRIMARY KEY DEFAULT concat('rxn_', replace(gen_random_uuid()::text, '-', '')),
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  card_id text NOT NULL,
  record_id text REFERENCES public.space_records(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS card_reactions_space_id_card_id_idx
  ON public.card_reactions (space_id, card_id);

CREATE INDEX IF NOT EXISTS card_reactions_record_id_idx
  ON public.card_reactions (record_id);

CREATE INDEX IF NOT EXISTS card_reactions_user_id_idx
  ON public.card_reactions (user_id);

-- ============================================================================
-- 10. user_desk_state
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_desk_state (
  user_id uuid NOT NULL,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  open_card_ids text[] NOT NULL DEFAULT '{}'::text[],
  active_view_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, space_id)
);

CREATE INDEX IF NOT EXISTS user_desk_state_space_id_idx
  ON public.user_desk_state (space_id);

-- ============================================================================
-- 11. nebula_threads
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.nebula_threads (
  id text PRIMARY KEY DEFAULT concat('thr_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('personal', 'space_session')),
  space_id text REFERENCES public.spaces(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New Chat',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nebula_threads_space_session_requires_space_chk
    CHECK (scope = 'personal' OR space_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS nebula_threads_tenant_id_idx
  ON public.nebula_threads (tenant_id);

CREATE INDEX IF NOT EXISTS nebula_threads_owner_user_id_idx
  ON public.nebula_threads (owner_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS nebula_threads_space_id_idx
  ON public.nebula_threads (space_id);

-- ============================================================================
-- 12. nebula_messages
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.nebula_messages (
  id text PRIMARY KEY DEFAULT concat('msg_', replace(gen_random_uuid()::text, '-', '')),
  thread_id text NOT NULL REFERENCES public.nebula_threads(id) ON DELETE CASCADE,
  sequence bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
  author_user_id uuid,
  active_space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  open_card_ids text[] NOT NULL DEFAULT '{}'::text[],
  context_snapshot_hash text,
  content text NOT NULL,
  openui_blocks jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thread_id, sequence)
);

CREATE INDEX IF NOT EXISTS nebula_messages_thread_id_sequence_idx
  ON public.nebula_messages (thread_id, sequence);

CREATE INDEX IF NOT EXISTS nebula_messages_author_user_id_idx
  ON public.nebula_messages (author_user_id);

CREATE INDEX IF NOT EXISTS nebula_messages_active_space_id_idx
  ON public.nebula_messages (active_space_id);

-- ============================================================================
-- 13. tasks
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tasks (
  id text PRIMARY KEY DEFAULT concat('tsk_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('approval', 'ai_button', 'sandbox_job', 'mcp_write')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'awaiting_approval', 'running', 'completed', 'rejected', 'failed')),
  rule_id text,
  approver_role text CHECK (approver_role IS NULL OR approver_role IN ('owner', 'editor', 'member', 'viewer')),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text UNIQUE,
  requested_by uuid NOT NULL,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  receipt_json jsonb,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tasks_tenant_id_idx
  ON public.tasks (tenant_id);

CREATE INDEX IF NOT EXISTS tasks_space_id_status_idx
  ON public.tasks (space_id, status);

CREATE INDEX IF NOT EXISTS tasks_requested_by_idx
  ON public.tasks (requested_by);

CREATE INDEX IF NOT EXISTS tasks_decided_by_idx
  ON public.tasks (decided_by);

-- ============================================================================
-- 14. connector_credentials
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.connector_credentials (
  id text PRIMARY KEY DEFAULT concat('con_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('user', 'space')),
  scope_id text NOT NULL,
  provider_id text NOT NULL,
  mcp_server_url text,
  payload_enc text NOT NULL,
  key_version integer NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS connector_credentials_tenant_id_idx
  ON public.connector_credentials (tenant_id);

CREATE INDEX IF NOT EXISTS connector_credentials_scope_idx
  ON public.connector_credentials (scope, scope_id);

-- ============================================================================
-- 15. memory_episodes (pgvector guarded, jsonb fallback)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.memory_episodes (
  id text PRIMARY KEY DEFAULT concat('mem_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text REFERENCES public.spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  content text NOT NULL,
  graphiti_status text NOT NULL DEFAULT 'pending'
    CHECK (graphiti_status IN ('pending', 'indexed', 'failed')),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'memory_episodes'
      AND column_name = 'embedding'
  ) THEN
    IF to_regtype('vector') IS NOT NULL THEN
      EXECUTE 'ALTER TABLE public.memory_episodes ADD COLUMN embedding vector(1536)';
    ELSE
      EXECUTE 'ALTER TABLE public.memory_episodes ADD COLUMN embedding jsonb';
    END IF;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS memory_episodes_tenant_id_idx
  ON public.memory_episodes (tenant_id);

CREATE INDEX IF NOT EXISTS memory_episodes_space_id_idx
  ON public.memory_episodes (space_id);

CREATE INDEX IF NOT EXISTS memory_episodes_user_id_created_at_idx
  ON public.memory_episodes (user_id, created_at DESC);

-- ============================================================================
-- 16. ai_usage_ledger
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ai_usage_ledger (
  id text PRIMARY KEY DEFAULT concat('usg_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  purpose text NOT NULL,
  model text NOT NULL,
  prompt_tokens integer NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
  completion_tokens integer NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
  cost_microcents bigint NOT NULL DEFAULT 0 CHECK (cost_microcents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_usage_ledger_tenant_id_created_at_idx
  ON public.ai_usage_ledger (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS ai_usage_ledger_space_id_created_at_idx
  ON public.ai_usage_ledger (space_id, created_at DESC);

CREATE INDEX IF NOT EXISTS ai_usage_ledger_user_id_idx
  ON public.ai_usage_ledger (user_id);

-- ============================================================================
-- 17. audit_logs
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id text PRIMARY KEY DEFAULT concat('aud_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  actor_user_id uuid,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_tenant_id_created_at_idx
  ON public.audit_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_space_id_created_at_idx
  ON public.audit_logs (space_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_user_id_idx
  ON public.audit_logs (actor_user_id);

-- ============================================================================
-- RLS Helper Functions (SECURITY DEFINER in private schema, no recursion)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.is_tenant_owner(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenants t
    WHERE t.id = p_tenant_id
      AND t.owner_user_id = (SELECT auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION private.space_role(p_space_id text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.role
  FROM public.space_members sm
  WHERE sm.space_id = p_space_id
    AND sm.user_id = (SELECT auth.uid())
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_space_member(
  p_space_id text,
  p_roles text[] DEFAULT ARRAY['owner', 'editor', 'member', 'viewer']
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.space_members sm
    WHERE sm.space_id = p_space_id
      AND sm.user_id = (SELECT auth.uid())
      AND sm.role = ANY(p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION private.can_access_card(
  p_space_id text,
  p_card_id text,
  p_min_access text DEFAULT 'view'
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH caller_role AS (
    SELECT sm.role
    FROM public.space_members sm
    WHERE sm.space_id = p_space_id
      AND sm.user_id = (SELECT auth.uid())
    LIMIT 1
  ),
  effective AS (
    SELECT COALESCE(
      (
        SELECT cp.access
        FROM public.card_permissions cp
        CROSS JOIN caller_role cr
        WHERE cp.space_id = p_space_id
          AND cp.card_id = p_card_id
          AND cp.role = cr.role
      ),
      CASE
        WHEN (SELECT role FROM caller_role) = 'owner' THEN 'shape'
        ELSE 'none'
      END
    ) AS access_level
  )
  SELECT EXISTS (
    SELECT 1
    FROM caller_role cr
    CROSS JOIN effective e
    WHERE CASE e.access_level
      WHEN 'shape' THEN 3
      WHEN 'use' THEN 2
      WHEN 'view' THEN 1
      ELSE 0
    END >= CASE p_min_access
      WHEN 'shape' THEN 3
      WHEN 'use' THEN 2
      WHEN 'view' THEN 1
      ELSE 4
    END
  );
$$;

CREATE OR REPLACE FUNCTION private.can_access_thread(p_thread_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.nebula_threads nt
    WHERE nt.id = p_thread_id
      AND (
        (nt.scope = 'personal' AND nt.owner_user_id = (SELECT auth.uid()))
        OR (
          nt.scope = 'space_session'
          AND nt.space_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.space_members sm
            WHERE sm.space_id = nt.space_id
              AND sm.user_id = (SELECT auth.uid())
          )
        )
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION private.is_tenant_owner(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.space_role(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.is_space_member(text, text[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.can_access_card(text, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.can_access_thread(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA private FROM anon';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION private.is_tenant_owner(text) FROM anon';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION private.space_role(text) FROM anon';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION private.is_space_member(text, text[]) FROM anon';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION private.can_access_card(text, text, text) FROM anon';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION private.can_access_thread(text) FROM anon';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA private TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION private.is_tenant_owner(text) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION private.space_role(text) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION private.is_space_member(text, text[]) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION private.can_access_card(text, text, text) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION private.can_access_thread(text) TO authenticated';
  END IF;
END
$$;

-- ============================================================================
-- Enable Row-Level Security on All 17 Tables
-- ============================================================================
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_desk_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nebula_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nebula_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connector_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- RLS Policies (Idempotent: DROP POLICY IF EXISTS + CREATE POLICY)
-- ============================================================================

-- 1. tenants
DROP POLICY IF EXISTS tenants_select_policy ON public.tenants;
CREATE POLICY tenants_select_policy ON public.tenants
  FOR SELECT
  USING (
    owner_user_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.spaces s
      WHERE s.tenant_id = tenants.id
        AND (SELECT private.is_space_member(s.id))
    )
  );

DROP POLICY IF EXISTS tenants_insert_policy ON public.tenants;
CREATE POLICY tenants_insert_policy ON public.tenants
  FOR INSERT
  WITH CHECK (owner_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS tenants_update_policy ON public.tenants;
CREATE POLICY tenants_update_policy ON public.tenants
  FOR UPDATE
  USING (owner_user_id = (SELECT auth.uid()))
  WITH CHECK (owner_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS tenants_delete_policy ON public.tenants;
CREATE POLICY tenants_delete_policy ON public.tenants
  FOR DELETE
  USING (owner_user_id = (SELECT auth.uid()));

-- 2. spaces
DROP POLICY IF EXISTS spaces_select_policy ON public.spaces;
CREATE POLICY spaces_select_policy ON public.spaces
  FOR SELECT
  USING (
    (SELECT private.is_space_member(id))
    OR (SELECT private.is_tenant_owner(tenant_id))
  );

DROP POLICY IF EXISTS spaces_insert_policy ON public.spaces;
CREATE POLICY spaces_insert_policy ON public.spaces
  FOR INSERT
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (SELECT private.is_tenant_owner(tenant_id))
  );

DROP POLICY IF EXISTS spaces_update_policy ON public.spaces;
CREATE POLICY spaces_update_policy ON public.spaces
  FOR UPDATE
  USING ((SELECT private.is_space_member(id, ARRAY['owner', 'editor'])))
  WITH CHECK ((SELECT private.is_space_member(id, ARRAY['owner', 'editor'])));

DROP POLICY IF EXISTS spaces_delete_policy ON public.spaces;
CREATE POLICY spaces_delete_policy ON public.spaces
  FOR DELETE
  USING ((SELECT private.is_space_member(id, ARRAY['owner'])));

-- 3. space_revisions
DROP POLICY IF EXISTS space_revisions_select_policy ON public.space_revisions;
CREATE POLICY space_revisions_select_policy ON public.space_revisions
  FOR SELECT
  USING (
    (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
    OR (
      status = 'published'
      AND (SELECT private.is_space_member(space_id, ARRAY['member', 'viewer']))
    )
  );

DROP POLICY IF EXISTS space_revisions_insert_policy ON public.space_revisions;
CREATE POLICY space_revisions_insert_policy ON public.space_revisions
  FOR INSERT
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
  );

DROP POLICY IF EXISTS space_revisions_update_policy ON public.space_revisions;
CREATE POLICY space_revisions_update_policy ON public.space_revisions
  FOR UPDATE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

-- 4. space_members
DROP POLICY IF EXISTS space_members_select_policy ON public.space_members;
CREATE POLICY space_members_select_policy ON public.space_members
  FOR SELECT
  USING ((SELECT private.is_space_member(space_id)));

DROP POLICY IF EXISTS space_members_insert_policy ON public.space_members;
CREATE POLICY space_members_insert_policy ON public.space_members
  FOR INSERT
  WITH CHECK (
    (SELECT private.is_space_member(space_id, ARRAY['owner']))
    OR (
      user_id = (SELECT auth.uid())
      AND role = 'owner'
      AND EXISTS (
        SELECT 1
        FROM public.spaces s
        WHERE s.id = space_members.space_id
          AND (SELECT private.is_tenant_owner(s.tenant_id))
      )
    )
  );

DROP POLICY IF EXISTS space_members_update_policy ON public.space_members;
CREATE POLICY space_members_update_policy ON public.space_members
  FOR UPDATE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner'])));

DROP POLICY IF EXISTS space_members_delete_policy ON public.space_members;
CREATE POLICY space_members_delete_policy ON public.space_members
  FOR DELETE
  USING (
    (SELECT private.is_space_member(space_id, ARRAY['owner']))
    OR user_id = (SELECT auth.uid())
  );

-- 5. card_permissions (private owner-only cards remain hidden from lower roles)
DROP POLICY IF EXISTS card_permissions_select_policy ON public.card_permissions;
CREATE POLICY card_permissions_select_policy ON public.card_permissions
  FOR SELECT
  USING (
    (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
    OR (
      (SELECT private.space_role(space_id)) = role
      AND access <> 'none'
    )
  );

DROP POLICY IF EXISTS card_permissions_insert_policy ON public.card_permissions;
CREATE POLICY card_permissions_insert_policy ON public.card_permissions
  FOR INSERT
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

DROP POLICY IF EXISTS card_permissions_update_policy ON public.card_permissions;
CREATE POLICY card_permissions_update_policy ON public.card_permissions
  FOR UPDATE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

DROP POLICY IF EXISTS card_permissions_delete_policy ON public.card_permissions;
CREATE POLICY card_permissions_delete_policy ON public.card_permissions
  FOR DELETE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

-- 6. share_links
DROP POLICY IF EXISTS share_links_manage_policy ON public.share_links;
CREATE POLICY share_links_manage_policy ON public.share_links
  FOR ALL
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

-- 7. space_entities
DROP POLICY IF EXISTS space_entities_select_policy ON public.space_entities;
CREATE POLICY space_entities_select_policy ON public.space_entities
  FOR SELECT
  USING ((SELECT private.is_space_member(space_id)));

DROP POLICY IF EXISTS space_entities_write_policy ON public.space_entities;
CREATE POLICY space_entities_write_policy ON public.space_entities
  FOR ALL
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

-- 8. space_records
DROP POLICY IF EXISTS space_records_select_policy ON public.space_records;
CREATE POLICY space_records_select_policy ON public.space_records
  FOR SELECT
  USING ((SELECT private.is_space_member(space_id)));

DROP POLICY IF EXISTS space_records_insert_policy ON public.space_records;
CREATE POLICY space_records_insert_policy ON public.space_records
  FOR INSERT
  WITH CHECK (
    (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
    AND (created_by IS NULL OR created_by = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS space_records_update_policy ON public.space_records;
CREATE POLICY space_records_update_policy ON public.space_records
  FOR UPDATE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member'])));

DROP POLICY IF EXISTS space_records_delete_policy ON public.space_records;
CREATE POLICY space_records_delete_policy ON public.space_records
  FOR DELETE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

-- 9. card_reactions (enforces card_permissions at the database layer)
DROP POLICY IF EXISTS card_reactions_select_policy ON public.card_reactions;
CREATE POLICY card_reactions_select_policy ON public.card_reactions
  FOR SELECT
  USING ((SELECT private.can_access_card(space_id, card_id, 'view')));

DROP POLICY IF EXISTS card_reactions_insert_policy ON public.card_reactions;
CREATE POLICY card_reactions_insert_policy ON public.card_reactions
  FOR INSERT
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.can_access_card(space_id, card_id, 'use'))
  );

DROP POLICY IF EXISTS card_reactions_delete_policy ON public.card_reactions;
CREATE POLICY card_reactions_delete_policy ON public.card_reactions
  FOR DELETE
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
  );

-- 10. user_desk_state (strictly per-user + space membership)
DROP POLICY IF EXISTS user_desk_state_policy ON public.user_desk_state;
CREATE POLICY user_desk_state_policy ON public.user_desk_state
  FOR ALL
  USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_space_member(space_id))
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_space_member(space_id))
  );

-- 11. nebula_threads (strictly isolates personal threads to owner_user_id)
DROP POLICY IF EXISTS nebula_threads_select_policy ON public.nebula_threads;
CREATE POLICY nebula_threads_select_policy ON public.nebula_threads
  FOR SELECT
  USING (
    (scope = 'personal' AND owner_user_id = (SELECT auth.uid()))
    OR (
      scope = 'space_session'
      AND space_id IS NOT NULL
      AND (SELECT private.is_space_member(space_id))
    )
  );

DROP POLICY IF EXISTS nebula_threads_insert_policy ON public.nebula_threads;
CREATE POLICY nebula_threads_insert_policy ON public.nebula_threads
  FOR INSERT
  WITH CHECK (
    owner_user_id = (SELECT auth.uid())
    AND (
      scope = 'personal'
      OR (
        scope = 'space_session'
        AND space_id IS NOT NULL
        AND (SELECT private.is_space_member(space_id))
      )
    )
  );

DROP POLICY IF EXISTS nebula_threads_update_policy ON public.nebula_threads;
CREATE POLICY nebula_threads_update_policy ON public.nebula_threads
  FOR UPDATE
  USING (
    (scope = 'personal' AND owner_user_id = (SELECT auth.uid()))
    OR (
      scope = 'space_session'
      AND space_id IS NOT NULL
      AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
    )
  )
  WITH CHECK (
    (scope = 'personal' AND owner_user_id = (SELECT auth.uid()))
    OR (
      scope = 'space_session'
      AND space_id IS NOT NULL
      AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
    )
  );

DROP POLICY IF EXISTS nebula_threads_delete_policy ON public.nebula_threads;
CREATE POLICY nebula_threads_delete_policy ON public.nebula_threads
  FOR DELETE
  USING (
    (scope = 'personal' AND owner_user_id = (SELECT auth.uid()))
    OR (
      scope = 'space_session'
      AND space_id IS NOT NULL
      AND (SELECT private.is_space_member(space_id, ARRAY['owner']))
    )
  );

-- 12. nebula_messages
DROP POLICY IF EXISTS nebula_messages_select_policy ON public.nebula_messages;
CREATE POLICY nebula_messages_select_policy ON public.nebula_messages
  FOR SELECT
  USING ((SELECT private.can_access_thread(thread_id)));

DROP POLICY IF EXISTS nebula_messages_insert_policy ON public.nebula_messages;
CREATE POLICY nebula_messages_insert_policy ON public.nebula_messages
  FOR INSERT
  WITH CHECK (
    (SELECT private.can_access_thread(thread_id))
    AND (author_user_id IS NULL OR author_user_id = (SELECT auth.uid()))
  );

-- 13. tasks
DROP POLICY IF EXISTS tasks_select_policy ON public.tasks;
CREATE POLICY tasks_select_policy ON public.tasks
  FOR SELECT
  USING (
    (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
    OR (
      requested_by = (SELECT auth.uid())
      AND (SELECT private.is_space_member(space_id))
    )
  );

DROP POLICY IF EXISTS tasks_insert_policy ON public.tasks;
CREATE POLICY tasks_insert_policy ON public.tasks
  FOR INSERT
  WITH CHECK (
    requested_by = (SELECT auth.uid())
    AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
  );

DROP POLICY IF EXISTS tasks_update_policy ON public.tasks;
CREATE POLICY tasks_update_policy ON public.tasks
  FOR UPDATE
  USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
  WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));

-- 14. connector_credentials
DROP POLICY IF EXISTS connector_credentials_policy ON public.connector_credentials;
CREATE POLICY connector_credentials_policy ON public.connector_credentials
  FOR ALL
  USING (
    (scope = 'user' AND scope_id = (SELECT auth.uid())::text)
    OR (scope = 'space' AND (SELECT private.is_space_member(scope_id, ARRAY['owner'])))
  )
  WITH CHECK (
    (scope = 'user' AND scope_id = (SELECT auth.uid())::text)
    OR (scope = 'space' AND (SELECT private.is_space_member(scope_id, ARRAY['owner'])))
  );

-- 15. memory_episodes
DROP POLICY IF EXISTS memory_episodes_select_policy ON public.memory_episodes;
CREATE POLICY memory_episodes_select_policy ON public.memory_episodes
  FOR SELECT
  USING (
    user_id = (SELECT auth.uid())
    OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id)))
  );

DROP POLICY IF EXISTS memory_episodes_insert_policy ON public.memory_episodes;
CREATE POLICY memory_episodes_insert_policy ON public.memory_episodes
  FOR INSERT
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (space_id IS NULL OR (SELECT private.is_space_member(space_id)))
  );

DROP POLICY IF EXISTS memory_episodes_delete_policy ON public.memory_episodes;
CREATE POLICY memory_episodes_delete_policy ON public.memory_episodes
  FOR DELETE
  USING (
    user_id = (SELECT auth.uid())
    OR (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner'])))
  );

-- 16. ai_usage_ledger
DROP POLICY IF EXISTS ai_usage_ledger_select_policy ON public.ai_usage_ledger;
CREATE POLICY ai_usage_ledger_select_policy ON public.ai_usage_ledger
  FOR SELECT
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT private.is_space_member(space_id, ARRAY['owner']))
  );

DROP POLICY IF EXISTS ai_usage_ledger_insert_policy ON public.ai_usage_ledger;
CREATE POLICY ai_usage_ledger_insert_policy ON public.ai_usage_ledger
  FOR INSERT
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_space_member(space_id))
  );

-- 17. audit_logs (append-only)
DROP POLICY IF EXISTS audit_logs_select_policy ON public.audit_logs;
CREATE POLICY audit_logs_select_policy ON public.audit_logs
  FOR SELECT
  USING (
    (space_id IS NOT NULL AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
    OR (space_id IS NULL AND (SELECT private.is_tenant_owner(tenant_id)))
  );

DROP POLICY IF EXISTS audit_logs_insert_policy ON public.audit_logs;
CREATE POLICY audit_logs_insert_policy ON public.audit_logs
  FOR INSERT
  WITH CHECK (
    actor_user_id IS NULL
    OR actor_user_id = (SELECT auth.uid())
  );
