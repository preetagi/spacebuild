-- Space Mango PI2-S1-01: Vanilla Cloud SQL Compatibility Shims & Space Pending Invites
-- Idempotent, additive migration safe for both Supabase and vanilla Google Cloud SQL.

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
    END IF;
  END LOOP;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
    CREATE SCHEMA auth;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'auth' AND p.proname = 'uid'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE
      AS $body$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $body$;
    $fn$;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.space_pending_invites (
  id text PRIMARY KEY,
  tenant_id text REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  email_lower text NOT NULL,
  role text NOT NULL,
  invited_by uuid NOT NULL,
  token_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  UNIQUE (space_id, email_lower)
);

CREATE INDEX IF NOT EXISTS space_pending_invites_email_lower_open_idx
  ON public.space_pending_invites (email_lower)
  WHERE claimed_at IS NULL;

ALTER TABLE public.space_pending_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS space_pending_invites_service_role_policy ON public.space_pending_invites;
CREATE POLICY space_pending_invites_service_role_policy
  ON public.space_pending_invites
  TO service_role
  USING (true)
  WITH CHECK (true);

GRANT ALL ON public.space_pending_invites TO service_role;
