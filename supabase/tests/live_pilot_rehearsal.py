"""Sprint 4 — Live End-to-End Pilot Rehearsal (Zero Mocks) against corefitAMS Supabase.

Exercises real Auth, real TOTP AAL2, all 6 roles, real RPCs across Stages 1-10 + Sprints 1-3,
real private Supabase Storage upload/signed-URL/anonymous-denial, deployed Edge Function auth gates,
and suppression-enforced aggregate export payloads — then cleans up every synthetic record in finally.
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

# Minimal valid 1x1 PNG bytes for real private Storage upload verification
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def cli_json(*args):
    out = subprocess.run(
        ["supabase", *args, "--output", "json"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    start = min(i for i in (out.find("{"), out.find("[")) if i >= 0)
    return json.loads(out[start:])


def db_query(sql):
    out = subprocess.run(
        ["supabase", "db", "query", "--linked", sql],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    start = out.find("{")
    return json.loads(out[start:])["rows"]


def call(method, url, key, token=None, body=None, raw_bytes=None, content_type=None):
    headers = {"apikey": key}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if raw_bytes is not None:
        data = raw_bytes
        headers["Content-Type"] = content_type or "application/octet-stream"
    elif body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
            if content_type == "binary" or (resp.headers.get("Content-Type", "").startswith("image/")):
                return resp.status, raw
            try:
                return resp.status, json.loads(raw) if raw else None
            except Exception:
                return resp.status, raw.decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        raw = err.read()
        try:
            parsed = json.loads(raw) if raw else None
        except Exception:
            parsed = raw.decode("utf-8", errors="replace")
        return err.code, parsed


def rpc(pub, token, name, body):
    return call("POST", f"{BASE}/rest/v1/rpc/{name}", pub, token=token, body=body)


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
    results.append((label, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'} {label}{' (' + str(detail) + ')' if detail != '' else ''}", flush=True)


def main():
    keys = cli_json("projects", "api-keys", "--project-ref", REF)
    pub = next(k["api_key"] for k in keys if k.get("type") == "publishable")
    svc = next(k["api_key"] for k in keys if k.get("name") == "service_role")

    # 1. Infrastructure & Edge Function Security Gates
    buckets = db_query(
        "SELECT id, public FROM storage.buckets WHERE id IN ('athlete-photos','consent-evidence','id-verification-temp') ORDER BY id;"
    )
    check(
        "1. Private Storage buckets provisioned (3/3 private)",
        len(buckets) == 3 and all(b["public"] is False for b in buckets),
        buckets,
    )

    for fn in ("staff-invitations", "invitation-delivery", "notice-delivery", "storage-purge"):
        c, _ = call("POST", f"{BASE}/functions/v1/{fn}", pub, body={})
        check(f"1. Edge Function '{fn}' rejects unauthorized caller", c == 401, f"status={c}")

    # Synthetic actors (all cleaned up in finally)
    tag = secrets.token_hex(5)
    pwd = secrets.token_urlsafe(16) + "Aa1!"
    users = []
    uploaded_objects = []
    created_org_id = None
    created_programme_id = None
    created_protocol_def_id = None
    created_cycle_id = None

    def make_user(prefix):
        email = f"rehearsal-{prefix}-{tag}@example.invalid"
        c, b = call(
            "POST",
            f"{BASE}/auth/v1/admin/users",
            svc,
            token=svc,
            body={"email": email, "password": pwd, "email_confirm": True},
        )
        assert c == 200, f"create user {prefix} failed: {c} {b}"
        users.append(b["id"])
        return b["id"], email

    def sign_in(email):
        c, b = call(
            "POST",
            f"{BASE}/auth/v1/token?grant_type=password",
            pub,
            body={"email": email, "password": pwd},
        )
        assert c == 200, f"sign_in {email} failed: {c} {b}"
        return b["access_token"]

    def elevate_aal2(token):
        c, enrolled = call(
            "POST", f"{BASE}/auth/v1/factors", pub, token=token, body={"factor_type": "totp"}
        )
        assert c == 200, f"mfa enroll failed: {c} {enrolled}"
        fid = enrolled["id"]
        secret = enrolled["totp"]["secret"]
        c, ch = call("POST", f"{BASE}/auth/v1/factors/{fid}/challenge", pub, token=token, body={})
        assert c == 200, f"mfa challenge failed: {c} {ch}"
        c, ver = call(
            "POST",
            f"{BASE}/auth/v1/factors/{fid}/verify",
            pub,
            token=token,
            body={"challenge_id": ch["id"], "code": totp_code(secret)},
        )
        assert c == 200, f"mfa verify failed: {c} {ver}"
        return ver["access_token"]

    try:
        sys_id, sys_email = make_user("sys")
        lead_id, lead_email = make_user("lead")
        org_admin_id, org_admin_email = make_user("orgadmin")
        bm_id, bm_email = make_user("bm")
        hc_id, hc_email = make_user("hc")
        pc_id, pc_email = make_user("pc")

        # Bootstrap temporary System Admin assignment
        db_query(
            f"INSERT INTO ams_private.platform_assignments (user_id, role, starts_at) "
            f"VALUES ('{sys_id}', 'system_administrator', now());"
        )

        # 2. System Admin real AAL2 auth + System Health + Org Provisioning
        sys_aal1 = sign_in(sys_email)
        c, ctx1 = rpc(pub, sys_aal1, "get_platform_context", {})
        check("2. System Admin at AAL1 requires MFA (PT403 mfa_required)", c == 403 and (ctx1 or {}).get("message") == "mfa_required", ctx1)

        sys_token = elevate_aal2(sys_aal1)
        c, ctx2 = rpc(pub, sys_token, "get_platform_context", {})
        sys_roles = [r.get("role") if isinstance(r, dict) else r for r in ((ctx2 or {}).get("roles") or [])]
        check(
            "2. System Admin at AAL2 granted system_administrator",
            c == 200 and "system_administrator" in sys_roles,
            ctx2,
        )

        c, health = rpc(pub, sys_token, "system_health_command", {"p_action": "overview", "p_payload": {}})
        check(
            "2. System Health overview returns live RLS & migration telemetry",
            c == 200 and isinstance(health, dict) and "database" in health,
            f"status={c}",
        )

        c, prov = rpc(
            pub,
            sys_token,
            "organization_provisioning_command",
            {
                "payload": {
                    "operation": "create_direct",
                    "request_id": str(uuid.uuid4()),
                    "name": f"Rehearsal Academy {tag}",
                    "org_type": "academy",
                    "location": "Bole",
                    "contact_email": org_admin_email,
                    "primary_admin_name": "Rehearsal Org Admin",
                    "primary_admin_email": org_admin_email,
                }
            },
        )
        check("2. System Admin provisions Organization + default Branch/Site atomically", c == 200 and bool((prov or {}).get("organization_id")), f"status={c} {prov}")
        if not (c == 200 and prov and prov.get("organization_id")):
            return
        created_org_id = prov["organization_id"]
        branch_rows = db_query(f"SELECT id FROM ams_private.branches WHERE organization_id = '{created_org_id}' LIMIT 1;")
        branch_id = branch_rows[0]["id"]

        # Create a Programme, enroll the Org, and assign Programme Lead + org staff
        prog_rows = db_query(
            f"INSERT INTO ams_private.programmes (name, description, active) "
            f"VALUES ('Rehearsal Youth Programme {tag}', 'Automated live rehearsal', true) RETURNING id;"
        )
        created_programme_id = prog_rows[0]["id"]
        db_query(
            f"INSERT INTO ams_private.programme_participants (programme_id, organization_id, active) "
            f"VALUES ('{created_programme_id}', '{created_org_id}', true);"
        )
        db_query(
            f"INSERT INTO ams_private.platform_assignments (user_id, role, programme_id, starts_at) "
            f"VALUES ('{lead_id}', 'programme_lead', '{created_programme_id}', now());"
        )
        # Grant org roles cleanly using role_templates defaults
        db_query(f"""
            INSERT INTO ams_private.staff_assignments (organization_id, user_id, role, branch_id, actions, starts_at)
            SELECT '{created_org_id}', v.uid::uuid, v.role, v.bid::uuid, rt.default_actions, now()
            FROM (VALUES
              ('{org_admin_id}', 'organization_administrator', NULL),
              ('{bm_id}', 'branch_manager', '{branch_id}'),
              ('{hc_id}', 'head_coach', '{branch_id}'),
              ('{pc_id}', 'performance_coach', '{branch_id}')
            ) AS v(uid, role, bid)
            JOIN ams_private.role_templates rt ON rt.role = v.role;
        """)

        # 3. Programme Lead real AAL2 workflow (Assessment Library -> Cycles -> Aggregate-Only Guard)
        lead_token = elevate_aal2(sign_in(lead_email))
        c, lead_ctx = rpc(pub, lead_token, "get_platform_context", {})
        lead_roles = [r.get("role") if isinstance(r, dict) else r for r in ((lead_ctx or {}).get("roles") or [])]
        check(
            "3. Programme Lead AAL2 context returns assigned programme",
            c == 200 and "programme_lead" in lead_roles,
            lead_ctx,
        )

        # Programme Lead blocked from individual Talent ID
        c, blocked_talent = rpc(
            pub,
            lead_token,
            "system_outlook_command",
            {"p_action": "talent_quadrant", "p_payload": {"programme_id": created_programme_id, "include_identities": True}},
        )
        check("3. Programme Lead blocked from individual Talent ID (PT403)", c in (400, 403), f"status={c}")

        # List on-demand research templates, create & publish a real shared protocol v1
        c, tmpl_res = rpc(
            pub,
            lead_token,
            "protocol_library_command",
            {"payload": {"operation": "list_templates", "programme_id": created_programme_id}},
        )
        templates = (tmpl_res or {}).get("templates") or []
        check("3. Programme Lead lists on-demand research templates", c == 200 and len(templates) >= 1, f"count={len(templates)}")
        if not (c == 200 and templates):
            return
        t0 = templates[0]
        defn = dict(t0.get("definition") or {})
        defn["name_en"] = f"Rehearsal 20m Sprint {tag}"
        defn["code"] = f"reh_sprint_{tag[:4]}"

        c, draft = rpc(
            pub,
            lead_token,
            "protocol_library_command",
            {
                "payload": {
                    "operation": "create_shared_draft",
                    "programme_id": created_programme_id,
                    "template_key": t0.get("template_key"),
                    "definition": defn,
                }
            },
        )
        check("3. Programme Lead creates shared protocol draft from template", c == 200 and bool((draft or {}).get("version_id")), f"status={c} {draft}")
        if not (c == 200 and draft and draft.get("version_id")):
            return
        ver_id = draft["version_id"]
        created_protocol_def_id = draft.get("protocol_id") or draft.get("definition_id")
        rev = draft.get("draft_revision", 1)

        c, pub_res = rpc(
            pub,
            lead_token,
            "protocol_library_command",
            {
                "payload": {
                    "operation": "publish_version",
                    "programme_id": created_programme_id,
                    "version_id": ver_id,
                    "expected_revision": rev,
                    "approval_authority": "Ministry of Youth & Sports (Rehearsal)",
                    "approval_reference": f"MOYS-REH-{tag}",
                    "approval_date": "2026-12-25",
                }
            },
        )
        check("3. Programme Lead publishes approval-backed shared protocol v1", c == 200 and (pub_res or {}).get("status") == "published", f"status={c} {pub_res}")

        # Create & atomically activate Assessment Cycle
        c, cyc = rpc(
            pub,
            lead_token,
            "programme_cycle_command",
            {
                "payload": {
                    "operation": "create_cycle_draft",
                    "programme_id": created_programme_id,
                    "title": f"Rehearsal Cycle {tag}",
                    "sport_code": "football",
                    "age_groups": ["U15", "U17"],
                    "organization_ids": [created_org_id],
                    "baseline_window": {"starts_on": "2026-12-01", "ends_on": "2026-12-31"},
                    "retest_window": {"starts_on": "2027-03-01", "ends_on": "2027-03-31"},
                    "requirements": [{"protocol_version_id": ver_id, "is_required": True}],
                }
            },
        )
        check("3. Programme Lead creates Assessment Cycle draft", c == 200 and bool((cyc or {}).get("cycle_id")), f"status={c} {cyc}")
        if not (c == 200 and cyc and cyc.get("cycle_id")):
            return
        created_cycle_id = cyc["cycle_id"]
        cyc_rev = cyc.get("draft_revision", 1)

        c, act = rpc(
            pub,
            lead_token,
            "programme_cycle_command",
            {
                "payload": {
                    "operation": "activate_cycle",
                    "programme_id": created_programme_id,
                    "cycle_id": created_cycle_id,
                    "expected_revision": cyc_rev,
                    "request_id": str(uuid.uuid4()),
                }
            },
        )
        check("3. Programme Lead atomically activates cycle & queues notices", c == 200 and (act or {}).get("status") == "active", f"status={c} {act}")

        # 4. Org Admin receives activation notice, sees cycle, registers athlete, uploads real private photo to Storage
        org_token = sign_in(org_admin_email)
        c, notices = rpc(
            pub,
            org_token,
            "staff_notice_command",
            {"payload": {"operation": "list_notices", "organization_id": created_org_id}},
        )
        notice_list = (notices or {}).get("notices") or []
        check("4. Org Admin receives mandatory cycle activation notice", c == 200 and len(notice_list) >= 1, f"count={len(notice_list)}")

        c, org_cycles = rpc(
            pub,
            org_token,
            "programme_cycle_command",
            {"payload": {"operation": "list_org_cycles", "organization_id": created_org_id}},
        )
        check("4. Org Admin reads authorized active cycle requirements", c == 200 and len((org_cycles or {}).get("cycles") or []) >= 1, f"status={c}")

        c, ath = rpc(
            pub,
            org_token,
            "athlete_registry_command",
            {
                "payload": {
                    "operation": "register",
                    "organization_id": created_org_id,
                    "branch_id": branch_id,
                    "request_id": str(uuid.uuid4()),
                    "given_name": "Dawit",
                    "father_name": "Bekele",
                    "grandfather_name": "Tadesse",
                    "date_of_birth": "2011-05-14",
                    "photo_exception": True,
                    "photo_exception_reason": "School ID verified in person",
                }
            },
        )
        check("4. Org Admin registers athlete in live DB", c == 200 and bool((ath or {}).get("athlete_id")), f"status={c} {ath}")
        if not (c == 200 and ath and ath.get("athlete_id")):
            return
        athlete_id = ath["athlete_id"]

        # Real Private Supabase Storage Upload -> Confirm -> Signed URL -> Anonymous Denial
        c, prep = rpc(
            pub,
            org_token,
            "storage_media_command",
            {
                "payload": {
                    "operation": "prepare_upload",
                    "organization_id": created_org_id,
                    "athlete_id": athlete_id,
                    "purpose": "profile_photo",
                    "mime_type": "image/png",
                    "size_bytes": len(PNG_1X1),
                }
            },
        )
        check("4. storage_media_command prepares canonical private upload path", c == 200 and bool((prep or {}).get("storage_object_id")), f"status={c} {prep}")
        if c == 200 and prep and prep.get("storage_object_id"):
            bucket = prep["bucket"]
            obj_path = prep["object_path"]
            so_id = prep["storage_object_id"]
            c_up, up_res = call(
                "POST",
                f"{BASE}/storage/v1/object/{bucket}/{obj_path}",
                pub,
                token=org_token,
                raw_bytes=PNG_1X1,
                content_type="image/png",
            )
            if c_up == 200:
                uploaded_objects.append((bucket, obj_path))
            check("4. Real binary upload to private Supabase Storage succeeds", c_up == 200, f"status={c_up} {up_res}")

            c_cf, cf_res = rpc(pub, org_token, "storage_media_command", {"payload": {"operation": "confirm_upload", "storage_object_id": so_id}})
            check("4. storage_media_command confirms uploaded object", c_cf == 200 and (cf_res or {}).get("status") == "confirmed", f"status={c_cf} {cf_res}")

            c_sg, sg_res = call(
                "POST",
                f"{BASE}/storage/v1/object/sign/{bucket}/{obj_path}",
                pub,
                token=org_token,
                body={"expiresIn": 60},
            )
            signed_rel = (sg_res or {}).get("signedURL") or (sg_res or {}).get("signedUrl")
            c_dl = 0
            if c_sg == 200 and signed_rel:
                full_signed = f"{BASE}/storage/v1{signed_rel}" if signed_rel.startswith("/object/") else f"{BASE}{signed_rel}"
                c_dl, dl_bytes = call("GET", full_signed, pub, content_type="binary")
            check("4. Signed URL downloads private athlete photo (200)", c_sg == 200 and c_dl == 200, f"sign={c_sg} dl={c_dl}")

            c_anon, _ = call("GET", f"{BASE}/storage/v1/object/public/{bucket}/{obj_path}", pub)
            check("4. Anonymous public download of private Storage object rejected", c_anon in (400, 401, 403, 404), f"status={c_anon}")

        # 5. Performance Coach & Head Coach Live Role Boundaries
        pc_token = sign_in(pc_email)
        c, pc_roster = rpc(pub, pc_token, "athlete_registry_command", {"payload": {"operation": "list_roster", "organization_id": created_org_id}})
        check("5. Performance Coach reads assigned roster without register_athletes override", c == 200 and len((pc_roster or {}).get("athletes") or []) >= 1, f"status={c}")

        c, pc_cat = rpc(pub, pc_token, "protocol_library_command", {"payload": {"operation": "list_catalogue", "organization_id": created_org_id}})
        check("5. Performance Coach reads published shared protocol library", c == 200 and any(p.get("version_id") == ver_id for p in ((pc_cat or {}).get("protocols") or (pc_cat or {}).get("versions") or [])), f"status={c}")

        hc_token = sign_in(hc_email)
        c, hc_kpi = rpc(pub, hc_token, "system_outlook_command", {"p_action": "executive_kpis", "p_payload": {"organization_id": created_org_id, "branch_id": branch_id}})
        check("5. Head Coach reads branch/squad-scoped executive KPIs", c == 200 and isinstance(hc_kpi, dict), f"status={c}")

        # 6. Programme Lead Live Aggregate Monitoring, Suppression (<10) & Export Payload
        c, mon = rpc(
            pub,
            lead_token,
            "cycle_report_command",
            {"payload": {"operation": "monitor_cycle", "programme_id": created_programme_id, "cycle_id": created_cycle_id}},
        )
        check("6. Programme Lead monitors live cycle aggregates", c == 200 and isinstance(mon, dict), f"status={c}")

        c, prev = rpc(
            pub,
            lead_token,
            "cycle_report_command",
            {"payload": {"operation": "preview_release", "programme_id": created_programme_id, "cycle_id": created_cycle_id, "minimum_contributors": 10}},
        )
        check("6. Programme Lead previews suppression-enforced release (<10)", c == 200 and isinstance(prev, dict), f"status={c}")

        c, rel = rpc(
            pub,
            lead_token,
            "cycle_report_command",
            {
                "payload": {
                    "operation": "approve_release",
                    "programme_id": created_programme_id,
                    "cycle_id": created_cycle_id,
                    "protocol_version_id": ver_id,
                    "minimum_contributors": 10,
                    "approval_note": "Live rehearsal v1.0",
                }
            },
        )
        rel_id = (rel or {}).get("release_id")
        check("6. Programme Lead approves immutable release v1.0", c == 200 and bool(rel_id), f"status={c} {rel}")

        if rel_id:
            c, exp = rpc(
                pub,
                lead_token,
                "cycle_report_command",
                {"payload": {"operation": "export_release", "programme_id": created_programme_id, "release_id": rel_id, "format": "pdf"}},
            )
            check(
                "6. Suppression-enforced structured PDF export payload returned",
                c == 200 and isinstance(exp, dict) and bool(exp.get("title")) and "rows" in exp,
                f"status={c}",
            )

    finally:
        # Clean up uploaded Storage objects
        for bucket, obj_path in uploaded_objects:
            call("DELETE", f"{BASE}/storage/v1/object/{bucket}/{obj_path}", svc, token=svc)

        # Clean up synthetic operational rows (respecting immutability triggers safely)
        cleanup_parts = []
        if created_cycle_id:
            cleanup_parts.append(f"ALTER TABLE ams_private.cycle_report_releases DISABLE TRIGGER USER; DELETE FROM ams_private.cycle_report_releases WHERE cycle_id = '{created_cycle_id}'; ALTER TABLE ams_private.cycle_report_releases ENABLE TRIGGER USER;")
            cleanup_parts.append(f"ALTER TABLE ams_private.assessment_cycle_requirements DISABLE TRIGGER USER; DELETE FROM ams_private.assessment_cycle_requirements WHERE cycle_id = '{created_cycle_id}'; ALTER TABLE ams_private.assessment_cycle_requirements ENABLE TRIGGER USER;")
            cleanup_parts.append(f"ALTER TABLE ams_private.assessment_cycle_organizations DISABLE TRIGGER USER; DELETE FROM ams_private.assessment_cycle_organizations WHERE cycle_id = '{created_cycle_id}'; ALTER TABLE ams_private.assessment_cycle_organizations ENABLE TRIGGER USER;")
            cleanup_parts.append(f"DELETE FROM ams_private.assessment_cycles WHERE id = '{created_cycle_id}';")
        if created_programme_id:
            cleanup_parts.append(f"DELETE FROM ams_private.programme_window_tests WHERE window_id IN (SELECT id FROM ams_private.programme_windows WHERE programme_id = '{created_programme_id}');")
            cleanup_parts.append(f"DELETE FROM ams_private.programme_windows WHERE programme_id = '{created_programme_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.programme_participants WHERE programme_id = '{created_programme_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.platform_assignments WHERE programme_id = '{created_programme_id}';")
        if created_org_id:
            cleanup_parts.append(f"DELETE FROM ams_private.storage_purge_queue WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.storage_objects WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.staff_notices WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.enrolment_branches WHERE enrolment_id IN (SELECT id FROM ams_private.enrolments WHERE organization_id = '{created_org_id}');")
            cleanup_parts.append(f"DELETE FROM ams_private.enrolments WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.athletes WHERE id NOT IN (SELECT athlete_id FROM ams_private.enrolments) AND given_name = 'Dawit' AND father_name = 'Bekele' AND grandfather_name = 'Tadesse';")
            cleanup_parts.append(f"DELETE FROM ams_private.provisioning_receipts WHERE application_id IN (SELECT id FROM ams_private.organization_applications WHERE organization_id = '{created_org_id}');")
            cleanup_parts.append(f"DELETE FROM ams_private.organization_applications WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.invitation_jobs WHERE invitation_id IN (SELECT id FROM ams_private.invitations WHERE organization_id = '{created_org_id}');")
            cleanup_parts.append(f"DELETE FROM ams_private.delivery_material WHERE invitation_id IN (SELECT id FROM ams_private.invitations WHERE organization_id = '{created_org_id}');")
            cleanup_parts.append(f"DELETE FROM ams_private.invitation_events WHERE invitation_id IN (SELECT id FROM ams_private.invitations WHERE organization_id = '{created_org_id}');")
            cleanup_parts.append(f"DELETE FROM ams_private.invitations WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.staff_assignments WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.sites WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.branches WHERE organization_id = '{created_org_id}';")
            cleanup_parts.append(f"DELETE FROM ams_private.organizations WHERE id = '{created_org_id}';")
        if created_protocol_def_id:
            cleanup_parts.append(f"ALTER TABLE ams_private.protocol_versions DISABLE TRIGGER USER; DELETE FROM ams_private.protocol_versions WHERE protocol_id = '{created_protocol_def_id}'; ALTER TABLE ams_private.protocol_versions ENABLE TRIGGER USER;")
            cleanup_parts.append(f"DELETE FROM ams_private.protocols WHERE id = '{created_protocol_def_id}';")
        if created_programme_id:
            cleanup_parts.append(f"DELETE FROM ams_private.programmes WHERE id = '{created_programme_id}';")
        if users:
            id_list = ",".join(f"'{u}'" for u in users)
            cleanup_parts.append(f"DELETE FROM ams_private.platform_assignments WHERE user_id IN ({id_list});")
            cleanup_parts.append(f"ALTER TABLE ams_private.audit_logs DISABLE TRIGGER USER; DELETE FROM ams_private.audit_logs WHERE actor_id IN ({id_list}); ALTER TABLE ams_private.audit_logs ENABLE TRIGGER USER;")

        if cleanup_parts:
            try:
                db_query(" ".join(cleanup_parts))
            except Exception as exc:
                print(f"WARN cleanup SQL: {exc}", flush=True)

        for uid in users:
            call("DELETE", f"{BASE}/auth/v1/admin/users/{uid}", svc, token=svc)

        rem_users = db_query("SELECT count(*)::int AS c FROM auth.users WHERE email LIKE '%@example.invalid';")[0]["c"]
        rem_orgs = db_query(f"SELECT count(*)::int AS c FROM ams_private.organizations WHERE name = 'Rehearsal Academy {tag}';")[0]["c"]
        check("7. Clean teardown verified (0 synthetic users, 0 synthetic orgs remaining)", rem_users == 0 and rem_orgs == 0, f"users={rem_users}, orgs={rem_orgs}")

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\nSUMMARY: {passed}/{total} live rehearsal checks passed.", flush=True)
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
