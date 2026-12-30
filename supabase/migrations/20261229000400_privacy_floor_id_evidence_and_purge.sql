-- PR-4: Close 10-athlete cycle privacy suppression bypasses (including derived
-- counts, complementary exact-reconstruction, independent org statistics, and
-- legacy frozen release sanitization), non-admin ID evidence & hold_basis
-- disclosure, orphaned storage objects on retention_command('run_cleanup'),
-- duplicate-reference hold checks, and legacy orphan reconciliation (Findings 8, 9, 10).

-- 1. Shared suppression projection for frozen/legacy cycle release payloads.
--    Applies primary + complementary suppression, exact-reconstruction guards,
--    and derived-gap suppression without mutating immutable release rows.
create or replace function ams_private.sanitize_cycle_release_payload(
  p_payload jsonb,
  p_floor integer default 10
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_floor integer := coalesce(p_floor, (p_payload->>'minimum_contributors')::integer, 10);
  v_s jsonb := coalesce(p_payload->'summary', '{}'::jsonb);
  v_x jsonb := coalesce(p_payload->'exceptions', '{}'::jsonb);
  v_c jsonb := coalesce(p_payload->'city_metrics', '{}'::jsonb);
  v_elig_tot integer := nullif(v_s->>'eligible', '')::integer;
  v_comp_tot integer := coalesce(nullif(v_s->>'completed', '')::integer, nullif(v_c->'baseline'->>'count', '')::integer);
  v_pair_tot integer := coalesce(nullif(v_s->>'paired', '')::integer, nullif(v_c->'paired'->>'count', '')::integer);
  v_gap_tot integer := nullif(v_s->>'retest_gap', '')::integer;
  v_miss_tot integer := nullif(v_x->>'missing_required_tests', '')::integer;
  v_suppress_elig_tot boolean := false;
  v_suppress_comp_tot boolean := false;
  v_suppress_pair_tot boolean := false;
  v_suppress_gap_tot boolean := false;
  v_suppress_miss_tot boolean := false;
  v_dists jsonb;
  v_orgs jsonb;
  v_k_tot integer;
  v_k_prim integer;
  v_k_comp integer;
  v_pub_sum integer;
  v_rem integer;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return p_payload;
  end if;

  -- Project districts with independent primary + complementary + derived-gap suppression on eligible/baseline/paired.
  create temp table if not exists _c6v4_san_dist (
    ord integer primary key,
    raw jsonb not null,
    elig integer,
    elig_supp boolean not null default false,
    elig_status text,
    base integer,
    base_supp boolean not null default false,
    base_status text,
    pair integer,
    pair_supp boolean not null default false,
    pair_status text
  ) on commit drop;
  truncate _c6v4_san_dist;

  insert into _c6v4_san_dist (ord, raw, elig, elig_supp, elig_status, base, base_supp, base_status, pair, pair_supp, pair_status)
  select
    t.ord::int,
    t.d,
    nullif(t.d->>'eligible', '')::integer,
    (
      ams_private.jsonb_is_null(t.d->'eligible')
      or coalesce((t.d->'baseline'->>'suppressed')::boolean, false)
      or (nullif(t.d->>'eligible', '')::integer > 0 and nullif(t.d->>'eligible', '')::integer < v_floor)
    ),
    case
      when coalesce(nullif(t.d->>'eligible_status', ''), '') in ('insufficient_sample', 'withheld') then t.d->>'eligible_status'
      when nullif(t.d->>'eligible', '')::integer = 0 then 'empty'
      when nullif(t.d->>'eligible', '')::integer > 0 and nullif(t.d->>'eligible', '')::integer < v_floor then 'insufficient_sample'
      when ams_private.jsonb_is_null(t.d->'eligible') then coalesce(nullif(t.d->'baseline'->>'status', ''), 'insufficient_sample')
      when coalesce((t.d->'baseline'->>'suppressed')::boolean, false) then coalesce(nullif(t.d->'baseline'->>'status', ''), 'withheld')
      else 'published'
    end,
    nullif(t.d->'baseline'->>'count', '')::integer,
    (
      coalesce((t.d->'baseline'->>'suppressed')::boolean, false)
      or (nullif(t.d->'baseline'->>'count', '')::integer > 0 and nullif(t.d->'baseline'->>'count', '')::integer < v_floor)
    ),
    case
      when coalesce((t.d->'baseline'->>'suppressed')::boolean, false) then coalesce(nullif(t.d->'baseline'->>'status', ''), 'insufficient_sample')
      when nullif(t.d->'baseline'->>'count', '')::integer = 0 then 'empty'
      when nullif(t.d->'baseline'->>'count', '')::integer < v_floor then 'insufficient_sample'
      else 'published'
    end,
    nullif(t.d->'paired'->>'count', '')::integer,
    (
      coalesce((t.d->'paired'->>'suppressed')::boolean, false)
      or (nullif(t.d->'paired'->>'count', '')::integer > 0 and nullif(t.d->'paired'->>'count', '')::integer < v_floor)
    ),
    case
      when coalesce((t.d->'paired'->>'suppressed')::boolean, false) then coalesce(nullif(t.d->'paired'->>'status', ''), 'insufficient_sample')
      when nullif(t.d->'paired'->>'count', '')::integer = 0 then 'empty'
      when nullif(t.d->'paired'->>'count', '')::integer < v_floor then 'insufficient_sample'
      else 'published'
    end
  from jsonb_array_elements(coalesce(p_payload->'districts', '[]'::jsonb)) with ordinality as t(d, ord);

  -- Protect small derived gaps on legacy district rows before complementary passes
  update _c6v4_san_dist
     set base_supp = true, base_status = 'withheld'
   where not base_supp and not pair_supp
     and base is not null and pair is not null
     and (base - pair) > 0 and (base - pair) < v_floor;

  update _c6v4_san_dist
     set elig_supp = true, elig_status = 'withheld'
   where not elig_supp and not pair_supp
     and elig is not null and pair is not null
     and (elig - pair) > 0 and (elig - pair) < v_floor;

  -- District baseline complementary + exact-reconstruction guard
  loop
    select count(*) filter (where base_supp),
           count(*) filter (where base_status = 'insufficient_sample'),
           count(*) filter (where base_status = 'withheld'),
           coalesce(sum(base) filter (where not base_supp), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_pub_sum
      from _c6v4_san_dist;
    v_rem := case when v_comp_tot is not null then v_comp_tot - v_pub_sum else null end;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or (v_rem is not null and (v_rem < v_floor or (v_k_prim > 0 and (v_rem - v_k_comp * v_floor) < greatest(v_k_prim + 2, 3)))));
    if not exists (select 1 from _c6v4_san_dist where not base_supp and coalesce(base, 0) > 0) then
      v_suppress_comp_tot := true;
      exit;
    end if;
    update _c6v4_san_dist
       set base_supp = true, base_status = 'withheld'
     where ord = (select ord from _c6v4_san_dist where not base_supp and coalesce(base, 0) > 0 order by base asc, ord asc limit 1);
  end loop;

  -- District eligible complementary + exact-reconstruction guard
  loop
    select count(*) filter (where elig_supp),
           count(*) filter (where elig_status = 'insufficient_sample'),
           count(*) filter (where elig_status = 'withheld'),
           coalesce(sum(elig) filter (where not elig_supp), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_pub_sum
      from _c6v4_san_dist;
    v_rem := case when v_elig_tot is not null then v_elig_tot - v_pub_sum else null end;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or (v_rem is not null and (v_rem < v_floor or (v_k_prim > 0 and (v_rem - v_k_comp * v_floor) < greatest(v_k_prim + 2, 3)))));
    if not exists (select 1 from _c6v4_san_dist where not elig_supp and coalesce(elig, 0) > 0) then
      v_suppress_elig_tot := true;
      exit;
    end if;
    update _c6v4_san_dist
       set elig_supp = true, elig_status = 'withheld'
     where ord = (select ord from _c6v4_san_dist where not elig_supp and coalesce(elig, 0) > 0 order by elig asc, ord asc limit 1);
  end loop;

  -- District paired complementary + exact-reconstruction guard
  loop
    select count(*) filter (where pair_supp),
           count(*) filter (where pair_status = 'insufficient_sample'),
           count(*) filter (where pair_status = 'withheld'),
           coalesce(sum(pair) filter (where not pair_supp), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_pub_sum
      from _c6v4_san_dist;
    v_rem := case when v_pair_tot is not null then v_pair_tot - v_pub_sum else null end;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or (v_rem is not null and (v_rem < v_floor or (v_k_prim > 0 and (v_rem - v_k_comp * v_floor) < greatest(v_k_prim + 2, 3)))));
    if not exists (select 1 from _c6v4_san_dist where not pair_supp and coalesce(pair, 0) > 0) then
      v_suppress_pair_tot := true;
      exit;
    end if;
    update _c6v4_san_dist
       set pair_supp = true, pair_status = 'withheld'
     where ord = (select ord from _c6v4_san_dist where not pair_supp and coalesce(pair, 0) > 0 order by pair asc, ord asc limit 1);
  end loop;

  -- Project organizations with independent primary + complementary + derived-gap suppression on eligible, completed, paired, retest_gap.
  create temp table if not exists _c6v4_san_org (
    ord integer primary key,
    raw jsonb not null,
    elig integer,
    elig_supp boolean not null default false,
    elig_status text,
    comp integer,
    comp_supp boolean not null default false,
    comp_status text,
    pair integer,
    pair_supp boolean not null default false,
    pair_status text,
    gap integer,
    gap_supp boolean not null default false,
    gap_status text
  ) on commit drop;
  truncate _c6v4_san_org;

  insert into _c6v4_san_org (
    ord, raw, elig, elig_supp, elig_status, comp, comp_supp, comp_status,
    pair, pair_supp, pair_status, gap, gap_supp, gap_status
  )
  select
    t.ord::int,
    t.o,
    nullif(t.o->>'eligible', '')::integer,
    (
      ams_private.jsonb_is_null(t.o->'eligible')
      or coalesce((t.o->>'suppressed')::boolean, false)
      or (nullif(t.o->>'eligible', '')::integer > 0 and nullif(t.o->>'eligible', '')::integer < v_floor)
    ),
    case
      when coalesce(nullif(t.o->>'eligible_status', ''), '') in ('insufficient_sample', 'withheld') then t.o->>'eligible_status'
      when coalesce((t.o->>'suppressed')::boolean, false) then coalesce(nullif(t.o->>'status', ''), 'insufficient_sample')
      when nullif(t.o->>'eligible', '')::integer = 0 then 'empty'
      when nullif(t.o->>'eligible', '')::integer < v_floor then 'insufficient_sample'
      when ams_private.jsonb_is_null(t.o->'eligible') then 'insufficient_sample'
      else 'published'
    end,
    nullif(t.o->>'completed', '')::integer,
    (
      ams_private.jsonb_is_null(t.o->'completed')
      or coalesce((t.o->>'suppressed')::boolean, false)
      or (nullif(t.o->>'completed', '')::integer > 0 and nullif(t.o->>'completed', '')::integer < v_floor)
    ),
    case
      when coalesce(nullif(t.o->>'completed_status', ''), '') in ('insufficient_sample', 'withheld') then t.o->>'completed_status'
      when coalesce((t.o->>'suppressed')::boolean, false) then coalesce(nullif(t.o->>'status', ''), 'insufficient_sample')
      when nullif(t.o->>'completed', '')::integer = 0 then 'empty'
      when nullif(t.o->>'completed', '')::integer < v_floor then 'insufficient_sample'
      when ams_private.jsonb_is_null(t.o->'completed') then 'insufficient_sample'
      else 'published'
    end,
    nullif(t.o->>'paired', '')::integer,
    (
      ams_private.jsonb_is_null(t.o->'paired')
      or coalesce((t.o->>'suppressed')::boolean, false)
      or coalesce((t.o->>'paired_suppressed')::boolean, false)
      or (nullif(t.o->>'paired', '')::integer > 0 and nullif(t.o->>'paired', '')::integer < v_floor)
    ),
    case
      when coalesce(nullif(t.o->>'paired_status', ''), '') in ('insufficient_sample', 'withheld') then t.o->>'paired_status'
      when coalesce((t.o->>'suppressed')::boolean, false) then coalesce(nullif(t.o->>'status', ''), 'insufficient_sample')
      when nullif(t.o->>'paired', '')::integer = 0 then 'empty'
      when nullif(t.o->>'paired', '')::integer < v_floor then 'insufficient_sample'
      when ams_private.jsonb_is_null(t.o->'paired') then 'insufficient_sample'
      else 'published'
    end,
    nullif(t.o->>'retest_gap', '')::integer,
    (
      ams_private.jsonb_is_null(t.o->'retest_gap')
      or coalesce((t.o->>'suppressed')::boolean, false)
      or coalesce((t.o->>'paired_suppressed')::boolean, false)
      or (nullif(t.o->>'paired', '')::integer > 0 and nullif(t.o->>'paired', '')::integer < v_floor)
      or (nullif(t.o->>'retest_gap', '')::integer > 0 and nullif(t.o->>'retest_gap', '')::integer < v_floor)
    ),
    case
      when coalesce(nullif(t.o->>'retest_gap_status', ''), '') in ('insufficient_sample', 'withheld') then t.o->>'retest_gap_status'
      when coalesce(nullif(t.o->>'paired_status', ''), '') in ('insufficient_sample', 'withheld') then t.o->>'paired_status'
      when nullif(t.o->>'retest_gap', '')::integer > 0 and nullif(t.o->>'retest_gap', '')::integer < v_floor then 'insufficient_sample'
      when nullif(t.o->>'paired', '')::integer > 0 and nullif(t.o->>'paired', '')::integer < v_floor then 'insufficient_sample'
      when ams_private.jsonb_is_null(t.o->'retest_gap') then 'insufficient_sample'
      else 'published'
    end
  from jsonb_array_elements(coalesce(p_payload->'organizations', '[]'::jsonb)) with ordinality as t(o, ord);

  -- Suppress org completed / eligible when derived gap < floor
  update _c6v4_san_org
     set comp_supp = true,
         comp_status = 'withheld',
         gap_supp = true,
         gap_status = 'insufficient_sample'
   where not comp_supp and not pair_supp
     and comp is not null and pair is not null
     and (comp - pair) > 0 and (comp - pair) < v_floor;

  update _c6v4_san_org
     set elig_supp = true,
         elig_status = 'withheld'
   where not elig_supp and not pair_supp
     and elig is not null and pair is not null
     and (elig - pair) > 0 and (elig - pair) < v_floor;

  -- Complementary + exact-reconstruction guards on org paired, completed, eligible
  loop
    select count(*) filter (where pair_supp),
           count(*) filter (where pair_status = 'insufficient_sample'),
           count(*) filter (where pair_status = 'withheld'),
           coalesce(sum(pair) filter (where not pair_supp), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_pub_sum
      from _c6v4_san_org;
    v_rem := case when v_pair_tot is not null then v_pair_tot - v_pub_sum else null end;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or (v_rem is not null and (v_rem < v_floor or (v_k_prim > 0 and (v_rem - v_k_comp * v_floor) < greatest(v_k_prim + 2, 3)))));
    if not exists (select 1 from _c6v4_san_org where not pair_supp and coalesce(pair, 0) > 0) then
      v_suppress_pair_tot := true;
      exit;
    end if;
    update _c6v4_san_org
       set pair_supp = true, pair_status = 'withheld',
           gap_supp = true, gap_status = case when gap_supp then gap_status else 'withheld' end
     where ord = (select ord from _c6v4_san_org where not pair_supp and coalesce(pair, 0) > 0 order by pair asc, ord asc limit 1);
  end loop;

  loop
    select count(*) filter (where comp_supp),
           count(*) filter (where comp_status = 'insufficient_sample'),
           count(*) filter (where comp_status = 'withheld'),
           coalesce(sum(comp) filter (where not comp_supp), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_pub_sum
      from _c6v4_san_org;
    v_rem := case when v_comp_tot is not null then v_comp_tot - v_pub_sum else null end;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or (v_rem is not null and (v_rem < v_floor or (v_k_prim > 0 and (v_rem - v_k_comp * v_floor) < greatest(v_k_prim + 2, 3)))));
    if not exists (select 1 from _c6v4_san_org where not comp_supp and coalesce(comp, 0) > 0) then
      v_suppress_comp_tot := true;
      exit;
    end if;
    update _c6v4_san_org
       set comp_supp = true, comp_status = 'withheld',
           gap_supp = true, gap_status = case when gap_supp then gap_status else 'withheld' end
     where ord = (select ord from _c6v4_san_org where not comp_supp and coalesce(comp, 0) > 0 order by comp asc, ord asc limit 1);
  end loop;

  loop
    select count(*) filter (where elig_supp),
           count(*) filter (where elig_status = 'insufficient_sample'),
           count(*) filter (where elig_status = 'withheld'),
           coalesce(sum(elig) filter (where not elig_supp), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_pub_sum
      from _c6v4_san_org;
    v_rem := case when v_elig_tot is not null then v_elig_tot - v_pub_sum else null end;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or (v_rem is not null and (v_rem < v_floor or (v_k_prim > 0 and (v_rem - v_k_comp * v_floor) < greatest(v_k_prim + 2, 3)))));
    if not exists (select 1 from _c6v4_san_org where not elig_supp and coalesce(elig, 0) > 0) then
      v_suppress_elig_tot := true;
      exit;
    end if;
    update _c6v4_san_org
       set elig_supp = true, elig_status = 'withheld'
     where ord = (select ord from _c6v4_san_org where not elig_supp and coalesce(elig, 0) > 0 order by elig asc, ord asc limit 1);
  end loop;

  -- Summary, city_metrics, and exceptions suppression rules
  v_suppress_elig_tot := v_suppress_elig_tot
    or (v_elig_tot is not null and v_elig_tot > 0 and v_elig_tot < v_floor)
    or ams_private.jsonb_is_null(v_s->'eligible');
  v_suppress_comp_tot := v_suppress_comp_tot
    or (v_comp_tot is not null and v_comp_tot > 0 and v_comp_tot < v_floor)
    or ams_private.jsonb_is_null(v_s->'completed');
  v_suppress_pair_tot := v_suppress_pair_tot
    or (v_pair_tot is not null and v_pair_tot > 0 and v_pair_tot < v_floor)
    or ams_private.jsonb_is_null(v_s->'paired');

  if v_gap_tot is null and v_comp_tot is not null and v_pair_tot is not null then
    v_gap_tot := greatest(0, v_comp_tot - v_pair_tot);
  end if;
  if v_suppress_comp_tot or v_suppress_pair_tot
     or (v_gap_tot is not null and v_gap_tot > 0 and v_gap_tot < v_floor)
     or ams_private.jsonb_is_null(v_s->'retest_gap') then
    v_suppress_gap_tot := true;
    if v_gap_tot is not null and v_gap_tot > 0 and v_gap_tot < v_floor then
      v_suppress_comp_tot := true;
    end if;
  end if;

  if v_miss_tot is null and v_elig_tot is not null and v_pair_tot is not null then
    v_miss_tot := greatest(0, v_elig_tot - v_pair_tot);
  end if;
  if v_suppress_elig_tot or v_suppress_pair_tot
     or (v_miss_tot is not null and v_miss_tot > 0 and v_miss_tot < v_floor)
     or ams_private.jsonb_is_null(v_x->'missing_required_tests') then
    v_suppress_miss_tot := true;
    if v_miss_tot is not null and v_miss_tot > 0 and v_miss_tot < v_floor then
      v_suppress_elig_tot := true;
    end if;
  end if;

  if v_suppress_comp_tot and v_c ? 'baseline' then
    v_c := jsonb_set(v_c, '{baseline}', coalesce(v_c->'baseline', '{}'::jsonb) || jsonb_build_object(
      'status', case when v_comp_tot is not null and v_comp_tot > 0 and v_comp_tot < v_floor then 'insufficient_sample' else 'withheld' end,
      'suppressed', true, 'count', null, 'median', null
    ));
  end if;
  if v_suppress_pair_tot and v_c ? 'paired' then
    v_c := jsonb_set(v_c, '{paired}', coalesce(v_c->'paired', '{}'::jsonb) || jsonb_build_object(
      'status', case when v_pair_tot is not null and v_pair_tot > 0 and v_pair_tot < v_floor then 'insufficient_sample' else 'withheld' end,
      'suppressed', true, 'count', null, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null
    ));
  end if;

  select coalesce(jsonb_agg(
    d.raw
    || jsonb_build_object(
      'eligible', case when d.elig_supp then null else to_jsonb(d.elig) end,
      'eligible_status', d.elig_status,
      'baseline', d.raw->'baseline' || case when d.base_supp then jsonb_build_object('status', d.base_status, 'suppressed', true, 'count', null, 'median', null) else '{}'::jsonb end,
      'paired', d.raw->'paired' || case when d.pair_supp then jsonb_build_object('status', d.pair_status, 'suppressed', true, 'count', null, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null) else '{}'::jsonb end
    )
    order by d.ord
  ), '[]'::jsonb) into v_dists from _c6v4_san_dist d;

  select coalesce(jsonb_agg(
    o.raw
    || jsonb_build_object(
      'eligible', case when o.elig_supp then null else to_jsonb(o.elig) end,
      'eligible_status', o.elig_status,
      'completed', case when o.comp_supp then null else to_jsonb(o.comp) end,
      'completed_status', o.comp_status,
      'paired', case when o.pair_supp then null else to_jsonb(o.pair) end,
      'paired_status', o.pair_status,
      'paired_suppressed', o.pair_supp,
      'retest_gap', case when o.gap_supp then null else to_jsonb(o.gap) end,
      'retest_gap_status', o.gap_status
    )
    order by o.ord
  ), '[]'::jsonb) into v_orgs from _c6v4_san_org o;

  return p_payload || jsonb_build_object(
    'summary', v_s || jsonb_build_object(
      'eligible', case when v_suppress_elig_tot then null else v_s->'eligible' end,
      'completed', case when v_suppress_comp_tot then null else v_s->'completed' end,
      'paired', case when v_suppress_pair_tot then null else v_s->'paired' end,
      'retest_gap', case when v_suppress_gap_tot then null else v_s->'retest_gap' end,
      'suppressed', (v_suppress_elig_tot or v_suppress_comp_tot or v_suppress_pair_tot or v_suppress_gap_tot)
    ),
    'city_metrics', v_c,
    'exceptions', v_x || jsonb_build_object(
      'missing_required_tests', case when v_suppress_miss_tot then null else v_x->'missing_required_tests' end
    ),
    'districts', v_dists,
    'organizations', v_orgs
  );
end $$;

-- 2. Harden ams_private.evaluate_cycle_aggregates:
--    - Independent primary + complementary suppression on every district & org statistic
--    - Exact-reconstruction guard (S - k_comp * floor < greatest(k_prim + 2, 3)) pulls additional
--      complementary cells or suppresses published totals when exhausted
--    - Derived gap floor (0 < retest_gap < floor, 0 < missing_required_tests < floor) suppresses
--      both the derived gap and contributing summary/org operands consistently across floors 10/12/15
create or replace function ams_private.evaluate_cycle_aggregates(
  p_cycle_id uuid,
  p_protocol_version_id uuid,
  p_floor integer default 10
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  cyc ams_private.assessment_cycles;
  pv ams_private.protocol_versions;
  proto ams_private.protocols;
  v_higher boolean := false;
  v_proto_code text;
  v_unit text;
  v_eligible_total integer := 0;
  v_base_total integer := 0;
  v_pair_total integer := 0;
  v_retest_gap_total integer := 0;
  v_city_base_med numeric;
  v_city_retest_med numeric;
  v_city_imp_med numeric;
  v_city_imp_mean numeric;
  v_missing_req integer := 0;
  v_incompat_cnt integer := 0;
  v_unfin_events integer := 0;
  v_summary_elig_supp boolean := false;
  v_summary_base_supp boolean := false;
  v_summary_pair_supp boolean := false;
  v_summary_gap_supp boolean := false;
  v_summary_miss_supp boolean := false;
  v_city_base_supp boolean := false;
  v_city_pair_supp boolean := false;
  v_k_prim integer;
  v_k_comp integer;
  v_k_tot integer;
  v_sum integer;
  v_digest text;
  v_city_json jsonb;
  v_districts_json jsonb;
  v_orgs_json jsonb;
  v_summary_json jsonb;
begin
  if p_floor not in (10, 12, 15) then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  select * into cyc from ams_private.assessment_cycles where id = p_cycle_id;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  if not exists (
    select 1 from ams_private.assessment_cycle_requirements cr
     where cr.cycle_id = cyc.id and cr.protocol_version_id = p_protocol_version_id
  ) then
    raise exception 'protocol_not_in_cycle' using errcode = 'PT422';
  end if;

  select * into pv from ams_private.protocol_versions where id = p_protocol_version_id;
  select * into proto from ams_private.protocols where id = pv.protocol_id;
  v_higher := (pv.improvement_direction = 'higher_is_better');
  v_proto_code := coalesce(proto.source_key, proto.id::text);
  v_unit := coalesce((
    select m->>'unit'
      from jsonb_array_elements(pv.metrics_schema) m
     where m->>'code' = pv.designated_metric
     limit 1
  ), 'unit');

  create temp table if not exists _c6v4_consent (
    organization_id uuid not null,
    athlete_id uuid not null,
    primary key (organization_id, athlete_id)
  ) on commit drop;

  create temp table if not exists _c6v4_elig_ath (
    athlete_id uuid primary key,
    organization_id uuid not null,
    current_district text not null
  ) on commit drop;

  create temp table if not exists _c6v4_base (
    athlete_id uuid primary key,
    result_id uuid not null,
    organization_id uuid not null,
    baseline_district text not null,
    val numeric not null
  ) on commit drop;

  create temp table if not exists _c6v4_retest (
    athlete_id uuid primary key,
    result_id uuid not null,
    organization_id uuid not null,
    val numeric not null
  ) on commit drop;

  create temp table if not exists _c6v4_pairs (
    athlete_id uuid primary key,
    baseline_result_id uuid not null,
    retest_result_id uuid not null,
    baseline_organization_id uuid not null,
    baseline_district text not null,
    baseline_value numeric not null,
    retest_value numeric not null,
    improvement_value numeric not null
  ) on commit drop;

  create temp table if not exists _c6v4_dist_eval (
    district text primary key,
    eligible_count integer not null default 0,
    eligible_suppressed boolean not null default false,
    eligible_status text not null default 'published',
    eligible_reason text,
    baseline_count integer not null default 0,
    baseline_median numeric,
    baseline_suppressed boolean not null default false,
    baseline_status text not null default 'published',
    baseline_reason text,
    paired_count integer not null default 0,
    paired_baseline_median numeric,
    paired_retest_median numeric,
    paired_median_imp numeric,
    paired_mean_imp numeric,
    paired_suppressed boolean not null default false,
    paired_status text not null default 'published',
    paired_reason text
  ) on commit drop;

  create temp table if not exists _c6v4_org_eval (
    organization_id uuid primary key,
    organization_name text not null,
    eligible_count integer not null default 0,
    eligible_suppressed boolean not null default false,
    eligible_status text not null default 'published',
    eligible_reason text,
    completed_count integer not null default 0,
    completed_suppressed boolean not null default false,
    completed_status text not null default 'published',
    completed_reason text,
    paired_count integer not null default 0,
    paired_suppressed boolean not null default false,
    paired_status text not null default 'published',
    paired_reason text,
    retest_gap integer not null default 0,
    retest_gap_suppressed boolean not null default false,
    retest_gap_status text not null default 'published',
    suppressed boolean not null default false,
    status text not null default 'published',
    reason text
  ) on commit drop;

  truncate _c6v4_consent, _c6v4_elig_ath, _c6v4_base, _c6v4_retest, _c6v4_pairs, _c6v4_dist_eval, _c6v4_org_eval;

  -- Precompute active assessment consents once for all participating organizations.
  insert into _c6v4_consent (organization_id, athlete_id)
  select organization_id, athlete_id
    from (
      select distinct on (c.organization_id, c.athlete_id)
             c.organization_id,
             c.athlete_id,
             (c.status = 'granted' and (c.expires_at is null or c.expires_at > statement_timestamp())) as active
        from ams_private.consent_records c
        join ams_private.assessment_cycle_organizations co
          on co.cycle_id = cyc.id and co.organization_id = c.organization_id
       where c.purpose = 'assessment'
       order by c.organization_id, c.athlete_id, c.id desc
    ) latest
   where latest.active;

  -- 1. Eligible cohort athletes
  insert into _c6v4_elig_ath (athlete_id, organization_id, current_district)
  select distinct on (e.athlete_id)
         e.athlete_id,
         e.organization_id,
         coalesce(nullif(btrim(br.district), ''), br.name, 'Unassigned')
    from ams_private.enrolments e
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = e.organization_id
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = e.organization_id and pp.active
    join ams_private.organizations o on o.id = e.organization_id and o.active
    join ams_private.athletes a on a.id = e.athlete_id
    join _c6v4_consent ac on ac.organization_id = e.organization_id and ac.athlete_id = e.athlete_id
    left join ams_private.enrolment_branches eb
      on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
    left join ams_private.branches br on br.id = eb.branch_id
   where e.status = 'active'
     and e.athlete_id is not null
     and ams_private.age_band_of(a.date_of_birth, cyc.baseline_starts_on) = any(cyc.age_groups)
   order by e.athlete_id, e.started_at desc, e.id desc;

  -- 2. Eligible Baseline results
  insert into _c6v4_base (athlete_id, result_id, organization_id, baseline_district, val)
  select distinct on (r.athlete_id)
         r.athlete_id,
         r.id,
         r.organization_id,
         coalesce(
           (select coalesce(nullif(btrim(b1.district), ''), b1.name)
              from ams_private.enrolment_branches eb1
              join ams_private.branches b1 on b1.id = eb1.branch_id
             where eb1.enrolment_id = r.enrolment_id
               and eb1.is_primary
               and eb1.starts_at::date <= r.assessment_date
               and (eb1.ends_at is null or eb1.ends_at::date > r.assessment_date)
             order by eb1.starts_at desc limit 1),
           (select coalesce(nullif(btrim(b2.district), ''), b2.name)
              from ams_private.enrolment_branches eb2
              join ams_private.branches b2 on b2.id = eb2.branch_id
             where eb2.enrolment_id = r.enrolment_id
               and eb2.is_primary
             order by eb2.starts_at asc limit 1),
           'Unassigned'
         ),
         r.measured_value
    from ams_private.performance_results r
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = r.organization_id
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
    join ams_private.organizations o on o.id = r.organization_id and o.active
    join ams_private.athletes a on a.id = r.athlete_id
    join _c6v4_consent ac on ac.organization_id = r.organization_id and ac.athlete_id = r.athlete_id
   where r.verified
     and not r.is_reversed
     and r.report_eligible
     and r.source_kind <> 'historical_import'
     and r.protocol_version_id = pv.id
     and r.metric_code = pv.designated_metric
     and r.method = pv.measurement_method
     and (r.cycle_id is null or r.cycle_id = cyc.id)
     and r.assessment_date between cyc.baseline_starts_on and cyc.baseline_ends_on
     and ams_private.age_band_of(a.date_of_birth, cyc.baseline_starts_on) = any(cyc.age_groups)
   order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc;

  -- 3. Eligible Retest results
  insert into _c6v4_retest (athlete_id, result_id, organization_id, val)
  select distinct on (r.athlete_id)
         r.athlete_id,
         r.id,
         r.organization_id,
         r.measured_value
    from ams_private.performance_results r
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = r.organization_id
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
    join ams_private.organizations o on o.id = r.organization_id and o.active
    join ams_private.athletes a on a.id = r.athlete_id
    join _c6v4_consent ac on ac.organization_id = r.organization_id and ac.athlete_id = r.athlete_id
   where r.verified
     and not r.is_reversed
     and r.report_eligible
     and r.source_kind <> 'historical_import'
     and r.protocol_version_id = pv.id
     and r.metric_code = pv.designated_metric
     and r.method = pv.measurement_method
     and (r.cycle_id is null or r.cycle_id = cyc.id)
     and r.assessment_date between cyc.retest_starts_on and cyc.retest_ends_on
     and ams_private.age_band_of(a.date_of_birth, cyc.baseline_starts_on) = any(cyc.age_groups)
   order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc;

  -- 4. Compatible citywide pairs
  insert into _c6v4_pairs (
    athlete_id, baseline_result_id, retest_result_id,
    baseline_organization_id, baseline_district,
    baseline_value, retest_value, improvement_value
  )
  select b.athlete_id, b.result_id, rt.result_id,
         b.organization_id, b.baseline_district,
         b.val, rt.val,
         round(case when v_higher then rt.val - b.val else b.val - rt.val end, 4)
    from _c6v4_base b
    join _c6v4_retest rt on rt.athlete_id = b.athlete_id;

  select encode(sha256(convert_to(coalesce((
    select string_agg(
      p.athlete_id::text || ':' || p.baseline_result_id::text || ':' || p.baseline_value::text
      || ':' || p.retest_result_id::text || ':' || p.retest_value::text || ':' || p.baseline_district,
      '|' order by p.athlete_id
    ) from _c6v4_pairs p
  ), ''), 'UTF8')), 'hex') into v_digest;

  select count(*)::int into v_eligible_total from _c6v4_elig_ath;
  select count(*)::int into v_base_total from _c6v4_base;
  select count(*)::int into v_pair_total from _c6v4_pairs;
  v_retest_gap_total := greatest(0, v_base_total - v_pair_total);

  select count(*)::int into v_missing_req
    from _c6v4_elig_ath ea
   where not exists (select 1 from _c6v4_pairs p where p.athlete_id = ea.athlete_id);

  select count(*)::int into v_incompat_cnt
    from ams_private.performance_results r
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = r.organization_id
   where not r.is_reversed
     and (r.assessment_date between cyc.baseline_starts_on and cyc.baseline_ends_on
          or r.assessment_date between cyc.retest_starts_on and cyc.retest_ends_on)
     and (
       (r.protocol_version_id = pv.id and (r.method <> pv.measurement_method or r.source_kind = 'historical_import' or not r.report_eligible))
       or (r.protocol_code = v_proto_code and (r.protocol_version_id is distinct from pv.id or r.method <> pv.measurement_method or r.source_kind = 'historical_import' or not r.report_eligible))
     );

  select count(*)::int into v_unfin_events
    from ams_private.assessment_events ae
   where ae.cycle_id = cyc.id
     and ae.status in ('draft', 'open');

  -- 5. District-level evaluation with independent primary + complementary suppression + exact-reconstruction check
  with d_keys as (
    select current_district as district from _c6v4_elig_ath
    union select baseline_district as district from _c6v4_base
    union select baseline_district as district from _c6v4_pairs
  ),
  d_elig as (select current_district as district, count(*)::int as cnt from _c6v4_elig_ath group by 1),
  d_base as (
    select baseline_district as district, count(*)::int as cnt,
           round((percentile_cont(0.5) within group (order by val))::numeric, 4) as med
      from _c6v4_base group by 1
  ),
  d_pair as (
    select baseline_district as district, count(*)::int as cnt,
           round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4) as b_med,
           round((percentile_cont(0.5) within group (order by retest_value))::numeric, 4) as r_med,
           round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4) as imp_med,
           round(avg(improvement_value)::numeric, 4) as imp_mean
      from _c6v4_pairs group by 1
  )
  insert into _c6v4_dist_eval (
    district,
    eligible_count, eligible_suppressed, eligible_status, eligible_reason,
    baseline_count, baseline_median, baseline_suppressed, baseline_status, baseline_reason,
    paired_count, paired_baseline_median, paired_retest_median, paired_median_imp, paired_mean_imp,
    paired_suppressed, paired_status, paired_reason
  )
  select k.district,
         coalesce(e.cnt, 0),
         (coalesce(e.cnt, 0) > 0 and coalesce(e.cnt, 0) < p_floor),
         case when coalesce(e.cnt, 0) = 0 then 'empty' when coalesce(e.cnt, 0) < p_floor then 'insufficient_sample' else 'published' end,
         case when coalesce(e.cnt, 0) > 0 and coalesce(e.cnt, 0) < p_floor then 'below_threshold' else null end,
         coalesce(b.cnt, 0), b.med,
         (coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor),
         case when coalesce(b.cnt, 0) = 0 then 'empty' when coalesce(b.cnt, 0) < p_floor then 'insufficient_sample' else 'published' end,
         case when coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor then 'below_threshold' else null end,
         coalesce(p.cnt, 0), p.b_med, p.r_med, p.imp_med, p.imp_mean,
         (coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor),
         case when coalesce(p.cnt, 0) = 0 then 'empty' when coalesce(p.cnt, 0) < p_floor then 'insufficient_sample' else 'published' end,
         case when coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor then 'below_threshold' else null end
    from d_keys k
    left join d_elig e on e.district = k.district
    left join d_base b on b.district = k.district
    left join d_pair p on p.district = k.district;

  -- Protect small derived gaps on district rows (0 < baseline - paired < floor, 0 < eligible - paired < floor)
  -- before complementary passes so district counts cannot reconstruct suppressed retest_gap / missing_required_tests.
  update _c6v4_dist_eval
     set baseline_suppressed = true,
         baseline_status = 'withheld',
         baseline_reason = 'derived_gap_protection'
   where not baseline_suppressed and not paired_suppressed
     and (baseline_count - paired_count) > 0
     and (baseline_count - paired_count) < p_floor;

  update _c6v4_dist_eval
     set eligible_suppressed = true,
         eligible_status = 'withheld',
         eligible_reason = 'derived_gap_protection'
   where not eligible_suppressed and not paired_suppressed
     and (eligible_count - paired_count) > 0
     and (eligible_count - paired_count) < p_floor;

  -- District baseline complementary suppression + exact-reconstruction guard
  loop
    select count(*) filter (where baseline_suppressed and baseline_count > 0),
           count(*) filter (where baseline_status = 'insufficient_sample' and baseline_count > 0),
           count(*) filter (where baseline_status = 'withheld' and baseline_count > 0),
           coalesce(sum(baseline_count) filter (where baseline_suppressed), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_sum
      from _c6v4_dist_eval;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or v_sum < p_floor or (v_k_prim > 0 and (v_sum - v_k_comp * p_floor) < greatest(v_k_prim + 2, 3)));
    if not exists (select 1 from _c6v4_dist_eval where not baseline_suppressed and baseline_count > 0) then
      v_city_base_supp := true;
      v_summary_base_supp := true;
      exit;
    end if;
    update _c6v4_dist_eval
       set baseline_suppressed = true, baseline_status = 'withheld', baseline_reason = 'complementary_suppression'
     where district = (
       select district from _c6v4_dist_eval where not baseline_suppressed and baseline_count > 0 order by baseline_count asc, district asc limit 1
     );
  end loop;

  -- Propagate district baseline suppression to eligible and run complementary suppression + exact-reconstruction guard
  update _c6v4_dist_eval
     set eligible_suppressed = true,
         eligible_status = case when eligible_suppressed then eligible_status else baseline_status end,
         eligible_reason = case when eligible_suppressed then eligible_reason else baseline_reason end
   where baseline_suppressed and eligible_count > 0 and not eligible_suppressed;

  loop
    select count(*) filter (where eligible_suppressed and eligible_count > 0),
           count(*) filter (where eligible_status = 'insufficient_sample' and eligible_count > 0),
           count(*) filter (where eligible_status = 'withheld' and eligible_count > 0),
           coalesce(sum(eligible_count) filter (where eligible_suppressed), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_sum
      from _c6v4_dist_eval;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or v_sum < p_floor or (v_k_prim > 0 and (v_sum - v_k_comp * p_floor) < greatest(v_k_prim + 2, 3)));
    if not exists (select 1 from _c6v4_dist_eval where not eligible_suppressed and eligible_count > 0) then
      v_summary_elig_supp := true;
      exit;
    end if;
    update _c6v4_dist_eval
       set eligible_suppressed = true, eligible_status = 'withheld', eligible_reason = 'complementary_suppression'
     where district = (
       select district from _c6v4_dist_eval where not eligible_suppressed and eligible_count > 0 order by eligible_count asc, district asc limit 1
     );
  end loop;

  -- District paired complementary suppression + exact-reconstruction guard
  loop
    select count(*) filter (where paired_suppressed and paired_count > 0),
           count(*) filter (where paired_status = 'insufficient_sample' and paired_count > 0),
           count(*) filter (where paired_status = 'withheld' and paired_count > 0),
           coalesce(sum(paired_count) filter (where paired_suppressed), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_sum
      from _c6v4_dist_eval;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or v_sum < p_floor or (v_k_prim > 0 and (v_sum - v_k_comp * p_floor) < greatest(v_k_prim + 2, 3)));
    if not exists (select 1 from _c6v4_dist_eval where not paired_suppressed and paired_count > 0) then
      v_city_pair_supp := true;
      v_summary_pair_supp := true;
      exit;
    end if;
    update _c6v4_dist_eval
       set paired_suppressed = true, paired_status = 'withheld', paired_reason = 'complementary_suppression'
     where district = (
       select district from _c6v4_dist_eval where not paired_suppressed and paired_count > 0 order by paired_count asc, district asc limit 1
     );
  end loop;

  -- 6. Organization statistics evaluated independently (eligible, completed, paired, retest_gap)
  with o_elig as (select organization_id, count(*)::int as cnt from _c6v4_elig_ath group by 1),
       o_base as (select organization_id, count(*)::int as cnt from _c6v4_base group by 1),
       o_pair as (select baseline_organization_id as organization_id, count(*)::int as cnt from _c6v4_pairs group by 1)
  insert into _c6v4_org_eval (
    organization_id, organization_name,
    eligible_count, eligible_suppressed, eligible_status, eligible_reason,
    completed_count, completed_suppressed, completed_status, completed_reason,
    paired_count, paired_suppressed, paired_status, paired_reason,
    retest_gap, retest_gap_suppressed, retest_gap_status
  )
  select o.id, o.name,
         coalesce(e.cnt, 0),
         (coalesce(e.cnt, 0) > 0 and coalesce(e.cnt, 0) < p_floor),
         case when coalesce(e.cnt, 0) = 0 then 'empty' when coalesce(e.cnt, 0) < p_floor then 'insufficient_sample' else 'published' end,
         case when coalesce(e.cnt, 0) > 0 and coalesce(e.cnt, 0) < p_floor then 'below_threshold' else null end,
         coalesce(b.cnt, 0),
         (coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor),
         case when coalesce(b.cnt, 0) = 0 then 'empty' when coalesce(b.cnt, 0) < p_floor then 'insufficient_sample' else 'published' end,
         case when coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor then 'below_threshold' else null end,
         coalesce(p.cnt, 0),
         (coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor),
         case when coalesce(p.cnt, 0) = 0 then 'empty' when coalesce(p.cnt, 0) < p_floor then 'insufficient_sample' else 'published' end,
         case when coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor then 'below_threshold' else null end,
         greatest(0, coalesce(b.cnt, 0) - coalesce(p.cnt, 0)),
         (
           (coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor)
           or (coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor)
           or (greatest(0, coalesce(b.cnt, 0) - coalesce(p.cnt, 0)) > 0
               and greatest(0, coalesce(b.cnt, 0) - coalesce(p.cnt, 0)) < p_floor)
         ),
         case
           when greatest(0, coalesce(b.cnt, 0) - coalesce(p.cnt, 0)) = 0
                and not ((coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor)
                         or (coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor))
             then 'empty'
           when (coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor)
             or (coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor)
             or (greatest(0, coalesce(b.cnt, 0) - coalesce(p.cnt, 0)) > 0
                 and greatest(0, coalesce(b.cnt, 0) - coalesce(p.cnt, 0)) < p_floor)
             then 'insufficient_sample'
           else 'published'
         end
    from ams_private.assessment_cycle_organizations co
    join ams_private.organizations o on o.id = co.organization_id and o.active
    left join o_elig e on e.organization_id = o.id
    left join o_base b on b.organization_id = o.id
    left join o_pair p on p.organization_id = o.id
   where co.cycle_id = cyc.id;

  -- If an org has a small non-zero derived gap (< floor) while both operands are published,
  -- withhold completed / eligible on that org so subtraction cannot reconstruct the small gap.
  update _c6v4_org_eval
     set completed_suppressed = true,
         completed_status = 'withheld',
         completed_reason = 'derived_gap_protection'
   where not completed_suppressed and not paired_suppressed
     and retest_gap > 0 and retest_gap < p_floor;

  update _c6v4_org_eval
     set eligible_suppressed = true,
         eligible_status = 'withheld',
         eligible_reason = 'derived_gap_protection'
   where not eligible_suppressed and not paired_suppressed
     and (eligible_count - paired_count) > 0
     and (eligible_count - paired_count) < p_floor;

  -- Independent complementary suppression on org eligible
  loop
    select count(*) filter (where eligible_suppressed and eligible_count > 0),
           count(*) filter (where eligible_status = 'insufficient_sample' and eligible_count > 0),
           count(*) filter (where eligible_status = 'withheld' and eligible_count > 0),
           coalesce(sum(eligible_count) filter (where eligible_suppressed), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_sum
      from _c6v4_org_eval;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or v_sum < p_floor or (v_k_prim > 0 and (v_sum - v_k_comp * p_floor) < greatest(v_k_prim + 2, 3)));
    if not exists (select 1 from _c6v4_org_eval where not eligible_suppressed and eligible_count > 0) then
      v_summary_elig_supp := true;
      exit;
    end if;
    update _c6v4_org_eval
       set eligible_suppressed = true, eligible_status = 'withheld', eligible_reason = 'complementary_suppression'
     where organization_id = (
       select organization_id from _c6v4_org_eval where not eligible_suppressed and eligible_count > 0 order by eligible_count asc, organization_name asc limit 1
     );
  end loop;

  -- Independent complementary suppression on org completed
  loop
    select count(*) filter (where completed_suppressed and completed_count > 0),
           count(*) filter (where completed_status = 'insufficient_sample' and completed_count > 0),
           count(*) filter (where completed_status = 'withheld' and completed_count > 0),
           coalesce(sum(completed_count) filter (where completed_suppressed), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_sum
      from _c6v4_org_eval;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or v_sum < p_floor or (v_k_prim > 0 and (v_sum - v_k_comp * p_floor) < greatest(v_k_prim + 2, 3)));
    if not exists (select 1 from _c6v4_org_eval where not completed_suppressed and completed_count > 0) then
      v_summary_base_supp := true;
      exit;
    end if;
    update _c6v4_org_eval
       set completed_suppressed = true, completed_status = 'withheld', completed_reason = 'complementary_suppression',
           retest_gap_suppressed = true, retest_gap_status = case when retest_gap_suppressed then retest_gap_status else 'withheld' end
     where organization_id = (
       select organization_id from _c6v4_org_eval where not completed_suppressed and completed_count > 0 order by completed_count asc, organization_name asc limit 1
     );
  end loop;

  -- Independent complementary suppression on org paired
  loop
    select count(*) filter (where paired_suppressed and paired_count > 0),
           count(*) filter (where paired_status = 'insufficient_sample' and paired_count > 0),
           count(*) filter (where paired_status = 'withheld' and paired_count > 0),
           coalesce(sum(paired_count) filter (where paired_suppressed), 0)
      into v_k_tot, v_k_prim, v_k_comp, v_sum
      from _c6v4_org_eval;
    exit when v_k_tot = 0
      or not (v_k_tot = 1 or v_sum < p_floor or (v_k_prim > 0 and (v_sum - v_k_comp * p_floor) < greatest(v_k_prim + 2, 3)));
    if not exists (select 1 from _c6v4_org_eval where not paired_suppressed and paired_count > 0) then
      v_summary_pair_supp := true;
      exit;
    end if;
    update _c6v4_org_eval
       set paired_suppressed = true, paired_status = 'withheld', paired_reason = 'complementary_suppression',
           retest_gap_suppressed = true, retest_gap_status = case when retest_gap_suppressed then retest_gap_status else 'withheld' end
     where organization_id = (
       select organization_id from _c6v4_org_eval where not paired_suppressed and paired_count > 0 order by paired_count asc, organization_name asc limit 1
     );
  end loop;

  -- Derive overall org row status summary
  update _c6v4_org_eval
     set suppressed = (eligible_suppressed and completed_suppressed),
         status = case
           when eligible_count = 0 and completed_count = 0 then 'empty'
           when eligible_status = 'insufficient_sample' or completed_status = 'insufficient_sample' then 'insufficient_sample'
           when eligible_suppressed or completed_suppressed then 'withheld'
           else 'published'
         end,
         reason = coalesce(eligible_reason, completed_reason);

  -- 7. Summary, exceptions, and citywide totals with derived-count and reconstruction suppression
  v_summary_elig_supp := v_summary_elig_supp or (v_eligible_total > 0 and v_eligible_total < p_floor);
  v_summary_base_supp := v_summary_base_supp or (v_base_total > 0 and v_base_total < p_floor);
  v_summary_pair_supp := v_summary_pair_supp or (v_pair_total > 0 and v_pair_total < p_floor);

  v_summary_gap_supp := v_summary_base_supp or v_summary_pair_supp
    or (v_retest_gap_total > 0 and v_retest_gap_total < p_floor);
  if v_retest_gap_total > 0 and v_retest_gap_total < p_floor then
    v_summary_base_supp := true;
    v_city_base_supp := true;
  end if;

  v_summary_miss_supp := v_summary_elig_supp or v_summary_pair_supp
    or (v_missing_req > 0 and v_missing_req < p_floor);
  if v_missing_req > 0 and v_missing_req < p_floor then
    v_summary_elig_supp := true;
  end if;

  v_city_base_supp := v_city_base_supp or v_summary_base_supp or (v_base_total > 0 and v_base_total < p_floor);
  v_city_pair_supp := v_city_pair_supp or v_summary_pair_supp or (v_pair_total > 0 and v_pair_total < p_floor);

  select round((percentile_cont(0.5) within group (order by val))::numeric, 4)
    into v_city_base_med from _c6v4_base;

  select round((percentile_cont(0.5) within group (order by retest_value))::numeric, 4),
         round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4),
         round(avg(improvement_value)::numeric, 4)
    into v_city_retest_med, v_city_imp_med, v_city_imp_mean
    from _c6v4_pairs;

  v_city_json := jsonb_build_object(
    'baseline', case
      when v_base_total = 0 then jsonb_build_object('status', 'empty', 'suppressed', false, 'reason', null, 'count', 0, 'median', null)
      when v_base_total < p_floor then jsonb_build_object('status', 'insufficient_sample', 'suppressed', true, 'reason', 'below_threshold', 'count', null, 'median', null)
      when v_city_base_supp then jsonb_build_object('status', 'withheld', 'suppressed', true, 'reason', 'complementary_suppression', 'count', null, 'median', null)
      else jsonb_build_object('status', 'published', 'suppressed', false, 'reason', null, 'count', v_base_total, 'median', v_city_base_med)
    end,
    'paired', case
      when v_pair_total = 0 then jsonb_build_object('status', 'empty', 'suppressed', false, 'reason', null, 'count', 0, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null)
      when v_pair_total < p_floor then jsonb_build_object('status', 'insufficient_sample', 'suppressed', true, 'reason', 'below_threshold', 'count', null, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null)
      when v_city_pair_supp then jsonb_build_object('status', 'withheld', 'suppressed', true, 'reason', 'complementary_suppression', 'count', null, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null)
      else jsonb_build_object(
        'status', 'published', 'suppressed', false, 'reason', null, 'count', v_pair_total,
        'median_baseline', (select round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4) from _c6v4_pairs),
        'median_retest', v_city_retest_med,
        'median_improvement', v_city_imp_med,
        'mean_improvement', v_city_imp_mean
      )
    end
  );

  select coalesce(jsonb_agg(jsonb_build_object(
    'district', d.district,
    'eligible', case when d.eligible_count = 0 then 0 when d.eligible_suppressed then null else d.eligible_count end,
    'eligible_status', d.eligible_status,
    'baseline', jsonb_build_object(
      'status', d.baseline_status,
      'suppressed', d.baseline_suppressed,
      'reason', d.baseline_reason,
      'count', case when d.baseline_suppressed then null else d.baseline_count end,
      'median', case when d.baseline_suppressed then null else d.baseline_median end
    ),
    'paired', jsonb_build_object(
      'status', d.paired_status,
      'suppressed', d.paired_suppressed,
      'reason', d.paired_reason,
      'count', case when d.paired_suppressed then null else d.paired_count end,
      'median_baseline', case when d.paired_suppressed then null else d.paired_baseline_median end,
      'median_retest', case when d.paired_suppressed then null else d.paired_retest_median end,
      'median_improvement', case when d.paired_suppressed then null else d.paired_median_imp end,
      'mean_improvement', case when d.paired_suppressed then null else d.paired_mean_imp end
    )
  ) order by d.district asc), '[]'::jsonb)
    into v_districts_json
    from _c6v4_dist_eval d;

  select coalesce(jsonb_agg(jsonb_build_object(
    'organization_id', o.organization_id,
    'organization_name', o.organization_name,
    'status', o.status,
    'suppressed', o.suppressed,
    'reason', o.reason,
    'eligible_status', o.eligible_status,
    'completed_status', o.completed_status,
    'paired_status', o.paired_status,
    'paired_suppressed', o.paired_suppressed,
    'paired_reason', o.paired_reason,
    'retest_gap_status', o.retest_gap_status,
    'eligible', case when o.eligible_suppressed then null else o.eligible_count end,
    'completed', case when o.completed_suppressed then null else o.completed_count end,
    'paired', case when o.paired_suppressed then null else o.paired_count end,
    'retest_gap', case when o.retest_gap_suppressed then null else o.retest_gap end
  ) order by o.organization_name asc), '[]'::jsonb)
    into v_orgs_json
    from _c6v4_org_eval o;

  v_summary_json := jsonb_build_object(
    'eligible', case when v_summary_elig_supp then null else v_eligible_total end,
    'completed', case when v_summary_base_supp then null else v_base_total end,
    'paired', case when v_summary_pair_supp then null else v_pair_total end,
    'retest_gap', case when v_summary_gap_supp then null else v_retest_gap_total end,
    'suppressed', (v_summary_elig_supp or v_summary_base_supp or v_summary_pair_supp or v_summary_gap_supp)
  );

  return jsonb_build_object(
    'cycle_id', cyc.id,
    'programme_id', cyc.programme_id,
    'title', cyc.title,
    'sport_code', cyc.sport_code,
    'age_groups', to_jsonb(cyc.age_groups),
    'baseline_window', jsonb_build_object('starts_on', cyc.baseline_starts_on, 'ends_on', cyc.baseline_ends_on),
    'retest_window', jsonb_build_object('starts_on', cyc.retest_starts_on, 'ends_on', cyc.retest_ends_on),
    'protocol_version_id', pv.id,
    'protocol_name_en', coalesce(pv.version_name_en, proto.name_en),
    'protocol_name_am', coalesce(pv.version_name_am, proto.name_am),
    'designated_metric', pv.designated_metric,
    'unit', v_unit,
    'measurement_method', pv.measurement_method,
    'improvement_direction', pv.improvement_direction,
    'minimum_contributors', p_floor,
    'status', case when v_eligible_total = 0 and v_base_total = 0 and v_pair_total = 0 then 'empty' else 'ready' end,
    'summary', v_summary_json,
    'exceptions', jsonb_build_object(
      'missing_required_tests', case when v_summary_miss_supp then null else v_missing_req end,
      'incompatible_method_results', v_incompat_cnt,
      'unfinalized_events', v_unfin_events
    ),
    'city_metrics', v_city_json,
    'districts', v_districts_json,
    'organizations', v_orgs_json,
    'source_digest', v_digest
  );
end $$;

-- 3. Update ams_private.build_cycle_export to sanitize legacy frozen payloads and emit per-column labels.
create or replace function ams_private.build_cycle_export(p_rel jsonb, p_format text, p_generated_at timestamptz)
returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_floor integer := coalesce((p_rel->>'minimum_contributors')::integer, (p_rel->'release_payload'->>'minimum_contributors')::integer, 10);
  rp jsonb := ams_private.sanitize_cycle_release_payload(coalesce(p_rel->'release_payload', '{}'::jsonb), v_floor);
  v_s jsonb := coalesce(rp->'summary', '{}'::jsonb);
  v_c jsonb := coalesce(rp->'city_metrics', '{}'::jsonb);
  v_x jsonb := coalesce(rp->'exceptions', '{}'::jsonb);
  v_unit text := rp->>'unit';
  v_corrected boolean := coalesce((p_rel->>'has_post_release_corrections')::boolean, false);
  v_dist_headers jsonb := '["District","Eligible athletes","Baseline athletes","Baseline median","Paired athletes","Paired baseline median","Retest median","Median improvement","Mean improvement"]'::jsonb;
  v_org_headers jsonb := '["Organization","Status","Eligible athletes","Completed baseline","Paired athletes","Retest gap"]'::jsonb;
  v_dist_rows jsonb;
  v_org_rows jsonb;
  v_summary jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(
           d->>'district',
           case
             when ams_private.jsonb_is_null(d->'eligible') then
               ams_private.export_cell(
                 'null'::jsonb,
                 coalesce(
                   nullif(d->>'eligible_status', ''),
                   case when d->'baseline'->>'status' = 'withheld' then 'withheld' else 'insufficient_sample' end
                 )
               )
             else d->'eligible'
           end,
           ams_private.export_cell(d->'baseline'->'count', d->'baseline'->>'status'),
           ams_private.export_cell(d->'baseline'->'median', d->'baseline'->>'status'),
           ams_private.export_cell(d->'paired'->'count', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'median_baseline', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'median_retest', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'median_improvement', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'mean_improvement', d->'paired'->>'status')
         ) order by t.ord), '[]'::jsonb)
    into v_dist_rows
    from jsonb_array_elements(coalesce(rp->'districts', '[]'::jsonb)) with ordinality as t(d, ord);

  select coalesce(jsonb_agg(jsonb_build_array(
           o->>'organization_name',
           case o->>'status'
             when 'published' then 'Published'
             when 'empty' then 'No data'
             when 'insufficient_sample' then 'Insufficient sample'
             when 'withheld' then 'Withheld'
             else o->>'status'
           end,
           ams_private.export_cell(
             o->'eligible',
             coalesce(nullif(o->>'eligible_status', ''), case when ams_private.jsonb_is_null(o->'eligible') then 'insufficient_sample' else o->>'status' end)
           ),
           ams_private.export_cell(
             o->'completed',
             coalesce(nullif(o->>'completed_status', ''), case when ams_private.jsonb_is_null(o->'completed') then 'insufficient_sample' else o->>'status' end)
           ),
           ams_private.export_cell(
             o->'paired',
             coalesce(nullif(o->>'paired_status', ''), case when ams_private.jsonb_is_null(o->'paired') then 'insufficient_sample' else o->>'status' end)
           ),
           ams_private.export_cell(
             o->'retest_gap',
             coalesce(nullif(o->>'retest_gap_status', ''), nullif(o->>'paired_status', ''), case when ams_private.jsonb_is_null(o->'retest_gap') then 'insufficient_sample' else o->>'status' end)
           )
         ) order by t.ord), '[]'::jsonb)
    into v_org_rows
    from jsonb_array_elements(coalesce(rp->'organizations', '[]'::jsonb)) with ordinality as t(o, ord);

  v_summary := jsonb_build_array(
    jsonb_build_object('key', 'eligible', 'label', 'Eligible athletes', 'unit', null,
      'value', ams_private.export_cell(v_s->'eligible', case when ams_private.jsonb_is_null(v_s->'eligible') then 'withheld' end)),
    jsonb_build_object('key', 'completed', 'label', 'Completed baseline', 'unit', null,
      'value', ams_private.export_cell(v_s->'completed', case when ams_private.jsonb_is_null(v_s->'completed') then 'withheld' end)),
    jsonb_build_object('key', 'paired', 'label', 'Paired athletes', 'unit', null,
      'value', ams_private.export_cell(v_s->'paired', case when ams_private.jsonb_is_null(v_s->'paired') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'retest_gap', 'label', 'Retest gap', 'unit', null,
      'value', ams_private.export_cell(v_s->'retest_gap', case when ams_private.jsonb_is_null(v_s->'retest_gap') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'city_baseline_median', 'label', 'Citywide baseline median', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'baseline'->'median', v_c->'baseline'->>'status')),
    jsonb_build_object('key', 'city_median_retest', 'label', 'Citywide paired retest median', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'paired'->'median_retest', v_c->'paired'->>'status')),
    jsonb_build_object('key', 'city_median_improvement', 'label', 'Citywide median improvement', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'paired'->'median_improvement', v_c->'paired'->>'status')),
    jsonb_build_object('key', 'city_mean_improvement', 'label', 'Citywide mean improvement', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'paired'->'mean_improvement', v_c->'paired'->>'status')),
    jsonb_build_object('key', 'missing_required_tests', 'label', 'Missing required tests', 'unit', null,
      'value', ams_private.export_cell(v_x->'missing_required_tests', case when ams_private.jsonb_is_null(v_x->'missing_required_tests') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'incompatible_method_results', 'label', 'Excluded incompatible-method results', 'unit', null,
      'value', coalesce(v_x->'incompatible_method_results', 'null'::jsonb)),
    jsonb_build_object('key', 'unfinalized_events', 'label', 'Unfinalized cycle events', 'unit', null,
      'value', coalesce(v_x->'unfinalized_events', 'null'::jsonb))
  );

  return jsonb_build_object(
    'report_kind', 'cycle_release',
    'format', p_format,
    'mime_type', ams_private.export_mime_type(p_format),
    'file_name', 'cycle-report-' || left(coalesce(p_rel->>'cycle_id', 'cycle'), 8) || '-'
                 || coalesce(p_rel->>'version_label', 'v1.0') || '.' || p_format,
    'title', 'Programme Cycle Report: ' || coalesce(rp->>'title', 'Assessment cycle'),
    'subtitle', concat_ws(' · ',
      coalesce(rp->>'protocol_name_en', 'Pinned shared protocol'),
      nullif(concat_ws(' ', rp->>'designated_metric', '(' || v_unit || ')'), ''),
      'Baseline ' || (rp->'baseline_window'->>'starts_on') || ' to ' || (rp->'baseline_window'->>'ends_on'),
      'Retest ' || (rp->'retest_window'->>'starts_on') || ' to ' || (rp->'retest_window'->>'ends_on')
    ),
    'generated_at', p_generated_at,
    'release_id', p_rel->'release_id',
    'release_version', p_rel->'version_label',
    'release_number', p_rel->'release_number',
    'release_status', p_rel->'status',
    'supersedes_release_id', p_rel->'supersedes_release_id',
    'replacement_reason', p_rel->'replacement_reason',
    'approved_at', p_rel->'approved_at',
    'approval_note', p_rel->'approval_note',
    'has_post_release_corrections', v_corrected,
    'correction_notice', case when v_corrected then
      'Source scores changed after this release was approved. Issue a superseding replacement release to publish corrected figures.'
    end,
    'programme_id', p_rel->'programme_id',
    'cycle_id', p_rel->'cycle_id',
    'protocol_version_id', p_rel->'protocol_version_id',
    'methodology_note', format(
      'Aggregates use only finalized, report-eligible results recorded under the cycle''s pinned approved shared protocol version (%s method). '
      || 'Local protocol copies, incompatible measurement methods, unfinalized events and unverified historical imports are excluded. '
      || 'Paired change is attributed to the athlete''s baseline district and counted once citywide. '
      || 'Cells with fewer than %s contributors show "Insufficient sample"; cells that could reveal a suppressed cell by subtraction show "Withheld".',
      coalesce(rp->>'measurement_method', 'pinned'), v_floor
    ),
    'minimum_contributors', v_floor,
    'suppression_labels', jsonb_build_object('primary', 'Insufficient sample', 'complementary', 'Withheld'),
    'headers', v_dist_headers,
    'rows', v_dist_rows,
    'tables', jsonb_build_array(
      jsonb_build_object('key', 'districts', 'title', 'District coverage and paired change',
                         'headers', v_dist_headers, 'rows', v_dist_rows),
      jsonb_build_object('key', 'organizations', 'title', 'Organization coverage',
                         'headers', v_org_headers, 'rows', v_org_rows)
    ),
    'summary_metrics', v_summary,
    'omitted_sections', '["individual_athlete_records"]'::jsonb
  );
end $$;

-- 4. Wrap public.cycle_report_command so list_releases and get_release project legacy frozen payloads through sanitize_cycle_release_payload.
alter function public.cycle_report_command(jsonb) rename to cycle_report_command_v0057;
alter function public.cycle_report_command_v0057(jsonb) set schema ams_private;
revoke all on function ams_private.cycle_report_command_v0057(jsonb)
  from public, anon, authenticated, service_role;

create function public.cycle_report_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res jsonb;
  v_floor integer;
begin
  v_res := ams_private.cycle_report_command_v0057(payload);
  if payload->>'operation' = 'get_release' and v_res ? 'release_payload' then
    v_floor := coalesce((v_res->>'minimum_contributors')::integer, 10);
    v_res := v_res || jsonb_build_object(
      'release_payload',
      ams_private.sanitize_cycle_release_payload(v_res->'release_payload', v_floor)
    );
  elsif payload->>'operation' = 'list_releases' and v_res ? 'releases' then
    v_res := v_res || jsonb_build_object(
      'releases',
      coalesce((
        select jsonb_agg(
          case
            when r ? 'release_payload' then
              r || jsonb_build_object(
                'release_payload',
                ams_private.sanitize_cycle_release_payload(
                  r->'release_payload',
                  coalesce((r->>'minimum_contributors')::integer, 10)
                )
              )
            else r
          end
          order by t.ord
        )
        from jsonb_array_elements(v_res->'releases') with ordinality as t(r, ord)
      ), '[]'::jsonb)
    );
  end if;
  return v_res;
end $$;

revoke all on function
  ams_private.sanitize_cycle_release_payload(jsonb, integer),
  ams_private.evaluate_cycle_aggregates(uuid, uuid, integer),
  ams_private.build_cycle_export(jsonb, text, timestamptz)
  from public, anon, authenticated, service_role;

-- 5. Restrict government_id / school_id evidence rows and hold_basis in consent_evidence_command to Org Admins (Finding 9).
alter function public.consent_evidence_command(jsonb) rename to consent_evidence_command_v0053;
alter function public.consent_evidence_command_v0053(jsonb) set schema ams_private;
revoke all on function ams_private.consent_evidence_command_v0053(jsonb)
  from public, anon, authenticated, service_role;

create function public.consent_evidence_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
  v_is_admin boolean := false;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op in ('list_consents', 'get_athlete_consents') then
    begin
      org := (payload->>'organization_id')::uuid;
      v_ath_id := nullif(btrim(coalesce(payload->>'athlete_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_ath_id is not null and not exists (
      select 1 from ams_private.enrolments e
       where e.organization_id = org and e.athlete_id = v_ath_id and e.status = 'active'
         and ams_private.can_view_enrolment(e.id)
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_is_admin := ams_private.is_org_admin(org);

    return jsonb_build_object(
      'consents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'consent_id', c.id,
          'organization_id', c.organization_id,
          'athlete_id', c.athlete_id,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'purpose', c.purpose,
          'status', c.status,
          'method', c.method,
          'authorized_by_name', c.authorized_by_name,
          'wording_version', c.wording_version,
          'decided_at', c.decided_at,
          'expires_at', c.expires_at,
          'reason', c.reason
        ) order by c.decided_at desc, c.id desc)
          from ams_private.consent_records c
          join ams_private.athletes a on a.id = c.athlete_id
         where c.organization_id = org
           and (v_ath_id is null or c.athlete_id = v_ath_id)
           and exists (
             select 1 from ams_private.enrolments e
              where e.organization_id = org and e.athlete_id = c.athlete_id and e.status = 'active'
                and ams_private.can_view_enrolment(e.id)
           )
      ), '[]'::jsonb),
      'photo_replacements', coalesce((
        select jsonb_agg(jsonb_build_object(
          'replacement_id', pr.id,
          'organization_id', pr.organization_id,
          'athlete_id', pr.athlete_id,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'previous_file_id', pr.previous_file_id,
          'proposed_file_ref', pr.proposed_file_ref,
          'status', pr.status,
          'requested_at', pr.requested_at,
          'reviewed_at', pr.reviewed_at,
          'review_reason', pr.review_reason
        ) order by pr.requested_at desc, pr.id desc)
          from ams_private.photo_replacements pr
          join ams_private.athletes a on a.id = pr.athlete_id
         where pr.organization_id = org
           and (v_ath_id is null or pr.athlete_id = v_ath_id)
           and exists (
             select 1 from ams_private.enrolments e
              where e.organization_id = org and e.athlete_id = pr.athlete_id and e.status = 'active'
                and ams_private.can_view_enrolment(e.id)
           )
      ), '[]'::jsonb),
      'evidence_files', coalesce((
        select jsonb_agg(jsonb_build_object(
          'evidence_id', ef.id,
          'organization_id', ef.organization_id,
          'athlete_id', ef.athlete_id,
          'evidence_kind', ef.evidence_kind,
          'file_ref', ef.file_ref,
          'is_current', ef.is_current,
          'verification_status', ef.verification_status,
          'hold_active', ef.hold_active,
          'hold_basis', case when v_is_admin then ef.hold_basis else null end,
          'purged_at', ef.purged_at,
          'created_at', ef.created_at
        ) order by ef.created_at desc, ef.id desc)
          from ams_private.evidence_files ef
         where ef.organization_id = org
           and (v_ath_id is null or ef.athlete_id = v_ath_id)
           and (v_is_admin or ef.evidence_kind not in ('government_id', 'school_id'))
           and exists (
             select 1 from ams_private.enrolments e
              where e.organization_id = org and e.athlete_id = ef.athlete_id and e.status = 'active'
                and ams_private.can_view_enrolment(e.id)
           )
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.consent_evidence_command_v0053(payload);
end $$;

-- 6. Update public.retention_command('run_cleanup') to:
--    - Respect holds across ALL matching evidence_files rows referencing the same storage object
--    - Enqueue storage_purge_queue + mark storage_objects.status = 'purge_queued' before nulling file_ref
--    - Reconcile previously orphaned storage objects whose evidence row was purged under legacy cleanup
create or replace function public.retention_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_as_of timestamptz;
  v_ev_days integer;
  v_temp_rm integer := 0;
  v_ev_purged integer := 0;
  v_storage_queued integer := 0;
  v_orphans_reconciled integer := 0;
  v_q_purged integer := 0;
  v_q_held integer := 0;
  ev_row ams_private.evidence_files;
  so_row ams_private.storage_objects;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_policies' then
    perform ams_private.require_assured();
    return ams_private.retention_command(payload);
  end if;

  if op = 'list_deletion_requests' then
    begin
      org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if not v_is_sys then
      if org is null or not ams_private.assured(org) or not ams_private.is_org_admin(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    return jsonb_build_object('requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'queue_id', pq.id,
        'category', pq.category,
        'organization_id', pq.organization_id,
        'target_table', pq.target_table,
        'target_id', pq.target_id,
        'hold_active', pq.hold_active,
        'hold_reason', pq.hold_reason,
        'status', pq.status,
        'deleted_at', pq.deleted_at,
        'purge_after', pq.purge_after,
        'restored_at', pq.restored_at,
        'purged_at', pq.purged_at
      ) order by pq.deleted_at desc, pq.id desc)
        from ams_private.purge_queue pq
       where (org is not null and pq.organization_id = org)
          or (org is null and v_is_sys)
    ), '[]'::jsonb));

  elsif op = 'run_cleanup' then
    if not v_is_sys then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    begin
      v_as_of := coalesce(nullif(btrim(coalesce(payload->>'as_of', '')), '')::timestamptz, ts);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    -- 1. Remove expired temporary export files/manifests (P48, P49)
    delete from ams_private.report_export_downloads
     where export_id in (select id from ams_private.report_exports where expires_at <= v_as_of);
    delete from ams_private.report_exports
     where expires_at <= v_as_of;
    get diagnostics v_temp_rm = row_count;

    -- 2. Enqueue physical storage deletion BEFORE clearing evidence_files.file_ref (P48, P70)
    select retention_days into v_ev_days
      from ams_private.retention_policies
     where category = 'verified_id_evidence';

    for ev_row in
      select * from ams_private.evidence_files
       where evidence_kind in ('school_id','government_id')
         and verification_status = 'verified'
         and not hold_active
         and purged_at is null
         and coalesce(verified_at, created_at) + make_interval(days => v_ev_days) <= v_as_of
       order by id
       for update
    loop
      for so_row in
        select * from ams_private.storage_objects so
         where so.organization_id = ev_row.organization_id
           and so.athlete_id = ev_row.athlete_id
           and so.status in ('pending', 'confirmed')
           and (
             so.evidence_file_id = ev_row.id
             or (ev_row.file_ref is not null and so.file_ref = ev_row.file_ref)
           )
           and not exists (
             select 1 from ams_private.evidence_files ef_hold
              where ef_hold.organization_id = so.organization_id
                and ef_hold.athlete_id = so.athlete_id
                and ef_hold.hold_active
                and (ef_hold.id = so.evidence_file_id or ef_hold.file_ref = so.file_ref)
           )
         order by so.id
         for update
      loop
        insert into ams_private.storage_purge_queue (
          storage_object_id, organization_id, bucket_id, object_path, reason, status, queued_by
        ) values (
          so_row.id, so_row.organization_id, so_row.bucket_id, so_row.object_path,
          'verified_id_purge', 'queued', caller_id
        ) on conflict (storage_object_id) do nothing;

        update ams_private.storage_objects
           set status = 'purge_queued',
               evidence_file_id = coalesce(evidence_file_id, ev_row.id)
         where id = so_row.id;

        v_storage_queued := v_storage_queued + 1;
      end loop;

      if ev_row.file_ref is not null
         and not exists (
           select 1 from ams_private.evidence_files ef_hold
            where ef_hold.organization_id = ev_row.organization_id
              and ef_hold.athlete_id = ev_row.athlete_id
              and ef_hold.hold_active
              and ef_hold.file_ref = ev_row.file_ref
         ) then
        insert into ams_private.evidence_cleanup_queue (evidence_file_id, file_ref, reason, status, queued_at)
        values (ev_row.id, ev_row.file_ref, 'verified_id_purge', 'queued', ts)
        on conflict (evidence_file_id) do nothing;
      end if;

      update ams_private.evidence_files
         set file_ref = null,
             purged_at = v_as_of
       where id = ev_row.id;

      v_ev_purged := v_ev_purged + 1;
    end loop;

    -- 2b. Idempotent reconciliation pass for previously orphaned storage objects whose
    --     linked verified ID evidence was already cleared under legacy cleanup.
    for so_row in
      select so.*
        from ams_private.storage_objects so
        join ams_private.evidence_files ef on ef.id = so.evidence_file_id
       where so.bucket_id = 'id-verification-temp'
         and so.status in ('pending', 'confirmed')
         and ef.evidence_kind in ('school_id', 'government_id')
         and ef.verification_status = 'verified'
         and ef.purged_at is not null
         and not ef.hold_active
         and not exists (
           select 1 from ams_private.evidence_files ef_hold
            where ef_hold.organization_id = so.organization_id
              and ef_hold.athlete_id = so.athlete_id
              and ef_hold.hold_active
              and (ef_hold.id = so.evidence_file_id or ef_hold.file_ref = so.file_ref)
         )
       order by so.id
       for update of so
    loop
      insert into ams_private.storage_purge_queue (
        storage_object_id, organization_id, bucket_id, object_path, reason, status, queued_by
      ) values (
        so_row.id, so_row.organization_id, so_row.bucket_id, so_row.object_path,
        'verified_id_purge', 'queued', caller_id
      ) on conflict (storage_object_id) do nothing;

      update ams_private.storage_objects
         set status = 'purge_queued'
       where id = so_row.id;

      v_orphans_reconciled := v_orphans_reconciled + 1;
    end loop;

    -- 3. Permanently purge expired pending queue items unless held (P48, P70)
    select count(*) into v_q_held
      from ams_private.purge_queue
     where status = 'pending' and hold_active and purge_after <= v_as_of;

    update ams_private.purge_queue
       set status = 'purged', purged_at = v_as_of
     where status = 'pending'
       and not hold_active
       and purge_after <= v_as_of;
    get diagnostics v_q_purged = row_count;

    insert into ams_private.purge_audit (
      as_of, run_by, temp_exports_removed, evidence_purged, queue_items_purged, queue_items_held, occurred_at
    ) values (
      v_as_of, caller_id, v_temp_rm, v_ev_purged, v_q_purged, v_q_held, ts
    );

    return jsonb_build_object(
      'as_of', v_as_of,
      'temp_exports_removed', v_temp_rm,
      'evidence_purged', v_ev_purged,
      'storage_purge_queued', v_storage_queued + v_orphans_reconciled,
      'orphans_reconciled', v_orphans_reconciled,
      'queue_items_purged', v_q_purged,
      'queue_items_held', v_q_held
    );
  end if;

  return ams_private.retention_command(payload);
end $$;

-- 7. Harden public.worker_claim_storage_purge to check holds across ALL matching evidence_files rows
--    (preventing duplicate evidence_files rows from bypassing an active investigation hold).
create or replace function public.worker_claim_storage_purge(p_limit integer default 20)
returns table(
  purge_id uuid,
  storage_object_id uuid,
  organization_id uuid,
  bucket_id text,
  object_path text,
  reason text,
  failures integer
)
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_count integer := 0;
  ts timestamptz := clock_timestamp();
  rec record;
  v_hold_basis text;
begin
  for rec in
    select q.id as queue_pk,
           q.purge_id,
           q.storage_object_id,
           q.organization_id,
           q.bucket_id,
           q.object_path,
           q.reason,
           q.failures,
           so.athlete_id,
           so.evidence_file_id,
           so.file_ref
      from ams_private.storage_purge_queue q
      join ams_private.storage_objects so on so.id = q.storage_object_id
     where q.status = 'queued'
       and q.failures < 5
       and q.due_at <= ts
       and (q.locked_until is null or q.locked_until <= ts)
     order by q.due_at, q.id
     for update of q skip locked
  loop
    exit when v_count >= v_limit;

    select ef.hold_basis into v_hold_basis
      from ams_private.evidence_files ef
     where ef.organization_id = rec.organization_id
       and ef.athlete_id = rec.athlete_id
       and ef.hold_active
       and (ef.id = rec.evidence_file_id or ef.file_ref = rec.file_ref)
     limit 1;

    if found then
      update ams_private.storage_purge_queue
         set status = 'held',
             hold_reason = coalesce(nullif(btrim(coalesce(v_hold_basis, '')), ''), 'investigation_hold'),
             locked_until = null
       where id = rec.queue_pk;
      continue;
    end if;

    update ams_private.storage_purge_queue
       set locked_until = ts + interval '60 seconds'
     where id = rec.queue_pk;

    v_count := v_count + 1;
    purge_id := rec.purge_id;
    storage_object_id := rec.storage_object_id;
    organization_id := rec.organization_id;
    bucket_id := rec.bucket_id;
    object_path := rec.object_path;
    reason := rec.reason;
    failures := rec.failures;
    return next;
  end loop;
end $$;

revoke all on function
  public.cycle_report_command(jsonb),
  public.consent_evidence_command(jsonb),
  public.retention_command(jsonb)
  from public, anon, service_role;

grant execute on function
  public.cycle_report_command(jsonb),
  public.consent_evidence_command(jsonb),
  public.retention_command(jsonb)
  to authenticated;

revoke all on function public.worker_claim_storage_purge(integer)
  from public, anon, authenticated;

grant execute on function public.worker_claim_storage_purge(integer)
  to service_role;
