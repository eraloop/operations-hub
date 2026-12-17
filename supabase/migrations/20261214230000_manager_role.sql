-- A third kind of person on a team: the manager (the next migration says what they may do). Its own file: a new value of an enum cannot be used
-- in the transaction that adds it.
-- (between the owner and staff: lists ordered by role put the manager in the middle)
alter type public.member_role add value if not exists 'manager' before 'staff';
