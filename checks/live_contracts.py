"""Execute contracts/rpc-boundaries.json against a disposable PostgreSQL 18 cluster."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
CONTRACT_PATH = ROOT / "contracts" / "rpc-boundaries.json"
MIGRATIONS_DIR = ROOT / "supabase" / "migrations"
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
IDENT_RE = re.compile(r"^[a-z_][a-z0-9_]*$")
SQLSTATE_RE = re.compile(r"^[A-Z0-9]{5}$")
VALID_ACTORS = {"org_admin", "branch_mgr", "coach", "org_b_admin", "sysadmin_aal2", "sysadmin_aal1"}
VALID_READY_IN = {"main", "PR-7"}


def validate_request_against_schema(bid: str, req: dict, schema: dict) -> list[str]:
    errors: list[str] = []
    nullable = set(schema.get("nullable_keys", []))
    for rk in schema.get("required_keys", []):
        if rk not in req:
            errors.append(f"{bid}: request missing required key {rk!r}")
        elif req[rk] is None and rk not in nullable:
            errors.append(f"{bid}: request.{rk} must be non-null")
    for fk in schema.get("forbidden_keys", []):
        if fk in req:
            errors.append(f"{bid}: request contains forbidden legacy key {fk!r}")
    for ek, allowed in schema.get("enum_values", {}).items():
        if ek in req and req[ek] not in allowed:
            errors.append(f"{bid}: request.{ek}={req[ek]!r} not in {allowed!r}")
    for cond in schema.get("conditional_required", []):
        if_key = cond.get("if_key")
        if if_key in req and req[if_key] in cond.get("in", []):
            for rk in cond.get("require_keys", []):
                if rk not in req or req[rk] is None or req[rk] == "":
                    errors.append(
                        f"{bid}: request.{rk} required when {if_key}={req[if_key]!r}"
                    )
    nested = schema.get("nested_item_schema")
    if isinstance(nested, dict):
        arr = req.get(nested.get("array_key"))
        if not isinstance(arr, list) or not arr:
            errors.append(f"{bid}: nested array {nested.get('array_key')!r} must be non-empty")
        else:
            for row_i, row in enumerate(arr):
                if not isinstance(row, dict):
                    errors.append(f"{bid}: row[{row_i}] must be an object")
                    continue
                for rk in nested.get("required_keys", []):
                    if rk not in row or row[rk] is None:
                        errors.append(f"{bid}: row[{row_i}] missing required key {rk!r}")
                for fk in nested.get("forbidden_keys", []):
                    if fk in row:
                        errors.append(f"{bid}: row[{row_i}] contains forbidden key {fk!r}")
    return errors


def validate_contract_schema(doc: dict) -> list[str]:
    errors: list[str] = []
    if doc.get("version") != 1:
        errors.append("version must equal 1")
    entities = doc.get("entities")
    if not isinstance(entities, dict) or not entities:
        errors.append("entities must be a non-empty object")
    else:
        for k, v in entities.items():
            if not isinstance(v, str) or not UUID_RE.match(v):
                errors.append(f"entity {k} must be a lowercase UUID string")
    boundaries = doc.get("boundaries")
    if not isinstance(boundaries, list) or not boundaries:
        errors.append("boundaries must be a non-empty list")
        return errors
    seen_ids: set[str] = set()
    for idx, b in enumerate(boundaries):
        bid = b.get("id")
        if not isinstance(bid, str) or not bid or bid in seen_ids:
            errors.append(f"boundary[{idx}] has missing or duplicate id")
            continue
        seen_ids.add(bid)
        rpc = b.get("rpc")
        op = b.get("operation")
        if not isinstance(rpc, str) or not IDENT_RE.match(rpc):
            errors.append(f"{bid}: invalid rpc identifier {rpc!r}")
        if not isinstance(op, str) or not IDENT_RE.match(op):
            errors.append(f"{bid}: invalid operation identifier {op!r}")
        if b.get("actor") not in VALID_ACTORS:
            errors.append(f"{bid}: invalid actor {b.get('actor')!r}")
        if b.get("backend_ready_in") not in VALID_READY_IN:
            errors.append(f"{bid}: invalid backend_ready_in {b.get('backend_ready_in')!r}")
        req = b.get("request")
        schema = b.get("request_schema")
        if not isinstance(req, dict) or not isinstance(schema, dict):
            errors.append(f"{bid}: request and request_schema must be objects")
            continue
        if req.get("operation") != op:
            errors.append(f"{bid}: request.operation must equal boundary.operation")
        errors.extend(validate_request_against_schema(bid, req, schema))
        exp = b.get("expect")
        if not isinstance(exp, dict) or exp.get("status") not in {"ok", "error"}:
            errors.append(f"{bid}: expect.status must be 'ok' or 'error'")
        if "sequence" in b:
            seq = b["sequence"]
            if not isinstance(seq, list) or not seq:
                errors.append(f"{bid}: sequence must be a non-empty list")
            else:
                seen_steps: set[str] = set()
                for si, step in enumerate(seq):
                    sname = step.get("name")
                    if not isinstance(sname, str) or not IDENT_RE.match(sname) or sname in seen_steps:
                        errors.append(f"{bid}: sequence[{si}] invalid or duplicate step name")
                    seen_steps.add(str(sname))
                    if step.get("actor") not in VALID_ACTORS:
                        errors.append(f"{bid}.{sname}: invalid actor {step.get('actor')!r}")
                    if not isinstance(step.get("rpc"), str) or not IDENT_RE.match(step["rpc"]):
                        errors.append(f"{bid}.{sname}: invalid rpc {step.get('rpc')!r}")
                    if not isinstance(step.get("request"), dict) or not isinstance(step.get("expect"), dict):
                        errors.append(f"{bid}.{sname}: request and expect must be objects")
        for ni, neg in enumerate(b.get("negative_cases", [])):
            if not isinstance(neg, dict):
                errors.append(f"{bid}: negative_cases[{ni}] must be an object")
                continue
            if not isinstance(neg.get("name"), str) or not neg["name"]:
                errors.append(f"{bid}: negative_cases[{ni}] missing name")
            if neg.get("actor") not in VALID_ACTORS:
                errors.append(f"{bid}: negative_cases[{ni}] invalid actor {neg.get('actor')!r}")
            if not isinstance(neg.get("request"), dict):
                errors.append(f"{bid}: negative_cases[{ni}] request must be an object")
            sqlst = neg.get("expect_sqlstate")
            if not isinstance(sqlst, str) or not SQLSTATE_RE.match(sqlst):
                errors.append(f"{bid}: negative_cases[{ni}] invalid expect_sqlstate {sqlst!r}")
    return errors


def build_seed_sql(e: dict) -> str:
    repl_ref = (
        f"athlete-photos/{e['org_a_id']}/{e['athlete_id']}/photo_replacement/"
        f"{e['storage_repl_obj_id']}.jpg"
    )
    return f"""
insert into auth.users(id, email, email_confirmed_at) values
  ('{e['org_admin_id']}', 'orgadmin@contracts.test', now()),
  ('{e['branch_mgr_id']}', 'branchmgr@contracts.test', now()),
  ('{e['coach_id']}', 'coach@contracts.test', now()),
  ('{e['org_b_admin_id']}', 'orgbadmin@contracts.test', now()),
  ('{e['sysadmin_id']}', 'sysadmin@contracts.test', now());
insert into auth.sessions(id, user_id) select id, id from auth.users;
insert into auth.mfa_factors(user_id, status, factor_type) values
  ('{e['sysadmin_id']}', 'verified', 'totp');

insert into ams_private.platform_assignments(user_id, role, programme_id) values
  ('{e['sysadmin_id']}', 'system_administrator', null);

insert into ams_private.organizations(id, name, active) values
  ('{e['org_a_id']}', 'Contract Org A', true),
  ('{e['org_b_id']}', 'Contract Org B', true);

insert into ams_private.branches(id, organization_id, name, district) values
  ('{e['branch_a1_id']}', '{e['org_a_id']}', 'Bole Branch', 'Bole'),
  ('{e['branch_a2_id']}', '{e['org_a_id']}', 'Yeka Branch', 'Yeka'),
  ('{e['branch_b1_id']}', '{e['org_b_id']}', 'Kirkos Branch', 'Kirkos');

update ams_private.organizations set default_branch_id = '{e['branch_a1_id']}' where id = '{e['org_a_id']}';
update ams_private.organizations set default_branch_id = '{e['branch_b1_id']}' where id = '{e['org_b_id']}';

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions) values
  ('{e['org_admin_id']}', '{e['org_a_id']}', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations','approve_corrections']),
  ('{e['branch_mgr_id']}', '{e['org_a_id']}', '{e['branch_a1_id']}', 'branch_manager', array['entry','register_athletes']),
  ('{e['coach_id']}', '{e['org_a_id']}', '{e['branch_a1_id']}', 'performance_coach', array['entry']),
  ('{e['org_b_admin_id']}', '{e['org_b_id']}', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

-- Three athletes across Branch A1, Branch A2, and Org B to verify strict scope & tenant isolation
insert into ams_private.athletes(id, ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref) values
  ('{e['athlete_id']}', 'AMS-CTR001', 'Abebe', 'Tilahun', 'Kebede', date '2009-04-12', 'verified', 'initial-photo.jpg'),
  ('{e['athlete_a2_id']}', 'AMS-CTR002', 'YekaOther', 'Girma', 'Tadesse', date '2010-06-18', 'verified', 'yeka-photo.jpg'),
  ('{e['athlete_b_id']}', 'AMS-CTR003', 'OrgBOther', 'Desta', 'Alemu', date '2010-08-25', 'verified', 'orgb-photo.jpg');

begin;
insert into ams_private.enrolments(id, organization_id, athlete_ref, athlete_id, status) values
  ('{e['enrolment_a_id']}', '{e['org_a_id']}', '{e['athlete_id']}', '{e['athlete_id']}', 'active'),
  ('{e['enrolment_a2_id']}', '{e['org_a_id']}', '{e['athlete_a2_id']}', '{e['athlete_a2_id']}', 'active'),
  ('{e['enrolment_b_id']}', '{e['org_b_id']}', '{e['athlete_b_id']}', '{e['athlete_b_id']}', 'active');
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary, starts_at) values
  ('{e['org_a_id']}', '{e['enrolment_a_id']}', '{e['branch_a1_id']}', true, '2026-01-01'::timestamptz),
  ('{e['org_a_id']}', '{e['enrolment_a2_id']}', '{e['branch_a2_id']}', true, '2026-01-01'::timestamptz),
  ('{e['org_b_id']}', '{e['enrolment_b_id']}', '{e['branch_b1_id']}', true, '2026-01-01'::timestamptz);
commit;

-- Active assessment consents and cross_org_sharing consent in Org B for transfer test
insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by) values
  ('{e['org_a_id']}', '{e['athlete_id']}', 'assessment', 'granted', 'in_person_guardian', 'Tilahun Kebede', 'v1.0', '{e['org_admin_id']}'),
  ('{e['org_a_id']}', '{e['athlete_id']}', 'optional_media', 'granted', 'in_person_guardian', 'Tilahun Kebede', 'v1.0', '{e['org_admin_id']}'),
  ('{e['org_a_id']}', '{e['athlete_a2_id']}', 'assessment', 'granted', 'in_person_guardian', 'Girma Tadesse', 'v1.0', '{e['org_admin_id']}'),
  ('{e['org_b_id']}', '{e['athlete_id']}', 'cross_org_sharing', 'granted', 'in_person_guardian', 'Tilahun Kebede', 'v1.0', '{e['org_b_admin_id']}');

-- Confirmed storage object, initial photo evidence, and pending photo replacement
insert into ams_private.storage_objects(
  id, organization_id, branch_id, athlete_id, bucket_id, purpose, object_path,
  mime_type, declared_size_bytes, stored_size_bytes, status, requested_by, confirmed_by, confirmed_at, upload_expires_at
) values (
  '{e['storage_repl_obj_id']}', '{e['org_a_id']}', '{e['branch_a1_id']}', '{e['athlete_id']}',
  'athlete-photos', 'photo_replacement',
  '{e['org_a_id']}/{e['athlete_id']}/photo_replacement/{e['storage_repl_obj_id']}.jpg',
  'image/jpeg', 12000, 12000, 'confirmed', '{e['org_admin_id']}', '{e['org_admin_id']}', now(), now() + interval '1 hour'
);

insert into ams_private.evidence_files(id, organization_id, athlete_id, evidence_kind, file_ref, is_current) values
  ('{e['evidence_photo_id']}', '{e['org_a_id']}', '{e['athlete_id']}', 'profile_photo', 'initial-photo.jpg', true);

insert into ams_private.photo_replacements(id, organization_id, athlete_id, previous_file_id, proposed_file_ref, status, requested_by) values
  ('{e['replacement_id']}', '{e['org_a_id']}', '{e['athlete_id']}', '{e['evidence_photo_id']}', '{repl_ref}', 'pending', '{e['org_admin_id']}');

-- Two pre-staged roster import batches: one in Branch A1 and one in Branch A2
insert into ams_private.roster_import_batches(id, organization_id, request_id, source_calendar, created_by) values
  ('{e['roster_batch_id']}', '{e['org_a_id']}', '90000000-0000-4000-8000-000000000590', 'gregorian', '{e['org_admin_id']}'),
  ('{e['roster_batch_a2_id']}', '{e['org_a_id']}', '90000000-0000-4000-8000-000000000589', 'gregorian', '{e['org_admin_id']}');
insert into ams_private.roster_import_rows(
  batch_id, organization_id, row_number, given_name, father_name, grandfather_name,
  date_of_birth, branch_id, sport_code, photo_ref, photo_exception, consent_recorded, validation_status
) values
  ('{e['roster_batch_id']}', '{e['org_a_id']}', 1, 'Dawit', 'Bekele', 'Alemu',
   date '2011-08-22', '{e['branch_a1_id']}', 'football', 'dawit.jpg', false, true, 'ready'),
  ('{e['roster_batch_a2_id']}', '{e['org_a_id']}', 1, 'YekaStagedOnly', 'Desta', 'Haile',
   date '2011-09-10', '{e['branch_a2_id']}', 'football', 'yeka.jpg', false, true, 'ready');

-- Pre-seeded escalated transfer for list_escalations
insert into ams_private.transfer_requests(
  id, request_id, athlete_id, from_organization_id, from_enrolment_id,
  to_organization_id, to_branch_id, kind, status, notified_at, deadline_at, escalated_at, requested_by
) values (
  '{e['escalated_transfer_id']}', '90000000-0000-4000-8000-000000000595', '{e['athlete_id']}',
  '{e['org_a_id']}', '{e['enrolment_a_id']}', '{e['org_b_id']}', '{e['branch_b1_id']}',
  'transfer', 'escalated', now() - interval '80 hours', now() - interval '8 hours', now() - interval '7 hours', '{e['org_b_admin_id']}'
);

-- Protocol, event, roster (both restricted athlete_id and unrestricted athlete_a2_id), results, and late sync review
insert into ams_private.protocols(id, scope, organization_id, source_key, name_en, name_am, category, created_by) values
  ('{e['protocol_id']}', 'local', '{e['org_a_id']}', 'ctr_sprint_20m', '20m Sprint', '20ሜ ሩጫ', 'speed', '{e['org_admin_id']}');
insert into ams_private.protocol_versions(
  id, protocol_id, version_number, status, purpose, apparatus, instructions_en, instructions_am,
  reporting_designated, scoring_rule, improvement_direction, designated_metric, measurement_method, metrics_schema,
  published_by, published_at
) values (
  '{e['protocol_version_id']}', '{e['protocol_id']}', 1, 'published', 'Speed', 'Gates', 'Sprint', 'ሩጥ',
  false, 'minimum', 'lower_is_better', 'time_s', 'timing_gate', '[{{"code":"time_s","unit":"s"}}]'::jsonb,
  '{e['org_admin_id']}', now()
);

insert into ams_private.assessment_events(id, organization_id, branch_id, title, event_date, mode, lead_user_id, status, created_by) values
  ('{e['event_id']}', '{e['org_a_id']}', '{e['branch_a1_id']}', 'Contract Test Event', date '2026-11-20', 'solo', '{e['org_admin_id']}', 'open', '{e['org_admin_id']}');
insert into ams_private.event_protocols(id, event_id, protocol_version_id, station_name, assigned_coach_id) values
  ('{e['event_protocol_id']}', '{e['event_id']}', '{e['protocol_version_id']}', 'Sprint Lane', '{e['org_admin_id']}');
insert into ams_private.event_roster(event_id, organization_id, enrolment_id, athlete_id, attendance, updated_by) values
  ('{e['event_id']}', '{e['org_a_id']}', '{e['enrolment_a_id']}', '{e['athlete_id']}', 'present', '{e['org_admin_id']}'),
  ('{e['event_id']}', '{e['org_a_id']}', '{e['enrolment_a2_id']}', '{e['athlete_a2_id']}', 'present', '{e['org_admin_id']}');

insert into ams_private.performance_results(
  id, organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id,
  metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible
) values
  ('{e['result_id']}', '{e['org_a_id']}', '{e['athlete_id']}', '{e['enrolment_a_id']}',
   date '2026-11-18', 'ctr_sprint_20m', '1', '{e['protocol_version_id']}',
   'time_s', 3.25, 's', 'timing_gate', 'event', true, now(), false),
  (gen_random_uuid(), '{e['org_a_id']}', '{e['athlete_a2_id']}', '{e['enrolment_a2_id']}',
   date '2026-11-18', 'ctr_sprint_20m', '1', '{e['protocol_version_id']}',
   'time_s', 3.95, 's', 'timing_gate', 'event', true, now(), false),
  (gen_random_uuid(), '{e['org_b_id']}', '{e['athlete_b_id']}', '{e['enrolment_b_id']}',
   date '2026-11-18', 'ctr_sprint_20m', '1', '{e['protocol_version_id']}',
   'time_s', 3.80, 's', 'timing_gate', 'event', true, now(), false);

insert into ams_private.late_sync_reviews(id, event_id, event_protocol_id, enrolment_id, request_id, submitted_by, payload, submitted_at) values
  ('{e['late_review_id']}', '{e['event_id']}', '{e['event_protocol_id']}', '{e['enrolment_a_id']}',
   '90000000-0000-4000-8000-000000000596', '{e['coach_id']}', '{{"readings":{{"time_s":3.21}}}}'::jsonb, now());

-- Active injury episodes across Branch A1, Branch A2, and Org B with clinical details that MUST stay concealed
insert into ams_private.injury_episodes(
  id, organization_id, enrolment_id, athlete_id, episode_label, body_area, restricted_details, onset_date, status, created_by
) values
  ('{e['episode_id']}', '{e['org_a_id']}', '{e['enrolment_a_id']}', '{e['athlete_id']}',
   'Ankle Recovery', 'Right ankle', 'Confidential physio diagnosis: Grade 1 ATFL sprain', date '2026-11-10', 'active', '{e['org_admin_id']}'),
  ('{e['episode_a2_id']}', '{e['org_a_id']}', '{e['enrolment_a2_id']}', '{e['athlete_a2_id']}',
   'Yeka Knee', 'Left knee', 'Yeka clinical secret', date '2026-11-11', 'active', '{e['org_admin_id']}'),
  ('{e['episode_b_id']}', '{e['org_b_id']}', '{e['enrolment_b_id']}', '{e['athlete_b_id']}',
   'OrgB Shoulder', 'Left shoulder', 'OrgB clinical secret', date '2026-11-12', 'active', '{e['org_b_admin_id']}');
insert into ams_private.participation_restrictions(
  organization_id, athlete_id, episode_id, scope_kind, target_code, active, reason, recorded_by
) values
  ('{e['org_a_id']}', '{e['athlete_id']}', '{e['episode_id']}', 'category', 'speed', true, 'Protective speed hold', '{e['org_admin_id']}');
"""


def actor_sql_prefix(actor: str, entities: dict) -> str:
    actor_map = {
        "org_admin": (entities["org_admin_id"], '{"aal":"aal1"}'),
        "branch_mgr": (entities["branch_mgr_id"], '{"aal":"aal1"}'),
        "coach": (entities["coach_id"], '{"aal":"aal1"}'),
        "org_b_admin": (entities["org_b_admin_id"], '{"aal":"aal1"}'),
        "sysadmin_aal2": (entities["sysadmin_id"], '{"aal":"aal2","amr":[{"method":"totp"}]}'),
        "sysadmin_aal1": (entities["sysadmin_id"], '{"aal":"aal1"}'),
    }
    uid, claims = actor_map[actor]
    return (
        "set local role authenticated;\n"
        f"perform set_config('request.jwt.claim.sub', '{uid}', true);\n"
        f"perform set_config('test.claims', '{claims}', true);\n"
    )


def get_nested(obj: object, dotted: str) -> tuple[bool, object]:
    cur = obj
    for part in dotted.split("."):
        if isinstance(cur, list) and part.isdigit():
            idx = int(part)
            if idx < 0 or idx >= len(cur):
                return (False, None)
            cur = cur[idx]
        elif isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return (False, None)
    return (True, cur)


def resolve_refs(value: object, saved: dict[str, dict]) -> object:
    if isinstance(value, str) and value.startswith("$") and "." in value:
        step_name, path = value[1:].split(".", 1)
        if step_name in saved:
            found, resolved = get_nested(saved[step_name], path)
            if found:
                return resolved
        return value
    if isinstance(value, dict):
        return {k: resolve_refs(v, saved) for k, v in value.items()}
    if isinstance(value, list):
        return [resolve_refs(v, saved) for v in value]
    return value


def run_psql(psql: list[str], env: dict, sql: str, label: str) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        psql, input=sql, text=True, encoding="utf-8", env=env,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"psql failed during {label} (exit {proc.returncode}):\n{proc.stderr}")
    return proc


def encode_payload_sql(payload: dict) -> str:
    b64 = base64.b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
    return f"convert_from(decode('{b64}', 'base64'), 'UTF8')::jsonb"


def build_rpc_block(actor: str, rpc: str, payload: dict, entities: dict, tag: str) -> str:
    if not IDENT_RE.match(rpc):
        raise ValueError(f"Invalid RPC identifier: {rpc!r}")
    return f"""
do $contract$
declare
  v_out jsonb;
begin
  {actor_sql_prefix(actor, entities)}
  execute format('select public.%I($1)', '{rpc}') into v_out using {encode_payload_sql(payload)};
  raise notice 'CONTRACT_RES:{tag}=%', jsonb_build_object('ok', true, 'data', v_out);
exception when others then
  raise notice 'CONTRACT_RES:{tag}=%', jsonb_build_object('ok', false, 'sqlstate', sqlstate, 'message', sqlerrm);
end $contract$;
"""


def parse_results(stderr: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for line in stderr.splitlines():
        idx = line.find("CONTRACT_RES:")
        if idx != -1:
            rest = line[idx + len("CONTRACT_RES:"):]
            tag, _, raw_json = rest.partition("=")
            out[tag] = json.loads(raw_json)
    return out


def run_rpc(psql: list[str], env: dict, actor: str, rpc: str, payload: dict, entities: dict,
            replay: bool = False) -> tuple[dict, dict | None]:
    blocks = ["begin;", build_rpc_block(actor, rpc, payload, entities, "first")]
    if replay:
        blocks.append(build_rpc_block(actor, rpc, payload, entities, "replay"))
    blocks.append("rollback;")
    proc = run_psql(psql, env, "\n".join(blocks), f"{rpc}.{payload.get('operation')}")
    parsed = parse_results(proc.stderr)
    if "first" not in parsed:
        raise RuntimeError(f"No CONTRACT_RES emitted for {rpc}: {proc.stderr}")
    return parsed["first"], parsed.get("replay")


def check_expect(res: dict, exp: dict, saved: dict[str, dict] | None = None) -> list[str]:
    errs: list[str] = []
    saved = saved or {}
    if exp["status"] == "ok":
        if not res.get("ok"):
            return [f"expected ok, got {res.get('sqlstate')}:{res.get('message')}"]
        data_obj = res.get("data")
        if not isinstance(data_obj, dict):
            return ["response data is not a JSON object"]
        for k in exp.get("required_response_keys", []):
            if k not in data_obj:
                errs.append(f"missing response key {k!r}")
        for k, raw_v in exp.get("equals", {}).items():
            v = resolve_refs(raw_v, saved)
            if data_obj.get(k) != v:
                errs.append(f"{k}={data_obj.get(k)!r} != {v!r}")
        for dotted, raw_v in exp.get("nested_equals", {}).items():
            v = resolve_refs(raw_v, saved)
            found, actual = get_nested(data_obj, dotted)
            if not found or actual != v:
                errs.append(f"{dotted}={actual!r} != {v!r}")
        for dotted in exp.get("absent_nested_keys", []):
            found, val = get_nested(data_obj, dotted)
            if found and val is not None:
                errs.append(f"expected {dotted} to be absent/null, got {val!r}")
        for dotted, items in exp.get("array_contains", {}).items():
            found, arr = get_nested(data_obj, dotted)
            if not found or not isinstance(arr, list):
                errs.append(f"{dotted} is not a list")
            else:
                for item in items:
                    if item not in arr:
                        errs.append(f"{dotted} missing element {item!r}")
        for dotted, items in exp.get("array_not_contains", {}).items():
            found, arr = get_nested(data_obj, dotted)
            if found and isinstance(arr, list):
                for item in items:
                    if item in arr:
                        errs.append(f"{dotted} must not contain {item!r}")
        for dotted, min_len in exp.get("array_min_length", {}).items():
            found, arr = get_nested(data_obj, dotted)
            if not found or not isinstance(arr, list) or len(arr) < min_len:
                errs.append(f"{dotted} length < {min_len}")
        for dotted, req_keys in exp.get("array_item_required_keys", {}).items():
            found, arr = get_nested(data_obj, dotted)
            if not found or not isinstance(arr, list) or not arr:
                errs.append(f"{dotted} empty or missing for item key check")
            else:
                for idx_i, item in enumerate(arr):
                    if not isinstance(item, dict):
                        errs.append(f"{dotted}[{idx_i}] is not an object")
                        continue
                    for rk in req_keys:
                        if rk not in item:
                            errs.append(f"{dotted}[{idx_i}] missing key {rk!r}")
        for dotted, matcher in exp.get("array_item_matches", {}).items():
            found, arr = get_nested(data_obj, dotted)
            if not found or not isinstance(arr, list):
                errs.append(f"{dotted} is not a list")
            else:
                matched = any(
                    isinstance(item, dict) and all(item.get(mk) == mv for mk, mv in matcher.items())
                    for item in arr
                )
                if not matched:
                    errs.append(f"{dotted} had no item matching {matcher!r}")
        serialized = json.dumps(data_obj, ensure_ascii=False)
        for bad in exp.get("forbidden_response_substrings", []):
            if bad in serialized:
                errs.append(f"response leaked forbidden substring {bad!r}")
    else:
        if res.get("ok") or res.get("sqlstate") != exp.get("sqlstate"):
            errs.append(f"expected error {exp.get('sqlstate')}, got {res}")
    return errs


def run_sequence(psql: list[str], env: dict, steps: list[dict], entities: dict) -> list[str]:
    """Execute a multi-step workflow inside a single rolled-back PostgreSQL transaction."""
    step_blocks: list[str] = []
    for step in steps:
        sname = step["name"]
        rpc = step["rpc"]
        if not IDENT_RE.match(rpc):
            raise ValueError(f"Invalid RPC identifier: {rpc!r}")
        req = step["request"]
        ref_patches: list[str] = []
        base_req: dict = {}
        for k, v in req.items():
            if isinstance(v, str) and v.startswith("$") and "." in v:
                ref_step, ref_key = v[1:].split(".", 1)
                if not IDENT_RE.match(ref_step) or not IDENT_RE.match(ref_key):
                    raise ValueError(f"Invalid reference placeholder: {v!r}")
                ref_patches.append(
                    f"v_req := jsonb_set(v_req, array['{k}'], coalesce(v_saved->'{ref_step}'->'{ref_key}', 'null'::jsonb));"
                )
            else:
                base_req[k] = v
        patches_sql = "\n    ".join(ref_patches)
        step_blocks.append(f"""
  begin
    {actor_sql_prefix(step['actor'], entities)}
    v_req := {encode_payload_sql(base_req)};
    {patches_sql}
    execute format('select public.%I($1)', '{rpc}') into v_out using v_req;
    v_saved := jsonb_set(v_saved, array['{sname}'], coalesce(v_out, '{{}}'::jsonb));
    raise notice 'CONTRACT_RES:{sname}=%', jsonb_build_object('ok', true, 'data', v_out);
  exception when others then
    raise notice 'CONTRACT_RES:{sname}=%', jsonb_build_object('ok', false, 'sqlstate', sqlstate, 'message', sqlerrm);
    return;
  end;""")

    sql = f"""
begin;
do $contract$
declare
  v_req jsonb;
  v_out jsonb;
  v_saved jsonb := '{{}}'::jsonb;
begin
{''.join(step_blocks)}
end $contract$;
rollback;
"""
    proc = run_psql(psql, env, sql, "sequence")
    parsed = parse_results(proc.stderr)
    saved: dict[str, dict] = {}
    for step in steps:
        sname = step["name"]
        res = parsed.get(sname)
        if not res:
            return [f"sequence[{sname}]: not reached (earlier step failed)"]
        errs = check_expect(res, step["expect"], saved)
        if errs:
            return [f"sequence[{sname}]: {'; '.join(errs)}"]
        if res.get("ok") and isinstance(res.get("data"), dict):
            saved[sname] = res["data"]
    return []


def run_live(doc: dict, allow_pending_pr7: bool) -> int:
    t0 = time.perf_counter()
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
    env["PGCLIENTENCODING"] = "UTF8"
    with tempfile.TemporaryDirectory(prefix="ams-contracts-") as folder:
        data = Path(folder) / "pg"
        pw_file = Path(folder) / "password"
        env["PGPASSWORD"] = secrets.token_hex(32)
        pw_file.write_text(env["PGPASSWORD"], encoding="ascii")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = str(sock.getsockname()[1])

        subprocess.run(
            ["initdb", "-D", str(data), "-U", "ams_test", "--auth=scram-sha-256",
             "--pwfile", str(pw_file), "--no-locale", "--encoding=UTF8", "--no-sync"],
            check=True, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            text=True, encoding="utf-8",
        )
        pg_log = Path(folder) / "log"
        subprocess.run(
            ["pg_ctl", "-D", str(data), "-l", str(pg_log),
             "-o", f"-h 127.0.0.1 -p {port} -c plpgsql.check_asserts=on", "-w", "start"],
            check=True, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            psql = ["psql", "-h", "127.0.0.1", "-p", port, "-U", "ams_test", "-d", "postgres",
                    "-X", "-w", "-v", "ON_ERROR_STOP=1"]
            bootstrap = """
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable
as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;
grant usage on schema auth to authenticated;
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create table auth.mfa_factors(user_id uuid,status text,factor_type text);
create function auth.jwt() returns jsonb language sql stable as $$
  select jsonb_build_object('session_id',auth.uid(),'exp',extract(epoch from now())::bigint+3600,
    'aal','aal1') || coalesce(nullif(current_setting('test.claims',true),''),'{}')::jsonb
$$;
"""
            run_psql(psql, env, bootstrap, "auth bootstrap")

            migrations = sorted(MIGRATIONS_DIR.glob("*.sql"))
            load_script = "\n".join(f"\\i '{m.as_posix()}'" for m in migrations)
            run_psql(psql, env, load_script, "migrations load")

            t_loaded = time.perf_counter()
            entities = doc["entities"]
            run_psql(psql, env, build_seed_sql(entities), "contract seed")

            passed = 0
            failed_main = 0
            failed_pr7 = 0
            for b in doc["boundaries"]:
                bid = b["id"]
                ready_in = b["backend_ready_in"]
                errs: list[str] = []
                if "sequence" in b:
                    errs.extend(run_sequence(psql, env, b["sequence"], entities))
                else:
                    res, replay_res = run_rpc(
                        psql, env, b["actor"], b["rpc"], b["request"], entities,
                        replay=bool(b.get("test_replay")),
                    )
                    errs.extend(check_expect(res, b["expect"]))
                    if b.get("test_replay") and not errs:
                        if not replay_res or not replay_res.get("ok"):
                            errs.append(f"replay failed: {replay_res}")
                        else:
                            rdata = replay_res.get("data", {})
                            fdata = res.get("data", {})
                            if rdata.get("replayed") is not True:
                                errs.append(f"replay expected replayed=true, got {rdata.get('replayed')!r}")
                            if rdata.get("target_id") != fdata.get("target_id"):
                                errs.append("replay target_id diverged")

                for neg in b.get("negative_cases", []):
                    nres, _ = run_rpc(psql, env, neg["actor"], b["rpc"], neg["request"], entities)
                    if nres.get("ok") or nres.get("sqlstate") != neg["expect_sqlstate"]:
                        errs.append(
                            f"negative[{neg['name']}]: expected {neg['expect_sqlstate']}, got {nres}"
                        )

                if not errs:
                    passed += 1
                    print(f"PASS  {bid} ({b['rpc']}.{b['operation']})")
                else:
                    tag = "PENDING_PR7" if ready_in == "PR-7" else "FAIL"
                    if ready_in == "PR-7":
                        failed_pr7 += 1
                    else:
                        failed_main += 1
                    print(f"{tag:11s} {bid} ({b['rpc']}.{b['operation']}): {'; '.join(errs)}")

            t_done = time.perf_counter()
            print(
                f"\nSummary: {passed} passed, {failed_main} main failures, "
                f"{failed_pr7} pending PR-7 failures "
                f"(migrations={len(migrations)}, load={t_loaded - t0:.2f}s, "
                f"contracts={t_done - t_loaded:.2f}s, total={t_done - t0:.2f}s)"
            )
            if failed_main > 0:
                return 1
            if failed_pr7 > 0 and not allow_pending_pr7:
                return 1
            return 0
        finally:
            subprocess.run(
                ["pg_ctl", "-D", str(data), "-m", "fast", "-w", "stop"],
                check=False, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate and execute RPC boundary contracts.")
    parser.add_argument("--validate-schema", action="store_true",
                        help="Validate contracts/rpc-boundaries.json schema only without PostgreSQL.")
    parser.add_argument("--allow-pending-pr7", action="store_true",
                        help="Exit 0 when only fixtures marked backend_ready_in=PR-7 fail.")
    args = parser.parse_args()

    doc = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))
    schema_errors = validate_contract_schema(doc)
    if schema_errors:
        for err in schema_errors:
            print(f"SCHEMA ERROR: {err}", file=sys.stderr)
        raise SystemExit(1)

    if args.validate_schema:
        print(f"Schema valid: {len(doc['boundaries'])} RPC boundary fixtures in {CONTRACT_PATH.name}.")
        return

    raise SystemExit(run_live(doc, allow_pending_pr7=args.allow_pending_pr7))


if __name__ == "__main__":
    main()
