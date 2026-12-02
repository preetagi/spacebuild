ALTER TABLE public.asset_catalog
  ADD COLUMN IF NOT EXISTS certification_status text NOT NULL DEFAULT 'validated' CHECK (certification_status IN ('draft','validated','certified')),
  ADD COLUMN IF NOT EXISTS synonyms_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS profile_json jsonb;

CREATE TABLE IF NOT EXISTS public.ontology_links (
  link_id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  from_space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE, from_entity_id text NOT NULL, from_field_id text NOT NULL,
  to_space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE, to_entity_id text NOT NULL, to_field_id text NOT NULL,
  relation_name text NOT NULL, confidence double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  certification_status text NOT NULL DEFAULT 'validated' CHECK (certification_status IN ('draft','validated','certified')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ontology_links_tenant_from_idx ON public.ontology_links(tenant_id, from_space_id, from_entity_id);
CREATE INDEX IF NOT EXISTS ontology_links_tenant_to_idx ON public.ontology_links(tenant_id, to_space_id, to_entity_id);
ALTER TABLE public.ontology_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ontology_links_access_policy ON public.ontology_links;
CREATE POLICY ontology_links_access_policy ON public.ontology_links USING ((SELECT private.is_tenant_owner(tenant_id)) OR ((SELECT private.is_space_member(from_space_id)) AND (SELECT private.is_space_member(to_space_id)))) WITH CHECK ((SELECT private.is_tenant_owner(tenant_id)) OR ((SELECT private.is_space_member(from_space_id, ARRAY['owner','editor'])) AND (SELECT private.is_space_member(to_space_id, ARRAY['owner','editor']))));

CREATE TABLE IF NOT EXISTS public.ontology_actions (
  action_id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE, target_concept text NOT NULL, action_key text NOT NULL,
  spec_action_id text NOT NULL, requires_confirmation boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ontology_actions_tenant_space_idx ON public.ontology_actions(tenant_id, space_id, target_concept);
ALTER TABLE public.ontology_actions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ontology_actions_access_policy ON public.ontology_actions;
CREATE POLICY ontology_actions_access_policy ON public.ontology_actions USING ((SELECT private.is_tenant_owner(tenant_id)) OR (SELECT private.is_space_member(space_id))) WITH CHECK ((SELECT private.is_tenant_owner(tenant_id)) OR (SELECT private.is_space_member(space_id, ARRAY['owner','editor'])));

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version text PRIMARY KEY, filename text NOT NULL, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS schema_migrations_service_role_policy ON public.schema_migrations;
CREATE POLICY schema_migrations_service_role_policy ON public.schema_migrations TO service_role USING (true) WITH CHECK (true);
GRANT ALL ON public.ontology_links, public.ontology_actions, public.schema_migrations TO service_role;
