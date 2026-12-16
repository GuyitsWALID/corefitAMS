"""Stage 9.3 release automation: migration promotion gate, failed-upgrade rollback
rehearsal, isolated pg_dump backup/restore verification, and operational health
check (P76, P77).
"""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = sorted((ROOT / "migrations").glob("*.sql"))


def free_port() -> str:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return str(sock.getsockname()[1])


def exec_sql(psql, sql: str) -> str:
    res = subprocess.run([*psql, "-q", "-t", "-A", "-c", sql], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"SQL failed ({res.returncode}): {res.stderr.strip()}")
    return res.stdout.strip()


def start_cluster(folder: Path, name: str):
    data = folder / f"pg_{name}"
    password = folder / f"pw_{name}"
    pw = os.environ["PGPASSWORD"]
    password.write_text(pw, encoding="ascii")
    port = free_port()
    subprocess.run(
        ["initdb", "-D", str(data), "-U", "ams_test", "--auth=scram-sha-256",
         "--pwfile", str(password), "--no-locale", "--encoding=UTF8", "--no-sync"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    subprocess.run(
        ["pg_ctl", "-D", str(data), "-l", str(folder / f"log_{name}"), "-o",
         f"-h 127.0.0.1 -p {port}", "-w", "start"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    psql = ["psql", "-h", "127.0.0.1", "-p", port, "-U", "ams_test", "-d", "postgres",
            "-X", "-w", "-v", "ON_ERROR_STOP=1"]
    return data, port, psql


def stop_cluster(data: Path):
    subprocess.run(
        ["pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


def apply_all_migrations(psql):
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
        res = subprocess.run([*psql, "-f", str(mig)], capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"Migration {mig.name} failed: {res.stderr.strip()}")


def main():
    for name in list(os.environ):
        if name.upper().startswith("PG"):
            del os.environ[name]
    os.environ["PGCLIENTENCODING"] = "UTF8"
    os.environ["PGPASSWORD"] = secrets.token_hex(32)

    # 1. Verify target guard blocks unsafe production/seed promotions (P76)
    subprocess.run([sys.executable, str(ROOT / "tests" / "target_test.py")], check=True, capture_output=True)

    with tempfile.TemporaryDirectory(prefix="ams-rel-") as tmp:
        folder = Path(tmp)
        src_data, src_port, src_psql = start_cluster(folder, "src")
        dst_data = None
        try:
            # 2. Automated migration gate + RLS monitoring check
            apply_all_migrations(src_psql)
            rls_row = json.loads(exec_sql(
                src_psql,
                """
                select jsonb_build_object(
                  'tables', count(*),
                  'rls_tables', count(*) filter (where rowsecurity)
                )::text from pg_tables where schemaname = 'ams_private';
                """,
            ))
            assert rls_row["tables"] == rls_row["rls_tables"] and rls_row["tables"] > 0, f"RLS gap: {rls_row}"

            # Seed a synthetic sentinel row to verify rollback + backup/restore preservation
            sentinel_id = exec_sql(
                src_psql,
                "insert into ams_private.organizations(name) values ('Backup Sentinel Org') returning id;",
            )

            # 3. Failed upgrade & atomic rollback rehearsal (P77)
            bad_upgrade = """
            begin;
              create table ams_private._broken_upgrade_probe (id int primary key);
              alter table ams_private.organizations add column _bad_col int not null; -- fails on existing row without default!
            commit;
            """
            bad_res = subprocess.run([*src_psql, "-c", bad_upgrade], capture_output=True, text=True)
            assert bad_res.returncode != 0, "Expected broken migration to fail"
            probe_exists = exec_sql(
                src_psql,
                "select exists(select 1 from pg_tables where schemaname='ams_private' and tablename='_broken_upgrade_probe');",
            )
            assert probe_exists == "f", "Failed upgrade was not rolled back cleanly!"
            sentinel_still = exec_sql(
                src_psql,
                f"select count(*) from ams_private.organizations where id = '{sentinel_id}';",
            )
            assert sentinel_still == "1", "Sentinel row corrupted after failed upgrade!"

            # 4. Isolated backup & restore verification (pg_dump -> fresh isolated cluster) (P76, P77)
            dump_file = folder / "backup.sql"
            subprocess.run(
                ["pg_dump", "-h", "127.0.0.1", "-p", src_port, "-U", "ams_test", "-d", "postgres",
                 "--no-owner", "--no-privileges", "-f", str(dump_file)],
                check=True, capture_output=True, text=True,
            )

            dst_data, _, dst_psql = start_cluster(folder, "dst")
            exec_sql(dst_psql, "create role anon; create role authenticated; create role service_role;")
            restore_res = subprocess.run([*dst_psql, "-f", str(dump_file)], capture_output=True, text=True)
            if restore_res.returncode != 0:
                raise RuntimeError(f"Restore failed: {restore_res.stderr.strip()}")

            dst_rls = json.loads(exec_sql(
                dst_psql,
                """
                select jsonb_build_object(
                  'tables', count(*),
                  'rls_tables', count(*) filter (where rowsecurity)
                )::text from pg_tables where schemaname = 'ams_private';
                """,
            ))
            dst_sentinel = exec_sql(
                dst_psql,
                f"select count(*) from ams_private.organizations where id = '{sentinel_id}';",
            )
            assert dst_rls == rls_row, f"Restored RLS mismatch: {dst_rls} != {rls_row}"
            assert dst_sentinel == "1", "Sentinel row missing after isolated restore!"

            summary = {
                "target_guard_ok": True,
                "migrations_applied": len(MIGRATIONS),
                "ams_private_tables": rls_row["tables"],
                "rls_coverage_pct": 100.0,
                "rollback_rehearsal_verified": True,
                "backup_restore_verified": True,
                "dump_bytes": dump_file.stat().st_size,
            }
            print("RELEASE_CHECKS=" + json.dumps(summary))
        finally:
            stop_cluster(src_data)
            if dst_data is not None:
                stop_cluster(dst_data)


if __name__ == "__main__":
    main()
