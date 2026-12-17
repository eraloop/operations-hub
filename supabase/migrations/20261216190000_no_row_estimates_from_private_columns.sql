-- Row estimates gave other businesses' data away.
--
-- Postgres guesses how many rows a filter will match from statistics made over the whole table, every business's rows together, and for ordinary
-- comparisons (= and < on text, whole numbers, dates, uuids) it does so under row security too. The data API hands that guess to any signed-in caller
-- (`Prefer: count=planned`). So somebody with a login at one business could ask "how many notes come before 'mar'?" of a table they can read nothing
-- of, and narrow another business's value down letter by letter (measured: the note on another business's debt, word for word, in 118 requests).
--
-- A column with `set statistics 0` gets no statistics. What was collected before stays, though, until the column is declared again: so each column
-- is declared again as the type it already has (the table is not rewritten) and set to 0.
--
-- A new column that a signed-in person can read needs `alter table … alter column … set statistics 0` in the migration that adds it, unless it is of
-- a kind left out below. tests/sql/39_row_estimates.sql fails otherwise.

set local lock_timeout = '15s';

-- The columns that must keep no statistics: whatever a signed-in person or a visitor may select, except
--   keys and links between rows, and business_id (every query is planned on them, and an id opens nothing by itself);
--   words limited to a fixed list, true/false, and moments such as created_at;
--   numeric, json and enums (their comparisons are not leakproof, so under row security Postgres does not use their statistics).
-- Arrays are NOT left out: "contains" and "overlaps" are estimated with the comparison of their elements, and that of text is leakproof.
-- Two ids are not left out: they are the whole address of a public payment page. A kind of column nobody has thought of yet is not left out either.
create or replace function private.columns_that_tell()
returns table (relid oid, attnum smallint, attname name, keeps boolean)
language sql
stable
set search_path = ''
as $$
  select c.oid, a.attnum, a.attname, coalesce(a.attstattarget, -1) <> 0
    from pg_catalog.pg_class c
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    join pg_catalog.pg_type ty on ty.oid = a.atttypid
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p')
     and (pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'select') or pg_catalog.has_column_privilege('anon', c.oid, a.attnum, 'select'))
     and (
       (c.relname, a.attname) in (('appointment_deposits', 'id'), ('checkout_payments', 'id'))
       or (
         a.attname <> 'business_id'
         and not exists (select 1 from pg_catalog.pg_constraint k where k.conrelid = c.oid and k.contype in ('p', 'f') and a.attnum = any (k.conkey))
         and a.atttypid not in ('boolean'::regtype, 'timestamptz'::regtype, 'timestamp'::regtype, 'json'::regtype, 'jsonb'::regtype, 'numeric'::regtype)
         and ty.typtype <> 'e'
         and not exists (
           select 1
             from pg_catalog.pg_constraint k
            where k.conrelid = c.oid and k.contype = 'c' and k.conkey = array[a.attnum]
              and pg_catalog.starts_with(pg_catalog.pg_get_constraintdef(k.oid), 'CHECK ((' || pg_catalog.quote_ident(a.attname) || ' = ANY (ARRAY['))
       )
     )
$$;

comment on function private.columns_that_tell() is
  'The columns a signed-in person can filter on whose statistics would give other businesses'' values away. `keeps` is true for one that is not yet set to statistics 0.';
revoke all on function private.columns_that_tell() from public, anon, authenticated;

-- A column cannot be declared again while another is made from it, and first_name is made from the customer's name: it is taken off and put back.
alter table public.contacts drop column first_name;

do $$
declare
  v_table    record;
  v_trigger  record;
  v_triggers jsonb;
begin
  for v_table in
    select t.relid,
           t.relid::regclass as name,
           array_agg(t.attnum) as attnums,
           string_agg(format('alter column %1$I type %2$s%3$s, alter column %1$I set statistics 0',
                             t.attname,
                             format_type(a.atttypid, a.atttypmod),
                             case when a.attcollation <> ty.typcollation then ' collate ' || a.attcollation::regcollation::text else '' end),
                      ', ' order by t.attnum) as changes
      from private.columns_that_tell() t
      join pg_attribute a on a.attrelid = t.relid and a.attnum = t.attnum
      join pg_type ty on ty.oid = a.atttypid
     group by t.relid
     order by t.relid::regclass::text
  loop
    -- A trigger that names one of the columns holds it in place: it comes off and goes back as it was.
    select coalesce(jsonb_agg(jsonb_build_object('name', x.tgname, 'definition', pg_get_triggerdef(x.oid), 'enabled', x.tgenabled)), '[]'::jsonb)
      into v_triggers
      from pg_trigger x
     where x.tgrelid = v_table.relid and not x.tgisinternal
       and exists (
         select 1 from pg_depend d
          where d.classid = 'pg_trigger'::regclass and d.objid = x.oid
            and d.refclassid = 'pg_class'::regclass and d.refobjid = v_table.relid and d.refobjsubid = any (v_table.attnums));

    for v_trigger in select * from jsonb_to_recordset(v_triggers) as r(name text) loop
      execute format('drop trigger %I on %s', v_trigger.name, v_table.name);
    end loop;

    execute format('alter table %s %s', v_table.name, v_table.changes);

    for v_trigger in select * from jsonb_to_recordset(v_triggers) as r(name text, definition text, enabled text) loop
      execute v_trigger.definition;
      if v_trigger.enabled <> 'O' then
        execute format('alter table %s %s trigger %I', v_table.name,
                       case v_trigger.enabled when 'D' then 'disable' when 'R' then 'enable replica' else 'enable always' end, v_trigger.name);
      end if;
    end loop;
  end loop;
end $$;

alter table public.contacts
  add column first_name text generated always as (nullif(split_part(btrim(full_name), ' ', 1), '')) stored;
alter table public.contacts alter column first_name set statistics 0;
comment on column public.contacts.first_name is
  'Generated from full_name; available to template variable mapping (e.g. {{1}} -> contact.first_name).';

do $$
begin
  if exists (select 1 from private.columns_that_tell() where keeps) then
    raise exception 'Some columns still keep statistics';
  end if;
end $$;
