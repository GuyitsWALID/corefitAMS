"""Run real competing transactions in the disposable database only."""
import json
import subprocess
import time
import uuid
from concurrent.futures import ThreadPoolExecutor


def exercise(psql, contract):
    def query(sql, **params):
        args = [*psql, "-qAt"]
        for key, value in params.items():
            args.extend(["-v", f"{key}={value}"])
        proc = subprocess.run(args, input=sql, text=True, capture_output=True, timeout=20)
        if proc.returncode:
            raise RuntimeError(proc.stderr.splitlines()[0])
        return proc.stdout.strip()

    issuer = query("select id from auth.users where email='admin@example.invalid';")
    recipient = query("select id from auth.users where email='coach@example.invalid';")
    issue = contract["staff-invitations"][0]["request"]
    query("""
        create function public.try_invite(body jsonb) returns jsonb language plpgsql as $$
        begin
          return public.staff_invitation_command(body);
        exception when sqlstate 'PT404' then return '{"unavailable":true}';
        end $$;
    """)

    def call(actor, body):
        # Keep the secret out of command lines and diagnostics.
        sql = """set application_name='invitation-race';
                 set role authenticated;
                 set request.jwt.claim.sub=:'actor';
                 select public.try_invite(:'body'::jsonb);"""
        # Only generated UUIDs and the checked-in synthetic fixture enter this client.
        literal = json.dumps(body).replace("'", "''")
        return json.loads(query(sql.replace(":'body'", "'" + literal + "'"), actor=actor))

    for rival in ("accept", "revoke"):
        invitation = call(issuer, dict(issue, request_id=str(uuid.uuid4())))
        key = invitation["invitation_id"]
        secret = query("select secret from ams_private.delivery_material where invitation_id=:'key';", key=key)
        accept = dict(operation="accept", secret=secret, request_id=str(uuid.uuid4()))
        second = (recipient, dict(accept, request_id=str(uuid.uuid4()))) if rival == "accept" else (
            issuer, dict(operation="revoke", invitation_id=key, request_id=str(uuid.uuid4())))
        # Hold the invitation until both independent backends actually wait on locks.
        with subprocess.Popen([*psql, "-qAt", "-v", "key="+key], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True) as blocker:
            blocker.stdin.write("begin; select id from ams_private.invitations where id=:'key' for update;\n")
            blocker.stdin.flush()
            assert blocker.stdout.readline().strip() == key
            with ThreadPoolExecutor(max_workers=2) as pool:
                try:
                    clients = [pool.submit(call, recipient, accept), pool.submit(call, *second)]
                    deadline = time.monotonic()+10
                    while query("""select count(*) from pg_stat_activity
                        where application_name='invitation-race' and wait_event_type='Lock';""") != "2":
                        if time.monotonic() > deadline:
                            raise AssertionError("both clients must contend on invitation locks")
                        time.sleep(.05)
                finally:
                    blocker.communicate("commit;\n", timeout=10)
                results = [client.result() for client in clients]
        wins = results.count({"accepted": True})
        assert results.count({"unavailable": True}) == 1
        assert wins == 1 or (rival == "revoke" and results[1].get("state") == "revoked")
        assert call(recipient, accept) == {"unavailable": True}
        assert query("""select count(*) from ams_private.staff_assignments
            where user_id=:'actor' and organization_id=:'org' and revoked_at is null;""",
            actor=recipient, org=issue["organization_id"]) == str(wins)
        if wins:
            assert query("""set role authenticated; set request.jwt.claim.sub=:'actor';
                select public.get_workspace_context()->'assignments' @>
                jsonb_build_array(jsonb_build_object('organization_id',:'org'::text));""",
                actor=recipient, org=issue["organization_id"]) == "t"
        assert query("select count(*) from ams_private.delivery_material where invitation_id=:'key';", key=key) == "0"
        print(f"Concurrent accept vs {rival} and lost response replay passed")
        # Separate the two scenarios without deleting any assignment history.
        if rival == "accept":
            query("update ams_private.staff_assignments set revoked_at=now() where organization_id=:'org' and user_id=:'actor';",
                  org=issue["organization_id"], actor=recipient)

    exercise_shared_draft(psql, query)
    exercise_cycle_race(psql, query)
    exercise_last_org_admin_race(psql, query)
    exercise_transfer_retry_race(psql, query)


def exercise_shared_draft(psql, query):
    """Hold the winning edit uncommitted until stale edit and publish both wait."""
    actor = str(uuid.uuid4())
    query("""
        insert into auth.users(id,email) values (:'actor','writer@example.invalid');
        insert into auth.sessions(id,user_id) values (:'actor',:'actor');
        insert into auth.mfa_factors(user_id,status,factor_type) values (:'actor','verified','totp');
        with programme as (insert into ams_private.programmes(name) values ('Review race') returning id)
        insert into ams_private.platform_assignments(user_id,role,programme_id)
        select :'actor','programme_lead',id from programme;
        create function public.try_review(body jsonb) returns text language plpgsql as $$
        begin
          perform public.protocol_library_command(body);
          return 'unexpected success';
        exception when sqlstate 'PT409' then return sqlerrm;
        end $$;
    """, actor=actor)
    login = """
        set application_name='shared-draft-race';
        set role authenticated;
        set request.jwt.claim.sub=:'actor';
        set test.claims='{"aal":"aal2","amr":[{"method":"totp"}]}';
    """
    key = query(login + """
        select public.protocol_library_command(
          '{"operation":"create_shared_draft","template_key":"cmj_jump"}')->>'version_id';
    """, actor=actor)
    read = login + """
        select public.protocol_library_command(jsonb_build_object(
          'operation','get_version','version_id',:'key'::text))->>'draft_revision';
    """
    assert query(read, actor=actor, key=key) == "1"
    stale = login + """
        select public.try_review(jsonb_build_object(
          'operation',:'op'::text,'version_id',:'key'::text,'expected_revision',1,
          'purpose','Stale edit','approval_reference','Stale evidence',
          'approval_authority','Synthetic authority','approval_date',current_date));
    """
    with subprocess.Popen([*psql, "-qAt", "-v", "actor="+actor, "-v", "key="+key],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as editor:
        editor.stdin.write(login + """
            begin;
            select public.protocol_library_command(jsonb_build_object('operation','edit_draft',
              'version_id',:'key'::text,'expected_revision',1,'purpose','Winning edit'))->>'draft_revision';
        """ + "\n")
        editor.stdin.flush()
        assert editor.stdout.readline().strip() == "2"
        with ThreadPoolExecutor(max_workers=2) as pool:
            try:
                attempts = [pool.submit(query, stale, actor=actor, key=key, op=op)
                            for op in ("edit_draft", "publish_version")]
                deadline = time.monotonic()+10
                while query("""select count(*) from pg_stat_activity where
                        application_name='shared-draft-race' and wait_event_type='Lock';""") != "2":
                    if time.monotonic() > deadline:
                        raise AssertionError("both stale writers must wait on the draft")
                    time.sleep(.05)
            finally:
                editor.communicate("commit;\n", timeout=10)
            assert [a.result() for a in attempts] == ["draft_changed", "draft_changed"]
    assert query("""select status='draft' and draft_revision=2 and purpose='Winning edit'
        and approval_reference is null and approval_authority is null and approval_date is null
        and published_by is null and published_at is null
        from ams_private.protocol_versions where id=:'key';""", key=key) == "t"
    print("Concurrent stale draft edit and publication both denied without attaching evidence")


def exercise_cycle_race(psql, query):
    """Hold a winning cycle edit uncommitted until stale edit and activate both wait."""
    actor = str(uuid.uuid4())
    query("""
        insert into auth.users(id,email) values (:'actor','cycle-writer@example.invalid');
        insert into auth.sessions(id,user_id) values (:'actor',:'actor');
        insert into auth.mfa_factors(user_id,status,factor_type) values (:'actor','verified','totp');
        with prog as (insert into ams_private.programmes(name) values ('Cycle race prog') returning id),
             org as (insert into ams_private.organizations(name,org_type) values ('Cycle race org','academy') returning id),
             part as (insert into ams_private.programme_participants(programme_id,organization_id,active)
                      select prog.id,org.id,true from prog,org)
        insert into ams_private.platform_assignments(user_id,role,programme_id)
        select :'actor','programme_lead',id from prog;
        create function public.try_cycle(body jsonb) returns text language plpgsql as $$
        begin
          perform public.programme_cycle_command(body);
          return 'unexpected success';
        exception when sqlstate 'PT409' then return sqlerrm;
        end $$;
    """, actor=actor)
    org_id = query("select id from ams_private.organizations where name='Cycle race org';")
    login = """
        set application_name='cycle-draft-race';
        set role authenticated;
        set request.jwt.claim.sub=:'actor';
        set test.claims='{"aal":"aal2","amr":[{"method":"totp"}]}';
    """
    ver_id = query(login + """
        with d as (
          select public.protocol_library_command(
            '{"operation":"create_shared_draft","template_key":"sprint_30m_splits"}') as j
        )
        select public.protocol_library_command(jsonb_build_object(
          'operation','publish_version','version_id',d.j->>'version_id','expected_revision',(d.j->>'draft_revision')::int,
          'approval_reference','RACE-APP-1','approval_authority','Race Authority','approval_date',current_date::text
        ))->>'version_id' from d;
    """, actor=actor)
    cycle_id = query(login + """
        select public.programme_cycle_command(jsonb_build_object(
          'operation','create_cycle_draft','title','Race Cycle','sport_code','football',
          'age_groups',jsonb_build_array('U15'),
          'organization_ids',jsonb_build_array(:'org'::text),
          'baseline_window',jsonb_build_object('starts_on','2026-09-01','ends_on','2026-09-30'),
          'retest_window',jsonb_build_object('starts_on','2026-11-01','ends_on','2026-11-30'),
          'requirements',jsonb_build_array(jsonb_build_object('protocol_version_id',:'ver'::text,'is_required',true))
        ))->>'cycle_id';
    """, actor=actor, org=org_id, ver=ver_id)
    stale = login + """
        select public.try_cycle(jsonb_build_object(
          'operation',:'op'::text,'cycle_id',:'cid'::text,'expected_revision',1,
          'title','Stale title','request_id',gen_random_uuid()::text));
    """
    with subprocess.Popen([*psql, "-qAt", "-v", "actor="+actor, "-v", "cid="+cycle_id],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as editor:
        editor.stdin.write(login + """
            begin;
            select public.programme_cycle_command(jsonb_build_object(
              'operation','edit_cycle_draft','cycle_id',:'cid'::text,'expected_revision',1,
              'title','Winning Cycle Title'))->>'draft_revision';
        """ + "\n")
        editor.stdin.flush()
        assert editor.stdout.readline().strip() == "2"
        with ThreadPoolExecutor(max_workers=2) as pool:
            try:
                attempts = [pool.submit(query, stale, actor=actor, cid=cycle_id, op=op)
                            for op in ("edit_cycle_draft", "activate_cycle")]
                deadline = time.monotonic()+10
                while query("""select count(*) from pg_stat_activity where
                        application_name='cycle-draft-race' and wait_event_type='Lock';""") != "2":
                    if time.monotonic() > deadline:
                        raise AssertionError("both stale cycle writers must wait on the cycle lock")
                    time.sleep(.05)
            finally:
                editor.communicate("commit;\n", timeout=10)
            assert [a.result() for a in attempts] == ["draft_changed", "draft_changed"]
    assert query("""select status='draft' and draft_revision=2 and title='Winning Cycle Title'
        and baseline_window_id is null and retest_window_id is null and activated_at is null
        from ams_private.assessment_cycles where id=:'cid';""", cid=cycle_id) == "t"
    print("Concurrent stale cycle edit and activation both denied without activating cycle")


def exercise_last_org_admin_race(psql, query):
    """Hold the org lock while two admins try to revoke each other; exactly one must fail with last_org_admin."""
    admin1, admin2 = str(uuid.uuid4()), str(uuid.uuid4())
    org_id = query("""
        insert into auth.users(id, email, email_confirmed_at) values
          (:'a1', 'race-admin1@example.invalid', now()),
          (:'a2', 'race-admin2@example.invalid', now());
        insert into auth.sessions(id, user_id) values (:'a1', :'a1'), (:'a2', :'a2');
        insert into ams_private.organizations(name) values ('Admin Lock Race Club') returning id;
    """, a1=admin1, a2=admin2)
    asgn1 = query("""
        insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
        values (:'a1', :'org', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}')
        returning id;
    """, a1=admin1, org=org_id)
    asgn2 = query("""
        insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
        values (:'a2', :'org', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}')
        returning id;
    """, a2=admin2, org=org_id)
    query("""
        create or replace function public.try_revoke(body jsonb) returns text language plpgsql as $$
        begin
          perform public.staff_permission_command(body);
          return 'revoked';
        exception when sqlstate 'PT409' then return sqlerrm;
        when sqlstate 'PT403' then return sqlerrm;
        end $$;
    """)

    def revoke(actor, target):
        sql = """
            set application_name='admin-revoke-race';
            set role authenticated;
            set request.jwt.claim.sub=:'actor';
            select public.try_revoke(jsonb_build_object('operation','revoke_assignment','assignment_id',:'target'::text));
        """
        return query(sql, actor=actor, target=target)

    with subprocess.Popen([*psql, "-qAt", "-v", "org=" + org_id], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as blocker:
        blocker.stdin.write("begin; select id from ams_private.organizations where id=:'org' for update;\n")
        blocker.stdin.flush()
        assert blocker.stdout.readline().strip() == org_id
        with ThreadPoolExecutor(max_workers=2) as pool:
            try:
                clients = [pool.submit(revoke, admin1, asgn2), pool.submit(revoke, admin2, asgn1)]
                deadline = time.monotonic() + 10
                while query("""select count(*) from pg_stat_activity
                    where application_name='admin-revoke-race' and wait_event_type='Lock';""") != "2":
                    if time.monotonic() > deadline:
                        raise AssertionError("both admin revocations must contend on the org lock")
                    time.sleep(.05)
            finally:
                blocker.communicate("commit;\n", timeout=10)
            results = [c.result() for c in clients]
    assert results.count("revoked") == 1, f"expected 1 revoke, got {results}"
    assert results.count("last_org_admin") + results.count("forbidden") == 1, f"unexpected loser {results}"
    remaining = query("""
        select count(*) from ams_private.staff_assignments
         where organization_id=:'org' and role='organization_administrator'
           and branch_id is null and site_id is null and team_id is null
           and cardinality(actions) > 0 and revoked_at is null;
    """, org=org_id)
    assert remaining == "1", f"expected 1 active org admin remaining, got {remaining}"
    print("Concurrent last_org_admin revocation serialized with 1 active admin remaining")


def exercise_transfer_retry_race(psql, query):
    """Two concurrent identical request_transfer retries converge on one transfer_id without 23505."""
    admin = str(uuid.uuid4())
    req_id = str(uuid.uuid4())
    org_id = query("""
        insert into auth.users(id, email, email_confirmed_at)
        values (:'adm', 'race-transfer@example.invalid', now());
        insert into auth.sessions(id, user_id) values (:'adm', :'adm');
        insert into ams_private.organizations(name) values ('Transfer Retry Club') returning id;
    """, adm=admin)
    br_id = query("""
        insert into ams_private.branches(organization_id, name) values (:'org', 'Main') returning id;
    """, org=org_id)
    ath_id = query("""
        update ams_private.organizations set default_branch_id = :'br' where id = :'org';
        insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
        values (:'adm', :'org', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');
        insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
        values ('AMS-TR-RACE', 'Race', 'Ath', 'One', '2011-01-01', 'verified', 'p.jpg') returning id;
    """, adm=admin, org=org_id, br=br_id)
    query("""
        insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
        values (:'org', :'ath', 'cross_org_sharing', 'granted', 'in_person_guardian', 'Parent', 'v1', :'adm');
    """, adm=admin, org=org_id, ath=ath_id)

    def fire():
        sql = """
            set application_name='transfer-retry-race';
            set role authenticated;
            set request.jwt.claim.sub=:'adm';
            select public.transfer_command(jsonb_build_object(
              'operation','request_transfer','request_id',:'req'::text,
              'athlete_id',:'ath'::text,'to_organization_id',:'org'::text,
              'kind','additional_enrolment','supplementary_flags',jsonb_build_object('note','concurrent')
            ))->>'transfer_id';
        """
        return query(sql, adm=admin, req=req_id, ath=ath_id, org=org_id)

    with ThreadPoolExecutor(max_workers=2) as pool:
        futs = [pool.submit(fire), pool.submit(fire)]
        results = [f.result() for f in futs]
    assert results[0] and results[0] == results[1], f"concurrent identical retries diverged: {results}"
    cnt = query("select count(*) from ams_private.transfer_requests where request_id=:'req';", req=req_id)
    assert cnt == "1", f"expected 1 transfer row, got {cnt}"
    print("Concurrent identical request_transfer retries converged on one transfer_id without 23505")
