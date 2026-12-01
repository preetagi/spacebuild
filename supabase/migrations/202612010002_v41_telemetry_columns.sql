-- ============================================================================
-- Migration: 202612010002_v41_telemetry_columns.sql
-- Description: Space Mango V4.1 Latency, Token & Sub-Agent Telemetry (V41-05)
--   1. Additive telemetry columns on public.ai_usage_ledger
--   2. Additive lifecycle telemetry columns on public.v3_subagent_jobs
--   3. Partial indexes for p50/p75/p95 latency queries
-- Non-destructive DDL only: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO DROP POLICY
-- ============================================================================

ALTER TABLE public.ai_usage_ledger
  ALTER COLUMN space_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS ttft_ms int,
  ADD COLUMN IF NOT EXISTS total_ms int,
  ADD COLUMN IF NOT EXISTS tokens_in int,
  ADD COLUMN IF NOT EXISTS tokens_out int,
  ADD COLUMN IF NOT EXISTS model_used text,
  ADD COLUMN IF NOT EXISTS fallback_count int DEFAULT 0;

CREATE INDEX IF NOT EXISTS ai_usage_ledger_ttft_created_idx
  ON public.ai_usage_ledger (created_at DESC)
  WHERE ttft_ms IS NOT NULL;

CREATE INDEX IF NOT EXISTS ai_usage_ledger_model_used_created_idx
  ON public.ai_usage_ledger (model_used, created_at DESC)
  WHERE model_used IS NOT NULL;

ALTER TABLE public.v3_subagent_jobs
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS ready_at timestamptz,
  ADD COLUMN IF NOT EXISTS repair_count int DEFAULT 0;

CREATE INDEX IF NOT EXISTS v3_subagent_jobs_ready_at_idx
  ON public.v3_subagent_jobs (ready_at DESC)
  WHERE ready_at IS NOT NULL;
