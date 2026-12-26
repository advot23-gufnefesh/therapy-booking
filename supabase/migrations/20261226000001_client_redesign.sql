-- Client site redesign: sign-in with email + password (through client-auth only), one 15-minute timer from
-- choosing a time until paying, moving a paid treatment to another time, and "I won't make it" notices.
-- Deploy together with the functions and the site: from here on the old name + phone sign-in stops working.

-- ---------- sessions: opened by the server only, closed after 24 hours without activity ----------
alter table public.profiles add column last_seen_at timestamptz not null default now();

-- client-auth records the session it opened. A session opened any other way can read and book nothing.
drop function public.claim_session();

create or replace function public.session_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select current_session = public.jwt_session() and last_seen_at > now() - interval '24 hours'
                   from public.profiles where id = auth.uid()), false);
$$;

-- 'ok' | 'replaced' (signed in elsewhere) | 'idle' (24 hours without activity) | 'none' (not a client)
-- p_active: the person did something since the last check. An open tab alone does not keep the session alive.
create function public.session_state(p_active boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare v_cur uuid; v_seen timestamptz;
begin
  select current_session, last_seen_at into v_cur, v_seen from public.profiles where id = auth.uid();
  if not found then return 'none'; end if;
  if v_cur is null or v_cur is distinct from public.jwt_session() then return 'replaced'; end if;
  if v_seen <= now() - interval '24 hours' then return 'idle'; end if;
  if p_active and v_seen < now() - interval '1 minute' then
    update public.profiles set last_seen_at = now() where id = auth.uid();
  end if;
  return 'ok';
end $$;

create or replace function public.lock_client()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_cur uuid; v_seen timestamptz;
begin
  if v_uid is null then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  select current_session, last_seen_at into v_cur, v_seen from public.profiles where id = v_uid for update;
  if not found then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if v_cur is null or v_cur is distinct from public.jwt_session() then
    raise exception 'SESSION_REPLACED' using errcode = 'P0001';
  end if;
  if v_seen <= now() - interval '24 hours' then raise exception 'SESSION_IDLE' using errcode = 'P0001'; end if;
  update public.profiles set last_seen_at = now() where id = v_uid;
  return v_uid;
end $$;

drop policy profiles_own on public.profiles;
create policy profiles_own on public.profiles for select to authenticated
  using ((id = auth.uid() and (select public.session_ok())) or (select public.is_admin()));
drop policy bookings_own on public.bookings;
create policy bookings_own on public.bookings for select to authenticated
  using ((client_id = auth.uid() and (select public.session_ok())) or (select public.is_admin()));

create or replace function public.release_hold(p_slot_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.slot_holds where slot_id = p_slot_id and client_id = auth.uid() and public.session_ok();
$$;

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
  where ((select public.session_ok()) or (select public.is_admin()))
    and s.starts_at >= greatest(p_from, now())
    and s.starts_at <  p_to
    and p_to - p_from <= interval '62 days'
  order by s.starts_at, t.name, s.id;
$$;

-- ---------- one timer ----------
-- slot_holds.expires_at is the time the client sees. An unpaid booking keeps its slot 2 minutes longer
-- (payment_expires_at), so a payment made in the last moments is not lost; my_bookings shows the client's time.
create or replace function public.hold_slot(p_slot_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.lock_client();
  v_slot public.slots;
  v_until timestamptz;
begin
  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found or v_slot.starts_at <= now()
     or not exists (select 1 from public.therapists where id = v_slot.therapist_id and active) then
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
  -- choosing the same time again keeps the time that is already running
  select expires_at into v_until from public.slot_holds
    where slot_id = p_slot_id and client_id = v_uid and expires_at > now();
  v_until := coalesce(v_until, now() + interval '15 minutes');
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
  v_until timestamptz;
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
  -- the time that started when the slot was chosen simply goes on
  select expires_at into v_until from public.slot_holds
    where slot_id = p_slot_id and client_id = v_uid and expires_at > now();
  if v_until is null then raise exception 'HOLD_EXPIRED' using errcode = 'P0001'; end if;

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
    values (p_slot_id, v_uid, public.week_start_of(v_slot.starts_at), v_type, 'pending_payment', v_until + interval '2 minutes')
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

-- ---------- moving a paid treatment, and telling the team about an absence ----------
alter table public.bookings
  add column rescheduled_at     timestamptz,
  add column reschedule_count   int not null default 0,
  add column absence_notified_at timestamptz;

drop function public.my_bookings();
create function public.my_bookings()
returns table (booking_id uuid, starts_at timestamptz, ends_at timestamptz, therapist_name text, therapist_gender text,
               treatment_name text, attendance text, confirmation_sent_at timestamptz,
               status text, payment_expires_at timestamptz, treatment_type_id uuid, absence_notified_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- an ended session gets an error, never an empty list that looks like "nothing booked"
  if not public.session_ok() then raise exception 'SESSION_REPLACED' using errcode = 'P0001'; end if;
  return query
  select b.id, s.starts_at, s.ends_at, t.name, t.gender, tt.name, b.attendance, b.confirmation_sent_at,
         b.status, b.payment_expires_at - interval '2 minutes', b.treatment_type_id, b.absence_notified_at
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  join public.therapists t on t.id = s.therapist_id
  left join public.treatment_types tt on tt.id = b.treatment_type_id
  where b.client_id = auth.uid() and public.booking_live(b)
  order by s.starts_at desc;
end $$;

-- Moves the booking itself, so the payment stays with it. One statement changes the time: the old one is
-- released only if the new one was taken. Allowed until 24 hours before the current time.
create function public.reschedule_booking(p_booking_id uuid, p_slot_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.lock_client();
  v_b public.bookings;
  v_start timestamptz;
  v_slot public.slots;
begin
  select * into v_b from public.bookings where id = p_booking_id and client_id = v_uid and status = 'confirmed' for update;
  if not found then raise exception 'CANNOT_MOVE' using errcode = 'P0001'; end if;
  select starts_at into v_start from public.slots where id = v_b.slot_id;
  if v_start <= now() + interval '24 hours' then raise exception 'CANNOT_MOVE' using errcode = 'P0001'; end if;
  -- each move sends an email: keeps one account from using up the mailbox's daily quota
  if v_b.reschedule_count >= 10 then raise exception 'MOVE_LIMIT' using errcode = 'P0001'; end if;

  -- both times, always in the same order, so two clients moving into each other's time never block one another
  perform 1 from public.slots where id in (v_b.slot_id, p_slot_id) order by id for update;
  select * into v_slot from public.slots where id = p_slot_id;
  if not found or v_slot.id = v_b.slot_id or v_slot.starts_at <= now()
     or not exists (select 1 from public.therapists where id = v_slot.therapist_id and active) then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.slot_holds where slot_id = p_slot_id and client_id <> v_uid and expires_at > now()) then
    raise exception 'SLOT_HELD' using errcode = 'P0001';
  end if;
  if v_b.treatment_type_id is not null
     and not exists (select 1 from public.therapist_treatments x join public.treatment_types tt on tt.id = x.treatment_type_id
                     where x.therapist_id = v_slot.therapist_id and x.treatment_type_id = v_b.treatment_type_id and tt.active) then
    raise exception 'INVALID_TREATMENT' using errcode = 'P0001';
  end if;

  perform public.purge_expired(p_slot_id, v_uid, public.week_start_of(v_slot.starts_at));
  begin
    update public.bookings
      set slot_id = p_slot_id, week_start = public.week_start_of(v_slot.starts_at),
          rescheduled_at = now(), reschedule_count = reschedule_count + 1,
          confirmation_sent_at = null, whatsapp_sent_at = null, absence_notified_at = null
      where id = p_booking_id;
  exception when unique_violation then
    if exists (select 1 from public.bookings where slot_id = p_slot_id) then
      raise exception 'SLOT_TAKEN' using errcode = 'P0001';
    else
      raise exception 'WEEK_LIMIT' using errcode = 'P0001';
    end if;
  end;
  delete from public.slot_holds where client_id = v_uid;
end $$;

-- Marks the notice as sent (once) before cancel-alert emails the team. True = this call should send it.
create function public.claim_absence(p_booking_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.lock_client(); v_start timestamptz; v_done timestamptz;
begin
  select s.starts_at, b.absence_notified_at into v_start, v_done
  from public.bookings b join public.slots s on s.id = b.slot_id
  where b.id = p_booking_id and b.client_id = v_uid and b.status = 'confirmed' for update of b;
  if not found or v_start <= now() or v_start > now() + interval '24 hours' then
    raise exception 'CANNOT_NOTIFY' using errcode = 'P0001';
  end if;
  if v_done is not null then return false; end if;
  update public.bookings set absence_notified_at = now() where id = p_booking_id;
  return true;
end $$;

-- ---------- grants ----------
revoke execute on function public.session_state(boolean), public.my_bookings(), public.reschedule_booking(uuid, uuid),
  public.claim_absence(uuid) from public, anon;
grant execute on function public.session_state(boolean), public.my_bookings(), public.reschedule_booking(uuid, uuid),
  public.claim_absence(uuid) to authenticated;
