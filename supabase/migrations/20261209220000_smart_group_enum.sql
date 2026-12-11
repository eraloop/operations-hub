-- =============================================================================
-- Customer intelligence, part 1: the "smart group" automation type.
--
-- A new enum value cannot be used in the transaction that adds it, so it gets
-- its own migration; 20261209220100_customer_intelligence.sql uses it.
-- =============================================================================

alter type public.routine_type add value if not exists 'smart_group';
