-- Shared, server-only rate limits. No customer documents or raw IP addresses are stored.
create schema if not exists docprint_private;
revoke all on schema docprint_private from public, anon, authenticated;

create table if not exists docprint_private.rate_limits (
  key_hash text primary key check (key_hash ~ '^[a-f0-9]{64}$'),
  hits integer not null check (hits >= 0),
  reset_at timestamptz not null
);
alter table docprint_private.rate_limits enable row level security;
revoke all on docprint_private.rate_limits from public, anon, authenticated;
create index if not exists rate_limits_reset_at_idx on docprint_private.rate_limits(reset_at);

create or replace function public.docprint_rate_limit(
  p_key text, p_action text, p_limit integer, p_window_seconds integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  t timestamptz := clock_timestamp();
  n integer := 0;
  expiry timestamptz;
begin
  if p_key !~ '^[a-f0-9]{64}$' or p_key is null
    or p_action is null or p_action not in ('check', 'consume', 'reset')
    or p_limit is null or p_limit < 1 or p_limit > 1000
    or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid rate limit parameters';
  end if;
  if p_action = 'reset' then
    delete from docprint_private.rate_limits where key_hash = p_key;
    return jsonb_build_object('allowed', true, 'retry_after', 0);
  elsif p_action = 'consume' then
    insert into docprint_private.rate_limits as r (key_hash, hits, reset_at)
    values (p_key, 1, t + make_interval(secs => p_window_seconds))
    on conflict (key_hash) do update set
      hits = case when r.reset_at <= t then 1 else least(r.hits + 1, p_limit + 1) end,
      reset_at = case when r.reset_at <= t then t + make_interval(secs => p_window_seconds) else r.reset_at end
    returning hits, reset_at into n, expiry;
  else
    select hits, reset_at into n, expiry from docprint_private.rate_limits where key_hash = p_key;
  end if;
  -- Bounded opportunistic cleanup of expired counters.
  if random() < 0.01 then
    delete from docprint_private.rate_limits where key_hash in (
      select key_hash from docprint_private.rate_limits where reset_at < t limit 100
    ) and reset_at < t;
  end if;
  return jsonb_build_object('allowed', coalesce(expiry <= t or n <= p_limit, true)
      and (p_action <> 'check' or coalesce(expiry <= t or n < p_limit, true)),
    'retry_after', greatest(0, ceil(extract(epoch from (expiry - t)))::integer));
end;
$$;
revoke all on function public.docprint_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.docprint_rate_limit(text, text, integer, integer) to service_role;
