-- A customer who is deleted takes their visits, packages and debts with them, and so their sales leave End of day, Analytics and the profit of months
-- gone by. Anyone on the team could do that. Now only the owner can, once the customer has bought something; a wrong number or somebody who only
-- ever wrote in is still deleted by whoever notices.
--
-- The rule is on the table, not in the screen: the data API takes a delete from any member.

-- Has bought something: a visit that was finished (also one opened again or cancelled since) or paid at, a package, a debt or a payment of one that
-- stands, or a deposit paid on a booking. (Having sold for the business, or brought it a friend, is not buying.)
create or replace function private.contact_has_bought(p_contact_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.visits v
            where v.contact_id = p_contact_id
              and (v.status = 'completed' or v.completed_at is not null or v.first_completed_at is not null or coalesce(v.amount_paid, 0) > 0))
      or exists (select 1 from public.customer_packages p where p.contact_id = p_contact_id)
      or exists (select 1 from public.owed_entries e where e.contact_id = p_contact_id and e.voided_at is null)
      or exists (select 1 from public.appointments a where a.contact_id = p_contact_id and a.deposit_paid);
$$;

revoke all on function private.contact_has_bought(uuid) from public, anon, authenticated;

create or replace function private.contact_delete_by_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Not one of the team deleting a customer: the server's own work, or a business being removed with everything in it.
  if auth.uid() is null or current_setting('role', true) is distinct from 'authenticated'
     or not exists (select 1 from public.businesses b where b.id = old.business_id and b.status <> 'deleting') then
    return old;
  end if;
  if old.business_id = any (private.owned_business_ids()) then
    return old;
  end if;
  -- A visit that is being finished this very moment would go unseen, and be deleted as if it were no sale. The delete gives way, at once: waiting
  -- for the visit while holding the customer would be a deadlock with the checkout, which holds the visit and then wants the customer.
  begin
    perform 1 from public.visits v where v.contact_id = old.id for no key update nowait;
  exception when lock_not_available then
    raise exception 'A visit of this customer is being saved' using errcode = 'lock_not_available', hint = 'contact_busy';
  end;
  if private.contact_has_bought(old.id) then
    raise exception 'Only the owner can delete a customer who has bought something' using errcode = 'insufficient_privilege', hint = 'owner_deletes_buyers';
  end if;
  return old;
end;
$$;

revoke all on function private.contact_delete_by_owner() from public, anon, authenticated;

create trigger contacts_deleted_by_owner
  before delete on public.contacts
  for each row execute function private.contact_delete_by_owner();

-- For the customer's page, to say so before the button is pressed. False for a customer of another business.
create or replace function public.contact_has_bought(p_contact_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.contacts c where c.id = p_contact_id and c.business_id = any (private.business_ids()))
     and private.contact_has_bought(p_contact_id);
$$;

comment on function public.contact_has_bought(uuid) is
  'Customer page: whether this customer of the current business has bought something, which makes deleting them the owner''s.';
revoke all on function public.contact_has_bought(uuid) from public, anon;
grant execute on function public.contact_has_bought(uuid) to authenticated, service_role;
