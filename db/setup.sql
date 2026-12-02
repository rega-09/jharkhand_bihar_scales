begin;
create table if not exists public.products (
  slug text primary key,
  name text not null,
  category text not null,
  model text not null default '',
  capacity numeric check (capacity > 0),
  increment text not null default '',
  features text not null default '',
  price integer check (price > 0),
  price_status text not null check (price_status in ('estimate','confirmed','quote')),
  photo text not null default '',
  illustrative boolean not null default false,
  status text not null check (status in ('draft','published','archived')),
  check ((price_status = 'quote') = (price is null))
);
create table if not exists public.enquiries (
  reference uuid primary key,
  product text references public.products(slug),
  name text not null,
  contact text not null,
  quantity integer not null check (quantity between 1 and 100000),
  requirements text not null default '',
  status text not null default 'New' check (status in ('New','Contacted','Quote Sent','Closed')),
  notes text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists public.staff (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.products enable row level security;
alter table public.enquiries enable row level security;
alter table public.staff enable row level security;
revoke all on public.products, public.enquiries, public.staff from public, anon, authenticated;
grant select, insert, update on public.products, public.enquiries, public.staff to service_role;
commit;

begin;
create table if not exists public.orders (
  reference uuid primary key, request_key uuid unique not null, fingerprint text not null,
  customer jsonb not null, lines jsonb not null, total bigint not null check(total > 0),
  status text not null default 'Placed' check(status in ('Placed','Confirmed','Dispatched','Delivered','Cancelled')),
  created_at timestamptz not null default now()
);
create index if not exists orders_date on public.orders(created_at desc, reference desc);
create table if not exists public.reviews (
  id uuid primary key, reference uuid not null references public.orders, product text not null references public.products(slug),
  author text not null, rating integer not null check(rating between 1 and 5), body text not null,
  created_at timestamptz not null default now(), unique(reference,product)
);
create index if not exists reviews_product on public.reviews(product,created_at desc,id desc);
alter table public.orders enable row level security;
alter table public.reviews enable row level security;
revoke all on public.orders, public.reviews from public,anon,authenticated;
grant select, insert, update on public.orders, public.reviews to service_role;

create or replace function public.place_cod_order(p_key uuid,p_fingerprint text,p_customer jsonb,p_items jsonb,p_reference uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  existing public.orders;
  product public.products;
  item jsonb;
  lines jsonb := '[]';
  total bigint := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_key::text,0));
  select * into existing from public.orders where request_key=p_key;
  if found then return to_jsonb(existing); end if;
  for item in select value from jsonb_array_elements(p_items) order by value->>'slug' loop
    select * into product from public.products where slug=item->>'slug' for share;
    if not found or product.status <> 'published' or product.price_status <> 'confirmed'
      or product.price is distinct from (item->>'price')::integer then
      raise sqlstate 'PT409' using message='A product or price changed. Review your cart before ordering.';
    end if;
    total := total + product.price::bigint*(item->>'quantity')::integer;
    lines := lines || jsonb_build_object('slug',product.slug,'name',product.name,'price',product.price,'quantity',(item->>'quantity')::integer);
  end loop;
  insert into public.orders(reference,request_key,fingerprint,customer,lines,total)
  values(p_reference,p_key,p_fingerprint,p_customer,lines,total) returning * into existing;
  return to_jsonb(existing);
end; $$;
create or replace function public.review_summary(p_product text) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('count',count(*),'average',avg(rating)) from public.reviews where product=p_product
$$;
revoke all on function public.place_cod_order(uuid,text,jsonb,jsonb,uuid), public.review_summary(text) from public,anon,authenticated;
grant execute on function public.place_cod_order(uuid,text,jsonb,jsonb,uuid), public.review_summary(text) to service_role;
commit;
