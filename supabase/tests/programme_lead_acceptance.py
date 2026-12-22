"""Checkpoint 7 clean-slate acceptance runner on a pristine disposable PostgreSQL cluster.

Applies all migrations in order with ZERO seeds, verifies genuine pristine empty state
(zero operational rows, only on-demand research templates), then executes the full
programme_lead_acceptance.sql end-to-end replay and adversarial security suite.
"""
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile

TESTS_DIR = Path(__file__).resolve().parent
MIGRATIONS_DIR = TESTS_DIR.parent / "migrations"


def run(*args, input_text=None):
    subprocess.run(
        args,
        input=input_text,
        text=True,
        check=True,
        cwd=TESTS_DIR,
    )


def main():
    for name in list(os.environ):
        if name.upper().startswith("PG"):
            del os.environ[name]
    os.environ["PGCLIENTENCODING"] = "UTF8"

    migrations = sorted(MIGRATIONS_DIR.glob("*.sql"))
    assert len(migrations) >= 52, f"Expected >= 52 migrations, found {len(migrations)}"

    with tempfile.TemporaryDirectory(prefix="ams-c7-accept-") as folder:
        data = Path(folder) / "pg"
        password = Path(folder) / "password"
        os.environ["PGPASSWORD"] = secrets.token_hex(32)
        password.write_text(os.environ["PGPASSWORD"], encoding="ascii")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = str(sock.getsockname()[1])

        run("initdb", "-D", str(data), "-U", "ams_test", "--auth=scram-sha-256",
            "--pwfile", str(password), "--no-locale", "--encoding=UTF8", "--no-sync")
        subprocess.run(
            ["pg_ctl", "-D", str(data), "-l", str(Path(folder) / "log"), "-o",
             f"-h 127.0.0.1 -p {port} -c plpgsql.check_asserts=on", "-w", "start"],
            check=True, cwd=TESTS_DIR, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            psql = ["psql", "-h", "127.0.0.1", "-p", port, "-U", "ams_test", "-d", "postgres",
                    "-X", "-w", "-v", "ON_ERROR_STOP=1"]
            script_lines = [
                "begin;",
                "create role anon;",
                "create role authenticated;",
                "create role service_role;",
                "create schema auth;",
                "create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);",
                "create function auth.uid() returns uuid language sql stable as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;",
                "grant usage on schema auth to authenticated;",
                "create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);",
                "create table auth.mfa_factors(user_id uuid,status text,factor_type text);",
                "create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id',auth.uid(),'exp',extract(epoch from now())::bigint+3600,'aal','aal1') || coalesce(nullif(current_setting('test.claims',true),''),'{}')::jsonb $$;",
            ]
            for mig in migrations:
                script_lines.append(f"\\ir ../migrations/{mig.name}")
            script_lines.extend([
                # Assert pristine clean-slate empty state (zero operational rows, templates only)
                """do $$
begin
  assert (select count(*) from ams_private.organizations) = 0;
  assert (select count(*) from ams_private.programmes) = 0;
  assert (select count(*) from ams_private.assessment_cycles) = 0;
  assert (select count(*) from ams_private.performance_results) = 0;
  assert (select count(*) from ams_private.cycle_report_releases) = 0;
  assert (select count(*) from ams_private.staff_notices) = 0;
  assert (select count(*) from ams_private.protocol_versions where status <> 'template') = 0;
  assert (select count(*) from ams_private.protocol_versions where status = 'template') = 4;
end $$;""",
                "\\ir programme_lead_acceptance.sql",
                "rollback;",
            ])
            run(*psql, input_text="\n".join(script_lines) + "\n")
            print(f"Checkpoint 7 clean-slate acceptance passed across {len(migrations)} migrations.")
        finally:
            subprocess.run(
                ["pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop"],
                check=True, cwd=TESTS_DIR, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )


if __name__ == "__main__":
    main()
