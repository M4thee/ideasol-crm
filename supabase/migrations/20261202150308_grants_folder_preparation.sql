-- Service-only checkpoint; grant_deliveries already denies browser access.
alter table public.grant_deliveries
  add column prepared_fingerprint text,
  add column prepared_at timestamptz,
  add column uploaded_files jsonb not null default '{}'::jsonb;
