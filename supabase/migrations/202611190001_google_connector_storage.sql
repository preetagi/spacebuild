-- Google OAuth state and refresh tokens are private host data, not Data API
-- resources. Payloads are additionally AES-GCM encrypted by the Node host.
create schema if not exists workspace_private;
revoke all on schema workspace_private from public, anon, authenticated;
grant usage on schema workspace_private to service_role;

create table if not exists workspace_private.google_oauth_states (
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  actor_id text not null check (actor_id ~ '^[a-f0-9]{64}$'),
  payload_enc text not null,
  expires_at bigint not null
);
create index if not exists google_oauth_states_by_expiry
  on workspace_private.google_oauth_states(expires_at);

create table if not exists workspace_private.google_connector_tokens (
  actor_id text primary key check (actor_id ~ '^[a-f0-9]{64}$'),
  payload_enc text not null,
  updated_at bigint not null
);

alter table workspace_private.google_oauth_states enable row level security;
alter table workspace_private.google_connector_tokens enable row level security;
revoke all on table workspace_private.google_oauth_states from public, anon, authenticated;
revoke all on table workspace_private.google_connector_tokens from public, anon, authenticated;
grant all privileges on table workspace_private.google_oauth_states to service_role;
grant all privileges on table workspace_private.google_connector_tokens to service_role;
