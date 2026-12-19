# Core Fit AMS: Zero-Cloud Hardware Vendors, Local SDK Integrations & PostgreSQL Schema Design

**Status:** Technical architecture & migration specification · **Prepared:** December 2026  
**Hard Requirement:** **Zero vendor cloud storage.** All measurements move directly from physical testing hardware into **Core Fit AMS's Ethiopian PostgreSQL backend** (Option B), bound directly to the specific athlete's record with tamper-evident provenance.  
**Related Docs:** [Hardware & AMS Integration Overview](HARDWARE-INTEGRATION-OPTIONS.md) · [Deployment Options](DEPLOYMENT-OPTIONS.md)

---

## 1. The Zero-Cloud Vendor Audit: Who Actually Supports Direct Local Integration?

Most modern commercial sports-tech startups (**VALD**, **Hawkin Dynamics**, **Dashr**) deliberately lock their hardware behind proprietary mobile apps and foreign cloud databases so they can charge recurring SaaS fees. When your hard rule is **"nothing is stored on vendor clouds — measurements insert directly into Core Fit's backend"**, the vendor landscape splits sharply into **three tiers**:

### Tier A — True Zero-Cloud + Official Local SDK / Open Protocol (Recommended)

These vendors allow a lightweight **Core Fit Local Station Bridge** (running on a station laptop, mini-PC, or Raspberry Pi right beside the pitch/gym) to read raw sensor data directly over **USB, Ethernet, or BLE** and insert it straight into `https://api.corefit.et` — **0% vendor cloud, 0% recurring SaaS fees**:

| Vendor & Hardware | Core Fit Tests Covered | Local Connection & SDK / Protocol | Approx. Cost (USD, One-Time) | Verdict for Core Fit AMS |
| :--- | :--- | :--- | :--- | :--- |
| **Chronojump `WICHRO` Wireless Timing Gates** | 10 m / 30 m Sprint, Modified 505, DFB Slalom | **USB/Serial (`pyserial`) + 100% Open-Source Firmware/Software** (`github.com/Chronojump`) + local `RemoteTest` IPC & SQLite DB. | **~$950 – $1,700** (2–4 gates) | **#1 Winner for Direct Timing Gate Integration.** Peer-reviewed, zero cloud, zero subscription, full source code control. |
| **Chronojump Contact Mat (`Chronopic`)** | CMJ (flight time), Drop Jump (flight + contact time + RSI) | **USB/Serial (`pyserial`)** raw high/low millisecond state pulses + open-source protocol. | **~$150 – $480** (A3 to DIN-A1 mat) | **#1 Winner for District Gym Jump Testing.** Direct serial capture into Core Fit in <100 lines of Python. |
| **Bertec Portable Force Plates** | CMJ (impulse), Drop Jump, **IMTP Peak Force**, L/R Asymmetry | **Direct USB + Free Official Device DLL SDK** (`.NET`, `C`, `Java`) with sample code. | **~$8,000 – $15,000** (portable single/dual) | **#1 Winner for Zero-Cloud Pro Force Plates** at the flagship Core Fit Performance Centre. Zero cloud, zero annual subscription! |
| **Kistler Digital Force Plates** | CMJ, Drop Jump, IMTP, full 3D gait/kinetics | **Direct Ethernet (PTP time-synced) + Official `DataServer` Local SDK**. | **~$15,000 – $30,000+** | Laboratory gold standard; overkill unless building an elite national sports science lab. |
| **Tindeq Progressor** | Portable **IMTP**, isometric hamstring/quad/grip peak force & RFD | **Direct Bluetooth (BLE) + Official Open BLE API** (Python/Android/Web BLE friendly). | **~$160 – $200** | **#1 Hidden Gem for Portable Strength.** Open BLE API streams raw force curves straight into Core Fit with zero cloud! |

### Tier B — 100% Offline-Capable Hardware (Zero Cloud), Closed Live SDK

These pro-grade devices **never require a vendor cloud**, but their live BLE/USB protocols are proprietary. They integrate cleanly via **Local USB/File Watch → Core Fit Signed Import** (still 0% vendor cloud, just batch-per-session or watched-folder instead of live millisecond streaming):

| Vendor & Hardware | Core Fit Tests Covered | Zero-Cloud Local Workflow | Approx. Cost (USD, One-Time) | Verdict for Core Fit AMS |
| :--- | :--- | :--- | :--- | :--- |
| **Microgate Witty (Double-Beam Photocell)** | 10 m / 30 m Sprint, Modified 505, Reactive Y-Sprint (with Witty SEM) | Runs 100% offline on Witty Timer console → plug into station laptop via **USB (`Witty Manager`)** → export local CSV → Core Fit Bridge watches export folder, hashes file, and inserts directly into Core Fit backend. | **~$2,800 – $3,200** (2-gate double-beam) | **Best Pro-Grade Accuracy (Torso Double-Beam)** with zero vendor cloud and zero annual SaaS. |
| **Brower TCi (Smart)** | 10 m / 30 m Sprint, Modified 505 | Runs 100% offline on TCi Timer → **USB Interface** or offline BLE app CSV export → Core Fit Signed Hardware Import. | **~$1,600 – $1,760** (2-gate kit) | Solid rugged alternative, but Witty (double-beam) and Chronojump (open SDK) are stronger fits. |
| **Dashr Silver** | 10 m / 30 m Sprint, 505, Reactive Y-Sprint | Saves locally on iOS/Android app when offline (no cloud required if offline-only), **but** closed BLE protocol and no direct USB port make automated zero-cloud extraction clunkier than Chronojump/Witty. | **~$1,390 – $2,090** (3-gate) | Great combine UX with RFID, but **not ideal** if you require strict zero-cloud direct backend insertion. |

### Tier C — Disqualified for Strict Zero-Cloud Requirement

| Vendor & Hardware | Why Disqualified Under Strict Zero-Cloud Rule |
| :--- | :--- |
| **VALD (ForceDecks + SmartSpeed)** | **No local hardware SDK.** Offline mode only caches temporarily on the tablet/PC until it **syncs up to VALD Hub Cloud** (US/EU/AU). Their External API only pulls data *after* it has been stored on VALD's cloud. Also requires a 3-year USD SaaS contract (~$3,200–$6,800+/yr). |
| **Hawkin Dynamics (Force Plates)** | **No local hardware SDK.** Hawkin Capture caches offline temporarily and **forces upload to `cloud.hawkindynamics.com`** before the REST API (`hawkinR`) can read it. |

### Recommended Best-in-Class Zero-Cloud Hardware Stack for Core Fit
- **Every District Gym & Mobile Combine Kit (~$1,600–$2,400 one-time per kit, $0/yr):**
  - **Chronojump `WICHRO`** (3-Gate Wireless Timing System) + **Chronojump DIN-A1 Contact Mat** + **Tindeq Progressor** (portable isometric strength) + **USB QR Barcode Scanner** ($25) + **Core Fit Local Station Bridge** running on a laptop or Raspberry Pi.
  - **Result:** 100% open-protocol direct insertion into Core Fit's Addis Ababa PostgreSQL database, 0% vendor cloud, $0 annual USD SaaS fees.
- **Flagship Core Fit Performance Centre (Upgrade Add-On):**
  - Add **Bertec Portable Force Plates** (direct USB + free official C/.NET DLL SDK → Core Fit Bridge) for lab-grade CMJ impulse, Drop Jump RSI, L/R asymmetry, and IMTP — **still 0% vendor cloud and $0/yr SaaS**.
  - Optionally add **Microgate Witty Double-Beam** for official citywide championship sprint combines (USB local export → Core Fit Bridge).

---

## 2. How the Direct Zero-Cloud Integration Works (End-to-End Architecture)

```mermaid
sequenceDiagram
    actor Athlete
    participant QR as USB QR Scanner / Coach PWA
    participant HW as Hardware Sensor (Chronojump / Bertec / Tindeq)
    participant Bridge as Core Fit Local Station Bridge (Laptop / RPi)
    participant Edge as Self-Hosted Edge Fn (hardware-ingest @ api.corefit.et)
    participant DB as Ethiopian PostgreSQL (ams_private)

    Note over Bridge,Edge: Authenticated with Station Device Token (SHA-256 hashed in DB)
    Athlete->>QR: Scans Core Fit Athlete QR Code (CF-2026-00412)
    QR->>Bridge: Locks active_athlete = CF-2026-00412 for active event_protocol_id
    Athlete->>HW: Completes Sprint / CMJ / IMTP trial
    HW->>Bridge: Raw USB/Serial/BLE/SDK frame (e.g. 10m=1.81s, 30m=4.42s)
    Bridge->>Bridge: Computes SHA-256 hash of raw payload + stable capture_id UUID
    Bridge->>Edge: POST /functions/v1/hardware-ingest (Device Token + Signed JSON)
    Edge->>DB: Calls public.hardware_ingest_command(payload)
    DB->>DB: Verifies device active, event open, athlete enrolled, consent valid, no active injury restriction
    DB->>DB: Inserts into event_attempt_captures (hardware_locked = true)
    DB-->>Bridge: Returns durable receipt + display_ordinal
    Note over Bridge: If internet drops, Bridge queues signed payload in local SQLite & retries idempotently by capture_id!
```

### Why This Architecture Eliminates Nepotism Completely
1. **Zero Human Keystrokes:** The coach never types a sprint time or jump height. The bridge reads milliseconds straight from the serial/USB/BLE hardware port.
2. **Cryptographic Payload Hash:** The bridge hashes the raw hardware frame (`SHA-256`) before sending. PostgreSQL stores both `hardware_raw_payload` and `hardware_payload_sha256`.
3. **Database-Enforced Immutability:** A PostgreSQL `BEFORE UPDATE OR DELETE` trigger physically blocks any user (even an Organization Admin) from editing `readings` or `enrolment_id` on a `hardware_locked = true` row.
4. **Offline-Safe by Design:** If Addis Ababa 4G drops mid-session, the Local Station Bridge queues signed attempts in local SQLite with a stable `capture_id` UUID and replays them automatically on reconnect — Core Fit's existing idempotency check (PRD P82) guarantees zero duplicates.

---

## 3. Exact PostgreSQL Schema Additions (Migration `20261213004200_hardware_direct_ingest.sql`)

Designed to match Core Fit AMS's exact conventions (`ams_private` schema, 100% RLS, `revoke all`, `security definer set search_path = ''` RPCs, and compatibility with existing `event_attempt_captures` in `20261213002700_physical_attempt_captures.sql` and `performance_results` in `20261213002000_historical_imports_reversals.sql`).

```sql
-- Stage 9: Zero-cloud direct hardware ingestion, device registry, tamper-evident
-- capture_source provenance, and database-enforced immutability for hardware attempts.

-- 1. Registered physical hardware devices / testing stations
create table ams_private.hardware_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  branch_id uuid not null,
  site_id uuid,
  vendor text not null check (vendor in (
    'chronojump','bertec','kistler','tindeq','microgate_witty','brower_tci','dashr','other'
  )),
  model text not null check (btrim(model) <> ''),
  serial_number text not null check (btrim(serial_number) <> ''),
  device_category text not null check (device_category in (
    'timing_gates','force_plate','contact_mat','optical_bar','isometric_sensor','other'
  )),
  integration_mode text not null check (integration_mode in (
    'local_usb_serial','local_sdk_bridge','local_ble_bridge','local_file_import'
  )),
  firmware_version text,
  last_calibrated_at timestamptz,
  calibration_due_at timestamptz,
  -- SHA-256 hex digest of the station bridge's bearer token (plaintext shown once at creation)
  api_key_hash text unique,
  status text not null default 'active' check (status in ('active','maintenance','revoked')),
  registered_by uuid not null references auth.users(id),
  registered_at timestamptz not null default clock_timestamp(),
  revoked_by uuid references auth.users(id),
  revoked_at timestamptz,
  unique (organization_id, vendor, serial_number),
  foreign key (organization_id, branch_id) references ams_private.branches (organization_id, id),
  foreign key (organization_id, branch_id, site_id) references ams_private.sites (organization_id, branch_id, id)
);

-- 2. Hardware ingestion batches (covers both live local bridge sessions & local hardware file imports)
create table ams_private.hardware_import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  event_id uuid not null references ams_private.assessment_events(id),
  event_protocol_id uuid not null references ams_private.event_protocols(id),
  device_id uuid not null references ams_private.hardware_devices(id),
  request_id uuid not null,
  ingest_channel text not null check (ingest_channel in ('local_bridge_stream','local_file_import')),
  raw_file_name text,
  raw_payload_sha256 text not null check (raw_payload_sha256 ~ '^[0-9a-f]{64}$'),
  row_count integer not null default 0 check (row_count >= 0),
  accepted_count integer not null default 0 check (accepted_count >= 0),
  rejected_count integer not null default 0 check (rejected_count >= 0),
  ingested_by uuid references auth.users(id),
  ingested_at timestamptz not null default clock_timestamp(),
  unique (organization_id, request_id)
);

-- 3. Append-only audit log for every hardware ingest attempt (accepted or rejected)
create table ams_private.hardware_ingest_audit (
  id bigint generated always as identity primary key,
  organization_id uuid not null references ams_private.organizations(id),
  device_id uuid not null references ams_private.hardware_devices(id),
  batch_id uuid references ams_private.hardware_import_batches(id),
  capture_id uuid,
  ams_number_scanned text,
  enrolment_id uuid references ams_private.enrolments(id),
  outcome text not null check (outcome in ('accepted','replayed','collision_pending','rejected')),
  rejection_code text,
  payload_sha256 text not null,
  received_at timestamptz not null default clock_timestamp()
);

-- 4. Extend event_attempt_captures with tamper-evident capture_source & hardware provenance
alter table ams_private.event_attempt_captures
  add column capture_source text not null default 'manual_entry'
    check (capture_source in ('manual_entry','hardware_local_bridge','hardware_local_file')),
  add column hardware_device_id uuid references ams_private.hardware_devices(id),
  add column hardware_batch_id uuid references ams_private.hardware_import_batches(id),
  add column hardware_raw_payload jsonb,
  add column hardware_payload_sha256 text check (
    hardware_payload_sha256 is null or hardware_payload_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add column athlete_binding_method text not null default 'roster_selection'
    check (athlete_binding_method in ('roster_selection','qr_scan','rfid_tap')),
  add column hardware_locked boolean not null default false;

-- Enforce invariant: every hardware capture MUST have device_id, SHA-256 hash, and hardware_locked = true
alter table ams_private.event_attempt_captures
  add constraint event_attempt_captures_hardware_provenance_chk check (
    (capture_source = 'manual_entry'
      and hardware_device_id is null
      and hardware_payload_sha256 is null
      and hardware_locked = false)
    or
    (capture_source in ('hardware_local_bridge','hardware_local_file')
      and hardware_device_id is not null
      and hardware_payload_sha256 is not null
      and hardware_raw_payload is not null
      and hardware_locked = true)
  );

-- 5. Propagate hardware provenance to finalized performance_results for reporting & scout badges
alter table ams_private.performance_results
  add column capture_source text not null default 'manual_entry'
    check (capture_source in ('manual_entry','hardware_local_bridge','hardware_local_file')),
  add column hardware_verified boolean not null default false,
  add column hardware_device_id uuid references ams_private.hardware_devices(id);

-- 6. Database-level anti-tamper trigger: hardware-captured values can NEVER be silently edited or deleted
create or replace function ams_private.enforce_hardware_capture_immutability()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.hardware_locked then
      raise exception 'hardware_capture_immutable' using errcode = 'PT409';
    end if;
    return old;
  end if;

  if old.hardware_locked then
    if new.readings is distinct from old.readings
       or new.capture_source is distinct from old.capture_source
       or new.hardware_device_id is distinct from old.hardware_device_id
       or new.hardware_raw_payload is distinct from old.hardware_raw_payload
       or new.hardware_payload_sha256 is distinct from old.hardware_payload_sha256
       or new.enrolment_id is distinct from old.enrolment_id
       or new.hardware_locked is distinct from old.hardware_locked then
      raise exception 'hardware_capture_immutable' using errcode = 'PT409';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_enforce_hardware_capture_immutability
  before update or delete on ams_private.event_attempt_captures
  for each row execute function ams_private.enforce_hardware_capture_immutability();

-- 7. Strict RLS + Private Isolation (matches all 90 existing ams_private tables)
alter table ams_private.hardware_devices enable row level security;
alter table ams_private.hardware_import_batches enable row level security;
alter table ams_private.hardware_ingest_audit enable row level security;

revoke all on
  ams_private.hardware_devices,
  ams_private.hardware_import_batches,
  ams_private.hardware_ingest_audit
from public, anon, authenticated, service_role;

-- Helpful lookup indexes
create index idx_hardware_devices_org_status
  on ams_private.hardware_devices (organization_id, status);
create index idx_event_attempt_captures_hw_device
  on ams_private.event_attempt_captures (hardware_device_id)
  where hardware_device_id is not null;
create index idx_hardware_ingest_audit_device_time
  on ams_private.hardware_ingest_audit (device_id, received_at desc);
```

---

## 4. Direct Ingestion Flow: Edge Function + PostgreSQL RPC Contract

To insert directly from a station laptop/Raspberry Pi into Core Fit's Ethiopian backend without needing a coach's short-lived JWT on the sensor daemon:

1. **New Self-Hosted Edge Function (`corefitAMS/supabase/functions/hardware-ingest/index.ts`):**
   - Configured with `verify_jwt = false` (just like `invitation-delivery`).
   - Reads `X-CoreFit-Device-Token` header, hashes it with SHA-256, and calls `public.hardware_ingest_command(payload)` using `SUPABASE_SERVICE_ROLE_KEY`.
2. **PostgreSQL RPC (`public.hardware_ingest_command(payload jsonb)`):**
   - Verifies `api_key_hash` matches an `active` row in `ams_private.hardware_devices` belonging to the event's `organization_id` and `branch_id`.
   - Resolves the scanned `ams_number` (from QR/RFID) → active `enrolment_id` inside `ams_private.event_roster` for that `event_id`.
   - Rechecks **active assessment consent (P42/P43)** and **active injury/recovery restrictions (P68)** — rejecting the capture with `consent_missing` or `restricted_by_recovery` if blocked!
   - Checks idempotency by `capture_id` (returning `replayed: true` if already saved).
   - Inserts into `ams_private.event_attempt_captures` with `capture_source = 'hardware_local_bridge'`, `hardware_locked = true`, `athlete_binding_method = 'qr_scan'`, and appends an immutable row to `ams_private.hardware_ingest_audit`.
3. **Finalization Propagation:**
   - When the event lead finalizes the event (`finalization_command`), if all contributing attempts for a metric have `hardware_locked = true`, the resulting `ams_private.performance_results` row automatically sets `hardware_verified = true` and `capture_source = 'hardware_local_bridge'` (or `'hardware_local_file'`).
   - Government aggregate reports (PRD P72) can optionally toggle `hardware_verified_only = true` for official citywide selection benchmarks.
