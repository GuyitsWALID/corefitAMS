"""Stage 9.2 load & concurrency benchmark (P07, P50, P51, P78).

Measures real multi-client concurrent station writes across 2 organizations,
offline sync replay idempotency under retries, and 100-row batch import load
against a disposable local PostgreSQL instance using operational UUIDs only.
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import secrets
import socket
import statistics
import subprocess
import sys
import tempfile
import time
import uuid

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = sorted((ROOT / "migrations").glob("*.sql"))


def exec_sql(psql, sql: str) -> str:
    res = subprocess.run(
        [*psql, "-q", "-t", "-A", "-c", sql],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"SQL failed ({res.returncode}): {res.stderr.strip()}")
    return res.stdout.strip()


def bootstrap_auth_stub(psql):
    exec_sql(
        psql,
        """
        create role anon;
        create role authenticated;
        create role service_role;
        create schema auth;
        create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
        create function auth.uid() returns uuid language sql stable
          as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;
        grant usage on schema auth to authenticated;
        create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz);
        create table auth.mfa_factors(user_id uuid, status text, factor_type text);
        create function auth.jwt() returns jsonb language sql stable as $$
          select jsonb_build_object('session_id',auth.uid(),'exp',extract(epoch from now())::bigint+3600,'aal','aal1')
                 || coalesce(nullif(current_setting('test.claims',true),''),'{}')::jsonb
        $$;
        """,
    )
    for mig in MIGRATIONS:
        subprocess.run([*psql, "-f", str(mig)], check=True, capture_output=True, text=True)


def run_benchmark():
    for name in list(os.environ):
        if name.upper().startswith("PG"):
            del os.environ[name]
    os.environ["PGCLIENTENCODING"] = "UTF8"

    with tempfile.TemporaryDirectory(prefix="ams-load-") as folder:
        data = Path(folder) / "pg"
        password = Path(folder) / "password"
        os.environ["PGPASSWORD"] = secrets.token_hex(32)
        password.write_text(os.environ["PGPASSWORD"], encoding="ascii")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = str(sock.getsockname()[1])

        subprocess.run(
            ["initdb", "-D", str(data), "-U", "ams_test", "--auth=scram-sha-256",
             "--pwfile", str(password), "--no-locale", "--encoding=UTF8", "--no-sync"],
            check=True, capture_output=True, text=True,
        )
        subprocess.run(
            ["pg_ctl", "-D", str(data), "-l", str(Path(folder) / "log"), "-o",
             f"-h 127.0.0.1 -p {port} -c max_connections=64", "-w", "start"],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            psql = [
                "psql", "-h", "127.0.0.1", "-p", port, "-U", "ams_test",
                "-d", "postgres", "-X", "-w", "-v", "ON_ERROR_STOP=1",
            ]
            bootstrap_auth_stub(psql)

            # Seed 2 isolated organizations, 2 coaches, shared protocol version
            c1 = exec_sql(psql, "insert into auth.users(id, email, email_confirmed_at) values (gen_random_uuid(), 'load-c1@example.invalid', now()) returning id;")
            c2 = exec_sql(psql, "insert into auth.users(id, email, email_confirmed_at) values (gen_random_uuid(), 'load-c2@example.invalid', now()) returning id;")
            exec_sql(psql, f"insert into auth.sessions(id, user_id) values ('{c1}','{c1}'),('{c2}','{c2}');")
            o1 = exec_sql(psql, "insert into ams_private.organizations(name) values ('Load Org 1') returning id;")
            o2 = exec_sql(psql, "insert into ams_private.organizations(name) values ('Load Org 2') returning id;")
            b1 = exec_sql(psql, f"insert into ams_private.branches(organization_id, name) values ('{o1}', 'B1') returning id;")
            b2 = exec_sql(psql, f"insert into ams_private.branches(organization_id, name) values ('{o2}', 'B2') returning id;")
            exec_sql(psql, f"insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions) values ('{c1}','{o1}','{b1}','head_coach','{{entry,finalize}}'),('{c2}','{o2}','{b2}','head_coach','{{entry,finalize}}');")
            p = exec_sql(psql, f"insert into ams_private.protocols(scope, source_key, category, name_en, name_am, created_by) values ('shared', 'load_sprint', 'speed', 'Load Sprint', 'Load Sprint AM', '{c1}') returning id;")
            pv = exec_sql(psql, f"insert into ams_private.protocol_versions(protocol_id, version_number, status, purpose, apparatus, measurement_method, scoring_rule, improvement_direction, designated_metric, instructions_en, instructions_am) values ('{p}', 1, 'published', 'Load', 'Gates', 'timing_gate', 'minimum', 'lower_is_better', 'time', 'Run', 'Run AM') returning id;")
            ctx = {"c1": c1, "c2": c2, "o1": o1, "o2": o2, "b1": b1, "b2": b2, "pv": pv}

            # 1. Batch import load: 100 athletes + enrolments + consents + performance_results
            t0 = time.perf_counter()
            exec_sql(
                psql,
                f"""
                do $$
                declare
                  v_ath uuid;
                  v_enr uuid;
                  v_org uuid;
                  v_br uuid;
                  v_coach uuid;
                  i integer;
                begin
                  for i in 1..100 loop
                    if i <= 50 then
                      v_org := '{ctx["o1"]}'; v_br := '{ctx["b1"]}'; v_coach := '{ctx["c1"]}';
                    else
                      v_org := '{ctx["o2"]}'; v_br := '{ctx["b2"]}'; v_coach := '{ctx["c2"]}';
                    end if;
                    insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
                      values ('AMS-LD-' || i, 'A' || i, 'F', 'G', date '2009-01-01', 'verified', 'photos/ld' || i || '.jpg')
                      returning id into v_ath;
                    insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
                      values (v_org, v_ath, v_ath, 'active') returning id into v_enr;
                    insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
                      values (v_org, v_enr, v_br, true);
                    insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
                      values (v_org, v_ath, 'assessment', 'granted', 'in_person_guardian', 'G', 'v1', v_coach);
                    insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
                      values (v_org, v_ath, v_enr, date '2026-06-01', 'load_sprint', 'time', 3.20 + (i * 0.001), 's', 'timing_gate', true, now());
                  end loop;
                end $$;
                """,
            )
            import_ms = round((time.perf_counter() - t0) * 1000, 2)

            # 2. Concurrent two-organization station writes + idempotent replay retries
            enrolments_o1 = exec_sql(
                psql, f"select string_agg(id::text, ',') from (select id from ams_private.enrolments where organization_id = '{ctx['o1']}' limit 10) t;"
            ).split(",")
            enrolments_o2 = exec_sql(
                psql, f"select string_agg(id::text, ',') from (select id from ams_private.enrolments where organization_id = '{ctx['o2']}' limit 10) t;"
            ).split(",")

            ev1 = exec_sql(
                psql,
                f"""
                insert into ams_private.assessment_events(organization_id, branch_id, title, mode, event_date, lead_user_id, status, created_by)
                values ('{ctx["o1"]}', '{ctx["b1"]}', 'Org1 Event', 'group', date '2026-06-15', '{ctx["c1"]}', 'open', '{ctx["c1"]}') returning id;
                """,
            )
            ep1 = exec_sql(
                psql,
                f"""
                insert into ams_private.event_protocols(event_id, protocol_version_id, assigned_coach_id, station_name)
                values ('{ev1}', '{ctx["pv"]}', '{ctx["c1"]}', 'Sprint 1') returning id;
                """,
            )
            ev2 = exec_sql(
                psql,
                f"""
                insert into ams_private.assessment_events(organization_id, branch_id, title, mode, event_date, lead_user_id, status, created_by)
                values ('{ctx["o2"]}', '{ctx["b2"]}', 'Org2 Event', 'group', date '2026-06-15', '{ctx["c2"]}', 'open', '{ctx["c2"]}') returning id;
                """,
            )
            ep2 = exec_sql(
                psql,
                f"""
                insert into ams_private.event_protocols(event_id, protocol_version_id, assigned_coach_id, station_name)
                values ('{ev2}', '{ctx["pv"]}', '{ctx["c2"]}', 'Sprint 2') returning id;
                """,
            )
            for enr in enrolments_o1:
                exec_sql(psql, f"insert into ams_private.event_roster(event_id, organization_id, enrolment_id, athlete_id, attendance) select '{ev1}', organization_id, id, athlete_id, 'present' from ams_private.enrolments where id = '{enr}';")
            for enr in enrolments_o2:
                exec_sql(psql, f"insert into ams_private.event_roster(event_id, organization_id, enrolment_id, athlete_id, attendance) select '{ev2}', organization_id, id, athlete_id, 'present' from ams_private.enrolments where id = '{enr}';")

            tasks = []
            for idx, enr in enumerate(enrolments_o1):
                req_id = str(uuid.uuid4())
                tasks.append((ctx["c1"], ev1, ep1, enr, req_id, 3.25 + idx * 0.01))
                tasks.append((ctx["c1"], ev1, ep1, enr, req_id, 3.25 + idx * 0.01))  # exact replay retry!
            for idx, enr in enumerate(enrolments_o2):
                req_id = str(uuid.uuid4())
                tasks.append((ctx["c2"], ev2, ep2, enr, req_id, 3.30 + idx * 0.01))
                tasks.append((ctx["c2"], ev2, ep2, enr, req_id, 3.30 + idx * 0.01))  # exact replay retry!

            def worker(job):
                coach, ev_id, ep_id, enr_id, req_id, val = job
                payload = json.dumps({
                    "operation": "sync_entry",
                    "request_id": req_id,
                    "event_id": ev_id,
                    "event_protocol_id": ep_id,
                    "enrolment_id": enr_id,
                    "entry_status": "completed",
                    "readings": {"time": round(val, 3)},
                })
                sql = (
                    f"set local role authenticated; "
                    f"select set_config('request.jwt.claim.sub', '{coach}', true); "
                    f"select public.offline_sync_command('{payload}'::jsonb)::text;"
                )
                s = time.perf_counter()
                out = exec_sql(psql, sql)
                return round((time.perf_counter() - s) * 1000, 2), out

            latencies = []
            with ThreadPoolExecutor(max_workers=8) as pool:
                futs = [pool.submit(worker, t) for t in tasks]
                for fut in as_completed(futs):
                    ms, _ = fut.result()
                    latencies.append(ms)

            # Verify exact deduplicated counts: 10 entries in Org 1, 10 in Org 2, 20 sync receipts total
            c_entries = int(exec_sql(psql, "select count(*) from ams_private.event_entries;"))
            c_receipts = int(exec_sql(psql, "select count(*) from ams_private.sync_receipts;"))
            assert c_entries == 20, f"expected 20 deduplicated entries, got {c_entries}"
            assert c_receipts == 20, f"expected 20 receipts, got {c_receipts}"

            report = {
                "batch_import_100_ms": import_ms,
                "concurrent_station_ops": len(tasks),
                "deduplicated_entries": c_entries,
                "p50_ms": round(statistics.median(latencies), 2),
                "p95_ms": round(sorted(latencies)[int(len(latencies) * 0.95) - 1], 2),
                "max_ms": round(max(latencies), 2),
                "organizations_isolated": 2,
            }
            print("LOAD_BENCHMARK=" + json.dumps(report))
        finally:
            subprocess.run(
                ["pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop"],
                check=True, capture_output=True, text=True,
            )


if __name__ == "__main__":
    run_benchmark()
