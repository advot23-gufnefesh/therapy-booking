-- Mandatory payment through Peach.
-- A new booking starts as 'pending_payment' and holds the slot for 30 minutes. It becomes 'confirmed' only
-- after the payment-verify edge function finds the payment in the Peach API (or an admin marks it paid).
-- An expired pending booking no longer blocks anyone; it is removed the next time someone needs that slot/week.

alter table public.bookings
  add column status             text not null default 'confirmed' check (status in ('pending_payment','confirmed')),
  add column payment_expires_at timestamptz,
  add column paid_at            timestamptz,
  add column payment_method     text check (payment_method in ('peach','manual')),
  add column payment_txn_id     text unique,          -- a Peach transaction can pay for one booking only
  add column payment_amount     numeric,
  add column payment_checked_at timestamptz;          -- throttles calls to the Peach API

-- true while a booking still occupies its slot
create or replace function public.booking_live(b public.bookings)
returns boolean language sql stable set search_path = '' as $$
  select b.status = 'confirmed' or b.payment_expires_at > now();
$$;

-- every payment notification Peach sends us, kept for the admin (e.g. a payment that arrived after expiry)
create table public.payment_events (
  id          bigint generated always as identity primary key,
  booking_id  uuid,
  outcome     text not null,        -- confirmed | already_confirmed | not_found | not_verified | conflict
  txn_id      text,
  amount      numeric,
  payer_email text,
  raw         jsonb,
  created_at  timestamptz not null default now()
);
alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;
grant select on public.payment_events to authenticated;
create policy payment_events_admin on public.payment_events for select to authenticated using (public.is_admin());

-- removes pending bookings whose 30 minutes are over, for one slot and/or one client's week
create or replace function public.purge_expired(p_slot_id uuid, p_client uuid, p_week date)
returns void language sql security definer set search_path = '' as $$
  delete from public.bookings
  where status = 'pending_payment' and payment_expires_at <= now()
    and (slot_id = p_slot_id or (client_id = p_client and week_start = p_week));
$$;
revoke execute on function public.purge_expired(uuid, uuid, date) from public, anon, authenticated;

create or replace function public.hold_slot(p_slot_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_slot public.slots;
  v_until timestamptz := now() + interval '5 minutes';
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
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
  delete from public.slot_holds where client_id = v_uid or expires_at <= now();
  insert into public.slot_holds (slot_id, client_id, expires_at) values (p_slot_id, v_uid, v_until);
  return v_until;
end $$;

create or replace function public.get_week_slots(p_from timestamptz, p_to timestamptz)
returns table (slot_id uuid, therapist_id uuid, therapist_name text, therapist_title text, therapist_gender text,
               treatments jsonb, starts_at timestamptz, ends_at timestamptz, is_taken boolean, is_mine boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, t.id, t.name, t.title, t.gender,
         coalesce((select jsonb_agg(jsonb_build_object('id', tt.id, 'name', tt.name) order by tt.name)
                   from public.therapist_treatments x
                   join public.treatment_types tt on tt.id = x.treatment_type_id and tt.active
                   where x.therapist_id = t.id), '[]'::jsonb),
         s.starts_at, s.ends_at,
         (b.id is not null or exists (select 1 from public.slot_holds h
                                      where h.slot_id = s.id and h.client_id <> auth.uid() and h.expires_at > now())),
         coalesce(b.client_id = auth.uid(), false)
  from public.slots s
  join public.therapists t on t.id = s.therapist_id and t.active
  left join public.bookings b on b.slot_id = s.id and public.booking_live(b)
  where auth.uid() is not null
    and s.starts_at >= greatest(p_from, now())
    and s.starts_at <  p_to
    and p_to - p_from <= interval '62 days'
  order by s.starts_at, t.name;
$$;

-- creates the booking as pending payment (30 minutes); confirmation happens after payment
create or replace function public.book_slot(p_slot_id uuid, p_treatment_type_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_slot public.slots;
  v_type uuid := p_treatment_type_id;
  v_id uuid;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;

  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found or v_slot.starts_at <= now()
     or not exists (select 1 from public.therapists where id = v_slot.therapist_id and active) then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.slot_holds where slot_id = p_slot_id and client_id <> v_uid and expires_at > now()) then
    raise exception 'SLOT_HELD' using errcode = 'P0001';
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
    values (p_slot_id, v_uid, public.week_start_of(v_slot.starts_at), v_type, 'pending_payment', now() + interval '30 minutes')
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

-- a pending (unpaid) booking can be cancelled any time; a confirmed one up to 24h before
create or replace function public.cancel_booking(p_booking_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.bookings b
  using public.slots s
  where b.id = p_booking_id and b.client_id = auth.uid() and s.id = b.slot_id
    and (b.status = 'pending_payment' or s.starts_at > now() + interval '24 hours');
  if not found then
    raise exception 'CANNOT_CANCEL' using errcode = 'P0001';
  end if;
end $$;

drop function public.my_bookings();
create function public.my_bookings()
returns table (booking_id uuid, starts_at timestamptz, ends_at timestamptz, therapist_name text, therapist_gender text,
               treatment_name text, attendance text, confirmation_sent_at timestamptz,
               status text, payment_expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, s.starts_at, s.ends_at, t.name, t.gender, tt.name, b.attendance, b.confirmation_sent_at,
         b.status, b.payment_expires_at
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  join public.therapists t on t.id = s.therapist_id
  left join public.treatment_types tt on tt.id = b.treatment_type_id
  where b.client_id = auth.uid() and public.booking_live(b)
  order by s.starts_at desc;
$$;

drop function public.admin_bookings(timestamptz, timestamptz);
create function public.admin_bookings(p_from timestamptz, p_to timestamptz)
returns table (booking_id uuid, slot_id uuid, starts_at timestamptz, ends_at timestamptz,
               therapist_id uuid, therapist_name text, therapist_gender text, treatment_name text,
               client_id uuid, first_name text, last_name text,
               phone text, email text, attendance text, confirmation_sent_at timestamptz,
               whatsapp_sent_at timestamptz, booked_at timestamptz,
               status text, payment_expires_at timestamptz, paid_at timestamptz, payment_method text, payment_amount numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return query
    select b.id, s.id, s.starts_at, s.ends_at, t.id, t.name, t.gender, tt.name, p.id, p.first_name, p.last_name,
           p.phone, p.email, b.attendance, b.confirmation_sent_at, b.whatsapp_sent_at, b.created_at,
           b.status, b.payment_expires_at, b.paid_at, b.payment_method, b.payment_amount
    from public.bookings b
    join public.slots s on s.id = b.slot_id
    join public.therapists t on t.id = s.therapist_id
    join public.profiles p on p.id = b.client_id
    left join public.treatment_types tt on tt.id = b.treatment_type_id
    where s.starts_at >= p_from and s.starts_at < p_to and public.booking_live(b)
    order by s.starts_at;
end $$;

-- statistics count confirmed bookings only
create or replace function public.admin_clients()
returns table (id uuid, first_name text, last_name text, email text, phone text, created_at timestamptz,
               total bigint, attended bigint, no_show bigint, next_at timestamptz, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return query
    select p.id, p.first_name, p.last_name, p.email, p.phone, p.created_at,
           count(b.id),
           count(b.id) filter (where b.attendance = 'attended'),
           count(b.id) filter (where b.attendance = 'no_show'),
           min(s.starts_at) filter (where s.starts_at > now()),
           max(s.starts_at) filter (where s.starts_at <= now())
    from public.profiles p
    left join public.bookings b on b.client_id = p.id and b.status = 'confirmed'
    left join public.slots s on s.id = b.slot_id
    group by p.id
    order by p.created_at desc;
end $$;

-- fallback: admin confirms a booking as paid (cash, transfer, or a Peach payment that could not be matched)
create or replace function public.admin_mark_paid(p_booking_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  update public.bookings set status = 'confirmed', paid_at = now(), payment_method = 'manual'
  where id = p_booking_id and status = 'pending_payment';
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
end $$;

revoke execute on all functions in schema public from public, anon;
revoke execute on function public.purge_expired(uuid, uuid, date) from authenticated;
grant execute on function public.my_bookings(), public.admin_bookings(timestamptz, timestamptz),
  public.admin_clients(), public.admin_mark_paid(uuid), public.book_slot(uuid, uuid),
  public.cancel_booking(uuid), public.hold_slot(uuid), public.get_week_slots(timestamptz, timestamptz),
  public.booking_live(public.bookings)
  to authenticated;
