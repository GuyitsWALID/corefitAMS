-- A branch and a squad must match the SAME live assignment. For results
-- use the exact enrolment. For open events use the persisted event team.
create or replace function ams_private.head_coach_scope(
  org uuid, branch uuid, enrolment uuid, event_team uuid default null, event_site uuid default null, requested_team uuid default null
) returns boolean language sql stable set search_path='' as $$
  select exists (
    select from ams_private.staff_assignments a
    where a.user_id=auth.uid() and a.organization_id=org and a.role='head_coach'
      and a.revoked_at is null and a.starts_at<=statement_timestamp()
      and (a.ends_at is null or a.ends_at>statement_timestamp())
      and (a.branch_id is null or a.branch_id=branch)
      and (a.site_id is null or a.site_id=event_site)
      and (requested_team is null or (
        (a.team_id is null or a.team_id=requested_team) and
        (event_team=requested_team or exists (
          select from ams_private.enrolment_teams et where et.organization_id=org
            and et.enrolment_id=enrolment and et.team_id=requested_team))))
      and (a.team_id is null or a.team_id=event_team or exists (
        select from ams_private.enrolment_teams et
        where et.organization_id=org and et.enrolment_id=enrolment and et.team_id=a.team_id))
      and (enrolment is null or exists (
        select from ams_private.enrolments e
        where e.id=enrolment and e.organization_id=org and e.status='active'))
  )
$$;

-- A cross-organization retest can be part of the programme's frozen pair
-- without belonging to the coach's squad. Require both sides to qualify.
create or replace function ams_private.squad_pair_visible(
  pair ams_private.programme_report_pairs, requested_team uuid
) returns boolean language sql stable set search_path='' as $$
  select count(distinct r.id)=2
  from ams_private.performance_results r
  join ams_private.enrolment_branches eb on eb.enrolment_id=r.enrolment_id
    and eb.is_primary and eb.ends_at is null and eb.branch_id=pair.baseline_branch_id
  where r.id in (pair.baseline_result_id,pair.followup_result_id)
    and r.athlete_id=pair.athlete_id and r.organization_id=pair.baseline_organization_id
    and ams_private.head_coach_scope(r.organization_id,eb.branch_id,r.enrolment_id,null,null,requested_team)
$$;
revoke all on function ams_private.head_coach_scope, ams_private.squad_pair_visible
  from public,anon,authenticated,service_role;

-- Head Coach Upgrade: Extend system_outlook_command for head_coach
-- (strict squad/branch/team isolation, cohort/age-band grouping with low_sample
-- flagging, squad KPIs including Active Development Plans, squad-scoped Talent ID)
-- and extend programme_snapshot_command for squad-scoped read-only snapshot access.

-- 1. Extend public.system_outlook_command for head_coach
create or replace function public.system_outlook_command(
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_is_sys boolean := false;
  v_is_prog_lead boolean := false;
  v_is_org_admin boolean := false;
  v_is_branch_mgr boolean := false;
  v_is_head_coach boolean := false;
  v_suppress_small boolean := false;
  v_group_by_cohort boolean := false;
  v_org_id uuid;
  v_prog_id uuid;
  v_prog_ids uuid[];
  v_allowed_org_ids uuid[];
  v_allowed_branch_ids uuid[]; -- null means unrestricted branches within allowed orgs
  v_hc_cnt integer := 0;
  v_hc_has_all_branches boolean := false;
  v_branch_id uuid;
  v_team_id uuid;
  v_ath_id uuid;
  v_proto_raw text;
  v_proto_code text;
  v_proto_dir text := 'lower_is_better';
  v_proto_unit text := '';
  v_method text;
  v_age_band text;
  v_sex text;
  v_district text;
  v_stat text;
  v_sort_by text;
  v_sort_dir text;
  v_limit integer;
  v_offset integer;
  v_include_id boolean := false;
  v_bench_med numeric;
  v_med_x numeric;
  v_med_y numeric;
  v_kpis jsonb;
  v_trend jsonb;
  v_queue jsonb;
  v_filters jsonb;
  v_rows jsonb;
  v_points jsonb;
  v_progs_json jsonb;
  v_total integer;
  v_ath_json jsonb;
  v_metrics_json jsonb;
  -- KPI counters
  v_orgs_cnt integer := 0;
  v_districts_cnt integer := 0;
  v_branches_cnt integer := 0;
  v_org_branch_cnt integer := 0;
  v_pending_apps integer := 0;
  v_staff_cnt integer := 0;
  v_ath_cnt integer := 0;
  v_tested_90d integer := 0;
  v_cov_90d numeric := 0;
  v_assess_cnt integer := 0;
  v_proto_cnt integer := 0;
  v_draft_proto_cnt integer := 0;
  v_pending_releases integer := 0;
  v_orgs_behind integer := 0;
  v_retested_cnt integer := 0;
  v_retest_rate numeric := 0;
  v_overdue_tr integer := 0;
  v_id_cases integer := 0;
  v_pend_del integer := 0;
  v_unfin_ev integer := 0;
  v_missing_base integer := 0;
  v_dev_plans_cnt integer := 0;
  v_dev_objs_cnt integer := 0;
  v_caller_role text;
begin
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  begin
    v_org_id := nullif(btrim(coalesce(v_payload->>'organization_id', '')), '')::uuid;
    v_prog_id := nullif(btrim(coalesce(v_payload->>'programme_id', '')), '')::uuid;
    v_branch_id := nullif(btrim(coalesce(v_payload->>'branch_id', '')), '')::uuid;
    v_team_id := nullif(v_payload->>'team_id','')::uuid;
    v_ath_id := nullif(btrim(coalesce(v_payload->>'athlete_id', '')), '')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;

  -- 1. Strict caller scope resolution: SysAdmin AAL2 > Programme Lead AAL2 > OrgAdmin > Branch Manager > Head Coach
  if ams_private.is_sysadmin_aal2() then
    v_is_sys := true;
    v_suppress_small := true;
    v_caller_role := 'system_administrator';
    if v_org_id is not null then
      v_allowed_org_ids := array[v_org_id];
    elsif v_prog_id is not null then
      v_prog_ids := array[v_prog_id];
      select coalesce(array_agg(distinct pp.organization_id), '{}')
        into v_allowed_org_ids
        from ams_private.programme_participants pp
       where pp.programme_id = v_prog_id and pp.active;
    else
      v_allowed_org_ids := null;
    end if;
    if v_branch_id is not null then
      v_allowed_branch_ids := array[v_branch_id];
    end if;

  elsif ams_private.is_programme_lead_aal2() then
    v_is_prog_lead := true;
    v_suppress_small := true;
    v_caller_role := 'programme_lead';

    select coalesce(array_agg(distinct pa.programme_id), '{}')
      into v_prog_ids
      from ams_private.platform_assignments pa
     where pa.user_id = caller_id
       and pa.role = 'programme_lead'
       and pa.programme_id is not null
       and pa.revoked_at is null
       and pa.starts_at <= statement_timestamp()
       and (pa.ends_at is null or pa.ends_at > statement_timestamp());

    if v_prog_id is not null then
      if not (v_prog_id = any(v_prog_ids)) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      v_prog_ids := array[v_prog_id];
    end if;

    select coalesce(array_agg(distinct pp.organization_id), '{}')
      into v_allowed_org_ids
      from ams_private.programme_participants pp
      join ams_private.organizations o on o.id = pp.organization_id and o.active
     where pp.programme_id = any(v_prog_ids)
       and pp.active;

    if v_org_id is not null then
      if not (v_org_id = any(v_allowed_org_ids)) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      v_allowed_org_ids := array[v_org_id];
    end if;
    if v_branch_id is not null then
      v_allowed_branch_ids := array[v_branch_id];
    end if;

  else
    -- Org Admin, Branch Manager, or Head Coach: denied programme-only actions
    if p_action in ('enrolled_organizations', 'programme_reports') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Try Org Admin first
    if v_org_id is not null then
      if ams_private.assured(v_org_id) and ams_private.is_org_admin(v_org_id) then
        v_is_org_admin := true;
      end if;
    else
      select sa.organization_id into v_org_id
        from ams_private.staff_assignments sa
        join ams_private.organizations o on o.id = sa.organization_id
       where sa.user_id = caller_id
         and sa.role = 'organization_administrator'
         and sa.revoked_at is null
         and sa.starts_at <= statement_timestamp()
         and (sa.ends_at is null or sa.ends_at > statement_timestamp())
         and o.active
       order by sa.starts_at asc limit 1;
      if v_org_id is not null and ams_private.assured(v_org_id) and ams_private.is_org_admin(v_org_id) then
        v_is_org_admin := true;
      end if;
    end if;

    if v_is_org_admin then
      v_caller_role := 'organization_administrator';
      v_allowed_org_ids := array[v_org_id];
      v_suppress_small := false;
      select count(*)::int into v_org_branch_cnt
        from ams_private.branches b where b.organization_id = v_org_id;
      if v_branch_id is not null then
        if not exists (select 1 from ams_private.branches b where b.id = v_branch_id and b.organization_id = v_org_id) then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;
        v_allowed_branch_ids := array[v_branch_id];
      end if;
      -- Single-branch Org Admin (or explicitly branch-filtered Org Admin) groups by cohort
      v_group_by_cohort := (v_org_branch_cnt <= 1 or v_branch_id is not null);
    else
      -- Try Branch Manager next
      if v_org_id is null then
        select sa.organization_id into v_org_id
          from ams_private.staff_assignments sa
          join ams_private.organizations o on o.id = sa.organization_id
         where sa.user_id = caller_id
           and sa.role = 'branch_manager'
           and sa.branch_id is not null
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp())
           and o.active
         order by sa.starts_at asc limit 1;
      end if;

      if v_org_id is not null and ams_private.assured(v_org_id) then
        select coalesce(array_agg(distinct sa.branch_id), '{}')
          into v_allowed_branch_ids
          from ams_private.staff_assignments sa
          join ams_private.organizations o on o.id = sa.organization_id and o.active
         where sa.user_id = caller_id
           and sa.organization_id = v_org_id
           and sa.role = 'branch_manager'
           and sa.branch_id is not null
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp());
        if coalesce(array_length(v_allowed_branch_ids, 1), 0) > 0 then
          v_is_branch_mgr := true;
        end if;
      end if;

      if v_is_branch_mgr then
        if v_branch_id is not null then
          if not (v_branch_id = any(v_allowed_branch_ids)) then
            raise exception 'forbidden' using errcode = 'PT403';
          end if;
          v_allowed_branch_ids := array[v_branch_id];
        end if;
        v_caller_role := 'branch_manager';
        v_allowed_org_ids := array[v_org_id];
        v_suppress_small := false;
        v_group_by_cohort := true;
      else
        -- Head Coach path: strictly bound to assigned org + branch(es) + team(s)
        if v_org_id is null then
          select sa.organization_id into v_org_id
            from ams_private.staff_assignments sa
            join ams_private.organizations o on o.id = sa.organization_id
           where sa.user_id = caller_id
             and sa.role = 'head_coach'
             and (v_team_id is null or sa.team_id is null or sa.team_id=v_team_id)
             and sa.revoked_at is null
             and sa.starts_at <= statement_timestamp()
             and (sa.ends_at is null or sa.ends_at > statement_timestamp())
             and o.active
           order by sa.starts_at asc limit 1;
        end if;

        if v_org_id is null or not ams_private.assured(v_org_id) then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;

        select count(*)::int,
               coalesce(bool_or(sa.branch_id is null), false),
               coalesce(array_agg(distinct sa.branch_id) filter (where sa.branch_id is not null), '{}')
          into v_hc_cnt, v_hc_has_all_branches, v_allowed_branch_ids
          from ams_private.staff_assignments sa
          join ams_private.organizations o on o.id = sa.organization_id and o.active
         where sa.user_id = caller_id
           and sa.organization_id = v_org_id
           and sa.role = 'head_coach'
           and (v_team_id is null or sa.team_id is null or sa.team_id=v_team_id)
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp());

        if v_hc_cnt = 0 then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;

        if v_hc_has_all_branches then
          v_allowed_branch_ids := null;
        end if;

        -- Reject any attempt to query a sibling branch outside caller's assigned branch(es)
        if v_branch_id is not null then
          if v_allowed_branch_ids is not null then
            if not (v_branch_id = any(v_allowed_branch_ids)) then
              raise exception 'forbidden' using errcode = 'PT403';
            end if;
          else
            if not exists (select 1 from ams_private.branches b where b.id = v_branch_id and b.organization_id = v_org_id) then
              raise exception 'forbidden' using errcode = 'PT403';
            end if;
          end if;
          v_allowed_branch_ids := array[v_branch_id];
        end if;

        v_is_head_coach := true;
        v_caller_role := 'head_coach';
        v_allowed_org_ids := array[v_org_id];
        v_suppress_small := false;
        v_group_by_cohort := true;
      end if;
    end if;
  end if;

  -- Common filter parameters
  v_proto_raw := nullif(btrim(coalesce(v_payload->>'protocol_id', v_payload->>'protocol_code', '')), '');
  v_method := nullif(btrim(coalesce(v_payload->>'method_family', v_payload->>'method', '')), '');
  v_age_band := nullif(btrim(coalesce(v_payload->>'age_band', '')), '');
  v_sex := nullif(lower(btrim(coalesce(v_payload->>'sex', ''))), '');
  v_district := nullif(btrim(coalesce(v_payload->>'district', '')), '');
  v_include_id := coalesce((v_payload->>'include_identities')::boolean, false);

  -- Resolve protocol_id (UUID or protocol_code) -> canonical protocol_code, unit, improvement_direction
  if v_proto_raw is not null then
    select coalesce(p.source_key, v_proto_raw),
           coalesce(pv.improvement_direction, 'lower_is_better')
      into v_proto_code, v_proto_dir
      from ams_private.protocols p
      left join lateral (
        select improvement_direction from ams_private.protocol_versions
         where protocol_id = p.id order by version_number desc limit 1
      ) pv on true
     where (p.id::text = v_proto_raw or p.source_key = v_proto_raw)
       and (not v_is_head_coach or p.scope='shared' or p.organization_id=v_org_id)
     limit 1;

    if v_proto_code is null then
      v_proto_code := v_proto_raw;
    end if;

    select r.unit into v_proto_unit
      from ams_private.performance_results r
      left join ams_private.enrolment_branches eb
        on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
     where r.protocol_code = v_proto_code
       and r.verified and not r.is_reversed
       and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
       and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
     order by r.assessment_date desc limit 1;

    if v_proto_unit is null then v_proto_unit := ''; end if;
    if v_proto_dir is null or v_proto_dir not in ('lower_is_better','higher_is_better') then
      v_proto_dir := case when lower(v_proto_unit) in ('s','sec','ms') then 'lower_is_better' else 'higher_is_better' end;
    end if;

    if v_method is null then
      select r.method into v_method
        from ams_private.performance_results r
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
       group by r.method
       order by count(*) desc, r.method asc
       limit 1;
    end if;
  end if;

  -- =========================================================================
  -- ACTION 1: executive_kpis
  -- =========================================================================
  if p_action = 'executive_kpis' then
    select count(*)::int into v_orgs_cnt
      from ams_private.organizations o
     where o.active and (v_allowed_org_ids is null or o.id = any(v_allowed_org_ids));

    select count(*)::int,
           count(distinct coalesce(nullif(btrim(b.district), ''), b.name))::int
      into v_branches_cnt, v_districts_cnt
      from ams_private.branches b
      join ams_private.organizations o on o.id = b.organization_id and o.active
     where (v_allowed_org_ids is null or b.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or b.id = any(v_allowed_branch_ids));

    select count(*)::int into v_pending_apps
      from ams_private.organization_applications where decision = 'pending';

    select count(distinct sa.user_id)::int into v_staff_cnt
      from ams_private.staff_assignments sa
     where sa.revoked_at is null
       and sa.starts_at <= statement_timestamp()
       and (sa.ends_at is null or sa.ends_at > statement_timestamp())
       and (v_allowed_org_ids is null or sa.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or sa.branch_id = any(v_allowed_branch_ids));

    select count(distinct e.athlete_id)::int into v_ath_cnt
      from ams_private.enrolments e
      left join ams_private.enrolment_branches eb
        on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
     where e.status = 'active' and e.athlete_id is not null
       and (v_allowed_org_ids is null or e.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
       and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,e.id,null,null,v_team_id));

    select count(distinct r.athlete_id)::int into v_tested_90d
      from ams_private.performance_results r
      left join ams_private.enrolment_branches eb
        on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
     where r.verified and not r.is_reversed
       and r.assessment_date >= (current_date - interval '90 days')::date
       and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
       and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id));

    v_cov_90d := case when v_ath_cnt > 0 then round((v_tested_90d::numeric / v_ath_cnt) * 100, 1) else 0 end;

    select count(*)::int into v_assess_cnt
      from ams_private.performance_results r
      left join ams_private.enrolment_branches eb
        on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
     where r.verified and not r.is_reversed
       and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
       and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id));

    select count(distinct pv.protocol_id)::int into v_proto_cnt
      from ams_private.protocol_versions pv
      join ams_private.protocols p on p.id = pv.protocol_id
     where pv.status = 'published'
       and (not v_is_prog_lead or p.scope = 'shared');

    select count(*)::int into v_draft_proto_cnt
      from ams_private.protocol_versions pv
      join ams_private.protocols p on p.id = pv.protocol_id
     where pv.status = 'draft' and p.scope = 'shared';

    select count(*)::int into v_pending_releases
      from ams_private.programme_report_snapshots s
     where s.status = 'draft'
       and (v_prog_ids is null or s.programme_id = any(v_prog_ids));

    select count(*)::int into v_retested_cnt
      from (
        select r.athlete_id
          from ams_private.performance_results r
          left join ams_private.enrolment_branches eb
            on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
         where r.verified and not r.is_reversed
           and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
           and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
         group by r.athlete_id
        having count(distinct r.assessment_date) >= 2
      ) t;
    v_retest_rate := case when v_ath_cnt > 0 then round((v_retested_cnt::numeric / v_ath_cnt) * 100, 1) else 0 end;

    select count(*)::int into v_overdue_tr
      from ams_private.transfer_requests tr
     where tr.status in ('pending','escalated')
       and (v_is_branch_mgr or tr.deadline_at <= clock_timestamp())
       and (v_allowed_org_ids is null
            or tr.from_organization_id = any(v_allowed_org_ids)
            or tr.to_organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null
            or tr.to_branch_id = any(v_allowed_branch_ids)
            or exists (
              select 1 from ams_private.enrolment_branches eb
               where eb.enrolment_id = tr.from_enrolment_id and eb.branch_id = any(v_allowed_branch_ids)
            ));

    select count(*)::int into v_id_cases
      from ams_private.identity_cases ic
     where ic.status in ('pending_review','disputed')
       and (v_allowed_org_ids is null or ic.organization_id = any(v_allowed_org_ids));

    select count(*)::int into v_pend_del
      from ams_private.purge_queue pq
     where pq.status = 'pending'
       and (v_allowed_org_ids is null or pq.organization_id = any(v_allowed_org_ids));

    select count(*)::int into v_unfin_ev
      from ams_private.assessment_events ae
     where ae.status in ('draft','open')
       and (v_allowed_org_ids is null or ae.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or ae.branch_id = any(v_allowed_branch_ids))
       and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,ae.branch_id,null,ae.team_id,ae.site_id,v_team_id));

    select count(distinct e.athlete_id)::int into v_missing_base
      from ams_private.enrolments e
      left join ams_private.enrolment_branches eb
        on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
     where e.status = 'active' and e.athlete_id is not null
       and (v_allowed_org_ids is null or e.organization_id = any(v_allowed_org_ids))
       and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
       and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,e.id,null,null,v_team_id))
       and not exists (
         select 1 from ams_private.performance_results r
          where r.athlete_id = e.athlete_id and (not v_is_head_coach or r.enrolment_id=e.id)
            and r.organization_id = e.organization_id
            and r.verified and not r.is_reversed
       );

    if v_is_head_coach then
      select count(distinct dp.id)::int into v_dev_plans_cnt
        from ams_private.development_plans dp
        join ams_private.enrolments e on e.id = dp.enrolment_id and e.status = 'active'
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
       where (v_allowed_org_ids is null or dp.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,e.id,null,null,v_team_id));

      select count(*)::int into v_dev_objs_cnt
        from ams_private.development_objectives dobj
        join ams_private.enrolments e on e.id = dobj.enrolment_id and e.status = 'active'
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
       where dobj.status in ('active','on_track','revised')
         and (v_allowed_org_ids is null or dobj.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,e.id,null,null,v_team_id));
    end if;

    if v_is_sys then
      v_kpis := jsonb_build_array(
        jsonb_build_object('key', 'orgs_branches', 'label', 'Active Orgs & Branches', 'value', v_orgs_cnt, 'sublabel', v_branches_cnt || ' branches · ' || v_pending_apps || ' pending approvals', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_orgs_cnt)),
        jsonb_build_object('key', 'athletes_coverage', 'label', 'Active Athletes & 90d Coverage', 'value', v_ath_cnt, 'sublabel', v_cov_90d || '% tested in 90d', 'trend_pct', v_cov_90d, 'sparkline', jsonb_build_array(v_tested_90d, v_ath_cnt)),
        jsonb_build_object('key', 'assessments_protocols', 'label', 'Verified Assessments & Protocols', 'value', v_assess_cnt, 'sublabel', v_proto_cnt || ' published protocols', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_assess_cnt)),
        jsonb_build_object('key', 'governance_actions', 'label', 'Open Governance Actions', 'value', v_overdue_tr + v_id_cases + v_pend_del, 'sublabel', v_overdue_tr || ' overdue transfers · ' || v_id_cases || ' identity · ' || v_pend_del || ' deletions', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_overdue_tr, v_id_cases, v_pend_del))
      );
      v_queue := jsonb_build_array(
        jsonb_build_object('type', 'pending_applications', 'label', 'Pending organization applications', 'count', v_pending_apps, 'route_hint', '/admin/organizations', 'severity', case when v_pending_apps > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'overdue_transfers', 'label', 'Overdue transfers (>72h)', 'count', v_overdue_tr, 'route_hint', '/admin/transfers', 'severity', case when v_overdue_tr > 0 then 'critical' else 'info' end),
        jsonb_build_object('type', 'identity_conflicts', 'label', 'Open identity conflicts', 'count', v_id_cases, 'route_hint', '/admin/identity', 'severity', case when v_id_cases > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'pending_deletions', 'label', 'Pending retention purges', 'count', v_pend_del, 'route_hint', '/admin/retention', 'severity', 'info')
      );
    elsif v_is_prog_lead then
      select count(*)::int into v_orgs_behind
        from ams_private.organizations o
       where o.active and o.id = any(v_allowed_org_ids)
         and (
           select case when count(distinct e.athlete_id) = 0 then 0
                       else (count(distinct e.athlete_id) filter (where exists (
                         select 1 from ams_private.performance_results r
                          where r.organization_id = o.id and r.athlete_id = e.athlete_id
                            and r.verified and not r.is_reversed
                       ))::numeric / count(distinct e.athlete_id)) * 100 end
             from ams_private.enrolments e
            where e.organization_id = o.id and e.status = 'active' and e.athlete_id is not null
         ) < 50;

      v_kpis := jsonb_build_array(
        jsonb_build_object('key', 'enrolled_orgs_districts', 'label', 'Enrolled Orgs & Districts', 'value', v_orgs_cnt, 'sublabel', v_districts_cnt || ' districts · ' || v_branches_cnt || ' branches', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_orgs_cnt, v_districts_cnt)),
        jsonb_build_object('key', 'athletes_coverage', 'label', 'Eligible Athletes & Testing Coverage', 'value', v_ath_cnt, 'sublabel', v_cov_90d || '% tested in 90d', 'trend_pct', v_cov_90d, 'sparkline', jsonb_build_array(v_tested_90d, v_ath_cnt)),
        jsonb_build_object('key', 'paired_retest_rate', 'label', 'Paired Baseline→Retest Rate', 'value', v_retest_rate, 'sublabel', v_retested_cnt || ' of ' || v_ath_cnt || ' athletes paired', 'trend_pct', v_retest_rate, 'sparkline', jsonb_build_array(v_retested_cnt, v_ath_cnt)),
        jsonb_build_object('key', 'protocols_releases', 'label', 'Published Shared Protocols & Releases', 'value', v_proto_cnt, 'sublabel', v_pending_releases || ' pending report releases', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_proto_cnt, v_pending_releases))
      );
      v_queue := jsonb_build_array(
        jsonb_build_object('type', 'orgs_behind_window', 'label', 'Orgs behind testing window', 'count', v_orgs_behind, 'route_hint', '/programme/organizations', 'severity', case when v_orgs_behind > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'draft_protocols', 'label', 'Draft protocols awaiting publish', 'count', v_draft_proto_cnt, 'route_hint', '/programme/protocols', 'severity', case when v_draft_proto_cnt > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'pending_report_releases', 'label', 'Pending report releases', 'count', v_pending_releases, 'route_hint', '/programme/reports', 'severity', case when v_pending_releases > 0 then 'warning' else 'info' end)
      );
    elsif v_is_branch_mgr then
      v_kpis := jsonb_build_array(
        jsonb_build_object('key', 'branch_athletes_coverage', 'label', 'Branch Athletes & 90d Coverage', 'value', v_ath_cnt, 'sublabel', v_cov_90d || '% tested in 90d', 'trend_pct', v_cov_90d, 'sparkline', jsonb_build_array(v_tested_90d, v_ath_cnt)),
        jsonb_build_object('key', 'branch_assessments_retest', 'label', 'Completed Branch Assessments & Retest Rate', 'value', v_assess_cnt, 'sublabel', v_retest_rate || '% retested', 'trend_pct', v_retest_rate, 'sparkline', jsonb_build_array(v_retested_cnt, v_assess_cnt)),
        jsonb_build_object('key', 'branch_staff', 'label', 'Active Branch Staff', 'value', v_staff_cnt, 'sublabel', v_branches_cnt || ' assigned branch(es)', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_staff_cnt)),
        jsonb_build_object('key', 'branch_actions', 'label', 'Open Branch Actions', 'value', v_unfin_ev + v_missing_base + v_overdue_tr, 'sublabel', v_unfin_ev || ' open events · ' || v_missing_base || ' missing baseline · ' || v_overdue_tr || ' pending transfers', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_unfin_ev, v_missing_base, v_overdue_tr))
      );
      v_queue := jsonb_build_array(
        jsonb_build_object('type', 'unfinalized_events', 'label', 'Unfinalized branch assessment events', 'count', v_unfin_ev, 'route_hint', '/assessments', 'severity', case when v_unfin_ev > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'missing_baseline', 'label', 'Branch athletes missing initial baseline', 'count', v_missing_base, 'route_hint', '/athletes', 'severity', case when v_missing_base > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'pending_branch_transfers', 'label', 'Pending branch transfers', 'count', v_overdue_tr, 'route_hint', '/transfers', 'severity', case when v_overdue_tr > 0 then 'warning' else 'info' end)
      );
    elsif v_is_head_coach then
      v_kpis := jsonb_build_array(
        jsonb_build_object('key', 'squad_athletes_coverage', 'label', 'Squad Athletes & 90d Coverage', 'value', v_ath_cnt, 'sublabel', v_cov_90d || '% tested in 90d', 'trend_pct', v_cov_90d, 'sparkline', jsonb_build_array(v_tested_90d, v_ath_cnt)),
        jsonb_build_object('key', 'squad_assessments_retest', 'label', 'Completed Squad Assessments & Retest Rate', 'value', v_assess_cnt, 'sublabel', v_retest_rate || '% retested', 'trend_pct', v_retest_rate, 'sparkline', jsonb_build_array(v_retested_cnt, v_assess_cnt)),
        jsonb_build_object('key', 'active_dev_plans', 'label', 'Active Development Plans', 'value', v_dev_plans_cnt, 'sublabel', v_dev_objs_cnt || ' active objectives', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_dev_plans_cnt, v_dev_objs_cnt)),
        jsonb_build_object('key', 'squad_actions', 'label', 'Pending Finalizations & Missing Baselines', 'value', v_unfin_ev + v_missing_base, 'sublabel', v_unfin_ev || ' open events · ' || v_missing_base || ' missing baseline', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_unfin_ev, v_missing_base))
      );
      v_queue := jsonb_build_array(
        jsonb_build_object('type', 'unfinalized_events', 'label', 'Pending squad assessment finalizations', 'count', v_unfin_ev, 'route_hint', '/assessments', 'severity', case when v_unfin_ev > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'missing_baseline', 'label', 'Squad athletes missing initial baseline', 'count', v_missing_base, 'route_hint', '/athletes', 'severity', case when v_missing_base > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'active_development_plans', 'label', 'Active squad development plans', 'count', v_dev_plans_cnt, 'route_hint', '/development-plans', 'severity', 'info')
      );
    else
      v_kpis := jsonb_build_array(
        jsonb_build_object('key', 'branches_staff', 'label', 'Active Branches & Staff', 'value', v_branches_cnt, 'sublabel', v_staff_cnt || ' active staff', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_branches_cnt, v_staff_cnt)),
        jsonb_build_object('key', 'athletes_coverage', 'label', 'Active Athletes & 90d Coverage', 'value', v_ath_cnt, 'sublabel', v_cov_90d || '% tested in 90d', 'trend_pct', v_cov_90d, 'sparkline', jsonb_build_array(v_tested_90d, v_ath_cnt)),
        jsonb_build_object('key', 'assessments_retest', 'label', 'Verified Assessments & Retest Rate', 'value', v_assess_cnt, 'sublabel', v_retest_rate || '% retested', 'trend_pct', v_retest_rate, 'sparkline', jsonb_build_array(v_retested_cnt, v_assess_cnt)),
        jsonb_build_object('key', 'org_actions', 'label', 'Open Org Actions', 'value', v_overdue_tr + v_unfin_ev + v_missing_base, 'sublabel', v_overdue_tr || ' overdue transfers · ' || v_unfin_ev || ' open events · ' || v_missing_base || ' missing baseline', 'trend_pct', 0, 'sparkline', jsonb_build_array(v_overdue_tr, v_unfin_ev, v_missing_base))
      );
      v_queue := jsonb_build_array(
        jsonb_build_object('type', 'overdue_transfers', 'label', 'Overdue transfers (>72h)', 'count', v_overdue_tr, 'route_hint', '/transfers', 'severity', case when v_overdue_tr > 0 then 'critical' else 'info' end),
        jsonb_build_object('type', 'unfinalized_events', 'label', 'Unfinalized assessment events', 'count', v_unfin_ev, 'route_hint', '/assessments', 'severity', case when v_unfin_ev > 0 then 'warning' else 'info' end),
        jsonb_build_object('type', 'missing_baseline', 'label', 'Athletes missing initial baseline', 'count', v_missing_base, 'route_hint', '/athletes', 'severity', case when v_missing_base > 0 then 'warning' else 'info' end)
      );
    end if;

    -- Monthly activity trend (last 6 months)
    select coalesce(jsonb_agg(jsonb_build_object(
      'month', to_char(m.month_start, 'YYYY-MM'),
      'assessments_count', coalesce(c.a_cnt, 0),
      'unique_athletes_count', coalesce(c.u_cnt, 0)
    ) order by m.month_start asc), '[]'::jsonb)
      into v_trend
      from generate_series(
        date_trunc('month', current_date) - interval '5 months',
        date_trunc('month', current_date),
        interval '1 month'
      ) as m(month_start)
      left join (
        select date_trunc('month', r.assessment_date) as m_start,
               count(*)::int as a_cnt,
               count(distinct r.athlete_id)::int as u_cnt
          from ams_private.performance_results r
          left join ams_private.enrolment_branches eb
            on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
         where r.verified and not r.is_reversed
           and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
           and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
         group by 1
      ) c on c.m_start = m.month_start;

    v_filters := jsonb_build_object(
      'districts', coalesce((
        select jsonb_agg(distinct coalesce(nullif(btrim(b.district), ''), b.name) order by coalesce(nullif(btrim(b.district), ''), b.name))
          from ams_private.branches b
         where (v_allowed_org_ids is null or b.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or b.id = any(v_allowed_branch_ids))
      ), '[]'::jsonb),
      'organizations', coalesce((
        select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name)
          from ams_private.organizations o
         where o.active and (v_allowed_org_ids is null or o.id = any(v_allowed_org_ids))
      ), '[]'::jsonb),
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'organization_id', b.organization_id, 'district', coalesce(nullif(btrim(b.district), ''), b.name)) order by b.name)
          from ams_private.branches b
         where (v_allowed_org_ids is null or b.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or b.id = any(v_allowed_branch_ids))
      ), '[]'::jsonb),
      'protocols', coalesce((
        select jsonb_agg(distinct r.protocol_code order by r.protocol_code)
          from ams_private.performance_results r
          left join ams_private.enrolment_branches eb
            on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
         where r.verified and not r.is_reversed
           and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
           and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
      ), '[]'::jsonb),
      'methods', coalesce((
        select jsonb_agg(distinct r.method order by r.method)
          from ams_private.performance_results r
          left join ams_private.enrolment_branches eb
            on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
         where r.verified and not r.is_reversed
           and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
           and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
           and (v_proto_code is null or r.protocol_code = v_proto_code)
      ), '[]'::jsonb),
      'age_bands', jsonb_build_array('U13','U15','U17','U19','Senior')
    );

    return jsonb_build_object(
      'kpis', v_kpis,
      'activity_trend', v_trend,
      'action_queue', v_queue,
      'filters', v_filters
    );

  -- =========================================================================
  -- ACTION 2: benchmark_ranking
  -- =========================================================================
  elsif p_action = 'benchmark_ranking' then
    if v_proto_code is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    v_stat := case when lower(coalesce(v_payload->>'metric_stat', 'median')) = 'mean' then 'mean' else 'median' end;

    with scoped_latest as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.organization_id,
             o.name as org_name,
             eb.branch_id,
             b.name as branch_name,
             coalesce(nullif(btrim(b.district), ''), b.name) as district,
             ams_private.age_band_of(a.date_of_birth, r.assessment_date) as cohort,
             r.measured_value,
             r.assessment_date
        from ams_private.performance_results r
        join ams_private.athletes a on a.id = r.athlete_id
        join ams_private.organizations o on o.id = r.organization_id
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
        left join ams_private.branches b on b.id = eb.branch_id
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
         and (v_sex is null or a.sex = v_sex)
         and (v_age_band is null or ams_private.age_band_of(a.date_of_birth, r.assessment_date) = v_age_band)
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    paired_flags as (
      select r.athlete_id
        from ams_private.performance_results r
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
       group by r.athlete_id
      having count(distinct r.assessment_date) >= 2
    ),
    bench as (
      select round((percentile_cont(0.5) within group (order by measured_value))::numeric, 4) as med
        from scoped_latest
    ),
    grouped as (
      select case
               when v_group_by_cohort then sl.cohort
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then sl.organization_id::text
               else coalesce(sl.branch_id::text, sl.organization_id::text)
             end as grp_id,
             case
               when v_group_by_cohort then sl.cohort
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then sl.org_name
               else coalesce(sl.branch_name, sl.org_name)
             end as grp_label,
             case
               when v_group_by_cohort then 'cohort'
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then 'organization'
               else 'branch'
             end as grp_type,
             count(*)::int as n_tested,
             count(*) filter (where exists (select 1 from paired_flags pf where pf.athlete_id = sl.athlete_id))::int as n_paired,
             round((percentile_cont(0.5) within group (order by sl.measured_value))::numeric, 4) as med_val,
             round(avg(sl.measured_value)::numeric, 4) as mean_val
        from scoped_latest sl
       group by 1, 2, 3
    )
    select (select med from bench),
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'group_id', g.grp_id,
               'group_label', g.grp_label,
               'group_type', g.grp_type,
               'value', case when (v_suppress_small and g.n_tested < 10) then null
                             when v_stat = 'mean' then g.mean_val else g.med_val end,
               'delta_vs_benchmark', case when (v_suppress_small and g.n_tested < 10) or (select med from bench) is null then null
                                          else round((case when v_stat = 'mean' then g.mean_val else g.med_val end) - (select med from bench), 4) end,
               'n_eligible', g.n_tested,
               'n_tested', g.n_tested,
               'n_paired', g.n_paired,
               'suppressed', (v_suppress_small and g.n_tested < 10),
               'low_sample', (g.n_tested < 10)
             ) order by (v_suppress_small and g.n_tested < 10) asc,
                        case when v_proto_dir = 'lower_is_better' then g.med_val else -g.med_val end asc nulls last)
               from grouped g
           ), '[]'::jsonb)
      into v_bench_med, v_rows;

    return jsonb_build_object(
      'benchmark_median', v_bench_med,
      'unit', v_proto_unit,
      'direction', v_proto_dir,
      'method_label', coalesce(v_method, 'none'),
      'rows', v_rows
    );

  -- =========================================================================
  -- ACTION 3: paired_dumbbell
  -- =========================================================================
  elsif p_action = 'paired_dumbbell' then
    if v_proto_code is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    with base_r as (
      select distinct on (r.athlete_id)
             r.athlete_id, r.organization_id, o.name as org_name,
             eb.branch_id, b.name as branch_name,
             ams_private.age_band_of(a.date_of_birth, r.assessment_date) as cohort,
             r.measured_value as base_val, r.assessment_date as base_date
        from ams_private.performance_results r
        join ams_private.athletes a on a.id = r.athlete_id
        join ams_private.organizations o on o.id = r.organization_id
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
        left join ams_private.branches b on b.id = eb.branch_id
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
         and (v_sex is null or a.sex = v_sex)
         and (v_age_band is null or ams_private.age_band_of(a.date_of_birth, r.assessment_date) = v_age_band)
       order by r.athlete_id, r.assessment_date asc, r.created_at asc, r.id asc
    ),
    late_r as (
      select distinct on (r.athlete_id)
             r.athlete_id, r.measured_value as late_val, r.assessment_date as late_date
        from ams_private.performance_results r
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    pairs as (
      select b.athlete_id,
             case
               when v_group_by_cohort then b.cohort
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then b.organization_id::text
               else coalesce(b.branch_id::text, b.organization_id::text)
             end as grp_id,
             case
               when v_group_by_cohort then b.cohort
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then b.org_name
               else coalesce(b.branch_name, b.org_name)
             end as grp_label,
             case
               when v_group_by_cohort then 'cohort'
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then 'organization'
               else 'branch'
             end as grp_type,
             b.base_val,
             l.late_val,
             case when v_proto_dir = 'lower_is_better' then b.base_val - l.late_val else l.late_val - b.base_val end as imp
        from base_r b
        join late_r l on l.athlete_id = b.athlete_id and l.late_date > b.base_date
    ),
    grouped as (
      select grp_id, grp_label, grp_type,
             count(*)::int as n_paired,
             round((percentile_cont(0.5) within group (order by base_val))::numeric, 4) as b_med,
             round((percentile_cont(0.5) within group (order by late_val))::numeric, 4) as l_med,
             round((percentile_cont(0.5) within group (order by imp))::numeric, 4) as d_med
        from pairs
       group by grp_id, grp_label, grp_type
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'group_id', g.grp_id,
      'group_label', g.grp_label,
      'group_type', g.grp_type,
      'baseline_median', case when (v_suppress_small and g.n_paired < 10) then null else g.b_med end,
      'retest_median', case when (v_suppress_small and g.n_paired < 10) then null else g.l_med end,
      'delta', case when (v_suppress_small and g.n_paired < 10) then null else g.d_med end,
      'delta_pct', case when (v_suppress_small and g.n_paired < 10) or g.b_med = 0 then null else round((g.d_med / abs(g.b_med)) * 100, 2) end,
      'n_paired', g.n_paired,
      'suppressed', (v_suppress_small and g.n_paired < 10),
      'low_sample', (g.n_paired < 10)
    ) order by (v_suppress_small and g.n_paired < 10) asc, g.d_med desc nulls last), '[]'::jsonb)
      into v_rows
      from grouped g;

    return jsonb_build_object(
      'unit', v_proto_unit,
      'direction', v_proto_dir,
      'method_label', coalesce(v_method, 'none'),
      'rows', v_rows
    );

  -- =========================================================================
  -- ACTION 4: coverage_funnel
  -- =========================================================================
  elsif p_action = 'coverage_funnel' then
    with enrolled as (
      select e.athlete_id,
             case
               when v_group_by_cohort then ams_private.age_band_of(a.date_of_birth, current_date)
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then e.organization_id::text
               else coalesce(eb.branch_id::text, e.organization_id::text)
             end as grp_id,
             case
               when v_group_by_cohort then ams_private.age_band_of(a.date_of_birth, current_date)
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then o.name
               else coalesce(b.name, o.name)
             end as grp_label,
             case
               when v_group_by_cohort then 'cohort'
               when (v_is_sys or v_is_prog_lead) and v_org_id is null then 'organization'
               else 'branch'
             end as grp_type,
             (select count(distinct r.assessment_date)::int
                from ams_private.performance_results r
               where r.athlete_id = e.athlete_id and (not v_is_head_coach or r.enrolment_id=e.id)
                 and r.organization_id = e.organization_id
                 and r.verified and not r.is_reversed
                 and (v_proto_code is null or r.protocol_code = v_proto_code)
                 and (v_method is null or r.method=v_method)) as test_days
        from ams_private.enrolments e
        join ams_private.athletes a on a.id = e.athlete_id
        join ams_private.organizations o on o.id = e.organization_id and o.active
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
        left join ams_private.branches b on b.id = eb.branch_id
       where e.status = 'active' and e.athlete_id is not null
         and (v_allowed_org_ids is null or e.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,e.id,null,null,v_team_id))
    ),
    grouped as (
      select grp_id, grp_label, grp_type,
             count(distinct athlete_id)::int as n_reg,
             count(distinct athlete_id) filter (where test_days >= 1)::int as n_base,
             count(distinct athlete_id) filter (where test_days >= 2)::int as n_ret
        from enrolled
       group by grp_id, grp_label, grp_type
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'group_id', g.grp_id,
      'group_label', g.grp_label,
      'group_type', g.grp_type,
      'n_registered', g.n_reg,
      'n_baseline', case when (v_suppress_small and g.n_reg < 10) then null else g.n_base end,
      'n_retested', case when (v_suppress_small and g.n_reg < 10) then null else g.n_ret end,
      'baseline_pct', case when (v_suppress_small and g.n_reg < 10) or g.n_reg = 0 then null else round((g.n_base::numeric / g.n_reg) * 100, 1) end,
      'retest_pct', case when (v_suppress_small and g.n_reg < 10) or g.n_reg = 0 then null else round((g.n_ret::numeric / g.n_reg) * 100, 1) end,
      'suppressed', (v_suppress_small and g.n_reg < 10),
      'low_sample', (g.n_reg < 10)
    ) order by g.grp_label asc), '[]'::jsonb)
      into v_rows
      from grouped g;

    return jsonb_build_object('rows', v_rows);

  -- =========================================================================
  -- ACTION 5: talent_quadrant
  -- =========================================================================
  elsif p_action = 'talent_quadrant' then
    if v_proto_code is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_include_id then
      if (v_is_sys or v_is_prog_lead) and coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
        raise exception 'mfa_required' using errcode = 'PT403';
      end if;
      perform ams_private.log_audit_event(
        'named_talent_id_access', 'talent_id', caller_id, v_org_id,
        'protocol', v_proto_code,
        'Accessed named Talent ID quadrant (' || v_proto_code || ')',
        jsonb_build_object('action', p_action, 'role', v_caller_role, 'method', v_method, 'age_band', v_age_band, 'district', v_district)
      );
    end if;

    with base_r as (
      select distinct on (r.athlete_id)
             r.athlete_id, r.measured_value as raw_baseline
        from ams_private.performance_results r
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
       order by r.athlete_id, r.assessment_date asc, r.created_at asc, r.id asc
    ),
    late_r as (
      select distinct on (r.athlete_id)
             r.athlete_id, r.organization_id, o.name as org_name,
             eb.branch_id, b.name as branch_name,
             coalesce(nullif(btrim(b.district), ''), b.name) as district,
             a.given_name, a.father_name, a.date_of_birth, a.sex,
             r.measured_value as raw_latest, r.assessment_date
        from ams_private.performance_results r
        join ams_private.athletes a on a.id = r.athlete_id
        join ams_private.organizations o on o.id = r.organization_id
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
        left join ams_private.branches b on b.id = eb.branch_id
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
         and (v_sex is null or a.sex = v_sex)
         and (v_age_band is null or ams_private.age_band_of(a.date_of_birth, r.assessment_date) = v_age_band)
         and (v_district is null or coalesce(nullif(btrim(b.district), ''), b.name) = v_district)
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    stats as (
      select avg(raw_latest) as mu, stddev_samp(raw_latest) as sd from late_r
    ),
    scored as (
      select l.*,
             b.raw_baseline,
             ams_private.age_band_of(l.date_of_birth, l.assessment_date) as age_band,
             'Q' || extract(quarter from l.date_of_birth)::int as birth_quarter,
             round((case when coalesce((select sd from stats), 0) > 0
                         then (case when v_proto_dir = 'lower_is_better'
                                    then ((select mu from stats) - l.raw_latest)
                                    else (l.raw_latest - (select mu from stats)) end) / (select sd from stats)
                         else 0 end)::numeric, 2) as x_zscore,
             round((case when v_proto_dir = 'lower_is_better'
                         then b.raw_baseline - l.raw_latest
                         else l.raw_latest - b.raw_baseline end)::numeric, 4) as y_delta
        from late_r l
        join base_r b on b.athlete_id = l.athlete_id
    ),
    meds as (
      select coalesce(round((percentile_cont(0.5) within group (order by x_zscore))::numeric, 2), 0) as mx,
             coalesce(round((percentile_cont(0.5) within group (order by y_delta))::numeric, 4), 0) as my
        from scored
    )
    select (select mx from meds),
           (select my from meds),
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'athlete_id', s.athlete_id,
               'display_name', case when v_include_id then s.given_name || ' ' || s.father_name
                                    else 'Athlete #' || upper(substr(s.athlete_id::text, 1, 6)) end,
               'organization_name', s.org_name,
               'branch_name', s.branch_name,
               'district', s.district,
               'age_band', s.age_band,
               'birth_quarter', s.birth_quarter,
               'x_zscore', s.x_zscore,
               'y_delta', s.y_delta,
               'raw_baseline', s.raw_baseline,
               'raw_latest', s.raw_latest,
               'quadrant', case
                 when s.x_zscore >= (select mx from meds) and s.y_delta >= (select my from meds) then 'high_level_improver'
                 when s.x_zscore < (select mx from meds) and s.y_delta >= (select my from meds) then 'emerging_riser'
                 when s.x_zscore >= (select mx from meds) and s.y_delta < (select my from meds) then 'consistent_performer'
                 else 'needs_support'
               end
             ) order by s.x_zscore desc, s.y_delta desc)
               from scored s
           ), '[]'::jsonb)
      into v_med_x, v_med_y, v_points;

    return jsonb_build_object(
      'unit', v_proto_unit,
      'direction', v_proto_dir,
      'method_label', coalesce(v_method, 'none'),
      'median_x_zscore', v_med_x,
      'median_y_delta', v_med_y,
      'points', v_points
    );

  -- =========================================================================
  -- ACTION 6: athlete_zscore_profile
  -- =========================================================================
  elsif p_action = 'athlete_zscore_profile' then
    if v_ath_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Verify athlete belongs to caller's authorized org, branch, and team scope
    if v_allowed_org_ids is not null or v_allowed_branch_ids is not null then
      if not exists (
        select 1
          from ams_private.enrolments e
          left join ams_private.enrolment_branches eb
            on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
         where e.athlete_id = v_ath_id
           and e.status = 'active'
           and (v_allowed_org_ids is null or e.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
           and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,e.id,null,null,v_team_id))
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    if v_include_id then
      if (v_is_sys or v_is_prog_lead) and coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
        raise exception 'mfa_required' using errcode = 'PT403';
      end if;
      perform ams_private.log_audit_event(
        'named_talent_id_access', 'talent_id', caller_id, v_org_id,
        'athlete', v_ath_id::text,
        'Accessed named Athlete Z-Score Profile',
        jsonb_build_object('action', p_action, 'athlete_id', v_ath_id, 'role', v_caller_role)
      );
    end if;

    select jsonb_build_object(
      'athlete_id', a.id,
      'display_name', case when v_include_id then a.given_name || ' ' || a.father_name
                           else 'Athlete #' || upper(substr(a.id::text, 1, 6)) end,
      'age_band', ams_private.age_band_of(a.date_of_birth, current_date),
      'birth_quarter', 'Q' || extract(quarter from a.date_of_birth)::int,
      'organization_name', o.name,
      'branch_name', b.name
    ) into v_ath_json
      from ams_private.athletes a
      left join lateral (
        select e.id, e.organization_id
          from ams_private.enrolments e
          left join ams_private.enrolment_branches eb2
            on eb2.enrolment_id = e.id and eb2.is_primary and eb2.ends_at is null
         where e.athlete_id = a.id and e.status = 'active'
           and (v_allowed_org_ids is null or e.organization_id = any(v_allowed_org_ids))
           and (v_allowed_branch_ids is null or eb2.branch_id = any(v_allowed_branch_ids))
           and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb2.branch_id,e.id,null,null,v_team_id))
         order by e.started_at desc limit 1
      ) en on true
      left join ams_private.organizations o on o.id = en.organization_id
      left join ams_private.enrolment_branches eb on eb.enrolment_id = en.id and eb.is_primary and eb.ends_at is null
      left join ams_private.branches b on b.id = eb.branch_id
     where a.id = v_ath_id;

    if v_ath_json is null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    with ath_latest as (
      select distinct on (r.protocol_code, r.metric_code, r.method)
             r.protocol_code, r.metric_code, r.method, r.measured_value, r.unit, r.assessment_date,
             coalesce(pv.improvement_direction, case when lower(r.unit) in ('s','sec','ms') then 'lower_is_better' else 'higher_is_better' end) as direction,
             initcap(coalesce(p.category, 'other')) as domain
        from ams_private.performance_results r
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
        left join ams_private.protocols p on p.source_key = r.protocol_code
          and (not v_is_head_coach or p.scope='shared' or p.organization_id=v_org_id)
        left join lateral (
          select improvement_direction from ams_private.protocol_versions
           where protocol_id = p.id order by version_number desc limit 1
        ) pv on true
       where r.athlete_id = v_ath_id
         and r.verified and not r.is_reversed
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
       order by r.protocol_code, r.metric_code, r.method, r.assessment_date desc, r.created_at desc
    ),
    cohort_stats as (
      select r.protocol_code, r.metric_code, r.method,
             avg(r.measured_value) as mu,
             stddev_samp(r.measured_value) as sd
        from (
          select distinct on (pr.athlete_id, pr.protocol_code, pr.metric_code, pr.method)
                 pr.athlete_id, pr.protocol_code, pr.metric_code, pr.method, pr.measured_value
            from ams_private.performance_results pr
            left join ams_private.enrolment_branches eb
              on eb.enrolment_id = pr.enrolment_id and eb.is_primary and eb.ends_at is null
           where pr.verified and not pr.is_reversed
             and (v_allowed_org_ids is null or pr.organization_id = any(v_allowed_org_ids))
             and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
             and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,pr.enrolment_id,null,null,v_team_id))
           order by pr.athlete_id, pr.protocol_code, pr.metric_code, pr.method, pr.assessment_date desc, pr.created_at desc
        ) r
       group by 1, 2, 3
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'protocol_id', al.protocol_code,
      'metric_name', al.metric_code,
      'domain', case when al.domain in ('Speed','Power','Agility','Endurance') then al.domain else 'Other' end,
      'raw_value', al.measured_value,
      'unit', al.unit,
      'direction', al.direction,
      'z_score', round((case when coalesce(cs.sd, 0) > 0
                             then (case when al.direction = 'lower_is_better' then (cs.mu - al.measured_value) else (al.measured_value - cs.mu) end) / cs.sd
                             else 0 end)::numeric, 2),
      'percentile', round((least(99.9, greatest(0.1,
                      50.0 + (case when coalesce(cs.sd, 0) > 0
                                   then (case when al.direction = 'lower_is_better' then (cs.mu - al.measured_value) else (al.measured_value - cs.mu) end) / cs.sd
                                   else 0 end) * 34.1
                    )))::numeric, 1),
      'method_label', al.method,
      'tested_at', al.assessment_date
    ) order by al.protocol_code, al.metric_code), '[]'::jsonb)
      into v_metrics_json
      from ath_latest al
      left join cohort_stats cs
        on cs.protocol_code = al.protocol_code and cs.metric_code = al.metric_code and cs.method = al.method;

    return jsonb_build_object('athlete', v_ath_json, 'metrics', v_metrics_json);

  -- =========================================================================
  -- ACTION 7: talent_shortlist
  -- =========================================================================
  elsif p_action = 'talent_shortlist' then
    if v_proto_code is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    v_sort_by := lower(coalesce(v_payload->>'sort_by', 'z_score'));
    v_sort_dir := case when lower(coalesce(v_payload->>'sort_dir', 'desc')) = 'asc' then 'asc' else 'desc' end;
    v_limit := greatest(1, least(coalesce((v_payload->>'limit')::integer, 50), 200));
    v_offset := greatest(0, coalesce((v_payload->>'offset')::integer, 0));

    if v_include_id then
      if (v_is_sys or v_is_prog_lead) and coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
        raise exception 'mfa_required' using errcode = 'PT403';
      end if;
      perform ams_private.log_audit_event(
        'named_talent_id_access', 'talent_id', caller_id, v_org_id,
        'protocol', v_proto_code,
        'Accessed named Talent ID shortlist (' || v_proto_code || ')',
        jsonb_build_object('action', p_action, 'role', v_caller_role, 'method', v_method, 'age_band', v_age_band, 'district', v_district)
      );
    end if;

    with base_r as (
      select distinct on (r.athlete_id)
             r.athlete_id, r.measured_value as raw_baseline
        from ams_private.performance_results r
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
       order by r.athlete_id, r.assessment_date asc, r.created_at asc, r.id asc
    ),
    late_r as (
      select distinct on (r.athlete_id)
             r.athlete_id, r.organization_id, o.name as org_name,
             eb.branch_id, b.name as branch_name,
             coalesce(nullif(btrim(b.district), ''), b.name) as district,
             a.given_name, a.father_name, a.date_of_birth, a.sex,
             r.measured_value as raw_latest, r.assessment_date as tested_at
        from ams_private.performance_results r
        join ams_private.athletes a on a.id = r.athlete_id
        join ams_private.organizations o on o.id = r.organization_id
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary and eb.ends_at is null
        left join ams_private.branches b on b.id = eb.branch_id
       where r.protocol_code = v_proto_code
         and r.verified and not r.is_reversed
         and (v_method is null or r.method = v_method)
         and (v_allowed_org_ids is null or r.organization_id = any(v_allowed_org_ids))
         and (v_allowed_branch_ids is null or eb.branch_id = any(v_allowed_branch_ids))
         and (not v_is_head_coach or ams_private.head_coach_scope(v_org_id,eb.branch_id,r.enrolment_id,null,null,v_team_id))
         and (v_sex is null or a.sex = v_sex)
         and (v_age_band is null or ams_private.age_band_of(a.date_of_birth, r.assessment_date) = v_age_band)
         and (v_district is null or coalesce(nullif(btrim(b.district), ''), b.name) = v_district)
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    stats as (
      select avg(raw_latest) as mu, stddev_samp(raw_latest) as sd from late_r
    ),
    scored as (
      select l.*,
             b.raw_baseline,
             ams_private.age_band_of(l.date_of_birth, l.tested_at) as age_band,
             'Q' || extract(quarter from l.date_of_birth)::int as birth_quarter,
             round((case when v_proto_dir = 'lower_is_better' then b.raw_baseline - l.raw_latest else l.raw_latest - b.raw_baseline end)::numeric, 4) as delta,
             round((case when coalesce((select sd from stats), 0) > 0
                         then (case when v_proto_dir = 'lower_is_better'
                                    then ((select mu from stats) - l.raw_latest)
                                    else (l.raw_latest - (select mu from stats)) end) / (select sd from stats)
                         else 0 end)::numeric, 2) as z_score,
             round((percent_rank() over (
               order by case when v_proto_dir = 'lower_is_better' then -l.raw_latest else l.raw_latest end asc
             ) * 100)::numeric, 1) as percentile
        from late_r l
        join base_r b on b.athlete_id = l.athlete_id
    ),
    paged as (
      select * from scored
       order by
         case when v_sort_by = 'delta' and v_sort_dir = 'desc' then delta end desc nulls last,
         case when v_sort_by = 'delta' and v_sort_dir = 'asc' then delta end asc nulls last,
         case when v_sort_by = 'raw_score' and v_sort_dir = 'desc' then raw_latest end desc nulls last,
         case when v_sort_by = 'raw_score' and v_sort_dir = 'asc' then raw_latest end asc nulls last,
         case when v_sort_by not in ('delta','raw_score') and v_sort_dir = 'asc' then z_score end asc nulls last,
         case when v_sort_by not in ('delta','raw_score') and v_sort_dir = 'desc' then z_score end desc nulls last,
         athlete_id asc
       limit v_limit offset v_offset
    )
    select (select count(*)::int from scored),
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'athlete_id', p.athlete_id,
               'display_name', case when v_include_id then p.given_name || ' ' || p.father_name
                                    else 'Athlete #' || upper(substr(p.athlete_id::text, 1, 6)) end,
               'organization_name', p.org_name,
               'branch_name', p.branch_name,
               'district', p.district,
               'age_band', p.age_band,
               'birth_quarter', p.birth_quarter,
               'raw_latest', p.raw_latest,
               'raw_baseline', p.raw_baseline,
               'delta', p.delta,
               'z_score', p.z_score,
               'percentile', p.percentile,
               'tested_at', p.tested_at
             ))
               from paged p
           ), '[]'::jsonb)
      into v_total, v_rows;

    return jsonb_build_object(
      'total_count', v_total,
      'unit', v_proto_unit,
      'direction', v_proto_dir,
      'method_label', coalesce(v_method, 'none'),
      'rows', v_rows
    );

  -- =========================================================================
  -- ACTION 8: enrolled_organizations (Programme Lead & SysAdmin)
  -- =========================================================================
  elsif p_action = 'enrolled_organizations' then
    with prog_list as (
      select p.id as programme_id, p.name
        from ams_private.programmes p
       where v_prog_ids is null or p.id = any(v_prog_ids)
      union
      select distinct pp.programme_id, 'Programme ' || substr(pp.programme_id::text, 1, 8)
        from ams_private.programme_participants pp
       where (v_prog_ids is null or pp.programme_id = any(v_prog_ids))
         and not exists (select 1 from ams_private.programmes p where p.id = pp.programme_id)
      union
      select distinct pa.programme_id, 'Programme ' || substr(pa.programme_id::text, 1, 8)
        from ams_private.platform_assignments pa
       where pa.programme_id is not null
         and (v_prog_ids is null or pa.programme_id = any(v_prog_ids))
         and not exists (select 1 from ams_private.programmes p where p.id = pa.programme_id)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'programme_id', pl.programme_id,
      'name', pl.name
    ) order by pl.name), '[]'::jsonb)
      into v_progs_json
      from prog_list pl;

    with org_stats as (
      select o.id as organization_id,
             o.name as organization_name,
             coalesce(
               (select coalesce(nullif(btrim(b.district), ''), b.name)
                  from ams_private.branches b
                 where b.organization_id = o.id
                 order by (b.id = o.default_branch_id) desc nulls last, b.name asc
                 limit 1),
               'Unassigned'
             ) as district,
             (select count(*)::int from ams_private.branches b where b.organization_id = o.id) as branch_count,
             (select count(distinct e.athlete_id)::int
                from ams_private.enrolments e
               where e.organization_id = o.id and e.status = 'active' and e.athlete_id is not null) as n_eligible,
             (select count(distinct r.athlete_id)::int
                from ams_private.performance_results r
               where r.organization_id = o.id and r.verified and not r.is_reversed) as n_baseline,
             (select count(*)::int from (
                select r.athlete_id from ams_private.performance_results r
                 where r.organization_id = o.id and r.verified and not r.is_reversed
                 group by r.athlete_id having count(distinct r.assessment_date) >= 2
             ) t) as n_retested,
             (select max(r.assessment_date)
                from ams_private.performance_results r
               where r.organization_id = o.id and r.verified and not r.is_reversed) as last_assessment_at
        from ams_private.organizations o
       where o.active
         and (v_allowed_org_ids is null or o.id = any(v_allowed_org_ids))
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'organization_id', s.organization_id,
      'organization_name', s.organization_name,
      'district', s.district,
      'branch_count', s.branch_count,
      'n_eligible', s.n_eligible,
      'n_baseline', s.n_baseline,
      'n_retested', s.n_retested,
      'baseline_pct', case when s.n_eligible > 0 then round((s.n_baseline::numeric / s.n_eligible) * 100, 1) else 0 end,
      'retest_pct', case when s.n_eligible > 0 then round((s.n_retested::numeric / s.n_eligible) * 100, 1) else 0 end,
      'last_assessment_at', s.last_assessment_at,
      'status', case
        when s.n_baseline = 0 then 'no_activity'
        when s.n_eligible > 0 and (s.n_baseline::numeric / s.n_eligible) >= 0.5 then 'on_track'
        else 'behind'
      end
    ) order by s.organization_name asc), '[]'::jsonb)
      into v_rows
      from org_stats s;

    return jsonb_build_object('programmes', v_progs_json, 'rows', v_rows);

  -- =========================================================================
  -- ACTION 9: programme_reports (Live Cycles & Frozen Snapshots)
  -- =========================================================================
  elsif p_action = 'programme_reports' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'cycle_id', c.id,
      'programme_id', c.programme_id,
      'cycle_label', c.cycle_label,
      'protocol_code', c.protocol_code,
      'metric_code', c.metric_code,
      'method', c.method,
      'higher_is_better', c.higher_is_better,
      'status', c.status,
      'snapshots', coalesce((
        select jsonb_agg(jsonb_build_object(
          'snapshot_id', s.id,
          'version_number', s.version_number,
          'status', s.status,
          'frozen_at', s.frozen_at,
          'city_metrics', s.city_metrics,
          'district_metrics', s.district_metrics,
          'release', (
            select jsonb_build_object(
              'release_id', rel.id,
              'release_version', rel.release_version,
              'status', rel.status,
              'approved_at', rel.approved_at,
              'release_payload', rel.release_payload
            )
              from ams_private.programme_report_releases rel
             where rel.snapshot_id = s.id
             limit 1
          )
        ) order by s.version_number desc)
          from ams_private.programme_report_snapshots s
         where s.cycle_id = c.id
      ), '[]'::jsonb)
    ) order by c.created_at desc), '[]'::jsonb)
      into v_rows
      from ams_private.programme_cycles c
     where v_prog_ids is null or c.programme_id = any(v_prog_ids);

    return jsonb_build_object('cycles', v_rows);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.system_outlook_command(text, jsonb) from public, anon;
grant execute on function public.system_outlook_command(text, jsonb) to authenticated;

-- 2. Extend public.programme_snapshot_command for squad-scoped read-only head_coach access
create or replace function public.programme_snapshot_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_is_prog_or_sys boolean := false;
  v_org_id uuid;
  v_branch_id uuid;
  v_team_id uuid;
  v_allowed_branch_ids uuid[];
  v_hc_cnt integer := 0;
  v_hc_has_all_branches boolean := false;
  v_prog_id uuid;
  v_cycle_id uuid;
  v_base_win_id uuid;
  v_foll_win_id uuid;
  v_snap_id uuid;
  v_prev_ver integer;
  v_supersedes uuid;
  v_pair_count integer;
  v_city_metrics jsonb;
  v_district_metrics jsonb;
  v_input_summary jsonb;
  v_rows jsonb;
  cyc ams_private.programme_cycles;
  bw ams_private.programme_windows;
  fw ams_private.programme_windows;
  snap ams_private.programme_report_snapshots;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  v_is_prog_or_sys := (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2());

  -- Read-only operations also support squad-scoped head_coach
  if op in ('list_cycles_and_snapshots', 'get_snapshot') and not v_is_prog_or_sys then
    begin
      v_org_id := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
      v_branch_id := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_team_id := nullif(payload->>'team_id','')::uuid;
      v_prog_id := nullif(btrim(coalesce(payload->>'programme_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    if v_org_id is null then
      select sa.organization_id into v_org_id
        from ams_private.staff_assignments sa
        join ams_private.organizations o on o.id = sa.organization_id
       where sa.user_id = caller_id
         and sa.role = 'head_coach'
         and (v_team_id is null or sa.team_id is null or sa.team_id=v_team_id)
         and sa.revoked_at is null
         and sa.starts_at <= statement_timestamp()
         and (sa.ends_at is null or sa.ends_at > statement_timestamp())
         and o.active
       order by sa.starts_at asc limit 1;
    end if;

    if v_org_id is null or not ams_private.assured(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select count(*)::int,
           coalesce(bool_or(sa.branch_id is null), false),
           coalesce(array_agg(distinct sa.branch_id) filter (where sa.branch_id is not null), '{}')
      into v_hc_cnt, v_hc_has_all_branches, v_allowed_branch_ids
      from ams_private.staff_assignments sa
      join ams_private.organizations o on o.id = sa.organization_id and o.active
     where sa.user_id = caller_id
       and sa.organization_id = v_org_id
       and sa.role = 'head_coach'
       and (v_team_id is null or sa.team_id is null or sa.team_id=v_team_id)
       and sa.revoked_at is null
       and sa.starts_at <= statement_timestamp()
       and (sa.ends_at is null or sa.ends_at > statement_timestamp());

    if v_hc_cnt = 0 then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if v_hc_has_all_branches then
      v_allowed_branch_ids := null;
    end if;

    if v_branch_id is not null then
      if v_allowed_branch_ids is not null then
        if not (v_branch_id = any(v_allowed_branch_ids)) then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;
      else
        if not exists (select 1 from ams_private.branches b where b.id = v_branch_id and b.organization_id = v_org_id) then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;
      end if;
      v_allowed_branch_ids := array[v_branch_id];
    end if;

    if op = 'list_cycles_and_snapshots' then
      select coalesce(jsonb_agg(jsonb_build_object(
        'cycle_id', c.id,
        'programme_id', c.programme_id,
        'cycle_label', c.cycle_label,
        'protocol_code', c.protocol_code,
        'metric_code', c.metric_code,
        'method', c.method,
        'higher_is_better', c.higher_is_better,
        'status', c.status,
        'scope', 'squad',
        'snapshots', coalesce((
          select jsonb_agg(jsonb_build_object(
            'snapshot_id', s.id,
            'version_number', s.version_number,
            'status', s.status,
            'frozen_at', s.frozen_at,
            'scope', 'squad',
            'squad_metrics', (
              select jsonb_build_object(
                'scope', 'squad',
                'paired_athletes', count(*)::int,
                'median_baseline', round((percentile_cont(0.5) within group (order by p.baseline_value))::numeric, 4),
                'median_followup', round((percentile_cont(0.5) within group (order by p.followup_value))::numeric, 4),
                'median_improvement', round((percentile_cont(0.5) within group (order by p.improvement_value))::numeric, 4),
                'mean_improvement', round(avg(p.improvement_value)::numeric, 4)
              )
                from ams_private.programme_report_pairs p
               where p.snapshot_id = s.id
                 and p.baseline_organization_id = v_org_id
                 and (v_allowed_branch_ids is null or p.baseline_branch_id = any(v_allowed_branch_ids))
                 and ams_private.squad_pair_visible(p,v_team_id)
            ),
            'city_metrics', (
              select jsonb_build_object(
                'scope', 'squad',
                'paired_athletes', count(*)::int,
                'median_baseline', round((percentile_cont(0.5) within group (order by p.baseline_value))::numeric, 4),
                'median_followup', round((percentile_cont(0.5) within group (order by p.followup_value))::numeric, 4),
                'median_improvement', round((percentile_cont(0.5) within group (order by p.improvement_value))::numeric, 4),
                'mean_improvement', round(avg(p.improvement_value)::numeric, 4)
              )
                from ams_private.programme_report_pairs p
               where p.snapshot_id = s.id
                 and p.baseline_organization_id = v_org_id
                 and (v_allowed_branch_ids is null or p.baseline_branch_id = any(v_allowed_branch_ids))
                 and ams_private.squad_pair_visible(p,v_team_id)
            ),
            'district_metrics', coalesce((
              select jsonb_agg(jsonb_build_object(
                'district', d.baseline_district,
                'paired_athletes', d.cnt,
                'median_baseline', d.med_base,
                'median_followup', d.med_foll,
                'median_improvement', d.med_imp,
                'mean_improvement', d.mean_imp
              ) order by d.baseline_district)
                from (
                  select p.baseline_district,
                         count(*)::int as cnt,
                         round((percentile_cont(0.5) within group (order by p.baseline_value))::numeric, 4) as med_base,
                         round((percentile_cont(0.5) within group (order by p.followup_value))::numeric, 4) as med_foll,
                         round((percentile_cont(0.5) within group (order by p.improvement_value))::numeric, 4) as med_imp,
                         round(avg(p.improvement_value)::numeric, 4) as mean_imp
                    from ams_private.programme_report_pairs p
                   where p.snapshot_id = s.id
                     and p.baseline_organization_id = v_org_id
                     and (v_allowed_branch_ids is null or p.baseline_branch_id = any(v_allowed_branch_ids))
                     and ams_private.squad_pair_visible(p,v_team_id)
                   group by p.baseline_district
                ) d
            ), '[]'::jsonb),
            'release', (
              select jsonb_build_object(
                'release_id', rel.id,
                'release_version', rel.release_version,
                'status', rel.status,
                'approved_at', rel.approved_at
              )
                from ams_private.programme_report_releases rel
               where rel.snapshot_id = s.id
               limit 1
            )
          ) order by s.version_number desc)
            from ams_private.programme_report_snapshots s
           where s.cycle_id = c.id
        ), '[]'::jsonb)
      ) order by c.created_at desc), '[]'::jsonb)
        into v_rows
        from ams_private.programme_cycles c
        join ams_private.programme_participants pp
          on pp.programme_id = c.programme_id
         and pp.organization_id = v_org_id
         and pp.active
       where v_prog_id is null or c.programme_id = v_prog_id;

      return jsonb_build_object('scope', 'squad', 'cycles', v_rows);

    elsif op = 'get_snapshot' then
      begin
        v_snap_id := (payload->>'snapshot_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'validation_failed' using errcode = 'PT422';
      end;
      select * into snap from ams_private.programme_report_snapshots where id = v_snap_id;
      if not found then
        raise exception 'not_found' using errcode = 'PT404';
      end if;
      if not exists (
        select 1 from ams_private.programme_participants pp
         where pp.programme_id = snap.programme_id
           and pp.organization_id = v_org_id
           and pp.active
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;

      select jsonb_build_object(
        'scope', 'squad',
        'paired_athletes', count(*)::int,
        'median_baseline', round((percentile_cont(0.5) within group (order by p.baseline_value))::numeric, 4),
        'median_followup', round((percentile_cont(0.5) within group (order by p.followup_value))::numeric, 4),
        'median_improvement', round((percentile_cont(0.5) within group (order by p.improvement_value))::numeric, 4),
        'mean_improvement', round(avg(p.improvement_value)::numeric, 4)
      ) into v_city_metrics
        from ams_private.programme_report_pairs p
       where p.snapshot_id = snap.id
         and p.baseline_organization_id = v_org_id
         and (v_allowed_branch_ids is null or p.baseline_branch_id = any(v_allowed_branch_ids))
         and ams_private.squad_pair_visible(p,v_team_id);

      select coalesce(jsonb_agg(jsonb_build_object(
        'district', d.baseline_district,
        'paired_athletes', d.cnt,
        'median_baseline', d.med_base,
        'median_followup', d.med_foll,
        'median_improvement', d.med_imp,
        'mean_improvement', d.mean_imp
      ) order by d.baseline_district), '[]'::jsonb) into v_district_metrics
        from (
          select p.baseline_district,
                 count(*)::int as cnt,
                 round((percentile_cont(0.5) within group (order by p.baseline_value))::numeric, 4) as med_base,
                 round((percentile_cont(0.5) within group (order by p.followup_value))::numeric, 4) as med_foll,
                 round((percentile_cont(0.5) within group (order by p.improvement_value))::numeric, 4) as med_imp,
                 round(avg(p.improvement_value)::numeric, 4) as mean_imp
            from ams_private.programme_report_pairs p
           where p.snapshot_id = snap.id
             and p.baseline_organization_id = v_org_id
             and (v_allowed_branch_ids is null or p.baseline_branch_id = any(v_allowed_branch_ids))
             and ams_private.squad_pair_visible(p,v_team_id)
           group by p.baseline_district
        ) d;

      return jsonb_build_object(
        'snapshot_id', snap.id,
        'cycle_id', snap.cycle_id,
        'version_number', snap.version_number,
        'status', snap.status,
        'supersedes_snapshot_id', snap.supersedes_snapshot_id,
        'frozen_at', snap.frozen_at,
        'scope', 'squad',
        'squad_metrics', v_city_metrics,
        'city_metrics', v_city_metrics,
        'district_metrics', v_district_metrics
      );
    end if;
  end if;

  -- All mutations (create_cycle, freeze_snapshot) and full programme views require Programme Lead or SysAdmin AAL2
  if not v_is_prog_or_sys then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'list_cycles_and_snapshots' then
    return public.system_outlook_command('programme_reports', payload);

  elsif op = 'create_cycle' then
    begin
      v_prog_id := (payload->>'programme_id')::uuid;
      v_base_win_id := (payload->>'baseline_window_id')::uuid;
      v_foll_win_id := (payload->>'followup_window_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into bw from ams_private.programme_windows where id = v_base_win_id and programme_id = v_prog_id;
    select * into fw from ams_private.programme_windows where id = v_foll_win_id and programme_id = v_prog_id;
    if bw.id is null or fw.id is null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    insert into ams_private.programme_cycles (
      programme_id, cycle_label, baseline_window_id, followup_window_id,
      protocol_code, metric_code, method, higher_is_better, created_by
    ) values (
      v_prog_id,
      btrim(coalesce(payload->>'cycle_label', '')),
      v_base_win_id, v_foll_win_id,
      btrim(coalesce(payload->>'protocol_code', '')),
      btrim(coalesce(payload->>'metric_code', '')),
      btrim(coalesce(payload->>'method', '')),
      coalesce((payload->>'higher_is_better')::boolean, false),
      caller_id
    ) returning id into v_cycle_id;

    return jsonb_build_object('cycle_id', v_cycle_id, 'status', 'open');

  elsif op = 'freeze_snapshot' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into cyc from ams_private.programme_cycles where id = v_cycle_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into bw from ams_private.programme_windows where id = cyc.baseline_window_id;
    select * into fw from ams_private.programme_windows where id = cyc.followup_window_id;

    select coalesce(max(version_number), 0) into v_prev_ver
      from ams_private.programme_report_snapshots where cycle_id = cyc.id;
    select id into v_supersedes
      from ams_private.programme_report_snapshots
      where cycle_id = cyc.id and status = 'released'
      order by version_number desc limit 1;

    insert into ams_private.programme_report_snapshots (
      programme_id, cycle_id, version_number, status, supersedes_snapshot_id,
      frozen_at, frozen_by, input_summary, city_metrics, district_metrics
    ) values (
      cyc.programme_id, cyc.id, v_prev_ver + 1, 'draft', v_supersedes,
      ts, caller_id, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb
    ) returning id into v_snap_id;

    with eligible_base as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.organization_id as base_org_id,
             r.enrolment_id as base_enr_id,
             r.id as base_res_id,
             r.measured_value as base_val,
             r.assessment_date as base_date,
             coalesce(
               (select eb.branch_id
                  from ams_private.enrolment_branches eb
                 where eb.enrolment_id = r.enrolment_id
                   and eb.is_primary
                   and eb.starts_at::date <= r.assessment_date
                   and (eb.ends_at is null or eb.ends_at::date > r.assessment_date)
                 order by eb.starts_at desc limit 1),
               (select eb.branch_id
                  from ams_private.enrolment_branches eb
                 where eb.enrolment_id = r.enrolment_id
                   and eb.is_primary
                 order by eb.starts_at asc limit 1)
             ) as base_branch_id
        from ams_private.performance_results r
        join ams_private.programme_participants pp
          on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
       where r.protocol_code = cyc.protocol_code
         and r.metric_code = cyc.metric_code
         and r.method = cyc.method
         and r.verified
         and not r.is_reversed
         and r.report_eligible
         and r.assessment_date between bw.starts_on and bw.ends_on
         and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    eligible_foll as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.id as foll_res_id,
             r.measured_value as foll_val
        from ams_private.performance_results r
        join ams_private.programme_participants pp
          on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
       where r.protocol_code = cyc.protocol_code
         and r.metric_code = cyc.metric_code
         and r.method = cyc.method
         and r.verified
         and not r.is_reversed
         and r.report_eligible
         and r.assessment_date between fw.starts_on and fw.ends_on
         and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    )
    insert into ams_private.programme_report_pairs (
      snapshot_id, athlete_id, baseline_organization_id, baseline_branch_id,
      baseline_district, baseline_result_id, followup_result_id,
      baseline_value, followup_value, delta_value, improvement_value
    )
    select v_snap_id,
           b.athlete_id,
           b.base_org_id,
           b.base_branch_id,
           coalesce(nullif(btrim(br.district), ''), br.name),
           b.base_res_id,
           f.foll_res_id,
           b.base_val,
           f.foll_val,
           round(f.foll_val - b.base_val, 4),
           round(case when cyc.higher_is_better then f.foll_val - b.base_val else b.base_val - f.foll_val end, 4)
      from eligible_base b
      join eligible_foll f on f.athlete_id = b.athlete_id
      join ams_private.branches br on br.id = b.base_branch_id
     where b.base_branch_id is not null;

    get diagnostics v_pair_count = row_count;

    select jsonb_build_object(
      'paired_athletes', count(*),
      'median_baseline', round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4),
      'median_followup', round((percentile_cont(0.5) within group (order by followup_value))::numeric, 4),
      'median_improvement', round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4),
      'mean_improvement', round(avg(improvement_value)::numeric, 4)
    ) into v_city_metrics
      from ams_private.programme_report_pairs
      where snapshot_id = v_snap_id;

    select coalesce(jsonb_agg(jsonb_build_object(
      'district', d.baseline_district,
      'paired_athletes', d.cnt,
      'median_baseline', d.med_base,
      'median_followup', d.med_foll,
      'median_improvement', d.med_imp,
      'mean_improvement', d.mean_imp
    ) order by d.baseline_district), '[]'::jsonb) into v_district_metrics
      from (
        select baseline_district,
               count(*) as cnt,
               round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4) as med_base,
               round((percentile_cont(0.5) within group (order by followup_value))::numeric, 4) as med_foll,
               round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4) as med_imp,
               round(avg(improvement_value)::numeric, 4) as mean_imp
          from ams_private.programme_report_pairs
         where snapshot_id = v_snap_id
         group by baseline_district
      ) d;

    v_input_summary := jsonb_build_object(
      'cycle_label', cyc.cycle_label,
      'baseline_window_id', cyc.baseline_window_id,
      'followup_window_id', cyc.followup_window_id,
      'protocol_code', cyc.protocol_code,
      'metric_code', cyc.metric_code,
      'method', cyc.method,
      'paired_athletes', v_pair_count,
      'frozen_at', ts
    );

    update ams_private.programme_report_snapshots
      set input_summary = v_input_summary,
          city_metrics = v_city_metrics,
          district_metrics = v_district_metrics
      where id = v_snap_id;

    return jsonb_build_object(
      'snapshot_id', v_snap_id,
      'version_number', v_prev_ver + 1,
      'status', 'draft',
      'paired_athletes', v_pair_count,
      'city_metrics', v_city_metrics,
      'district_metrics', v_district_metrics
    );

  elsif op = 'get_snapshot' then
    begin
      v_snap_id := (payload->>'snapshot_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into snap from ams_private.programme_report_snapshots where id = v_snap_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    return jsonb_build_object(
      'snapshot_id', snap.id,
      'cycle_id', snap.cycle_id,
      'version_number', snap.version_number,
      'status', snap.status,
      'supersedes_snapshot_id', snap.supersedes_snapshot_id,
      'frozen_at', snap.frozen_at,
      'input_summary', snap.input_summary,
      'city_metrics', snap.city_metrics,
      'district_metrics', snap.district_metrics
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.programme_snapshot_command(jsonb) from public, anon;
grant execute on function public.programme_snapshot_command(jsonb) to authenticated;

-- Preserve the existing validation and receipt logic behind narrower entry points.
-- Only the public wrappers are callable by staff.
do $$
begin
  if to_regprocedure('ams_private.roster_import_command(jsonb)') is null then
    alter function public.roster_import_command(jsonb) set schema ams_private;
    alter function public.protocol_library_command(jsonb) set schema ams_private;
    alter function public.report_export_command(jsonb) set schema ams_private;
  end if;
end $$;
revoke all on function ams_private.roster_import_command(jsonb),
  ams_private.protocol_library_command(jsonb),ams_private.report_export_command(jsonb)
  from public,anon,authenticated,service_role;

create or replace function public.roster_import_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
  case payload->>'operation'
    when 'stage_batch' then org := (payload->>'organization_id')::uuid;
    when 'confirm_ready_rows' then
      select organization_id into org from ams_private.roster_import_batches
      where id=(payload->>'batch_id')::uuid;
    when 'correct_row' then
      select organization_id into org from ams_private.roster_import_rows
      where id=(payload->>'row_id')::uuid;
    else raise sqlstate 'PT422' using message='validation_failed';
  end case;
  if not ams_private.assured(org) or not exists (
    select from ams_private.staff_assignments a
    join ams_private.organizations o on o.id=a.organization_id and o.active
    where a.user_id=auth.uid() and a.organization_id=org
      and a.revoked_at is null and a.starts_at<=statement_timestamp()
      and (a.ends_at is null or a.ends_at>statement_timestamp())
      and 'register_athletes'=any(a.actions)
  ) then raise sqlstate 'PT403' using message='forbidden'; end if;
  -- Per-row branch and team checks still run inside the original command.
  return ams_private.roster_import_command(payload);
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;

create or replace function public.protocol_library_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text := payload->>'operation';
  org uuid;
  catalogue jsonb;
  editor boolean;
begin
  if op in ('list_catalogue','create_local_draft','duplicate_shared_to_local') then
    org := (payload->>'organization_id')::uuid;
  else
    -- Resolve the target from the version, never from a supplied organization.
    select p.organization_id into org from ams_private.protocol_versions v
    join ams_private.protocols p on p.id=v.protocol_id where v.id=(payload->>'version_id')::uuid;
  end if;
  editor := org is not null and (ams_private.is_org_admin(org) or exists (
    select from ams_private.staff_assignments a where a.user_id=auth.uid()
      and a.organization_id=org and a.role='head_coach' and 'finalize'=any(a.actions)
      and a.branch_id is null and a.site_id is null and a.team_id is null
      and a.revoked_at is null and a.starts_at<=statement_timestamp()
      and (a.ends_at is null or a.ends_at>statement_timestamp())
  ));
  if org is not null and not editor and op<>'list_catalogue' then
    raise sqlstate 'PT403' using message='forbidden';
  end if;
  catalogue := ams_private.protocol_library_command(payload);
  if op='list_catalogue' and not editor then
    return jsonb_build_object('versions',coalesce((
      select jsonb_agg(v order by position) from jsonb_array_elements(catalogue->'versions')
        with ordinality as versions(v,position)
      where v->>'status'='published' or (v->>'scope'='shared' and ams_private.is_programme_lead_aal2())
    ),'[]'::jsonb));
  end if;
  return catalogue;
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;

create or replace function public.report_export_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if payload->>'operation'='save_template'
     and not ams_private.is_org_admin((payload->>'organization_id')::uuid) then
    raise sqlstate 'PT403' using message='forbidden';
  end if;
  return ams_private.report_export_command(payload);
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;
revoke all on function public.roster_import_command(jsonb),public.protocol_library_command(jsonb),
  public.report_export_command(jsonb) from public,anon,service_role;
grant execute on function public.roster_import_command(jsonb),public.protocol_library_command(jsonb),
  public.report_export_command(jsonb) to authenticated;

-- Empty station arrays have NULL array_length. Use cardinality so solo
-- and fully confirmed events record override_used=false in the receipt.
create or replace function public.event_finalization_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_event_id uuid;
  v_ep_id uuid;
  req_id uuid;
  v_override boolean;
  v_reason text;
  v_outstanding uuid[];
  v_res_id uuid;
  v_corr_id uuid;
  v_late_id uuid;
  v_new_val numeric;
  v_succ_id uuid;
  v_count integer := 0;
  ev ams_private.assessment_events;
  ep ams_private.event_protocols;
  rec ams_private.event_finalization_receipts;
  pr ams_private.performance_results;
  corr ams_private.result_corrections;
  lr ams_private.late_sync_reviews;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'confirm_station' then
    begin
      v_ep_id := (payload->>'event_protocol_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = ep.event_id;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if ep.assigned_coach_id is distinct from caller_id and ev.lead_user_id <> caller_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    update ams_private.event_protocols
      set station_confirmed = true,
          confirmed_revision = station_revision,
          confirmed_by = caller_id,
          confirmed_at = ts
      where id = ep.id
      returning * into ep;

    return jsonb_build_object(
      'event_protocol_id', ep.id,
      'station_confirmed', true,
      'confirmed_revision', ep.confirmed_revision
    );

  elsif op = 'finalize_event' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_override := coalesce((payload->>'override_unconfirmed')::boolean, false);
    v_reason := nullif(btrim(coalesce(payload->>'override_reason', '')), '');
    if v_event_id is null or req_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ev from ams_private.assessment_events where id = v_event_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    -- Only the assigned event lead with finalize permission may finalize (P04, P27).
    if ev.lead_user_id <> caller_id
       or not ams_private.can_act(ev.organization_id, 'finalize', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Idempotent retry returns the exact original submission receipt (P04).
    select * into rec from ams_private.event_finalization_receipts where event_id = ev.id;
    if found then
      if rec.request_id = req_id then
        return jsonb_build_object(
          'receipt_id', rec.id, 'event_id', rec.event_id, 'status', 'finalized',
          'override_used', rec.override_used, 'outstanding_station_ids', rec.outstanding_station_ids,
          'official_results_count', rec.official_results_count, 'replayed', true
        );
      end if;
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    -- Check station confirmations under the event lock (P29).
    if ev.mode = 'solo' then
      update ams_private.event_protocols
        set station_confirmed = true, confirmed_revision = station_revision,
            confirmed_by = caller_id, confirmed_at = ts
        where event_id = ev.id;
      v_outstanding := '{}';
    else
      select coalesce(array_agg(p.id order by p.station_name), '{}') into v_outstanding
        from ams_private.event_protocols p
        where p.event_id = ev.id
          and not (p.station_confirmed and p.confirmed_revision = p.station_revision);
      if cardinality(v_outstanding) > 0 then
        if not v_override then
          raise exception 'stations_unconfirmed' using errcode = 'PT409';
        end if;
        if v_reason is null then
          raise exception 'override_reason_required' using errcode = 'PT422';
        end if;
      end if;
    end if;

    -- Promote valid completed entries with active assessment consent into official performance_results.
    insert into ams_private.performance_results (
      organization_id, athlete_id, enrolment_id, assessment_date,
      protocol_code, protocol_version, metric_code, measured_value, unit, method,
      source_kind, verified, verified_at, report_eligible
    )
    select
      ev.organization_id, ee.athlete_id, ee.enrolment_id, ev.event_date,
      coalesce(pr_proto.source_key, pr_proto.id::text),
      pv.version_number::text,
      pv.designated_metric,
      (ee.readings->>pv.designated_metric)::numeric,
      coalesce((select m->>'unit' from jsonb_array_elements(pv.metrics_schema) m where m->>'code' = pv.designated_metric limit 1), 'unit'),
      pv.measurement_method,
      'event', true, ts, pv.reporting_designated
    from ams_private.event_entries ee
    join ams_private.event_protocols ep2 on ep2.id = ee.event_protocol_id
    join ams_private.protocol_versions pv on pv.id = ep2.protocol_version_id
    join ams_private.protocols pr_proto on pr_proto.id = pv.protocol_id
    where ee.event_id = ev.id
      and ee.entry_status = 'completed'
      and (ee.readings ? pv.designated_metric)
      and ams_private.has_active_consent(ev.organization_id, ee.athlete_id, 'assessment');

    get diagnostics v_count = row_count;

    update ams_private.assessment_events
      set status = 'finalized', finalized_by = caller_id, finalized_at = ts
      where id = ev.id;

    insert into ams_private.event_finalization_receipts (
      event_id, request_id, finalized_by, finalized_at,
      override_used, override_reason, outstanding_station_ids, official_results_count
    ) values (
      ev.id, req_id, caller_id, ts,
      (cardinality(v_outstanding) > 0),
      case when cardinality(v_outstanding) > 0 then v_reason else null end,
      v_outstanding, v_count
    ) returning * into rec;

    return jsonb_build_object(
      'receipt_id', rec.id, 'event_id', rec.event_id, 'status', 'finalized',
      'override_used', rec.override_used, 'outstanding_station_ids', rec.outstanding_station_ids,
      'official_results_count', rec.official_results_count, 'replayed', false
    );

  elsif op = 'review_late_sync' then
    begin
      v_late_id := (payload->>'late_review_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    select * into lr from ams_private.late_sync_reviews where id = v_late_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = lr.event_id;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'finalize', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if coalesce(payload->>'decision', '') not in ('accepted','rejected') or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    update ams_private.late_sync_reviews
      set status = payload->>'decision', reviewed_by = caller_id, reviewed_at = ts, review_reason = v_reason
      where id = lr.id;
    return jsonb_build_object('late_review_id', lr.id, 'status', payload->>'decision');

  elsif op = 'request_correction' then
    begin
      v_res_id := (payload->>'result_id')::uuid;
      v_new_val := (payload->>'new_value')::numeric;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if v_res_id is null or v_new_val is null or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into pr from ams_private.performance_results where id = v_res_id and not is_reversed;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(pr.organization_id) or not ams_private.scope_permitted(pr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.result_corrections (
      organization_id, previous_result_id, previous_value, new_value, reason, requested_by, requested_at
    ) values (
      pr.organization_id, pr.id, pr.measured_value, v_new_val, v_reason, caller_id, ts
    ) returning id into v_corr_id;
    return jsonb_build_object('correction_id', v_corr_id, 'status', 'pending_approval');

  elsif op = 'approve_correction' then
    begin
      v_corr_id := (payload->>'correction_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into corr from ams_private.result_corrections where id = v_corr_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into pr from ams_private.performance_results where id = corr.previous_result_id for update;
    if not ams_private.assured(corr.organization_id)
       or not (ams_private.is_org_admin(corr.organization_id)
               or exists (
                 select 1 from ams_private.enrolment_branches eb
                   where eb.enrolment_id = pr.enrolment_id and eb.is_primary and eb.ends_at is null
                     and (ams_private.can_act(corr.organization_id, 'approve_corrections', eb.branch_id)
                          or ams_private.can_act(corr.organization_id, 'finalize', eb.branch_id))
               )) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- P04: Independent reviewer required (reject self-approval).
    if not ams_private.independent_approver(corr.requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    if corr.status = 'approved' then
      return jsonb_build_object(
        'correction_id', corr.id, 'status', 'approved', 'successor_result_id', corr.successor_result_id
      );
    end if;

    if pr.is_reversed then
      raise exception 'stale_revision' using errcode = 'PT409';
    end if;

    -- Retain earlier revision intact (marked reversed) and create successor revision atomically (P04).
    update ams_private.performance_results set is_reversed = true where id = pr.id;
    insert into ams_private.performance_results (
      organization_id, athlete_id, enrolment_id, assessment_date,
      protocol_code, protocol_version, metric_code, measured_value, unit, method, equipment,
      source_kind, verified, verified_at, report_eligible
    ) values (
      pr.organization_id, pr.athlete_id, pr.enrolment_id, pr.assessment_date,
      pr.protocol_code, pr.protocol_version, pr.metric_code, corr.new_value, pr.unit, pr.method, pr.equipment,
      pr.source_kind, pr.verified, ts, pr.report_eligible
    ) returning id into v_succ_id;

    update ams_private.result_corrections
      set status = 'approved', successor_result_id = v_succ_id, approved_by = caller_id, approved_at = ts
      where id = corr.id;

    return jsonb_build_object(
      'correction_id', corr.id, 'status', 'approved',
      'previous_result_id', pr.id, 'successor_result_id', v_succ_id
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.event_finalization_command(jsonb) from public, anon;
grant execute on function public.event_finalization_command(jsonb) to authenticated;
