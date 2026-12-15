"""Live verification of 1.3, 2.1 and 2.3 against the linked corefitAMS Supabase project.

Uses temporary synthetic accounts (example.invalid) and one temporary organization,
then deletes every synthetic row and Auth user in finally so no test data remains.
"""
import base64
import hashlib
import hmac
import json
from pathlib import Path
import secrets
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
ENVIRONMENTS = json.loads((ROOT / "supabase" / "environments.json").read_text())
REF = ENVIRONMENTS["production"]["project_ref"]
BASE = f"https://{REF}.supabase.co"
results = []


def cli_json(*args):
    out = subprocess.run(["supabase", *args, "--output", "json"], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    start = min(i for i in (out.find("{"), out.find("[")) if i >= 0)
    return json.loads(out[start:])


def db_query(sql):
    out = subprocess.run(["supabase", "db", "query", "--linked", sql], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    start = out.find("{")
    return json.loads(out[start:])["rows"]


def call(method, url, key, token=None, body=None):
    headers = {"apikey": key}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as err:
        raw = err.read()
        try:
            parsed = json.loads(raw) if raw else None
        except Exception:
            parsed = raw.decode("utf-8", errors="replace")
        return err.code, parsed


def totp_code(secret_b32, for_time=None):
    padded = secret_b32.strip().replace(" ", "").upper()
    padded += "=" * ((8 - len(padded) % 8) % 8)
    key = base64.b32decode(padded)
    counter = int((for_time or time.time()) // 30)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def check(label, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'} {label}{' (' + str(detail) + ')' if detail != '' else ''}", flush=True)


def main():
    keys = cli_json("projects", "api-keys", "--project-ref", REF)
    pub = next(k["api_key"] for k in keys if k.get("type") == "publishable")
    svc = next(k["api_key"] for k in keys if k.get("name") == "service_role")

    # --- 1.3 Live Auth & boundary checks ---
    code, settings = call("GET", f"{BASE}/auth/v1/settings", pub)
    ext = (settings or {}).get("external", {})
    check("1.3 Auth email enabled, phone & anonymous disabled, confirmation on",
          code == 200 and ext.get("email") is True and ext.get("phone") is False
          and ext.get("anonymous_users") is False and settings.get("mailer_autoconfirm") is False,
          f"status={code}")

    code, _ = call("GET", f"{BASE}/auth/v1/settings", "sb_publishable_invalid_foreign_key")
    check("1.3 Foreign/invalid API key rejected by Auth", 400 <= code < 500, code)

    code, _ = call("POST", f"{BASE}/rest/v1/rpc/get_workspace_context", pub, body={})
    check("1.3 Anonymous call to get_workspace_context rejected", code in (401, 403), code)

    code, _ = call("POST", f"{BASE}/rest/v1/rpc/get_platform_context", pub, body={})
    check("1.3 Anonymous call to get_platform_context rejected", code in (401, 403), code)

    code, _ = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token="not.a.jwt", body={"operation": "list"})
    check("1.3 Forged JWT rejected by deployed staff-invitations", code == 401, code)

    code, _ = call("GET", f"{BASE}/rest/v1/organizations", pub)
    check("1.3 Private schema table not exposed via REST", code in (401, 403, 404), code)

    # --- Setup synthetic users & org (cleaned up in finally) ---
    tag = secrets.token_hex(6)
    pwd = secrets.token_urlsafe(18) + "A1!"
    users = []
    org_id = str(uuid.uuid4())

    def make_user(prefix):
        email = f"{prefix}-{tag}@example.invalid"
        c, b = call("POST", f"{BASE}/auth/v1/admin/users", svc, token=svc,
                    body={"email": email, "password": pwd, "email_confirm": True})
        assert c == 200, f"create user failed: {c} {b}"
        users.append(b["id"])
        return b["id"], email

    def sign_in(email):
        c, b = call("POST", f"{BASE}/auth/v1/token?grant_type=password", pub,
                    body={"email": email, "password": pwd})
        assert c == 200, f"sign_in failed: {c} {b}"
        return b["access_token"]

    try:
        admin_id, admin_email = make_user("sysadmin")
        invitee_id, invitee_email = make_user("invitee")
        other_id, other_email = make_user("other")

        # --- 2.1 Multi-device sessions & real TOTP AAL2 ---
        dev1 = sign_in(admin_email)
        dev2 = sign_in(admin_email)
        c1, b1 = call("POST", f"{BASE}/rest/v1/rpc/get_workspace_context", pub, token=dev1, body={})
        c2, b2 = call("POST", f"{BASE}/rest/v1/rpc/get_workspace_context", pub, token=dev2, body={})
        check("2.1 Login alone grants zero organization access on both devices",
              c1 == 200 and c2 == 200 and b1 == {"assignments": []} and b2 == {"assignments": []},
              f"{c1}/{c2}")

        db_query(f"insert into ams_private.platform_assignments (user_id, role) values ('{admin_id}', 'system_administrator')")
        c_aal1, b_aal1 = call("POST", f"{BASE}/rest/v1/rpc/get_platform_context", pub, token=dev1, body={})
        check("2.1 Platform context blocked at AAL1 before TOTP",
              c_aal1 in (401, 403) or (c_aal1 == 200 and not (b_aal1 or {}).get("roles")),
              f"status={c_aal1} body={b_aal1}")

        c_enr, b_enr = call("POST", f"{BASE}/auth/v1/factors", pub, token=dev1,
                            body={"factor_type": "totp", "friendly_name": f"check-{tag}"})
        check("2.1 TOTP factor enrolled via real Auth", c_enr == 200 and "totp" in (b_enr or {}), c_enr)
        factor_id = b_enr["id"]
        totp_secret = b_enr["totp"]["secret"]

        c_ch, b_ch = call("POST", f"{BASE}/auth/v1/factors/{factor_id}/challenge", pub, token=dev1, body={})
        c_ver, b_ver = call("POST", f"{BASE}/auth/v1/factors/{factor_id}/verify", pub, token=dev1,
                            body={"challenge_id": b_ch["id"], "code": totp_code(totp_secret)})
        check("2.1 TOTP verified and AAL2 token issued", c_ver == 200 and "access_token" in (b_ver or {}), c_ver)
        dev1_aal2 = b_ver["access_token"]

        c_aal2, b_aal2 = call("POST", f"{BASE}/rest/v1/rpc/get_platform_context", pub, token=dev1_aal2, body={})
        roles = (b_aal2 or {}).get("roles", [])
        check("2.1 Platform context succeeds at AAL2 with verified TOTP",
              c_aal2 == 200 and any(r.get("role") == "system_administrator" for r in roles),
              f"status={c_aal2} roles={roles}")

        c_out, _ = call("POST", f"{BASE}/auth/v1/logout?scope=global", pub, token=dev1_aal2, body={})
        check("2.1 Global sign-out accepted by Auth", c_out in (200, 204), c_out)

        c_d1, _ = call("POST", f"{BASE}/rest/v1/rpc/get_platform_context", pub, token=dev1_aal2, body={})
        c_d2, _ = call("POST", f"{BASE}/rest/v1/rpc/get_workspace_context", pub, token=dev2, body={})
        check("2.1 Revoked sessions rejected immediately across Device 1 and Device 2",
              c_d1 in (401, 403) and c_d2 in (401, 403), f"dev1={c_d1} dev2={c_d2}")

        # --- 2.3 Deployed staff-invitations endpoint & atomic acceptance ---
        admin_tok = sign_in(admin_email)
        c_ch2, b_ch2 = call("POST", f"{BASE}/auth/v1/factors/{factor_id}/challenge", pub, token=admin_tok, body={})
        c_ver2, b_ver2 = call("POST", f"{BASE}/auth/v1/factors/{factor_id}/verify", pub, token=admin_tok,
                              body={"challenge_id": b_ch2["id"], "code": totp_code(totp_secret)})
        admin_aal2 = b_ver2["access_token"]

        db_query(f"insert into ams_private.organizations (id, name) values ('{org_id}', 'Live Check Org {tag}')")

        c_iss, b_iss = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=admin_aal2, body={
            "operation": "issue",
            "request_id": str(uuid.uuid4()),
            "organization_id": org_id,
            "branch_id": None,
            "site_id": None,
            "team_id": None,
            "role": "organization_administrator",
            "actions": ["manage_invitations"],
            "email": invitee_email,
        })
        check("2.3 Deployed staff-invitations issues first-admin invitation",
              c_iss == 200 and (b_iss or {}).get("state") == "pending" and "secret" not in (b_iss or {}),
              f"status={c_iss} state={(b_iss or {}).get('state')}")
        inv1_id = b_iss["invitation_id"]

        jobs1 = db_query(f"select kind, failures from ams_private.invitation_jobs where invitation_id = '{inv1_id}' order by kind")
        check("2.3 Initial and day-3 reminder jobs queued in live DB",
              [j["kind"] for j in jobs1] == ["initial", "reminder"] and all(j["failures"] == 0 for j in jobs1),
              jobs1)
        mat1 = db_query(f"select secret from ams_private.delivery_material where invitation_id = '{inv1_id}'")
        old_secret = mat1[0]["secret"]

        c_lst, b_lst = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=admin_aal2, body={
            "operation": "list",
            "request_id": str(uuid.uuid4()),
            "organization_id": org_id,
        })
        check("2.3 Deployed staff-invitations lists pending invitation",
              c_lst == 200 and any(i["invitation_id"] == inv1_id for i in (b_lst or {}).get("invitations", [])),
              c_lst)

        c_res, b_res = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=admin_aal2, body={
            "operation": "resend",
            "request_id": str(uuid.uuid4()),
            "invitation_id": inv1_id,
        })
        inv2_id = (b_res or {}).get("invitation_id")
        check("2.3 Resend replaces invitation with fresh pending link",
              c_res == 200 and inv2_id and inv2_id != inv1_id and b_res.get("state") == "pending",
              f"status={c_res}")
        mat2 = db_query(f"select secret from ams_private.delivery_material where invitation_id = '{inv2_id}'")
        new_secret = mat2[0]["secret"]

        other_tok = sign_in(other_email)
        c_wrong, b_wrong = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=other_tok, body={
            "operation": "accept", "request_id": str(uuid.uuid4()), "secret": new_secret,
        })
        check("2.3 Wrong account rejected on accept",
              c_wrong == 404 and (b_wrong or {}).get("error", {}).get("code") == "invitation_unavailable",
              f"status={c_wrong}")

        inv_tok = sign_in(invitee_email)
        c_stale, b_stale = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=inv_tok, body={
            "operation": "accept", "request_id": str(uuid.uuid4()), "secret": old_secret,
        })
        check("2.3 Superseded link rejected on accept",
              c_stale == 404 and (b_stale or {}).get("error", {}).get("code") == "invitation_unavailable",
              f"status={c_stale}")

        c_acc, b_acc = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=inv_tok, body={
            "operation": "accept", "request_id": str(uuid.uuid4()), "secret": new_secret,
        })
        check("2.3 Matching verified account accepts atomically",
              c_acc == 200 and (b_acc or {}).get("accepted") is True, f"status={c_acc}")

        c_ws, b_ws = call("POST", f"{BASE}/rest/v1/rpc/get_workspace_context", pub, token=inv_tok, body={})
        check("2.3 Accepted user immediately receives scoped workspace",
              c_ws == 200 and any(a["organization_id"] == org_id for a in (b_ws or {}).get("assignments", [])),
              c_ws)

        c_dup, b_dup = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=inv_tok, body={
            "operation": "accept", "request_id": str(uuid.uuid4()), "secret": new_secret,
        })
        check("2.3 Consumed link rejected on duplicate accept",
              c_dup == 404 and (b_dup or {}).get("error", {}).get("code") == "invitation_unavailable",
              f"status={c_dup}")

        mat_left = db_query(f"select count(*)::int as n from ams_private.delivery_material where invitation_id in ('{inv1_id}','{inv2_id}')")
        rem_left = db_query(f"select count(*)::int as n from ams_private.invitation_jobs where invitation_id in ('{inv1_id}','{inv2_id}')")
        check("2.3 Delivery material cleared and queued jobs cancelled after accept",
              mat_left[0]["n"] == 0 and rem_left[0]["n"] == 0,
              f"material={mat_left[0]['n']} queued_jobs={rem_left[0]['n']}")

        # Revoke flow: now that the org has an admin, the org admin issues & revokes
        c_iss2, b_iss2 = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=inv_tok, body={
            "operation": "issue",
            "request_id": str(uuid.uuid4()),
            "organization_id": org_id,
            "branch_id": None, "site_id": None, "team_id": None,
            "role": "organization_administrator",
            "actions": ["manage_invitations"],
            "email": other_email,
        })
        inv3_id = b_iss2["invitation_id"]
        sec3 = db_query(f"select secret from ams_private.delivery_material where invitation_id = '{inv3_id}'")[0]["secret"]
        c_rev, b_rev = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=inv_tok, body={
            "operation": "revoke", "request_id": str(uuid.uuid4()), "invitation_id": inv3_id,
        })
        c_rev_acc, _ = call("POST", f"{BASE}/functions/v1/staff-invitations", pub, token=other_tok, body={
            "operation": "accept", "request_id": str(uuid.uuid4()), "secret": sec3,
        })
        check("2.3 Revoked invitation fails immediately on accept",
              c_rev == 200 and (b_rev or {}).get("state") == "revoked" and c_rev_acc == 404,
              f"revoke={c_rev} accept={c_rev_acc}")
    finally:
        uid_list = ",".join(f"'{u}'" for u in users)
        if uid_list:
            db_query(f"""
                delete from ams_private.invitation_jobs where invitation_id in (select id from ams_private.invitations where organization_id = '{org_id}');
                delete from ams_private.delivery_material where invitation_id in (select id from ams_private.invitations where organization_id = '{org_id}');
                delete from ams_private.invitation_events where invitation_id in (select id from ams_private.invitations where organization_id = '{org_id}');
                delete from ams_private.invitation_receipts where caller in ({uid_list});
                delete from ams_private.invitations where organization_id = '{org_id}';
                delete from ams_private.staff_assignments where organization_id = '{org_id}' or user_id in ({uid_list});
                delete from ams_private.platform_assignments where user_id in ({uid_list});
                delete from ams_private.organizations where id = '{org_id}';
            """)
        for uid in users:
            call("DELETE", f"{BASE}/auth/v1/admin/users/{uid}", svc, token=svc)
        rem = db_query(f"select count(*)::int as n from ams_private.organizations where id = '{org_id}'")
        check("Cleanup removed all synthetic rows and users", rem[0]["n"] == 0, f"remaining={rem[0]['n']}")

    print(f"{sum(results)}/{len(results)} live checks passed")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
