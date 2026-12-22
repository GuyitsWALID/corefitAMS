-- Checkpoint 4: Assessment Cycles (14.1–14.2) SQL verification.
-- Covers pristine empty state, AAL2 & multi-programme selection, enrolled org
-- validation, sport & age-group validation, ordered window date validation,
-- draft/unapproved/local-copy rejection, pinned approved shared versions with
-- required/optional flags, stale-revision PT409, atomic activation + idempotent
-- retry, and cross-programme denial.
savepoint assessment_cycles;

-- Privilege hygiene
select pg_temp.check_access(not has_function_privilege('anon', 'public.programme_cycle_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.programme_cycle_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.cycle_payload(uuid)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.validate_cycle_orgs(uuid,jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.validate_cycle_requirements(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'cyc-lead-a@example.invalid', now()),
  (gen_random_uuid(), 'cyc-lead-b@example.invalid', now()),
  (gen_random_uuid(), 'cyc-lead-both@example.invalid', now()),
  (gen_random_uuid(), 'cyc-org-adm@example.invalid', now());

select id as cyc_lead_a from auth.users where email = 'cyc-lead-a@example.invalid' \gset
select id as cyc_lead_b from auth.users where email = 'cyc-lead-b@example.invalid' \gset
select id as cyc_lead_both from auth.users where email = 'cyc-lead-both@example.invalid' \gset
select id as cyc_org_adm from auth.users where email = 'cyc-org-adm@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'cyc_lead_a', :'cyc_lead_a'),
  (:'cyc_lead_b', :'cyc_lead_b'),
  (:'cyc_lead_both', :'cyc_lead_both'),
  (:'cyc_org_adm', :'cyc_org_adm');

insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'cyc_lead_a', 'verified', 'totp'),
  (:'cyc_lead_b', 'verified', 'totp'),
  (:'cyc_lead_both', 'verified', 'totp');

insert into ams_private.programmes (name) values ('Cycle Prog A') returning id as cyc_prog_a \gset
insert into ams_private.programmes (name) values ('Cycle Prog B') returning id as cyc_prog_b \gset

insert into ams_private.platform_assignments (user_id, role, programme_id) values
  (:'cyc_lead_a', 'programme_lead', :'cyc_prog_a'),
  (:'cyc_lead_b', 'programme_lead', :'cyc_prog_b'),
  (:'cyc_lead_both', 'programme_lead', :'cyc_prog_a'),
  (:'cyc_lead_both', 'programme_lead', :'cyc_prog_b');

insert into ams_private.organizations (name, org_type) values ('Cycle Enrolled Club', 'academy') returning id as cyc_org_in \gset
insert into ams_private.organizations (name, org_type) values ('Cycle Outside Club', 'academy') returning id as cyc_org_out \gset
insert into ams_private.branches (organization_id, name, district) values (:'cyc_org_in', 'Main', 'Bole') returning id as cyc_br_in \gset
update ams_private.organizations set default_branch_id = :'cyc_br_in' where id = :'cyc_org_in';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'cyc_org_adm', :'cyc_org_in', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

insert into ams_private.programme_participants (programme_id, organization_id, active) values
  (:'cyc_prog_a', :'cyc_org_in', true);

-- Grab an existing research template version (status='template', unapproved -> must be rejected)
select id as cyc_tmpl_ver from ams_private.protocol_versions where status = 'template' limit 1 \gset

select set_config('test.cyc_prog_a', :'cyc_prog_a', true);
select set_config('test.cyc_prog_b', :'cyc_prog_b', true);
select set_config('test.cyc_org_in', :'cyc_org_in', true);
select set_config('test.cyc_org_out', :'cyc_org_out', true);
select set_config('test.cyc_tmpl_ver', :'cyc_tmpl_ver', true);

-- Prepare shared draft, two approved shared versions, and one published local copy
set local role authenticated;
select set_config('request.jwt.claim.sub', :'cyc_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_d1 jsonb;
  v_d2 jsonb;
  v_draft jsonb;
  v_p1 jsonb;
  v_p2 jsonb;
begin
  v_d1 := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"sprint_30m_splits"}');
  v_p1 := public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_d1->>'version_id',
    'expected_revision', (v_d1->>'draft_revision')::int,
    'approval_reference', 'GOV-CYC-001',
    'approval_authority', 'Addis Youth Sports Commission',
    'approval_date', current_date::text
  ));
  v_d2 := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"cmj_jump"}');
  v_p2 := public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_d2->>'version_id',
    'expected_revision', (v_d2->>'draft_revision')::int,
    'approval_reference', 'GOV-CYC-002',
    'approval_authority', 'Addis Youth Sports Commission',
    'approval_date', current_date::text
  ));
  v_draft := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"yo_yo_ir1"}');

  perform set_config('test.cyc_ver_req', v_p1->>'version_id', true);
  perform set_config('test.cyc_ver_opt', v_p2->>'version_id', true);
  perform set_config('test.cyc_ver_draft', v_draft->>'version_id', true);
end $$;
reset role;

-- Create & publish a local organization copy (must be rejected in cycle requirements)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'cyc_org_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_loc jsonb;
begin
  v_loc := public.protocol_library_command(jsonb_build_object(
    'operation', 'duplicate_shared_to_local',
    'organization_id', current_setting('test.cyc_org_in'),
    'source_version_id', current_setting('test.cyc_ver_req')
  ));
  perform public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_loc->>'version_id'
  ));
  perform set_config('test.cyc_ver_local', v_loc->>'version_id', true);

  -- Org admin cannot call programme_cycle_command
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'list_cycles', 'programme_id', current_setting('test.cyc_prog_a')
    ));
    raise exception 'org admin accessed programme_cycle_command';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- AAL1 denial for Programme Lead
set local role authenticated;
select set_config('request.jwt.claim.sub', :'cyc_lead_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  begin
    perform public.programme_cycle_command('{"operation":"list_cycles"}');
    raise exception 'AAL1 lead accessed programme_cycle_command';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- Multi-programme lead must explicitly pick programme_id
set local role authenticated;
select set_config('request.jwt.claim.sub', :'cyc_lead_both', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  begin
    perform public.programme_cycle_command('{"operation":"list_cycles"}');
    raise exception 'multi-programme lead listed cycles without programme_id';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'programme_selection_required';
  end;
end $$;
reset role;

-- Full Checkpoint 4 flow as Lead A (AAL2)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'cyc_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_pa uuid := current_setting('test.cyc_prog_a')::uuid;
  v_pb uuid := current_setting('test.cyc_prog_b')::uuid;
  v_oin uuid := current_setting('test.cyc_org_in')::uuid;
  v_oout uuid := current_setting('test.cyc_org_out')::uuid;
  v_req uuid := current_setting('test.cyc_ver_req')::uuid;
  v_opt uuid := current_setting('test.cyc_ver_opt')::uuid;
  v_draft uuid := current_setting('test.cyc_ver_draft')::uuid;
  v_tmpl uuid := current_setting('test.cyc_tmpl_ver')::uuid;
  v_loc uuid := current_setting('test.cyc_ver_local')::uuid;
  v_empty jsonb;
  v_c jsonb;
  v_c2 jsonb;
  v_act jsonb;
  v_retry jsonb;
  v_req_key uuid := gen_random_uuid();
  v_partial jsonb;
begin
  -- 1. Genuine empty state
  v_empty := public.programme_cycle_command('{"operation":"list_cycles"}');
  assert (v_empty->>'programme_id')::uuid = v_pa;
  assert v_empty->'cycles' = '[]'::jsonb;

  -- 2. Foreign programme denied
  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'list_cycles', 'programme_id', v_pb));
    raise exception 'lead A accessed programme B';
  exception when sqlstate 'PT403' then null; end;

  -- 3. Non-enrolled org rejected
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'create_cycle_draft',
      'title', 'Bad Org Cycle',
      'sport_code', 'football',
      'age_groups', jsonb_build_array('U15'),
      'organization_ids', jsonb_build_array(v_oout),
      'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
      'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
      'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_req, 'is_required', true))
    ));
    raise exception 'non-enrolled org accepted';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'organization_not_enrolled';
  end;

  -- 4. Unavailable sport rejected
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'create_cycle_draft',
      'title', 'Bad Sport Cycle',
      'sport_code', 'basketball',
      'age_groups', jsonb_build_array('U15'),
      'organization_ids', jsonb_build_array(v_oin),
      'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
      'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
      'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_req, 'is_required', true))
    ));
    raise exception 'unavailable sport accepted';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'sport_unavailable';
  end;

  -- 5. Overlapping / reversed window dates rejected
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'create_cycle_draft',
      'title', 'Bad Dates Cycle',
      'sport_code', 'football',
      'age_groups', jsonb_build_array('U15'),
      'organization_ids', jsonb_build_array(v_oin),
      'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
      'retest_window', jsonb_build_object('starts_on', '2026-09-30', 'ends_on', '2026-10-15'),
      'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_req, 'is_required', true))
    ));
    raise exception 'overlapping window dates accepted';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'invalid_window_dates';
  end;

  -- 6. Draft, research template, and local copy versions all rejected
  for v_c in
    select jsonb_build_object('id', x) from unnest(array[v_draft, v_tmpl, v_loc]) as x
  loop
    begin
      perform public.programme_cycle_command(jsonb_build_object(
        'operation', 'create_cycle_draft',
        'title', 'Bad Version Cycle',
        'sport_code', 'football',
        'age_groups', jsonb_build_array('U15'),
        'organization_ids', jsonb_build_array(v_oin),
        'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
        'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
        'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_c->>'id', 'is_required', true))
      ));
      raise exception 'unapproved/draft/local version accepted: %', v_c->>'id';
    exception when sqlstate 'PT422' then
      assert sqlerrm = 'approved_shared_version_required';
    end;
  end loop;

  -- 7. Partial draft cannot activate without orgs/requirements
  v_partial := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'title', 'Empty Draft Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30')
  ));
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'activate_cycle',
      'cycle_id', v_partial->>'cycle_id',
      'expected_revision', 1
    ));
    raise exception 'empty draft activated';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'organizations_required';
  end;

  -- 8. Create valid cycle draft with normalized age groups + required & optional approved shared versions
  v_c := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'title', 'Addis Youth Football 2026',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U17', 'U15', 'U15'),
    'organization_ids', jsonb_build_array(v_oin),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
    'requirements', jsonb_build_array(
      jsonb_build_object('protocol_version_id', v_req, 'is_required', true),
      jsonb_build_object('protocol_version_id', v_opt, 'is_required', false)
    )
  ));
  assert (v_c->>'status') = 'draft';
  assert (v_c->>'draft_revision')::int = 1;
  assert v_c->'age_groups' = '["U15","U17"]'::jsonb;
  assert jsonb_array_length(v_c->'organizations') = 1;
  assert jsonb_array_length(v_c->'requirements') = 2;
  perform set_config('test.cyc_active_id', v_c->>'cycle_id', true);

  -- 9. Edit draft increments draft_revision; stale revision rejected with PT409 draft_changed
  v_c2 := public.programme_cycle_command(jsonb_build_object(
    'operation', 'edit_cycle_draft',
    'cycle_id', v_c->>'cycle_id',
    'expected_revision', 1,
    'title', 'Addis Youth Football 2026 Rev 2'
  ));
  assert (v_c2->>'draft_revision')::int = 2;
  assert (v_c2->>'title') = 'Addis Youth Football 2026 Rev 2';

  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'edit_cycle_draft',
      'cycle_id', v_c->>'cycle_id',
      'expected_revision', 1,
      'title', 'Stale overwrite'
    ));
    raise exception 'stale edit accepted';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'draft_changed';
  end;

  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'activate_cycle',
      'cycle_id', v_c->>'cycle_id',
      'expected_revision', 1,
      'request_id', v_req_key
    ));
    raise exception 'stale activate accepted';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'draft_changed';
  end;

  -- 10. Atomic activation + idempotent retry
  v_act := public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle',
    'cycle_id', v_c->>'cycle_id',
    'expected_revision', 2,
    'request_id', v_req_key
  ));
  assert (v_act->>'status') = 'active';
  assert (v_act->'baseline_window'->>'window_id') is not null;
  assert (v_act->'retest_window'->>'window_id') is not null;
  assert (v_act->>'activated_at') is not null;
  assert (v_act->>'activation_request_id')::uuid = v_req_key;

  -- Exact retry with same request_id returns identical receipt with zero duplicates
  v_retry := public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle',
    'cycle_id', v_c->>'cycle_id',
    'expected_revision', 2,
    'request_id', v_req_key
  ));
  assert v_retry = v_act;

  -- Different request_id on already-active cycle rejected with PT409
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'activate_cycle',
      'cycle_id', v_c->>'cycle_id',
      'expected_revision', 2,
      'request_id', gen_random_uuid()
    ));
    raise exception 'duplicate activate with new request_id accepted';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'cycle_already_active';
  end;

  -- Editing active cycle rejected with PT409
  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'edit_cycle_draft',
      'cycle_id', v_c->>'cycle_id',
      'expected_revision', 2,
      'title', 'Cannot edit active'
    ));
    raise exception 'active cycle edited';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'cycle_already_active';
  end;
end $$;
reset role;

-- Verify materialized programme_windows, programme_window_tests, and zero notices (Checkpoint 5 boundary)
do $$
declare
  v_cid uuid := current_setting('test.cyc_active_id')::uuid;
  v_bw uuid;
  v_rw uuid;
  v_wt_cnt integer;
  v_notice_cnt integer;
begin
  select baseline_window_id, retest_window_id into v_bw, v_rw
    from ams_private.assessment_cycles where id = v_cid;
  assert v_bw is not null and v_rw is not null and v_bw <> v_rw;
  assert (select count(*) from ams_private.programme_windows where id in (v_bw, v_rw) and status = 'published') = 2;

  select count(*)::int into v_wt_cnt
    from ams_private.programme_window_tests
   where window_id in (v_bw, v_rw);
  assert v_wt_cnt = 4; -- 2 requirements x 2 windows

  select count(*)::int into v_notice_cnt
    from ams_private.staff_notices
   where organization_id = current_setting('test.cyc_org_in')::uuid;
  assert v_notice_cnt = 0;
end $$;

-- Cross-programme denial: Lead B cannot read/edit/activate Programme A's cycle
set local role authenticated;
select set_config('request.jwt.claim.sub', :'cyc_lead_b', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cid uuid := current_setting('test.cyc_active_id')::uuid;
  v_list jsonb;
begin
  v_list := public.programme_cycle_command('{"operation":"list_cycles"}');
  assert v_list->'cycles' = '[]'::jsonb;

  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'get_cycle', 'cycle_id', v_cid));
    raise exception 'lead B read programme A cycle';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.programme_cycle_command(jsonb_build_object(
      'operation', 'activate_cycle', 'cycle_id', v_cid, 'expected_revision', 2
    ));
    raise exception 'lead B activated programme A cycle';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

rollback to assessment_cycles;
