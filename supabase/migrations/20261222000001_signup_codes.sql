-- Registration needs a one-time code sent to the email address.
-- No personal details are kept here: code_hash is a keyed fingerprint (made by client-auth) of the code
-- together with the name, phone and email it was requested for, so it is only good for those details.
create table public.signup_codes (
  id          uuid primary key default gen_random_uuid(),
  code_hash   text not null,
  tries       int  not null default 0,
  expires_at  timestamptz not null default now() + interval '10 minutes'
);
alter table public.signup_codes enable row level security;   -- no policies = no access
revoke all on public.signup_codes from public, anon, authenticated;
grant select, insert, delete on public.signup_codes to service_role;

-- One try at a code: 'ok' (and the code is used up), 'wrong', or 'expired' (late, unknown, used, or 5 wrong tries).
-- The counter goes up in the same statement that checks it, so parallel requests get no extra tries.
create or replace function public.use_signup_code(p_id uuid, p_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_hash text;
begin
  update public.signup_codes set tries = tries + 1
    where id = p_id and expires_at > now() and tries < 5
    returning code_hash into v_hash;
  if v_hash is null then return 'expired'; end if;
  if v_hash is distinct from p_hash then return 'wrong'; end if;
  delete from public.signup_codes where id = p_id;
  return 'ok';
end $$;
revoke all on function public.use_signup_code(uuid, text) from public, anon, authenticated;
grant execute on function public.use_signup_code(uuid, text) to service_role;
