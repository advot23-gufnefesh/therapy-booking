-- "I paid but it was not recognised": the client reports a payment by hand, with a screenshot that is emailed to
-- the team (function payment-report; the picture is not stored here). The time stays reserved until the team
-- checks, for up to 24 hours and never past the treatment itself. Peach goes on being checked meanwhile.
alter table public.bookings add column payment_reported_at timestamptz;

-- Marks the report (once per booking) before the email goes out.
-- Returns the previous expiry, so the function can undo it if the email fails; null = already reported.
create function public.claim_payment_report(p_booking_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.lock_client(); v_start timestamptz; v_done timestamptz; v_until timestamptz;
begin
  select s.starts_at, b.payment_reported_at, b.payment_expires_at into v_start, v_done, v_until
  from public.bookings b join public.slots s on s.id = b.slot_id
  where b.id = p_booking_id and b.client_id = v_uid and b.status = 'pending_payment' and public.booking_live(b)
  for update of b;
  if not found then raise exception 'CANNOT_REPORT' using errcode = 'P0001'; end if;
  if v_done is not null then return null; end if;
  update public.bookings
    set payment_reported_at = now(),
        payment_expires_at = greatest(v_until, least(v_start, now() + interval '24 hours'))
    where id = p_booking_id;
  return v_until;
end $$;

drop function public.my_bookings();
create function public.my_bookings()
returns table (booking_id uuid, starts_at timestamptz, ends_at timestamptz, therapist_name text, therapist_gender text,
               treatment_name text, attendance text, confirmation_sent_at timestamptz,
               status text, payment_expires_at timestamptz, treatment_type_id uuid, absence_notified_at timestamptz,
               payment_reported_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- an ended session gets an error, never an empty list that looks like "nothing booked"
  if not public.session_ok() then raise exception 'SESSION_REPLACED' using errcode = 'P0001'; end if;
  return query
  select b.id, s.starts_at, s.ends_at, t.name, t.gender, tt.name, b.attendance, b.confirmation_sent_at,
         b.status, b.payment_expires_at - interval '2 minutes', b.treatment_type_id, b.absence_notified_at,
         b.payment_reported_at
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  join public.therapists t on t.id = s.therapist_id
  left join public.treatment_types tt on tt.id = b.treatment_type_id
  where b.client_id = auth.uid() and public.booking_live(b)
  order by s.starts_at desc;
end $$;

drop function public.admin_bookings(timestamptz, timestamptz);
create function public.admin_bookings(p_from timestamptz, p_to timestamptz)
returns table (booking_id uuid, slot_id uuid, starts_at timestamptz, ends_at timestamptz,
               therapist_id uuid, therapist_name text, therapist_gender text, treatment_name text,
               client_id uuid, first_name text, last_name text,
               phone text, email text, attendance text, confirmation_sent_at timestamptz,
               whatsapp_sent_at timestamptz, booked_at timestamptz,
               status text, payment_expires_at timestamptz, paid_at timestamptz, payment_method text, payment_amount numeric,
               payment_reported_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return query
    select b.id, s.id, s.starts_at, s.ends_at, t.id, t.name, t.gender, tt.name, p.id, p.first_name, p.last_name,
           p.phone, p.email, b.attendance, b.confirmation_sent_at, b.whatsapp_sent_at, b.created_at,
           b.status, b.payment_expires_at, b.paid_at, b.payment_method, b.payment_amount, b.payment_reported_at
    from public.bookings b
    join public.slots s on s.id = b.slot_id
    join public.therapists t on t.id = s.therapist_id
    join public.profiles p on p.id = b.client_id
    left join public.treatment_types tt on tt.id = b.treatment_type_id
    where s.starts_at >= p_from and s.starts_at < p_to and public.booking_live(b)
    order by s.starts_at;
end $$;

revoke execute on function public.claim_payment_report(uuid), public.my_bookings(),
  public.admin_bookings(timestamptz, timestamptz) from public, anon;
grant execute on function public.claim_payment_report(uuid), public.my_bookings(),
  public.admin_bookings(timestamptz, timestamptz) to authenticated;
