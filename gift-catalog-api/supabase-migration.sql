-- Personal TikTok gift catalogs for Gift Action Builder.
-- Run once in Supabase SQL Editor.

create table if not exists public.tiktok_gift_catalogs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  room_id text not null,
  source text not null default 'unknown',
  gift_count integer not null default 0,
  fetched_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tiktok_gifts (
  user_id uuid not null references auth.users(id) on delete cascade,
  gift_id text not null,
  name text not null default '',
  diamond_count integer,
  image_url text,
  raw jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, gift_id)
);

alter table public.tiktok_gift_catalogs enable row level security;
alter table public.tiktok_gifts enable row level security;

drop policy if exists "Users can read their own TikTok catalog metadata" on public.tiktok_gift_catalogs;
create policy "Users can read their own TikTok catalog metadata"
  on public.tiktok_gift_catalogs for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can read their own TikTok gifts" on public.tiktok_gifts;
create policy "Users can read their own TikTok gifts"
  on public.tiktok_gifts for select to authenticated
  using (auth.uid() = user_id);

-- Writes are performed only by the API using the Supabase service-role key.
-- The function replaces metadata and gift rows atomically.
create or replace function public.replace_tiktok_gift_catalog(
  p_user_id uuid,
  p_username text,
  p_room_id text,
  p_source text,
  p_gifts jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'service_role required';
  end if;
  if jsonb_typeof(p_gifts) <> 'array' or jsonb_array_length(p_gifts) = 0 then
    raise exception 'Gift list must be a non-empty JSON array';
  end if;

  delete from public.tiktok_gifts where user_id = p_user_id;

  insert into public.tiktok_gifts (user_id, gift_id, name, diamond_count, image_url, raw, updated_at)
  select
    p_user_id,
    coalesce(nullif(g->>'giftId', ''), 'name:' || lower(coalesce(g->>'name', 'unknown'))),
    coalesce(g->>'name', ''),
    case when coalesce(g->>'diamondCount', '') ~ '^\\d+$' then (g->>'diamondCount')::integer else null end,
    nullif(g->>'imageUrl', ''),
    coalesce(g->'raw', '{}'::jsonb),
    now()
  from jsonb_array_elements(p_gifts) as gifts(g);

  insert into public.tiktok_gift_catalogs (user_id, username, room_id, source, gift_count, fetched_at, updated_at)
  values (p_user_id, p_username, p_room_id, coalesce(p_source, 'unknown'), jsonb_array_length(p_gifts), now(), now())
  on conflict (user_id) do update set
    username = excluded.username,
    room_id = excluded.room_id,
    source = excluded.source,
    gift_count = excluded.gift_count,
    fetched_at = excluded.fetched_at,
    updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.replace_tiktok_gift_catalog(uuid,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.replace_tiktok_gift_catalog(uuid,text,text,text,jsonb) to service_role;

grant select on public.tiktok_gift_catalogs, public.tiktok_gifts to authenticated;
