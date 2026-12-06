-- =============================================================================
-- Reviews: who may change what (security review after Step 4.6)
-- =============================================================================
-- Until now one policy let any staff member insert, update and delete
-- reviews through the API; "only the owner deletes" was enforced by the app
-- alone, and staff could also rewrite ratings and comments or add reviews
-- that looked as if a customer had sent them. Now:
--   * staff read every review, add feedback given in person (source manual)
--     and mark reviews resolved or open again;
--   * only the owner deletes reviews;
--   * ratings and comments stay as the customer gave them: the webhook
--     writes them with the service role, which these rules do not restrict.
-- =============================================================================

drop policy "Members can manage reviews" on public.reviews;

create policy "Members can read reviews"
  on public.reviews for select to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]));

create policy "Members can add reviews given in person"
  on public.reviews for insert to authenticated
  with check (business_id = any ((select private.business_ids())::uuid[]) and source = 'manual');

create policy "Members can resolve reviews"
  on public.reviews for update to authenticated
  using (business_id = any ((select private.business_ids())::uuid[]))
  with check (business_id = any ((select private.business_ids())::uuid[]));

create policy "Owners can delete reviews"
  on public.reviews for delete to authenticated
  using (business_id = any ((select private.owned_business_ids())::uuid[]));

-- Column privileges: what the app writes, nothing else.
revoke insert, update on table public.reviews from authenticated;
grant insert (contact_id, appointment_id, rating, comment, source) on table public.reviews to authenticated;
grant update (resolved_at) on table public.reviews to authenticated;
