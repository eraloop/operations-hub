-- =============================================================================
-- Enum extensions for public web booking and visit checkout payment methods
-- =============================================================================
-- Kept in a separate migration file so PostgreSQL commits the new enum values
-- before subsequent tables, triggers and functions reference them.

alter type public.appointment_source add value if not exists 'web';

do $$
begin
  if not exists (
    select 1 from pg_type t
     where t.typname = 'visit_payment_method'
       and t.typnamespace = 'public'::regnamespace
  ) then
    create type public.visit_payment_method as enum (
      'cash',
      'mtn_momo',
      'orange_money',
      'card',
      'bank_transfer',
      'other'
    );
  end if;
end;
$$;
