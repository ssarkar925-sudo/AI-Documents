-- A narrowly scoped server credential avoids requiring a full service-role key.
create table if not exists docprint_private.rate_limit_credential (
  singleton boolean primary key default true check (singleton),
  secret_hash text not null check (secret_hash ~ '^[a-f0-9]{64}$')
);
alter table docprint_private.rate_limit_credential enable row level security;
revoke all on docprint_private.rate_limit_credential from public, anon, authenticated;

create or replace function public.docprint_rate_limit_with_token(
  p_token text, p_key text, p_action text, p_limit integer, p_window_seconds integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' or not exists (
    select 1 from docprint_private.rate_limit_credential
    where singleton and secret_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  ) then
    raise exception 'Invalid rate limit credential' using errcode = '42501';
  end if;
  return public.docprint_rate_limit(p_key, p_action, p_limit, p_window_seconds);
end;
$$;
revoke all on function public.docprint_rate_limit_with_token(text, text, text, integer, integer) from public;
grant execute on function public.docprint_rate_limit_with_token(text, text, text, integer, integer) to anon, authenticated, service_role;
