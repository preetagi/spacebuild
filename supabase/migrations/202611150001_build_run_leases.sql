-- A durable build lease serializes resumptions across serverless instances.
-- Checkpoints renew lease_expires_at; abandoned invocations can be reclaimed.
alter table public.workspace_app_build_runs
  add column if not exists lease_owner uuid,
  add column if not exists lease_expires_at bigint;

create index if not exists workspace_app_build_runs_by_lease_expiry
  on public.workspace_app_build_runs(lease_expires_at)
  where lease_owner is not null;
