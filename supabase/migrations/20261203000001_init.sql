-- =====================================================================
--  Booking system – initial schema
--  Every table has RLS enabled. Clients only ever see their own rows.
--  Admins are listed in public.admins. Writes go through SECURITY DEFINER
--  functions that validate input (no dynamic SQL anywhere → no injection).
-- =====================================================================

create extension if not exists btree_gist with schema extensions;

-- ---------- helpers --------------------------------------------------
create or replace function public.normalize_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d ~ '^0[0-9]{8,9}$'     then '972' || substr(d, 2)
    when d ~ '^972[0-9]{8,9}$'   then d
    else null end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) s;
$$;

-- Week starts on Sunday, Israel time
create or replace function public.week_start_of(ts timestamptz)
returns date language sql immutable set search_path = '' as $$
  select ((ts at time zone 'Asia/Jerusalem')::date
          - extract(dow from (ts at time zone 'Asia/Jerusalem'))::int);
$$;

-- ---------- tables ---------------------------------------------------
create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  first_name  text not null check (char_length(first_name) between 1 and 50),
  last_name   text not null check (char_length(last_name)  between 1 and 50),
  email       text not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone       text not null unique check (phone ~ '^972[0-9]{8,9}$'),
  created_at  timestamptz not null default now()
);

create table public.therapists (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  title       text check (char_length(title) <= 80),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.slots (
  id            uuid primary key default gen_random_uuid(),
  therapist_id  uuid not null references public.therapists(id) on delete restrict,
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  created_at    timestamptz not null default now(),
  check (ends_at > starts_at),
  -- a therapist can never have two overlapping time slots
  constraint slots_no_overlap exclude using gist (
    therapist_id with =, tstzrange(starts_at, ends_at) with &&
  )
);
create index slots_starts_at_idx on public.slots (starts_at);

create table public.bookings (
  id                    uuid primary key default gen_random_uuid(),
  slot_id               uuid not null unique references public.slots(id) on delete restrict, -- one booking per slot
  client_id             uuid not null references public.profiles(id) on delete cascade,
  week_start            date not null,
  attendance            text not null default 'pending' check (attendance in ('pending','attended','no_show')),
  confirmation_sent_at  timestamptz,
  created_at            timestamptz not null default now(),
  constraint one_booking_per_week unique (client_id, week_start)                  -- one meeting per week
);
create index bookings_client_idx on public.bookings (client_id);

-- login throttling (only the service role touches this table)
create table public.auth_attempts (
  id          bigint generated always as identity primary key,
  kind        text not null,          -- 'login' | 'register'
  key         text not null,          -- phone or ip
  success     boolean not null,
  created_at  timestamptz not null default now()
);
create index auth_attempts_key_idx on public.auth_attempts (key, created_at desc);

-- ---------- role check ----------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- RLS ------------------------------------------------------
alter table public.admins        enable row level security;
alter table public.profiles      enable row level security;
alter table public.therapists    enable row level security;
alter table public.slots         enable row level security;
alter table public.bookings      enable row level security;
alter table public.auth_attempts enable row level security;   -- no policies = no access

revoke all on public.auth_attempts from anon, authenticated;
revoke all on public.admins, public.profiles, public.therapists, public.slots, public.bookings from anon;

create policy admins_self   on public.admins   for select to authenticated using (user_id = auth.uid());

create policy profiles_own   on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());

create policy therapists_read  on public.therapists for select to authenticated using (active or public.is_admin());
create policy therapists_admin on public.therapists for all    to authenticated using (public.is_admin()) with check (public.is_admin());

create policy slots_read  on public.slots for select to authenticated using (true);
create policy slots_admin on public.slots for all    to authenticated using (public.is_admin()) with check (public.is_admin());

create policy bookings_own   on public.bookings for select to authenticated using (client_id = auth.uid() or public.is_admin());
create policy bookings_admin on public.bookings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy bookings_admin_del on public.bookings for delete to authenticated using (public.is_admin());

-- clients may not write tables directly: only through the functions below
revoke insert, update, delete on public.profiles, public.bookings from authenticated;
grant  update (attendance), delete on public.bookings to authenticated;  -- still limited to admins by RLS

-- ---------- client API ----------------------------------------------
-- Week view for clients: shows whether a slot is taken, never by whom.
create or replace function public.get_week_slots(p_from timestamptz, p_to timestamptz)
returns table (slot_id uuid, therapist_id uuid, therapist_name text, therapist_title text,
               starts_at timestamptz, ends_at timestamptz, is_taken boolean, is_mine boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, t.id, t.name, t.title, s.starts_at, s.ends_at,
         (b.id is not null), coalesce(b.client_id = auth.uid(), false)
  from public.slots s
  join public.therapists t on t.id = s.therapist_id and t.active
  left join public.bookings b on b.slot_id = s.id
  where auth.uid() is not null
    and s.starts_at >= greatest(p_from, now())
    and s.starts_at <  p_to
    and p_to - p_from <= interval '62 days'
  order by s.starts_at, t.name;
$$;

-- Client's own bookings with therapist details
create or replace function public.my_bookings()
returns table (booking_id uuid, starts_at timestamptz, ends_at timestamptz, therapist_name text,
               attendance text, confirmation_sent_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, s.starts_at, s.ends_at, t.name, b.attendance, b.confirmation_sent_at
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  join public.therapists t on t.id = s.therapist_id
  where b.client_id = auth.uid()
  order by s.starts_at desc;
$$;

create or replace function public.book_slot(p_slot_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_slot public.slots;
  v_id uuid;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;

  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found or v_slot.starts_at <= now() then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.therapists where id = v_slot.therapist_id and active) then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;

  begin
    insert into public.bookings (slot_id, client_id, week_start)
    values (p_slot_id, v_uid, public.week_start_of(v_slot.starts_at))
    returning id into v_id;
  exception when unique_violation then
    if exists (select 1 from public.bookings where slot_id = p_slot_id) then
      raise exception 'SLOT_TAKEN' using errcode = 'P0001';
    else
      raise exception 'WEEK_LIMIT' using errcode = 'P0001';
    end if;
  end;
  return v_id;
end $$;

create or replace function public.cancel_booking(p_booking_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.bookings b
  using public.slots s
  where b.id = p_booking_id and b.client_id = auth.uid()
    and s.id = b.slot_id and s.starts_at > now() + interval '24 hours';
  if not found then
    raise exception 'CANNOT_CANCEL' using errcode = 'P0001';
  end if;
end $$;

-- ---------- admin API -----------------------------------------------
create or replace function public.admin_bookings(p_from timestamptz, p_to timestamptz)
returns table (booking_id uuid, slot_id uuid, starts_at timestamptz, ends_at timestamptz,
               therapist_id uuid, therapist_name text, client_id uuid, first_name text, last_name text,
               phone text, email text, attendance text, confirmation_sent_at timestamptz, booked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return query
    select b.id, s.id, s.starts_at, s.ends_at, t.id, t.name, p.id, p.first_name, p.last_name,
           p.phone, p.email, b.attendance, b.confirmation_sent_at, b.created_at
    from public.bookings b
    join public.slots s on s.id = b.slot_id
    join public.therapists t on t.id = s.therapist_id
    join public.profiles p on p.id = b.client_id
    where s.starts_at >= p_from and s.starts_at < p_to
    order by s.starts_at;
end $$;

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
    left join public.bookings b on b.client_id = p.id
    left join public.slots s on s.id = b.slot_id
    group by p.id
    order by p.created_at desc;
end $$;

-- Bulk-create slots; silently skips ones that would overlap an existing slot.
create or replace function public.admin_create_slots(p_therapist_id uuid, p_starts timestamptz[], p_minutes int)
returns int language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if p_minutes not between 10 and 240 or coalesce(array_length(p_starts, 1), 0) > 500 then
    raise exception 'INVALID_INPUT' using errcode = 'P0001';
  end if;
  insert into public.slots (therapist_id, starts_at, ends_at)
  select p_therapist_id, x, x + make_interval(mins => p_minutes)
  from unnest(p_starts) as x
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------- function privileges -------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_admin(), public.get_week_slots(timestamptz, timestamptz),
  public.my_bookings(), public.book_slot(uuid), public.cancel_booking(uuid),
  public.admin_bookings(timestamptz, timestamptz), public.admin_clients(),
  public.admin_create_slots(uuid, timestamptz[], int)
  to authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;
