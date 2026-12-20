-- Store the protected duplicate alongside the original. Never send the original as a fallback.
alter table public.accounting_invoice_copies
  add column encrypted_duplicate_pdf text not null,
  add constraint accounting_distinct_duplicate
    check (length(encrypted_duplicate_pdf) > 0 and encrypted_duplicate_pdf <> encrypted_pdf);
