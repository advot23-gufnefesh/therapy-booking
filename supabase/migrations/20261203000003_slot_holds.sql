-- 5-minute holds: when a client opens a slot it is reserved for them until they confirm or the hold expires.
-- Cancellation: allowed for any booking that has not started yet.

create table public.slot_holds (
  slot_id    uuid primary key references public.slots(id) on delete cascade,
  client_id  uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null
);
create index slot_holds_client_idx on public.slot_holds (client_id);
alter table public.slot_holds enable row level security;          -- no policies: only via functions
revoke all on public.slot_holds from anon, authenticated;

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
  select * into v_slot from public.slots where id = p_slot_id for update;   -- serialises competing clicks
  if not found or v_slot.starts_at <= now() then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bookings where slot_id = p_slot_id) then
    raise exception 'SLOT_TAKEN' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.slot_holds where slot_id = p_slot_id and client_id <> v_uid and expires_at > now()) then
    raise exception 'SLOT_HELD' using errcode = 'P0001';
  end if;
  delete from public.slot_holds where client_id = v_uid or expires_at <= now();  -- one hold per client, tidy up
  insert into public.slot_holds (slot_id, client_id, expires_at) values (p_slot_id, v_uid, v_until);
  return v_until;
end $$;

create or replace function public.release_hold(p_slot_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.slot_holds where slot_id = p_slot_id and client_id = auth.uid();
$$;

-- slot list: a slot held by someone else counts as taken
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
  left join public.bookings b on b.slot_id = s.id
  where auth.uid() is not null
    and s.starts_at >= greatest(p_from, now())
    and s.starts_at <  p_to
    and p_to - p_from <= interval '62 days'
  order by s.starts_at, t.name;
$$;

-- booking must not steal a slot someone else is holding; on success the client's hold is cleared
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

  begin
    insert into public.bookings (slot_id, client_id, week_start, treatment_type_id)
    values (p_slot_id, v_uid, public.week_start_of(v_slot.starts_at), v_type)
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

-- clients may cancel any booking that has not started yet
create or replace function public.cancel_booking(p_booking_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.bookings b
  using public.slots s
  where b.id = p_booking_id and b.client_id = auth.uid()
    and s.id = b.slot_id and s.starts_at > now();
  if not found then
    raise exception 'CANNOT_CANCEL' using errcode = 'P0001';
  end if;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_admin(), public.get_week_slots(timestamptz, timestamptz),
  public.my_bookings(), public.book_slot(uuid, uuid), public.cancel_booking(uuid),
  public.hold_slot(uuid), public.release_hold(uuid),
  public.admin_bookings(timestamptz, timestamptz), public.admin_clients(),
  public.admin_create_slots(uuid, timestamptz[], int)
  to authenticated;
