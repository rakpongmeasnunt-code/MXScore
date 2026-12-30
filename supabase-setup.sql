-- ============================================================
-- MXScore — shared league database
-- Run this once in Supabase: SQL Editor → New query → Run
--
-- Design:
--   * One JSONB document holds the full league state (riders,
--     events, races, lap times, results, settings).
--   * A shared "league code" identifies the league; a "sync key"
--     (a secret you choose) protects it.
--   * Optimistic concurrency: a push only succeeds if the version
--     it was based on still matches, so two devices cannot silently
--     overwrite each other.
--   * All access goes through SECURITY DEFINER functions; the app
--     only needs the publishable anon key (safe to include).
-- ============================================================

create table if not exists public.lap_leagues (
  id text primary key,
  name text not null default 'Motocross League',
  sync_key text not null default '',
  state jsonb not null,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.lap_leagues enable row level security;

-- The app only talks to the functions below.
revoke all on public.lap_leagues from anon, authenticated;

-- ------------------------------------------------------------
-- First device creates the league.
-- ------------------------------------------------------------
create or replace function public.lap_bootstrap(
  p_id text,
  p_key text,
  p_name text,
  p_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.lap_leagues%rowtype;
begin
  if p_id is null or p_id = '' then raise exception 'Missing league code'; end if;
  if p_key is null or p_key = '' then raise exception 'Missing sync key'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' then raise exception 'Invalid league data'; end if;
  if pg_column_size(p_state) > 4 * 1024 * 1024 then raise exception 'League data is too large'; end if;

  perform pg_advisory_xact_lock(hashtext('mx-lap-' || p_id));

  select * into v_row
  from public.lap_leagues
  where id = p_id
  for update;

  if not found then
    insert into public.lap_leagues (id, name, sync_key, state, version)
    values (p_id, coalesce(nullif(p_name, ''), 'Motocross League'), p_key, p_state, 1)
    returning * into v_row;
  elsif v_row.sync_key <> p_key then
    raise exception 'Wrong sync key for this league';
  end if;

  return jsonb_build_object(
    'exists', true,
    'name', v_row.name,
    'state', v_row.state,
    'version', v_row.version
  );
end;
$$;

-- ------------------------------------------------------------
-- Read the league (public — no sync key needed, so viewers can
-- see the leaderboard without being able to write).
-- ------------------------------------------------------------
create or replace function public.lap_get(p_id text, p_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.lap_leagues%rowtype;
begin
  select * into v_row
  from public.lap_leagues
  where id = p_id;

  if not found then
    return jsonb_build_object('exists', false);
  end if;

  return jsonb_build_object(
    'exists', true,
    'name', v_row.name,
    'state', v_row.state,
    'version', v_row.version,
    'updated_at', v_row.updated_at
  );
end;
$$;

-- ------------------------------------------------------------
-- Push an update. Only succeeds if the base version still matches.
-- ------------------------------------------------------------
create or replace function public.lap_push(
  p_id text,
  p_key text,
  p_base_version bigint,
  p_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.lap_leagues%rowtype;
begin
  if p_id is null or p_id = '' then raise exception 'Missing league code'; end if;
  if p_key is null or p_key = '' then raise exception 'Missing sync key'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' then raise exception 'Invalid league data'; end if;
  if pg_column_size(p_state) > 4 * 1024 * 1024 then raise exception 'League data is too large'; end if;

  select * into v_row
  from public.lap_leagues
  where id = p_id
  for update;

  if not found then raise exception 'League is not set up yet'; end if;
  if v_row.sync_key <> p_key then raise exception 'Wrong sync key for this league'; end if;

  if v_row.version <> coalesce(p_base_version, 0) then
    return jsonb_build_object(
      'ok', false,
      'conflict', true,
      'state', v_row.state,
      'version', v_row.version
    );
  end if;

  update public.lap_leagues
  set state = p_state,
      version = version + 1,
      updated_at = now()
  where id = p_id
  returning * into v_row;

  return jsonb_build_object('ok', true, 'version', v_row.version);
end;
$$;

-- ------------------------------------------------------------
-- Force-replace the whole state (backup restore / reset to demo).
-- Requires the sync key; ignores the current version.
-- ------------------------------------------------------------
create or replace function public.lap_replace(
  p_id text,
  p_key text,
  p_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.lap_leagues%rowtype;
begin
  if p_id is null or p_id = '' then raise exception 'Missing league code'; end if;
  if p_key is null or p_key = '' then raise exception 'Missing sync key'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' then raise exception 'Invalid league data'; end if;
  if pg_column_size(p_state) > 4 * 1024 * 1024 then raise exception 'League data is too large'; end if;

  select * into v_row
  from public.lap_leagues
  where id = p_id
  for update;

  if not found then raise exception 'League is not set up yet'; end if;
  if v_row.sync_key <> p_key then raise exception 'Wrong sync key for this league'; end if;

  update public.lap_leagues
  set state = p_state,
      version = version + 1,
      updated_at = now()
  where id = p_id
  returning * into v_row;

  return jsonb_build_object('ok', true, 'version', v_row.version);
end;
$$;

-- ------------------------------------------------------------
-- Permissions
-- ------------------------------------------------------------
revoke all on function public.lap_bootstrap(text, text, text, jsonb) from public, anon;
revoke all on function public.lap_get(text, text) from public, anon;
revoke all on function public.lap_push(text, text, bigint, jsonb) from public, anon;
revoke all on function public.lap_replace(text, text, jsonb) from public, anon;

grant execute on function public.lap_bootstrap(text, text, text, jsonb) to anon;
grant execute on function public.lap_get(text, text) to anon;
grant execute on function public.lap_push(text, text, bigint, jsonb) to anon;
grant execute on function public.lap_replace(text, text, jsonb) to anon;
