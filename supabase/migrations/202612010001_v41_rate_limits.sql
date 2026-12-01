-- ============================================================================
-- Migration: 202612010001_v41_rate_limits.sql
-- Description: Space Mango V4.1 Gateway Rate Limiting & O(1) Daily AI Budget
--   1. public.rate_limits (token-bucket state)
--   2. public.user_daily_ai_spend (O(1) per-user UTC-day microcent counter)
--   3. public.consume_rate_limit_token(...) atomic RPC
--   4. public.increment_daily_ai_spend(...) atomic O(1) upsert RPC
-- Non-destructive DDL only: ZERO DROP TABLE, ZERO DROP POLICY
-- ============================================================================

-- 1. Token-bucket rate limit state (gateway-managed via service_role / RPC)
CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket_key text PRIMARY KEY,
  tokens numeric NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

-- 2. O(1) per-user daily AI spend counter (replaces SUM(ai_usage_ledger) on hot path)
CREATE TABLE IF NOT EXISTS public.user_daily_ai_spend (
  user_id uuid NOT NULL,
  utc_day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  microcents bigint NOT NULL DEFAULT 0 CHECK (microcents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, utc_day)
);

ALTER TABLE public.user_daily_ai_spend ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_daily_ai_spend'
      AND policyname = 'user_daily_ai_spend_select_own'
  ) THEN
    CREATE POLICY user_daily_ai_spend_select_own ON public.user_daily_ai_spend
      FOR SELECT
      TO authenticated
      USING (user_id = (SELECT auth.uid()));
  END IF;
END $$;

-- 3. Atomic token-bucket + O(1) daily AI budget check RPC
CREATE OR REPLACE FUNCTION public.consume_rate_limit_token(
  p_bucket_key text,
  p_capacity numeric,
  p_refill_per_sec numeric,
  p_cost numeric DEFAULT 1,
  p_user_id uuid DEFAULT NULL,
  p_daily_budget_microcents bigint DEFAULT NULL
)
RETURNS TABLE (
  allowed boolean,
  remaining_tokens numeric,
  retry_after_seconds integer,
  daily_spend_microcents bigint,
  budget_exceeded boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_utc_day date := (v_now AT TIME ZONE 'UTC')::date;
  v_spend bigint := 0;
  v_tokens numeric;
  v_updated_at timestamptz;
  v_elapsed numeric;
  v_refilled numeric;
  v_new_tokens numeric;
  v_retry integer;
  v_secs_to_midnight integer;
BEGIN
  -- O(1) daily AI spend guard when user + positive budget are supplied
  IF p_user_id IS NOT NULL AND p_daily_budget_microcents IS NOT NULL AND p_daily_budget_microcents > 0 THEN
    INSERT INTO public.user_daily_ai_spend (user_id, utc_day, microcents, updated_at)
    VALUES (p_user_id, v_utc_day, 0, v_now)
    ON CONFLICT (user_id, utc_day) DO NOTHING;

    SELECT s.microcents
      INTO v_spend
      FROM public.user_daily_ai_spend s
     WHERE s.user_id = p_user_id
       AND s.utc_day = v_utc_day;

    IF v_spend >= p_daily_budget_microcents THEN
      v_secs_to_midnight := GREATEST(
        1,
        CEIL(EXTRACT(EPOCH FROM (((v_utc_day + 1)::timestamp AT TIME ZONE 'UTC') - v_now)))::integer
      );
      RETURN QUERY SELECT false, 0::numeric, v_secs_to_midnight, v_spend, true;
      RETURN;
    END IF;
  END IF;

  -- Atomic token-bucket check & refill
  INSERT INTO public.rate_limits (bucket_key, tokens, updated_at)
  VALUES (p_bucket_key, p_capacity, v_now)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT rl.tokens, rl.updated_at
    INTO v_tokens, v_updated_at
    FROM public.rate_limits rl
   WHERE rl.bucket_key = p_bucket_key
   FOR UPDATE;

  v_elapsed := GREATEST(0, EXTRACT(EPOCH FROM (v_now - v_updated_at)));
  v_refilled := LEAST(p_capacity, v_tokens + (v_elapsed * GREATEST(0, p_refill_per_sec)));

  IF v_refilled >= p_cost THEN
    v_new_tokens := v_refilled - p_cost;
    UPDATE public.rate_limits
       SET tokens = v_new_tokens,
           updated_at = v_now
     WHERE bucket_key = p_bucket_key;

    RETURN QUERY SELECT true, v_new_tokens, 0, v_spend, false;
  ELSE
    v_retry := CASE
      WHEN p_refill_per_sec > 0 THEN GREATEST(1, CEIL((p_cost - v_refilled) / p_refill_per_sec)::integer)
      ELSE 60
    END;

    UPDATE public.rate_limits
       SET tokens = v_refilled,
           updated_at = v_now
     WHERE bucket_key = p_bucket_key;

    RETURN QUERY SELECT false, v_refilled, v_retry, v_spend, false;
  END IF;
END;
$$;

-- 4. Atomic O(1) daily AI spend increment RPC
CREATE OR REPLACE FUNCTION public.increment_daily_ai_spend(
  p_user_id uuid,
  p_delta_microcents bigint,
  p_utc_day date DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_day date := COALESCE(p_utc_day, (now() AT TIME ZONE 'UTC')::date);
  v_new_total bigint;
BEGIN
  INSERT INTO public.user_daily_ai_spend (user_id, utc_day, microcents, updated_at)
  VALUES (p_user_id, v_day, GREATEST(0, p_delta_microcents), now())
  ON CONFLICT (user_id, utc_day)
  DO UPDATE SET
    microcents = public.user_daily_ai_spend.microcents + GREATEST(0, EXCLUDED.microcents),
    updated_at = now()
  RETURNING microcents INTO v_new_total;

  RETURN v_new_total;
END;
$$;

GRANT ALL ON TABLE public.rate_limits TO service_role;
GRANT ALL ON TABLE public.user_daily_ai_spend TO service_role;

REVOKE EXECUTE ON FUNCTION public.consume_rate_limit_token(text, numeric, numeric, numeric, uuid, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.increment_daily_ai_spend(uuid, bigint, date) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION public.consume_rate_limit_token(text, numeric, numeric, numeric, uuid, bigint) FROM anon;
    REVOKE EXECUTE ON FUNCTION public.increment_daily_ai_spend(uuid, bigint, date) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON FUNCTION public.consume_rate_limit_token(text, numeric, numeric, numeric, uuid, bigint) FROM authenticated;
    REVOKE EXECUTE ON FUNCTION public.increment_daily_ai_spend(uuid, bigint, date) FROM authenticated;
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.consume_rate_limit_token(text, numeric, numeric, numeric, uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_daily_ai_spend(uuid, bigint, date) TO service_role;
