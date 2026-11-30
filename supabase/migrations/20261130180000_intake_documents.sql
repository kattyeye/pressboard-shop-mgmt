-- Milestone 2: work orders come in by phone scan, upload or email, Claude reads
-- them, a person checks the result, and approving it creates the order.

create type public.intake_source as enum ('scan', 'upload', 'email');
create type public.intake_status as enum ('uploaded', 'reading', 'ready', 'failed', 'converted', 'discarded');

create table public.intake_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source public.intake_source not null default 'upload',
  status public.intake_status not null default 'uploaded',
  -- [{path, name, type, size}] in the private "intake" bucket, in page order
  files jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  -- the dealer, once known (matched from the document or picked in review)
  customer_id uuid references public.customers(id) on delete set null,
  extraction jsonb,   -- what Claude read, exactly as returned
  draft jsonb,        -- the review form, saved as the person edits it
  error text,
  model text,
  usage jsonb,        -- token counts, for cost tracking
  order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  extracted_at timestamptz,
  converted_at timestamptz
);
create index intake_documents_org_status_idx on public.intake_documents (organization_id, status, created_at desc);
create index intake_documents_customer_idx on public.intake_documents (customer_id);
create index intake_documents_order_idx on public.intake_documents (order_id);
create index intake_documents_created_by_idx on public.intake_documents (created_by);

create trigger intake_documents_touch before update on public.intake_documents
  for each row execute function private.touch_updated_at();

-- Every field a person changed in review, per dealer. These become examples
-- that teach the reader each dealer's form.
create table public.extraction_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  intake_id uuid not null references public.intake_documents(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  field text not null,
  extracted jsonb,
  corrected jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index extraction_corrections_org_customer_idx on public.extraction_corrections (organization_id, customer_id, created_at desc);
create index extraction_corrections_intake_idx on public.extraction_corrections (intake_id);
create index extraction_corrections_created_by_idx on public.extraction_corrections (created_by);

-- Where each order came from, for the "orders by channel" report
alter table public.orders
  add column source text check (source in ('booking', 'email', 'scan', 'upload', 'manual')),
  add column intake_id uuid references public.intake_documents(id) on delete set null;
create index orders_intake_idx on public.orders (intake_id);

-- Row level security: shop people (owner, staff) scan and review; reps never
-- see intake. Creating the order is owner-only, like every other order insert.
alter table public.intake_documents enable row level security;
alter table public.extraction_corrections enable row level security;

create policy intake_documents_select on public.intake_documents for select to authenticated
  using (private.is_shop_member(organization_id) or private.is_platform_staff());
create policy intake_documents_insert on public.intake_documents for insert to authenticated
  with check (private.is_shop_member(organization_id) and created_by = (select auth.uid()));
create policy intake_documents_update on public.intake_documents for update to authenticated
  using (private.is_shop_member(organization_id))
  with check (private.is_shop_member(organization_id));

create policy extraction_corrections_select on public.extraction_corrections for select to authenticated
  using (private.is_shop_member(organization_id) or private.is_platform_staff());

-- Private storage for the scans: paths start with the shop's id
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('intake', 'intake', false, 20971520,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do nothing;

create or replace function private.is_shop_member_path(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when split_part(path, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_shop_member(split_part(path, '/', 1)::uuid)
    else false
  end;
$$;
grant execute on function private.is_shop_member_path(text) to authenticated;

create policy intake_files_select on storage.objects for select to authenticated
  using (bucket_id = 'intake' and private.is_shop_member_path(name));
create policy intake_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'intake' and private.is_shop_member_path(name));

-- Turn a reviewed work order into an order, in one transaction: next order
-- number, line items, history, and the corrections the reviewer made.
-- p_order: {customer_id, contact_id, end_client, dealer_po, in_hands_date,
--           is_rush, notes, items: [{description, decoration, sizes: {S: 4}, quantity}]}
-- p_corrections: [{field, extracted, corrected}]
create or replace function public.create_order_from_intake(p_intake uuid, p_order jsonb, p_corrections jsonb)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  doc public.intake_documents;
  next_no int;
  new_id uuid;
  item jsonb;
  pos int := 0;
  pieces int := 0;
  rep text;
begin
  select * into doc from public.intake_documents where id = p_intake for update;
  if doc.id is null or not private.is_owner(doc.organization_id) then
    raise exception 'Only an owner can create orders' using errcode = '42501';
  end if;
  if doc.status = 'converted' then
    raise exception 'This work order is already an order' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customers
                 where id = (p_order ->> 'customer_id')::uuid and organization_id = doc.organization_id) then
    raise exception 'Pick the dealer' using errcode = '22023';
  end if;
  if p_order ->> 'contact_id' is not null and not exists (
       select 1 from public.contacts
       where id = (p_order ->> 'contact_id')::uuid
         and customer_id = (p_order ->> 'customer_id')::uuid) then
    raise exception 'That rep is not at this dealer' using errcode = '22023';
  end if;
  if coalesce(jsonb_array_length(p_order -> 'items'), 0) = 0 then
    raise exception 'Add at least one line item' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('order-number:' || doc.organization_id::text));
  select coalesce(max(number), 1000) + 1 into next_no from public.orders where organization_id = doc.organization_id;

  select coalesce(sum((i ->> 'quantity')::int), 0) into pieces from jsonb_array_elements(p_order -> 'items') i;

  insert into public.orders (organization_id, number, customer_id, contact_id, end_client, dealer_po, stage, is_rush,
                             in_hands_date, garment_hex, ink_hex, color_label, total_pieces, notes, source, intake_id)
  values (doc.organization_id, next_no, (p_order ->> 'customer_id')::uuid, (p_order ->> 'contact_id')::uuid,
          coalesce(nullif(trim(p_order ->> 'end_client'), ''), 'Untitled order'),
          nullif(trim(p_order ->> 'dealer_po'), ''), 'review', coalesce((p_order ->> 'is_rush')::boolean, false),
          (p_order ->> 'in_hands_date')::date, nullif(p_order ->> 'garment_hex', ''), nullif(p_order ->> 'ink_hex', ''),
          nullif(p_order ->> 'color_label', ''), pieces, nullif(trim(p_order ->> 'notes'), ''),
          case when doc.source = 'email' then 'email' when doc.source = 'scan' then 'scan' else 'upload' end, doc.id)
  returning id into new_id;

  for item in select * from jsonb_array_elements(p_order -> 'items') loop
    insert into public.order_items (organization_id, order_id, position, description, decoration, sizes, quantity)
    values (doc.organization_id, new_id, pos, coalesce(nullif(trim(item ->> 'description'), ''), 'Item'),
            nullif(trim(item ->> 'decoration'), ''), coalesce(item -> 'sizes', '{}'::jsonb), (item ->> 'quantity')::int);
    pos := pos + 1;
  end loop;

  select full_name into rep from public.contacts where id = (p_order ->> 'contact_id')::uuid;
  insert into public.order_events (organization_id, order_id, actor_id, message)
  values (doc.organization_id, new_id, (select auth.uid()),
          'Work order received from ' || coalesce(rep, 'the dealer') ||
          case doc.source when 'scan' then ' (scanned)' when 'email' then ' (by email)' else ' (uploaded)' end);

  insert into public.extraction_corrections (organization_id, intake_id, customer_id, field, extracted, corrected, created_by)
  select doc.organization_id, doc.id, (p_order ->> 'customer_id')::uuid, c ->> 'field', c -> 'extracted', c -> 'corrected', (select auth.uid())
  from jsonb_array_elements(coalesce(p_corrections, '[]'::jsonb)) c;

  update public.intake_documents
  set status = 'converted', order_id = new_id, converted_at = now(),
      customer_id = (p_order ->> 'customer_id')::uuid
  where id = doc.id;

  return next_no;
end $$;
revoke all on function public.create_order_from_intake(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.create_order_from_intake(uuid, jsonb, jsonb) to authenticated;
