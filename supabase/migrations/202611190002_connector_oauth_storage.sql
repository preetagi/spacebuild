create table if not exists workspace_private.connector_oauth_states (
  provider_id text not null check (provider_id ~ '^[a-z0-9-]{1,64}$'),
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  actor_id text not null check (actor_id ~ '^[a-f0-9]{64}$'),
  payload_enc text not null,
  expires_at bigint not null
);
create index if not exists connector_oauth_states_by_expiry
  on workspace_private.connector_oauth_states(expires_at);

create table if not exists workspace_private.connector_tokens (
  provider_id text not null check (provider_id ~ '^[a-z0-9-]{1,64}$'),
  actor_id text not null check (actor_id ~ '^[a-f0-9]{64}$'),
  payload_enc text not null,
  updated_at bigint not null,
  primary key (provider_id, actor_id)
);

alter table workspace_private.connector_oauth_states enable row level security;
alter table workspace_private.connector_tokens enable row level security;
revoke all on table workspace_private.connector_oauth_states from public, anon, authenticated;
revoke all on table workspace_private.connector_tokens from public, anon, authenticated;
grant all privileges on table workspace_private.connector_oauth_states to service_role;
grant all privileges on table workspace_private.connector_tokens to service_role;
