-- ============================================================================
-- Migration: 202611250004_v4_hybrid_widgets_and_chat_blocks.sql
-- Description: Space Mango V4.0 Additive Schema (20 -> 23 Tables)
--   1. Extend nebula_messages (blocks_json, turn_id, status, revision, client_id + unique idempotency index)
--   2. Extend v3_subagent_jobs (thread_id, message_id + partial indexes)
--   3. Create home_pins (user-scoped cross-Space Card pins + strict owner RLS)
--   4. Create space_polls & space_poll_votes (multi-user voting + strict Space RLS)
-- Non-destructive DDL only: ZERO DROP TABLE, ZERO DROP POLICY
-- ============================================================================

-- 1. Extend public.nebula_messages (Typed Chat Blocks, Turn Lifecycle & Idempotency)
ALTER TABLE public.nebula_messages
  ADD COLUMN IF NOT EXISTS blocks_json jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.nebula_messages
  ADD COLUMN IF NOT EXISTS turn_id text;

ALTER TABLE public.nebula_messages
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'completed';

DO $$
BEGIN
  ALTER TABLE public.nebula_messages
    ADD CONSTRAINT nebula_messages_status_chk
    CHECK (status IN ('in_progress', 'completed', 'cancelled', 'failed'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.nebula_messages
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;

ALTER TABLE public.nebula_messages
  ADD COLUMN IF NOT EXISTS client_id text;

CREATE UNIQUE INDEX IF NOT EXISTS nebula_messages_thread_client_id_uidx
  ON public.nebula_messages (thread_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS nebula_messages_turn_id_idx
  ON public.nebula_messages (turn_id)
  WHERE turn_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'nebula_messages' AND policyname = 'nebula_messages_update_policy'
  ) THEN
    CREATE POLICY nebula_messages_update_policy ON public.nebula_messages
      FOR UPDATE
      TO authenticated
      USING (
        (SELECT private.can_access_thread(thread_id))
        AND (author_user_id IS NULL OR author_user_id = (SELECT auth.uid()))
      )
      WITH CHECK (
        (SELECT private.can_access_thread(thread_id))
        AND (author_user_id IS NULL OR author_user_id = (SELECT auth.uid()))
      );
  END IF;
END $$;


-- 2. Extend public.v3_subagent_jobs (Bind background jobs to chat thread & message)
ALTER TABLE public.v3_subagent_jobs
  ADD COLUMN IF NOT EXISTS thread_id text;

ALTER TABLE public.v3_subagent_jobs
  ADD COLUMN IF NOT EXISTS message_id text;

CREATE INDEX IF NOT EXISTS v3_subagent_jobs_thread_id_idx
  ON public.v3_subagent_jobs (thread_id)
  WHERE thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS v3_subagent_jobs_message_id_idx
  ON public.v3_subagent_jobs (message_id)
  WHERE message_id IS NOT NULL;


-- 3. Create public.home_pins (User-scoped pinned Cards across Spaces)
CREATE TABLE IF NOT EXISTS public.home_pins (
  id text PRIMARY KEY DEFAULT concat('pin_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  card_id text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, space_id, card_id)
);

CREATE INDEX IF NOT EXISTS home_pins_user_position_idx
  ON public.home_pins (user_id, position, created_at);

CREATE INDEX IF NOT EXISTS home_pins_tenant_id_idx
  ON public.home_pins (tenant_id);

CREATE INDEX IF NOT EXISTS home_pins_space_id_idx
  ON public.home_pins (space_id);

ALTER TABLE public.home_pins ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'home_pins' AND policyname = 'home_pins_select_policy'
  ) THEN
    CREATE POLICY home_pins_select_policy ON public.home_pins
      FOR SELECT
      TO authenticated
      USING (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'home_pins' AND policyname = 'home_pins_insert_policy'
  ) THEN
    CREATE POLICY home_pins_insert_policy ON public.home_pins
      FOR INSERT
      TO authenticated
      WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'home_pins' AND policyname = 'home_pins_update_policy'
  ) THEN
    CREATE POLICY home_pins_update_policy ON public.home_pins
      FOR UPDATE
      TO authenticated
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'home_pins' AND policyname = 'home_pins_delete_policy'
  ) THEN
    CREATE POLICY home_pins_delete_policy ON public.home_pins
      FOR DELETE
      TO authenticated
      USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;


-- 4. Create public.space_polls & public.space_poll_votes
CREATE TABLE IF NOT EXISTS public.space_polls (
  id text PRIMARY KEY DEFAULT concat('pol_', replace(gen_random_uuid()::text, '-', '')),
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  card_id text,
  thread_id text,
  question text NOT NULL,
  options_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  allow_multiple boolean NOT NULL DEFAULT false,
  anonymous boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

CREATE INDEX IF NOT EXISTS space_polls_space_id_created_at_idx
  ON public.space_polls (space_id, created_at DESC);

CREATE INDEX IF NOT EXISTS space_polls_tenant_id_idx
  ON public.space_polls (tenant_id);

CREATE INDEX IF NOT EXISTS space_polls_card_id_idx
  ON public.space_polls (space_id, card_id)
  WHERE card_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS space_polls_thread_id_idx
  ON public.space_polls (thread_id)
  WHERE thread_id IS NOT NULL;

ALTER TABLE public.space_polls ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_polls' AND policyname = 'space_polls_select_policy'
  ) THEN
    CREATE POLICY space_polls_select_policy ON public.space_polls
      FOR SELECT
      TO authenticated
      USING ((SELECT private.is_space_member(space_id)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_polls' AND policyname = 'space_polls_insert_policy'
  ) THEN
    CREATE POLICY space_polls_insert_policy ON public.space_polls
      FOR INSERT
      TO authenticated
      WITH CHECK (
        created_by = (SELECT auth.uid())
        AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_polls' AND policyname = 'space_polls_update_policy'
  ) THEN
    CREATE POLICY space_polls_update_policy ON public.space_polls
      FOR UPDATE
      TO authenticated
      USING (
        (
          created_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
        OR (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      )
      WITH CHECK (
        (
          created_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
        OR (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_polls' AND policyname = 'space_polls_delete_policy'
  ) THEN
    CREATE POLICY space_polls_delete_policy ON public.space_polls
      FOR DELETE
      TO authenticated
      USING (
        (
          created_by = (SELECT auth.uid())
          AND (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor', 'member']))
        )
        OR (SELECT private.is_space_member(space_id, ARRAY['owner', 'editor']))
      );
  END IF;
END $$;


CREATE TABLE IF NOT EXISTS public.space_poll_votes (
  poll_id text NOT NULL REFERENCES public.space_polls(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  option_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id, option_id)
);

CREATE INDEX IF NOT EXISTS space_poll_votes_poll_option_idx
  ON public.space_poll_votes (poll_id, option_id);

CREATE INDEX IF NOT EXISTS space_poll_votes_user_id_idx
  ON public.space_poll_votes (user_id);

ALTER TABLE public.space_poll_votes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_poll_votes' AND policyname = 'space_poll_votes_select_policy'
  ) THEN
    CREATE POLICY space_poll_votes_select_policy ON public.space_poll_votes
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.space_polls sp
          WHERE sp.id = space_poll_votes.poll_id
            AND (SELECT private.is_space_member(sp.space_id))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_poll_votes' AND policyname = 'space_poll_votes_insert_policy'
  ) THEN
    CREATE POLICY space_poll_votes_insert_policy ON public.space_poll_votes
      FOR INSERT
      TO authenticated
      WITH CHECK (
        user_id = (SELECT auth.uid())
        AND EXISTS (
          SELECT 1
          FROM public.space_polls sp
          WHERE sp.id = space_poll_votes.poll_id
            AND sp.status = 'open'
            AND (SELECT private.is_space_member(sp.space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'space_poll_votes' AND policyname = 'space_poll_votes_delete_policy'
  ) THEN
    CREATE POLICY space_poll_votes_delete_policy ON public.space_poll_votes
      FOR DELETE
      TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        AND EXISTS (
          SELECT 1
          FROM public.space_polls sp
          WHERE sp.id = space_poll_votes.poll_id
            AND sp.status = 'open'
            AND (SELECT private.is_space_member(sp.space_id, ARRAY['owner', 'editor', 'member']))
        )
      );
  END IF;
END $$;
