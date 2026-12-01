CREATE TABLE IF NOT EXISTS __SCHEMA__.workspaces (
 tenant_id text NOT NULL, workspace_id text NOT NULL, owner_actor_id text NOT NULL,
 PRIMARY KEY (tenant_id,workspace_id)
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.memberships (
 tenant_id text NOT NULL, workspace_id text NOT NULL, actor_id text NOT NULL,
 PRIMARY KEY (tenant_id,workspace_id,actor_id),
 FOREIGN KEY (tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.collections (
 tenant_id text NOT NULL, workspace_id text NOT NULL, collection_id text NOT NULL,
 owner_actor_id text NOT NULL, type_pin jsonb NOT NULL, version bigint NOT NULL DEFAULT 1,
 PRIMARY KEY (tenant_id,workspace_id,collection_id),
 FOREIGN KEY (tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.grants (
 tenant_id text NOT NULL, workspace_id text NOT NULL, collection_id text NOT NULL,
 actor_id text NOT NULL, role text NOT NULL CHECK(role IN ('reader','writer','owner')),
 PRIMARY KEY (tenant_id,workspace_id,collection_id,actor_id),
 FOREIGN KEY (tenant_id,workspace_id,collection_id) REFERENCES __SCHEMA__.collections
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.instances (
 tenant_id text NOT NULL, workspace_id text NOT NULL, instance_id text NOT NULL,
 owner_actor_id text NOT NULL, document jsonb NOT NULL,
 PRIMARY KEY (tenant_id,workspace_id,instance_id),
 FOREIGN KEY (tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.resources (
 tenant_id text NOT NULL, workspace_id text NOT NULL, collection_id text NOT NULL, resource_id text NOT NULL,
 document jsonb NOT NULL, version bigint NOT NULL CHECK(version > 0),
 PRIMARY KEY (tenant_id,workspace_id,collection_id,resource_id),
 FOREIGN KEY (tenant_id,workspace_id,collection_id) REFERENCES __SCHEMA__.collections,
 CHECK(document->'ref'->>'tenant_id'=tenant_id AND document->'ref'->>'workspace_id'=workspace_id
 AND document->'ref'->>'collection_id'=collection_id AND document->'ref'->>'resource_id'=resource_id)
);
CREATE INDEX IF NOT EXISTS resource_query ON __SCHEMA__.resources
 (tenant_id,workspace_id,collection_id,(document->'state'->>'status'),(document->'state'->'due'->>'date'),resource_id);
CREATE TABLE IF NOT EXISTS __SCHEMA__.invocations (
 tenant_id text NOT NULL, actor_id text NOT NULL, request_key text NOT NULL,
 invocation_id text NOT NULL, workspace_id text NOT NULL, collection_id text NOT NULL,
 fingerprint text NOT NULL, protected_input jsonb NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,actor_id,request_key), UNIQUE(invocation_id),
 FOREIGN KEY (tenant_id,workspace_id,collection_id) REFERENCES __SCHEMA__.collections
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.outbox (
 event_id text PRIMARY KEY, tenant_id text NOT NULL, workspace_id text NOT NULL,
 collection_id text NOT NULL, resource_id text NOT NULL, resource_version bigint NOT NULL,
 invocation_id text NOT NULL REFERENCES __SCHEMA__.invocations(invocation_id),
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(invocation_id)
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.runs (
 tenant_id text NOT NULL, workspace_id text NOT NULL, run_id text NOT NULL,
 actor_id text NOT NULL, document jsonb NOT NULL, version bigint NOT NULL DEFAULT 1,
 PRIMARY KEY(tenant_id,workspace_id,run_id),
 FOREIGN KEY(tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.run_messages (
 tenant_id text NOT NULL, workspace_id text NOT NULL, run_id text NOT NULL,
 sequence bigserial NOT NULL,
 message_id text NOT NULL, role text NOT NULL CHECK(role IN ('user','assistant')),
 author_id text, content text NOT NULL CHECK(length(trim(content)) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,workspace_id,run_id,message_id),
 FOREIGN KEY(tenant_id,workspace_id,run_id) REFERENCES __SCHEMA__.runs(tenant_id,workspace_id,run_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS run_messages_by_thread ON __SCHEMA__.run_messages(tenant_id,workspace_id,run_id,sequence);
CREATE TABLE IF NOT EXISTS __SCHEMA__.resource_history (
 tenant_id text NOT NULL, workspace_id text NOT NULL, collection_id text NOT NULL,
 resource_id text NOT NULL, version bigint NOT NULL, document jsonb NOT NULL,
 recorded_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,workspace_id,collection_id,resource_id,version),
 FOREIGN KEY(tenant_id,workspace_id,collection_id,resource_id) REFERENCES __SCHEMA__.resources
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.relationships (
 tenant_id text NOT NULL, workspace_id text NOT NULL, relationship_id text NOT NULL,
 from_collection text NOT NULL, from_resource text NOT NULL, to_collection text NOT NULL,to_resource text NOT NULL,
 document jsonb NOT NULL,
 PRIMARY KEY(tenant_id,workspace_id,relationship_id),
 UNIQUE(tenant_id,workspace_id,from_collection,from_resource,to_collection,to_resource),
 FOREIGN KEY(tenant_id,workspace_id,from_collection,from_resource) REFERENCES __SCHEMA__.resources(tenant_id,workspace_id,collection_id,resource_id),
 FOREIGN KEY(tenant_id,workspace_id,to_collection,to_resource) REFERENCES __SCHEMA__.resources(tenant_id,workspace_id,collection_id,resource_id)
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.evidence (
 tenant_id text NOT NULL, workspace_id text NOT NULL,evidence_id text NOT NULL,
 owner_actor_id text NOT NULL, content text, deleted_at timestamptz,
 PRIMARY KEY(tenant_id,workspace_id,evidence_id),
 FOREIGN KEY(tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.assertions (
 tenant_id text NOT NULL,workspace_id text NOT NULL,assertion_id text NOT NULL,
 collection_id text NOT NULL,resource_id text NOT NULL,evidence_id text NOT NULL,
 value jsonb NOT NULL, valid_from timestamptz NOT NULL,valid_to timestamptz,
 recorded_from timestamptz NOT NULL,recorded_to timestamptz,
 PRIMARY KEY(tenant_id,workspace_id,assertion_id,recorded_from),
 FOREIGN KEY(tenant_id,workspace_id,collection_id,resource_id) REFERENCES __SCHEMA__.resources(tenant_id,workspace_id,collection_id,resource_id),
 FOREIGN KEY(tenant_id,workspace_id,evidence_id) REFERENCES __SCHEMA__.evidence,
 CHECK(valid_to IS NULL OR valid_to > valid_from), CHECK(recorded_to IS NULL OR recorded_to > recorded_from)
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.imports (
 tenant_id text NOT NULL,workspace_id text NOT NULL,source_id text NOT NULL,legacy_id text NOT NULL,
 collection_id text NOT NULL,resource_id text NOT NULL,
 PRIMARY KEY(tenant_id,workspace_id,source_id,legacy_id),
 FOREIGN KEY(tenant_id,workspace_id,collection_id,resource_id) REFERENCES __SCHEMA__.resources(tenant_id,workspace_id,collection_id,resource_id)
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.metadata(key text PRIMARY KEY,value text NOT NULL);
ALTER TABLE __SCHEMA__.runs ADD COLUMN IF NOT EXISTS checkpoint jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS __SCHEMA__.packages (
 tenant_id text NOT NULL,workspace_id text NOT NULL,artifact_id text NOT NULL,version text NOT NULL,
 digest text NOT NULL,document jsonb NOT NULL,
 PRIMARY KEY(tenant_id,workspace_id,artifact_id,version),
 FOREIGN KEY(tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.generated_apps (
 tenant_id text NOT NULL, workspace_id text NOT NULL, app_id text NOT NULL,
 owner_actor_id text NOT NULL, revision_id text NOT NULL, document jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,workspace_id,app_id),
 FOREIGN KEY(tenant_id,workspace_id) REFERENCES __SCHEMA__.workspaces
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.generated_app_datasets (
 tenant_id text NOT NULL, workspace_id text NOT NULL, app_id text NOT NULL, entity_name text NOT NULL,
 collection_id text NOT NULL, type_pin jsonb NOT NULL, contract jsonb NOT NULL,
 PRIMARY KEY(tenant_id,workspace_id,app_id,entity_name),
 UNIQUE(tenant_id,workspace_id,collection_id),
 FOREIGN KEY(tenant_id,workspace_id,app_id) REFERENCES __SCHEMA__.generated_apps ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,workspace_id,collection_id) REFERENCES __SCHEMA__.collections
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.generated_app_memberships (
 tenant_id text NOT NULL, workspace_id text NOT NULL, app_id text NOT NULL, actor_id text NOT NULL,
 role text NOT NULL CHECK(role IN ('reader','writer')),
 PRIMARY KEY(tenant_id,workspace_id,app_id,actor_id),
 FOREIGN KEY(tenant_id,workspace_id,app_id) REFERENCES __SCHEMA__.generated_apps(tenant_id,workspace_id,app_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,workspace_id,actor_id) REFERENCES __SCHEMA__.memberships(tenant_id,workspace_id,actor_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS __SCHEMA__.generated_app_type_history (
 tenant_id text NOT NULL, workspace_id text NOT NULL, app_id text NOT NULL, entity_name text NOT NULL,
 type_sha256 text NOT NULL, contract jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,workspace_id,app_id,entity_name,type_sha256),
 FOREIGN KEY(tenant_id,workspace_id,app_id) REFERENCES __SCHEMA__.generated_apps ON DELETE CASCADE
);
ALTER TABLE __SCHEMA__.runs ADD COLUMN IF NOT EXISTS collection_id text;
