"""Exercise the migration against a fresh, short-lived PostgreSQL cluster."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import sys

sys.dont_write_bytecode = True
from races import exercise

def run(*args):
    subprocess.run(args, check=True, cwd=Path(__file__).resolve().parent)

contract = json.loads((Path(__file__).resolve().parents[2] / "contracts/staff-access.json").read_text())
# Do not inherit libpq service, hostaddr or connection overrides.
for name in list(os.environ):
    if name.upper().startswith("PG"):
        del os.environ[name]
os.environ["PGCLIENTENCODING"] = "UTF8"
with tempfile.TemporaryDirectory(prefix="ams-test-") as folder:
    data = Path(folder) / "pg"
    password = Path(folder) / "password"
    os.environ["PGPASSWORD"] = secrets.token_hex(32)
    password.write_text(os.environ["PGPASSWORD"], encoding="ascii")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    run("initdb", "-D", data, "-U", "ams_test", "--auth=scram-sha-256",
        "--pwfile", password, "--no-locale", "--encoding=UTF8", "--no-sync")
    run("pg_ctl", "-D", data, "-l", Path(folder)/"log", "-o",
        f"-h 127.0.0.1 -p {port} -c plpgsql.check_asserts=on", "-w", "start")
    try:
        psql = ["psql", "-h", "127.0.0.1", "-p", port, "-U", "ams_test", "-d", "postgres",
                "-X", "-w", "-v", "ON_ERROR_STOP=1"]
        run(*psql, "-v", "contract="+json.dumps(contract), "-f", "workspace.sql")
        exercise(psql, contract)
    finally:
        run("pg_ctl", "-D", data, "-m", "fast", "-w", "stop")
