begin;
alter table public.grant_cases
  add column supporting_documents jsonb not null default '[]'::jsonb check (jsonb_typeof(supporting_documents) = 'array'),
  add column supporting_revision integer not null default 0 check (supporting_revision >= 0);
-- grant_cases already has full-Dotacje + client/sale RLS. View-only users cannot read this manifest.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('grant-attachments','grant-attachments',false,20971520,array['application/pdf','image/jpeg','image/png','image/webp']);
-- Restrictive policies also protect this bucket from unrelated broad Storage policies.
create policy grant_attachments_private on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'grant-attachments') with check (bucket_id <> 'grant-attachments');
commit;
