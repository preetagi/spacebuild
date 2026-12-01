-- Migration: 202611250003_v3_subagent_jobs.sql
-- Non-destructive table for async Nebula Sub-Agent background jobs (supports NULL space_id during Day-0 creation)

CREATE TABLE IF NOT EXISTS public.v3_subagent_jobs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  space_id text REFERENCES public.spaces(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'builder_subagent',
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
  progress_stage text NOT NULL DEFAULT 'planning',
  agent_icon text NOT NULL DEFAULT 'constellation',
  title text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  context_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  result_json jsonb,
  receipt_json jsonb,
  error_text text,
  depends_on_task_id text,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS v3_subagent_jobs_user_status_idx
  ON public.v3_subagent_jobs (user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS v3_subagent_jobs_space_idx
  ON public.v3_subagent_jobs (space_id);

ALTER TABLE public.v3_subagent_jobs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'v3_subagent_jobs' AND policyname = 'v3_subagent_jobs_select_policy') THEN
    CREATE POLICY v3_subagent_jobs_select_policy ON public.v3_subagent_jobs FOR SELECT USING (user_id = (SELECT auth.uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'v3_subagent_jobs' AND policyname = 'v3_subagent_jobs_insert_policy') THEN
    CREATE POLICY v3_subagent_jobs_insert_policy ON public.v3_subagent_jobs FOR INSERT WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'v3_subagent_jobs' AND policyname = 'v3_subagent_jobs_update_policy') THEN
    CREATE POLICY v3_subagent_jobs_update_policy ON public.v3_subagent_jobs FOR UPDATE USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'v3_subagent_jobs' AND policyname = 'v3_subagent_jobs_delete_policy') THEN
    CREATE POLICY v3_subagent_jobs_delete_policy ON public.v3_subagent_jobs FOR DELETE USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;
