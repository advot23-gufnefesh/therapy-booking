-- Track when the admin sent a WhatsApp confirmation; cancellation allowed up to 24h before the session.

alter table public.bookings add column whatsapp_sent_at timestamptz;
grant update (whatsapp_sent_at) on public.bookings to authenticated;   -- still admins only, via RLS

drop function public.admin_bookings(timestamptz, timestamptz);
create function public.admin_bookings(p_from timestamptz, p_to timestamptz)
returns table (booking_id uuid, slot_id uuid, starts_at timestamptz, ends_at timestamptz,
               therapist_id uuid, therapist_name text, therapist_gender text, treatment_name text,
               client_id uuid, first_name text, last_name text,
               phone text, email text, attendance text, confirmation_sent_at timestamptz,
               whatsapp_sent_at timestamptz, booked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return query
    select b.id, s.id, s.starts_at, s.ends_at, t.id, t.name, t.gender, tt.name, p.id, p.first_name, p.last_name,
           p.phone, p.email, b.attendance, b.confirmation_sent_at, b.whatsapp_sent_at, b.created_at
    from public.bookings b
    join public.slots s on s.id = b.slot_id
    join public.therapists t on t.id = s.therapist_id
    join public.profiles p on p.id = b.client_id
    left join public.treatment_types tt on tt.id = b.treatment_type_id
    where s.starts_at >= p_from and s.starts_at < p_to
    order by s.starts_at;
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

revoke execute on function public.admin_bookings(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_bookings(timestamptz, timestamptz) to authenticated;
