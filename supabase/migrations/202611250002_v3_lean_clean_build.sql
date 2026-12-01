-- ============================================================================
-- Migration: 202611250002_v3_lean_clean_build.sql
-- Description: Space Mango V3.6 Clean Build Lean Database Schema
--   - Add space_docs table (Living Docs: Tiptap AST, markdown_cache, search_tsv, RLS)
--   - Add memory_edges table (Bi-temporal knowledge graph edges, RLS)
--   - Extend memory_episodes (superseded_by_id, search_tsv, HNSW vector index)
--   - Extend space_records (tenant_id, jsonb_path_ops GIN, FILLFACTOR=80, partial index)
--   - Extend user_desk_state (minimized_card_ids)
--   - Extend nebula_messages (parent_message_id)
--   - Extend tasks (progress_stage, agent_icon, context_snapshot, depends_on_task_id, lease_expires_at)
-- Non-destructive DDL only: ZERO DROP POLICY, ZERO DROP TABLE
-- ============================================================================

-- 1. space_docs (Living Docs)
CREATE TABLE IF NOT EXISTS public.space_docs (
  id text PRIMARY KEY DEFAULT concat('doc_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  card_id text,
  title text NOT NULL DEFAULT 'Untitled Document',
  doc_json jsonb NOT NULL DEFAULT '{"type":"doc","content":[]}'::jsonb,
  markdown_cache text NOT NULL DEFAULT '',
  search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(markdown_cache, ''))) STORED,
  record_version integer NOT NULL DEFAULT 1 CHECK (record_version >= 1),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS space_docs_space_id_idx
  ON public.space_docs (space_id);

CREATE INDEX IF NOT EXISTS space_docs_space_card_idx
  ON public.space_docs (space_id, card_id);

CREATE INDEX IF NOT EXISTS space_docs_tenant_id_idx
  ON public.space_docs (tenant_id);

CREATE INDEX IF NOT EXISTS space_docs_search_tsv_idx
  ON public.space_docs USING gin (search_tsv);

ALTER TABLE public.space_docs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_docs' AND policyname = 'space_docs_select_policy'
  ) THEN
    CREATE POLICY space_docs_select_policy ON public.space_docs
      FOR SELECT
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_docs' AND policyname = 'space_docs_insert_policy'
  ) THEN
    CREATE POLICY space_docs_insert_policy ON public.space_docs
      FOR INSERT
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_docs' AND policyname = 'space_docs_update_policy'
  ) THEN
    CREATE POLICY space_docs_update_policy ON public.space_docs
      FOR UPDATE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])))
      WITH CHECK ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_docs' AND policyname = 'space_docs_delete_policy'
  ) THEN
    CREATE POLICY space_docs_delete_policy ON public.space_docs
      FOR DELETE
      USING ((SELECT private.is_space_member(space_id, ARRAY['owner', 'editor'])));
  END IF;
END $$;


-- 2. memory_edges (Temporal Graph Memory)
CREATE TABLE IF NOT EXISTS public.memory_edges (
  id text PRIMARY KEY DEFAULT concat('edge_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  subject text NOT NULL,
  relation text NOT NULL,
  object text NOT NULL,
  episode_id text REFERENCES public.memory_episodes(id) ON DELETE SET NULL,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS memory_edges_tenant_user_idx
  ON public.memory_edges (tenant_id, user_id);

CREATE INDEX IF NOT EXISTS memory_edges_user_subject_idx
  ON public.memory_edges (user_id, subject);

CREATE INDEX IF NOT EXISTS memory_edges_user_valid_to_idx
  ON public.memory_edges (user_id, valid_to);

CREATE INDEX IF NOT EXISTS memory_edges_episode_id_idx
  ON public.memory_edges (episode_id);

ALTER TABLE public.memory_edges ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'memory_edges' AND policyname = 'memory_edges_select_policy'
  ) THEN
    CREATE POLICY memory_edges_select_policy ON public.memory_edges
      FOR SELECT
      USING (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'memory_edges' AND policyname = 'memory_edges_insert_policy'
  ) THEN
    CREATE POLICY memory_edges_insert_policy ON public.memory_edges
      FOR INSERT
      WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'memory_edges' AND policyname = 'memory_edges_update_policy'
  ) THEN
    CREATE POLICY memory_edges_update_policy ON public.memory_edges
      FOR UPDATE
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'memory_edges' AND policyname = 'memory_edges_delete_policy'
  ) THEN
    CREATE POLICY memory_edges_delete_policy ON public.memory_edges
      FOR DELETE
      USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;


-- 3. Extend memory_episodes
ALTER TABLE public.memory_episodes
  ADD COLUMN IF NOT EXISTS superseded_by_id text REFERENCES public.memory_episodes(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'memory_episodes' AND column_name = 'search_tsv'
  ) THEN
    ALTER TABLE public.memory_episodes
      ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS memory_episodes_search_tsv_idx
  ON public.memory_episodes USING gin (search_tsv);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'memory_episodes' AND column_name = 'embedding'
    ) THEN
      CREATE INDEX IF NOT EXISTS memory_episodes_embedding_hnsw_idx
        ON public.memory_episodes USING hnsw (embedding vector_cosine_ops);
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- Gracefully ignore if pgvector is absent or embedding is not vector type
END $$;


-- 4. Extend space_records
ALTER TABLE public.space_records
  ADD COLUMN IF NOT EXISTS tenant_id text REFERENCES public.tenants(id) ON DELETE CASCADE;

-- Backfill tenant_id from spaces
UPDATE public.space_records sr
SET tenant_id = s.tenant_id
FROM public.spaces s
WHERE sr.space_id = s.id AND sr.tenant_id IS NULL;

-- High update throughput optimization (HOT updates)
ALTER TABLE public.space_records SET (fillfactor = 80);

CREATE INDEX IF NOT EXISTS space_records_values_gin_idx
  ON public.space_records USING gin (values_json jsonb_path_ops);

CREATE INDEX IF NOT EXISTS space_records_tenant_space_entity_idx
  ON public.space_records (tenant_id, space_id, entity_id)
  WHERE archived = false;


-- 5. Extend user_desk_state
ALTER TABLE public.user_desk_state
  ADD COLUMN IF NOT EXISTS minimized_card_ids text[] NOT NULL DEFAULT '{}'::text[];


-- 6. Extend nebula_messages
ALTER TABLE public.nebula_messages
  ADD COLUMN IF NOT EXISTS parent_message_id text REFERENCES public.nebula_messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS nebula_messages_parent_message_id_idx
  ON public.nebula_messages (parent_message_id);


-- 7. Extend tasks (Async Sub-Agent Job Queue)
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS progress_stage text DEFAULT 'queued';

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS agent_icon text DEFAULT 'constellation';

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS context_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS depends_on_task_id text REFERENCES public.tasks(id) ON DELETE SET NULL;

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS tasks_depends_on_task_id_idx
  ON public.tasks (depends_on_task_id);

CREATE INDEX IF NOT EXISTS tasks_lease_expires_at_idx
  ON public.tasks (lease_expires_at)
  WHERE status = 'running';
