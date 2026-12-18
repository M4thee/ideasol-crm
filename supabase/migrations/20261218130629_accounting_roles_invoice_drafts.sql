begin;
alter table public.user_permissions add column accounting_access text not null default 'none'
  check (accounting_access in ('none','full','limited','resend'));

-- Retain access for existing active administrators only. Subsequent changes use the admin panel.
insert into public.user_permissions (user_id,accounting_access)
select id,'full' from public.profiles where role='admin' and is_active is not false
on conflict (user_id) do update set accounting_access=excluded.accounting_access;

-- A draft is never an invoice and never receives a fiscal number.
alter table public.customer_payments add column request_id uuid,
  add constraint customer_payments_sale_request unique(sale_id,request_id),
  add constraint customer_payments_sale_payment unique(sale_id,id);
-- Immutable VAT amounts from issued invoices, by rate, in grosze. Corrections carry signed differences.
alter table public.sale_invoices
  add column vat_breakdown jsonb check (jsonb_typeof(vat_breakdown)='array'),
  add column ksef_number text unique,
  add column wfirma_id text unique,
  add constraint sale_invoices_sale_invoice unique(sale_id,id);
alter table public.customer_payments
  add column invoice_id uuid,
  add column payment_method text not null default 'transfer' check(payment_method in ('transfer','cash','payment_card')),
  add column sync_status text check(sync_status in ('pending','sending','review','synced')),
  add column wfirma_payment_id text unique,
  add column assigned_by uuid references public.profiles(id),
  add column assigned_at timestamptz,
  add foreign key(sale_id,invoice_id) references public.sale_invoices(sale_id,id),
  add check ((invoice_id is null)=(sync_status is null));
create index accounting_payments_invoice on public.customer_payments(sale_id,invoice_id);

create table public.accounting_drafts (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  invoice_type text not null check (invoice_type in ('advance','final','correction')),
  payment_id uuid,
  source_invoice_id uuid,
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  revision integer not null default 1 check(revision>0),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key(sale_id,payment_id) references public.customer_payments(sale_id,id),
  foreign key(sale_id,source_invoice_id) references public.sale_invoices(sale_id,id),
  check (payment_id is null or invoice_type='advance'),
  check ((invoice_type='correction')=(source_invoice_id is not null)),
  unique(payment_id)
);
create unique index accounting_one_final_draft on public.accounting_drafts(sale_id) where invoice_type='final';
create index accounting_drafts_sale_idx on public.accounting_drafts(sale_id,updated_at desc);
create index accounting_drafts_source_idx on public.accounting_drafts(source_invoice_id);
create index accounting_drafts_editor_idx on public.accounting_drafts(updated_by);

-- Only the provider integration may populate this table, using an issued PDF encrypted for client 1.
create table public.accounting_invoice_copies (
  invoice_id uuid primary key references public.sale_invoices(id) on delete cascade,
  provider_id text unique not null check(length(btrim(provider_id))>0),
  encrypted_pdf text not null,
  recipient text not null,
  contract_number text not null,
  buyer_label text not null,
  sent_at timestamptz,
  sending_since timestamptz
);
create table public.accounting_deliveries (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.accounting_invoice_copies(invoice_id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check(action in ('send','resend','download')),
  status text not null check(status in ('pending','accepted','unknown','downloaded')),
  created_at timestamptz not null default now()
);
create index accounting_deliveries_invoice_idx on public.accounting_deliveries(invoice_id,created_at desc);
create index accounting_deliveries_actor_idx on public.accounting_deliveries(actor_id);
alter table public.accounting_drafts enable row level security;
alter table public.accounting_invoice_copies enable row level security;
alter table public.accounting_deliveries enable row level security;
revoke all on public.accounting_drafts,public.accounting_invoice_copies,public.accounting_deliveries from public, anon, authenticated;
grant select,insert,update,delete on public.accounting_drafts to service_role;
grant select,insert,update on public.accounting_invoice_copies, public.accounting_deliveries to service_role;
-- Serialize settlement and registration so two tabs cannot consume the same balance.
create unique index accounting_one_sync on public.customer_payments(invoice_id)
  where sync_status='sending';
create function public.register_accounting_payment(
 p_sale uuid, p_invoice uuid, p_payment uuid, p_user uuid, p_request uuid,
 p_amount numeric, p_day date, p_method text, p_note text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
  invoice public.sale_invoices%rowtype;
  receipt public.customer_payments%rowtype;
  outstanding numeric;
  today date := (now() at time zone 'Europe/Warsaw')::date;
begin
  if p_invoice is null or p_request is null or p_user is null then raise exception 'missing reference'; end if;
  select * into strict invoice from public.sale_invoices
   where id=p_invoice and sale_id=p_sale and status='issued_local' for update;
  if p_payment is not null then
    select * into strict receipt from public.customer_payments
      where sale_id=p_sale and id=p_payment and invoice_id is null for update;
    if exists(select from public.accounting_drafts where payment_id=p_payment) then raise exception 'reserved'; end if;
    p_amount:=receipt.amount;
    p_day:=receipt.paid_at;
  elsif exists(select from public.customer_payments
    where sale_id=p_sale and invoice_id is null and paid_at=p_day and amount=p_amount)
  then raise exception 'unassigned'; end if;
  select invoice.gross_amount-coalesce(sum(amount),0) into outstanding
    from public.customer_payments where invoice_id=p_invoice;
  if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or p_amount>outstanding
     or p_day is null or p_day>today then raise exception 'invalid receipt'; end if;
  if p_payment is null then
    insert into public.customer_payments(sale_id,invoice_id,amount,paid_at,payment_method,note,request_id,created_by,sync_status,assigned_at,assigned_by)
      values(p_sale,p_invoice,p_amount,p_day,p_method,p_note,p_request,p_user,'pending',now(),p_user)
      returning id into p_payment;
  else
    update public.customer_payments set invoice_id=p_invoice,sync_status='pending',assigned_by=p_user,assigned_at=now()
      where id=p_payment and sale_id=p_sale;
  end if;
  return p_payment;
end $$;
revoke all on function public.register_accounting_payment(uuid,uuid,uuid,uuid,uuid,numeric,date,text,text) from public,anon,authenticated;
grant execute on function public.register_accounting_payment(uuid,uuid,uuid,uuid,uuid,numeric,date,text,text) to service_role;

-- Lock the same payment row when reserving an unallocated payment in an advance draft.
create function public.check_accounting_draft_payment() returns trigger
 language plpgsql security invoker set search_path='' as $$
begin
  if new.payment_id is not null then
    perform id from public.customer_payments where sale_id=new.sale_id and id=new.payment_id and invoice_id is null for update;
    if not found then raise exception 'reserved'; end if;
  end if;
  return new;
end $$;
revoke all on function public.check_accounting_draft_payment() from public,anon,authenticated;
create trigger check_accounting_draft_payment before insert or update on public.accounting_drafts
 for each row execute function public.check_accounting_draft_payment();
-- Each user has an isolated simulation for the designated test sale only.
create table public.accounting_trials (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 sale_id uuid not null references public.sales(id) on delete cascade check (sale_id='7176630c-26d9-4b18-a708-88b9cf673a49'),
 revision integer not null check (revision>0),
 state jsonb not null check (jsonb_typeof(state)='object'),
 updated_at timestamptz not null default now()
);
alter table public.accounting_trials enable row level security;
revoke all on public.accounting_trials from public,anon,authenticated;
grant select,insert,update on public.accounting_trials to service_role;
commit;
