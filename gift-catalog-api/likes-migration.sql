-- Likes Collector: per-stream snapshots and read-only overlay access.
-- Run once in the existing Supabase SQL Editor.

create table if not exists public.likes_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  ingest_token_hash text not null unique,
  overlay_token_hash text not null unique,
  total_likes bigint,
  snapshot_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  stopped_at timestamptz
);

create index if not exists likes_sessions_user_created_idx
  on public.likes_sessions(user_id, created_at desc);

create table if not exists public.likes_viewers (
  session_id uuid not null references public.likes_sessions(id) on delete cascade,
  viewer_id text not null,
  name text not null default 'Зритель',
  avatar_url text,
  likes bigint not null default 0 check (likes >= 0),
  updated_at timestamptz not null default now(),
  primary key (session_id, viewer_id)
);

create index if not exists likes_viewers_rank_idx
  on public.likes_viewers(session_id, likes desc);

alter table public.likes_sessions enable row level security;
alter table public.likes_viewers enable row level security;

revoke all on public.likes_sessions from anon, authenticated;
revoke all on public.likes_viewers from anon, authenticated;

create or replace function public.replace_likes_snapshot(
  p_session_id uuid,
  p_total_likes bigint,
  p_viewers jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'service_role required';
  end if;
  if p_viewers is null or jsonb_typeof(p_viewers) <> 'array' then
    raise exception 'Viewers must be a JSON array';
  end if;
  if p_total_likes is not null and p_total_likes < 0 then
    raise exception 'Total likes cannot be negative';
  end if;

  update public.likes_sessions
  set total_likes = p_total_likes, snapshot_at = now()
  where id = p_session_id and active = true and expires_at > now();

  if not found then
    raise exception 'Active likes session not found';
  end if;

  delete from public.likes_viewers where session_id = p_session_id;

  insert into public.likes_viewers(session_id, viewer_id, name, avatar_url, likes, updated_at)
  select
    p_session_id,
    item->>'id',
    coalesce(nullif(item->>'name', ''), 'Зритель'),
    nullif(item->>'avatar', ''),
    (item->>'likes')::bigint,
    now()
  from jsonb_array_elements(p_viewers) as rows(item)
  where coalesce(item->>'id', '') <> ''
    and coalesce(item->>'likes', '') ~ '^\d+$';
end;
$$;

revoke all on function public.replace_likes_snapshot(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.replace_likes_snapshot(uuid,bigint,jsonb) to service_role;
