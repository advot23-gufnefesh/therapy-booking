-- Therapist gender + admin-managed treatment types

alter table public.therapists
  add column gender text check (gender in ('male', 'female'));

create table public.treatment_types (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (char_length(name) between 1 and 60),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- which treatment types each therapist offers
create table public.therapist_treatments (
  therapist_id      uuid not null references public.therapists(id) on delete cascade,
  treatment_type_id uuid not null references public.treatment_types(id) on delete cascade,
  primary key (therapist_id, treatment_type_id)
);

alter table public.bookings
  add column treatment_type_id uuid references public.treatment_types(id) on delete set null;

alter table public.treatment_types      enable row level security;
alter table public.therapist_treatments enable row level security;
revoke all on public.treatment_types, public.therapist_treatments from anon;

create policy tt_read  on public.treatment_types for select to authenticated using (active or public.is_admin());
create policy tt_admin on public.treatment_types for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy th_tt_read  on public.therapist_treatments for select to authenticated using (true);
create policy th_tt_admin on public.therapist_treatments for all    to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- client API (new return shapes) ----------------------------
drop function public.get_week_slots(timestamptz, timestamptz);
create function public.get_week_slots(p_from timestamptz, p_to timestamptz)
returns table (slot_id uuid, therapist_id uuid, therapist_name text, therapist_title text, therapist_gender text,
               treatments jsonb, starts_at timestamptz, ends_at timestamptz, is_taken boolean, is_mine boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, t.id, t.name, t.title, t.gender,
         coalesce((select jsonb_agg(jsonb_build_object('id', tt.id, 'name', tt.name) order by tt.name)
                   from public.therapist_treatments x
                   join public.treatment_types tt on tt.id = x.treatment_type_id and tt.active
                   where x.therapist_id = t.id), '[]'::jsonb),
         s.starts_at, s.ends_at,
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

drop function public.my_bookings();
create function public.my_bookings()
returns table (booking_id uuid, starts_at timestamptz, ends_at timestamptz, therapist_name text, therapist_gender text,
               treatment_name text, attendance text, confirmation_sent_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, s.starts_at, s.ends_at, t.name, t.gender, tt.name, b.attendance, b.confirmation_sent_at
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  join public.therapists t on t.id = s.therapist_id
  left join public.treatment_types tt on tt.id = b.treatment_type_id
  where b.client_id = auth.uid()
  order by s.starts_at desc;
$$;

drop function public.book_slot(uuid);
create function public.book_slot(p_slot_id uuid, p_treatment_type_id uuid default null)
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

  -- treatment type must be one the therapist offers; if omitted and there is exactly one, use it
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
  return v_id;
end $$;

-- ---------- admin API --------------------------------------------------
drop function public.admin_bookings(timestamptz, timestamptz);
create function public.admin_bookings(p_from timestamptz, p_to timestamptz)
returns table (booking_id uuid, slot_id uuid, starts_at timestamptz, ends_at timestamptz,
               therapist_id uuid, therapist_name text, therapist_gender text, treatment_name text,
               client_id uuid, first_name text, last_name text,
               phone text, email text, attendance text, confirmation_sent_at timestamptz, booked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return query
    select b.id, s.id, s.starts_at, s.ends_at, t.id, t.name, t.gender, tt.name, p.id, p.first_name, p.last_name,
           p.phone, p.email, b.attendance, b.confirmation_sent_at, b.created_at
    from public.bookings b
    join public.slots s on s.id = b.slot_id
    join public.therapists t on t.id = s.therapist_id
    join public.profiles p on p.id = b.client_id
    left join public.treatment_types tt on tt.id = b.treatment_type_id
    where s.starts_at >= p_from and s.starts_at < p_to
    order by s.starts_at;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_admin(), public.get_week_slots(timestamptz, timestamptz),
  public.my_bookings(), public.book_slot(uuid, uuid), public.cancel_booking(uuid),
  public.admin_bookings(timestamptz, timestamptz), public.admin_clients(),
  public.admin_create_slots(uuid, timestamptz[], int)
  to authenticated;
