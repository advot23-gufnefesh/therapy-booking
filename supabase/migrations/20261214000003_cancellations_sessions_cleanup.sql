-- 1. Cancellations are recorded (with payment details) so the admin is alerted and reminded to refund.
-- 2. One signed-in session per client: the latest login wins; actions from an older session are refused.
-- 3. A client may have only one unpaid booking at a time; actions of one client are serialised.
-- 4. Slot hold while choosing: 15 minutes.
-- 5. Admin can delete therapists and treatment types (archived instead when they have booking history).
-- 6. Israeli phone numbers only.

-- ---------- Israeli numbers only: mobile 05x, landline 02/03/04/08/09, 07x ----------
create or replace function public.normalize_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d ~ '^0(5[0-9]{8}|[23489][0-9]{7}|7[2-9][0-9]{7})$'   then '972' || substr(d, 2)
    when d ~ '^972(5[0-9]{8}|[23489][0-9]{7}|7[2-9][0-9]{7})$' then d
    else null end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) s;
$$;
alter table public.profiles drop constraint if exists profiles_phone_check;
alter table public.profiles add constraint profiles_phone_check
  check (phone ~ '^972(5[0-9]{8}|[23489][0-9]{7}|7[2-9][0-9]{7})$');

-- ---------- archive flags ----------
alter table public.therapists      add column archived boolean not null default false;
alter table public.treatment_types add column archived boolean not null default false;

-- ---------- single session ----------
alter table public.profiles add column current_session uuid;

create or replace function public.jwt_session()
returns uuid language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid;
$$;

-- called right after a client signs in: this session becomes the only one allowed to act
create or replace function public.claim_session()
returns void language sql security definer set search_path = '' as $$
  update public.profiles set current_session = public.jwt_session() where id = auth.uid();
$$;

create or replace function public.session_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select current_session is null or current_session = public.jwt_session()
                   from public.profiles where id = auth.uid()), false);
$$;

-- locks the client's row (serialises parallel requests from the same client) and checks the session
create or replace function public.lock_client()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_cur uuid;
begin
  if v_uid is null then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  select current_session into v_cur from public.profiles where id = v_uid for update;
  if not found then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if v_cur is not null and v_cur is distinct from public.jwt_session() then
    raise exception 'SESSION_REPLACED' using errcode = 'P0001';
  end if;
  return v_uid;
end $$;

-- ---------- cancellations ----------
create table public.cancellations (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null,
  client_id       uuid references public.profiles(id) on delete set null,
  first_name      text, last_name text, phone text, email text,
  starts_at       timestamptz not null,
  therapist_name  text,
  treatment_name  text,
  paid_at         timestamptz,
  payment_method  text,
  payment_amount  numeric,
  payment_txn_id  text,
  cancelled_by    text not null check (cancelled_by in ('client','admin')),
  cancelled_at    timestamptz not null default now(),
  refund_status   text not null default 'pending' check (refund_status in ('pending','refunded','not_needed')),
  refunded_at     timestamptz,
  notified_at     timestamptz
);
alter table public.cancellations enable row level security;
revoke all on public.cancellations from anon, authenticated;
grant select on public.cancellations to authenticated;
create policy cancellations_admin on public.cancellations for select to authenticated using (public.is_admin());

-- snapshot + delete; returns the cancellation id
create or replace function public.record_and_delete_booking(p_booking_id uuid, p_by text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.cancellations (booking_id, client_id, first_name, last_name, phone, email, starts_at,
      therapist_name, treatment_name, paid_at, payment_method, payment_amount, payment_txn_id, cancelled_by)
  select b.id, b.client_id, p.first_name, p.last_name, p.phone, p.email, s.starts_at, t.name, tt.name,
         b.paid_at, b.payment_method, b.payment_amount, b.payment_txn_id, p_by
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  join public.therapists t on t.id = s.therapist_id
  join public.profiles p on p.id = b.client_id
  left join public.treatment_types tt on tt.id = b.treatment_type_id
  where b.id = p_booking_id
  returning id into v_id;
  delete from public.bookings where id = p_booking_id;
  return v_id;
end $$;
revoke execute on function public.record_and_delete_booking(uuid, text) from public, anon, authenticated;

-- client cancel: an unpaid booking any time (just releases it); a paid one only more than 24h before it starts.
-- Returns the cancellation id for a paid booking (so the admin is alerted), null for an unpaid one.
drop function public.cancel_booking(uuid);
create function public.cancel_booking(p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.lock_client(); v_status text; v_start timestamptz;
begin
  select b.status, s.starts_at into v_status, v_start
  from public.bookings b join public.slots s on s.id = b.slot_id
  where b.id = p_booking_id and b.client_id = v_uid;
  if not found then raise exception 'CANNOT_CANCEL' using errcode = 'P0001'; end if;
  if v_status = 'pending_payment' then
    delete from public.bookings where id = p_booking_id;
    return null;
  end if;
  if v_start <= now() + interval '24 hours' then raise exception 'CANNOT_CANCEL' using errcode = 'P0001'; end if;
  return public.record_and_delete_booking(p_booking_id, 'client');
end $$;

-- admin cancel (any time); paid bookings get a refund reminder too
create or replace function public.admin_cancel_booking(p_booking_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  select status into v_status from public.bookings where id = p_booking_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if v_status = 'pending_payment' then delete from public.bookings where id = p_booking_id; return null; end if;
  return public.record_and_delete_booking(p_booking_id, 'admin');
end $$;

create or replace function public.admin_set_refund(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if p_status not in ('pending','refunded','not_needed') then raise exception 'INVALID_INPUT' using errcode = 'P0001'; end if;
  update public.cancellations set refund_status = p_status,
         refunded_at = case when p_status = 'refunded' then now() end
  where id = p_id;
end $$;

-- ---------- holds: 15 minutes, serialised, session-checked ----------
create or replace function public.hold_slot(p_slot_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.lock_client();
  v_slot public.slots;
  v_until timestamptz := now() + interval '15 minutes';
begin
  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found or v_slot.starts_at <= now() then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bookings b where b.slot_id = p_slot_id and public.booking_live(b)) then
    raise exception 'SLOT_TAKEN' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.slot_holds where slot_id = p_slot_id and client_id <> v_uid and expires_at > now()) then
    raise exception 'SLOT_HELD' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bookings b where b.client_id = v_uid and b.status = 'pending_payment' and public.booking_live(b)) then
    raise exception 'PENDING_EXISTS' using errcode = 'P0001';
  end if;
  delete from public.slot_holds where client_id = v_uid or expires_at <= now();
  insert into public.slot_holds (slot_id, client_id, expires_at) values (p_slot_id, v_uid, v_until);
  return v_until;
end $$;

create or replace function public.book_slot(p_slot_id uuid, p_treatment_type_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.lock_client();
  v_slot public.slots;
  v_type uuid := p_treatment_type_id;
  v_id uuid;
begin
  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found or v_slot.starts_at <= now()
     or not exists (select 1 from public.therapists where id = v_slot.therapist_id and active) then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.slot_holds where slot_id = p_slot_id and client_id <> v_uid and expires_at > now()) then
    raise exception 'SLOT_HELD' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bookings b where b.client_id = v_uid and b.status = 'pending_payment' and public.booking_live(b)) then
    raise exception 'PENDING_EXISTS' using errcode = 'P0001';
  end if;

  if v_type is not null then
    if not exists (select 1 from public.therapist_treatments x join public.treatment_types tt on tt.id = x.treatment_type_id
                   where x.therapist_id = v_slot.therapist_id and x.treatment_type_id = v_type and tt.active) then
      raise exception 'INVALID_TREATMENT' using errcode = 'P0001';
    end if;
  else
    select case when count(*) = 1 then min(x.treatment_type_id::text)::uuid end into v_type
    from public.therapist_treatments x join public.treatment_types tt on tt.id = x.treatment_type_id and tt.active
    where x.therapist_id = v_slot.therapist_id;
    if v_type is null and exists (select 1 from public.therapist_treatments x join public.treatment_types tt
                                  on tt.id = x.treatment_type_id and tt.active where x.therapist_id = v_slot.therapist_id) then
      raise exception 'TREATMENT_REQUIRED' using errcode = 'P0001';
    end if;
  end if;

  perform public.purge_expired(p_slot_id, v_uid, public.week_start_of(v_slot.starts_at));

  begin
    insert into public.bookings (slot_id, client_id, week_start, treatment_type_id, status, payment_expires_at)
    values (p_slot_id, v_uid, public.week_start_of(v_slot.starts_at), v_type, 'pending_payment', now() + interval '15 minutes')
    returning id into v_id;
  exception when unique_violation then
    if exists (select 1 from public.bookings where slot_id = p_slot_id) then
      raise exception 'SLOT_TAKEN' using errcode = 'P0001';
    else
      raise exception 'WEEK_LIMIT' using errcode = 'P0001';
    end if;
  end;
  delete from public.slot_holds where client_id = v_uid;
  return v_id;
end $$;

-- ---------- delete therapist / treatment type ----------
-- returns 'deleted' or 'archived' (kept hidden because past bookings refer to it)
create or replace function public.admin_delete_therapist(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if exists (select 1 from public.bookings b join public.slots s on s.id = b.slot_id
             where s.therapist_id = p_id and s.starts_at > now() and public.booking_live(b)) then
    raise exception 'HAS_FUTURE_BOOKINGS' using errcode = 'P0001';
  end if;
  delete from public.bookings b using public.slots s       -- expired unpaid leftovers
    where s.id = b.slot_id and s.therapist_id = p_id and b.status = 'pending_payment';
  delete from public.slots s where s.therapist_id = p_id
    and not exists (select 1 from public.bookings b where b.slot_id = s.id);
  if exists (select 1 from public.slots where therapist_id = p_id) then
    update public.therapists set active = false, archived = true where id = p_id;
    return 'archived';
  end if;
  delete from public.therapists where id = p_id;
  return 'deleted';
end $$;

create or replace function public.admin_delete_treatment_type(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  delete from public.therapist_treatments where treatment_type_id = p_id;
  if exists (select 1 from public.bookings where treatment_type_id = p_id) then
    update public.treatment_types set active = false, archived = true where id = p_id;
    return 'archived';
  end if;
  delete from public.treatment_types where id = p_id;
  return 'deleted';
end $$;

-- ---------- grants ----------
revoke execute on all functions in schema public from public, anon;
revoke execute on function public.record_and_delete_booking(uuid, text), public.purge_expired(uuid, uuid, date),
  public.lock_client() from authenticated;
grant execute on function public.claim_session(), public.session_ok(), public.cancel_booking(uuid),
  public.admin_cancel_booking(uuid), public.admin_set_refund(uuid, text), public.hold_slot(uuid),
  public.book_slot(uuid, uuid), public.admin_delete_therapist(uuid), public.admin_delete_treatment_type(uuid),
  public.jwt_session()
  to authenticated;
