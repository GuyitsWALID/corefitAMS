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
