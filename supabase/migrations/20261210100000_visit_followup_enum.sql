-- =============================================================================
-- Follow-ups and loyalty, part 1: the "after a visit" automation type.
--
-- A new enum value cannot be used in the transaction that adds it, so it gets
-- its own migration; 20261210100100_followups_and_loyalty.sql uses it.
-- =============================================================================

alter type public.routine_type add value if not exists 'visit_followup';
