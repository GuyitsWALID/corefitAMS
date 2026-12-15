"""Cross-environment isolation check (P76). Uses a synthetic account and a harmless file.

Start the local development stack first (`supabase start`), then run from the
repository root:

    python supabase/tests/isolation.py

Development credentials, sessions, storage references and Auth mail are created on
the local stack only. Staging is called with its publishable key and must reject
every local artefact. Nothing is written to staging.
"""
import json
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
ENVIRONMENTS = json.loads((ROOT / "supabase" / "environments.json").read_text())
STAGING_REF = ENVIRONMENTS["staging"]["project_ref"]
STAGING = f"https://{STAGING_REF}.supabase.co"
results = []


def cli_json(*args):
    out = subprocess.run(["supabase", *args, "--output", "json"], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    start = min(i for i in (out.find("{"), out.find("[")) if i >= 0)
    return json.loads(out[start:])


def call(method, url, key, token=None, body=None, raw=None, content_type="application/json"):
    headers = {"apikey": key, "Authorization": f"Bearer {token or key}"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    elif raw is not None:
        data = raw
        headers["Content-Type"] = content_type
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def check(label, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'} {label}{' (' + detail + ')' if detail else ''}", flush=True)


def denied(status):
    return 400 <= status < 500


def main():
    status = cli_json("status")
    local = status["API_URL"].rstrip("/")
    anon = status.get("PUBLISHABLE_KEY") or status["ANON_KEY"]
    service = status.get("SECRET_KEY") or status["SERVICE_ROLE_KEY"]
    inbox = (status.get("MAILPIT_URL") or status.get("INBUCKET_URL")).rstrip("/")
    keys = cli_json("projects", "api-keys", "--project-ref", STAGING_REF)
    staging_key = next(k["api_key"] for k in keys if k.get("type") == "publishable")
    host = urllib.parse.urlparse(local).hostname
    check("development target is local", host in ("127.0.0.1", "localhost"), local)
    check("staging is a different origin", urllib.parse.urlparse(STAGING).hostname != host)

    email = f"isolation-{secrets.token_hex(6)}@example.invalid"
    password = secrets.token_urlsafe(18)
    code, body = call("POST", f"{local}/auth/v1/admin/users", service,
                      body={"email": email, "password": password, "email_confirm": True})
    check("synthetic development account created locally", code == 200, str(code))
    user_id = json.loads(body)["id"]
    bucket = f"isolation-{secrets.token_hex(4)}"
    try:
        code, body = call("POST", f"{local}/auth/v1/token?grant_type=password", anon,
                          body={"email": email, "password": password})
        check("development sign-in succeeds locally", code == 200, str(code))
        token = json.loads(body)["access_token"]
        code, _ = call("GET", f"{local}/auth/v1/user", anon, token)
        check("development session valid locally", code == 200, str(code))
        code, _ = call("POST", f"{local}/rest/v1/rpc/get_workspace_context", anon, token, body={})
        check("development session reaches local RPC", code == 200, str(code))

        # Sessions and credentials must not cross into staging.
        code, _ = call("GET", f"{STAGING}/auth/v1/user", staging_key, token)
        check("development session rejected by staging Auth", denied(code), str(code))
        code, _ = call("POST", f"{STAGING}/rest/v1/rpc/get_workspace_context", staging_key, token, body={})
        check("development session rejected by staging RPC", denied(code), str(code))
        code, _ = call("POST", f"{STAGING}/auth/v1/token?grant_type=password", staging_key,
                       body={"email": email, "password": password})
        check("development credentials rejected by staging", code == 400, str(code))

        # API keys are environment-specific in both directions.
        code, _ = call("POST", f"{STAGING}/rest/v1/rpc/get_workspace_context", anon, body={})
        check("development API key rejected by staging", denied(code), str(code))
        code, _ = call("GET", f"{local}/auth/v1/settings", staging_key)
        check("staging API key rejected by development", denied(code), str(code))
        code, _ = call("GET", f"{local}/auth/v1/user", staging_key, token)
        check("staging API key cannot use a development session", denied(code), str(code))

        # Storage references.
        code, _ = call("POST", f"{local}/storage/v1/bucket", service,
                       body={"id": bucket, "name": bucket, "public": False})
        check("private development bucket created", code == 200, str(code))
        content = b"harmless isolation probe"
        code, _ = call("POST", f"{local}/storage/v1/object/{bucket}/probe.txt", service,
                       raw=content, content_type="text/plain")
        check("harmless file stored locally", code == 200, str(code))
        code, body = call("POST", f"{local}/storage/v1/object/sign/{bucket}/probe.txt", service,
                          body={"expiresIn": 120})
        signed = json.loads(body)["signedURL"]
        with urllib.request.urlopen(f"{local}/storage/v1{signed}", timeout=30) as response:
            check("signed reference works locally", response.read() == content)
        code, _ = call("GET", f"{STAGING}/storage/v1{signed}", staging_key)
        check("development signed reference rejected by staging", denied(code), str(code))
        code, _ = call("GET", f"{STAGING}/storage/v1/object/authenticated/{bucket}/probe.txt",
                       staging_key, token)
        check("development session cannot read staging storage", denied(code), str(code))

        # Development Auth mail stays in the local inbox.
        code, _ = call("POST", f"{local}/auth/v1/recover", anon, body={"email": email})
        check("development recovery mail requested", code == 200, str(code))
        found = 0
        for _ in range(20):
            query = urllib.parse.quote(f"to:{email}")
            with urllib.request.urlopen(f"{inbox}/api/v1/search?query={query}", timeout=10) as response:
                found = json.loads(response.read()).get("messages_count", 0)
            if found:
                break
            time.sleep(0.5)
        check("development mail captured by the local inbox", found > 0, f"{found} message(s)")
    finally:
        call("DELETE", f"{local}/storage/v1/object/{bucket}", service, body={"prefixes": ["probe.txt"]})
        call("DELETE", f"{local}/storage/v1/bucket/{bucket}", service)
        code, _ = call("DELETE", f"{local}/auth/v1/admin/users/{user_id}", service)
        check("synthetic development account removed", code == 200, str(code))
    print(f"{sum(results)}/{len(results)} isolation checks passed")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
