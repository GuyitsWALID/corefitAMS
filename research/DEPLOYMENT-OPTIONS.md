# Core Fit AMS: Government-Aligned & Local Deployment Options for Ethiopia

For procurement, use the [local provider comparison and ETB calculations](ETHIOPIAN-HOSTING-COMPARISON.md). Earlier cost and latency figures below are planning assumptions pending quotes and field tests.

**Status:** Decision-ready research report · **Prepared:** December 2026  
**Scope:** Addis Ababa Youth Football Pilot (ages 12+) → Citywide Production Scale  
**Stack Covered:** React 19 + TypeScript + Vite (Web & Coach PWA) · PostgreSQL + Supabase Auth + 90 Private Tables (100% RLS) + 2 Edge Functions + Transactional Email

---

## Executive Summary

Core Fit AMS collects **minor/youth PII** (ages 12+, three-part Ethiopian names, dates of birth, profile photos), **guardian contact records**, and **injury/recovery and health-context data** in a public-private partnership with Ethiopian government stakeholders. Under **Ethiopia's Personal Data Protection Proclamation No. 1321/2024** (enacted July 24, 2024) and **INSA** cybersecurity directives, hosting live youth and health-adjacent data outside Ethiopia triggers strict **data localization rules** and requires **mandatory prior approval from the Ethiopian Communications Authority (ECA)** for any cross-border transfer of sensitive personal data.

Because Core Fit AMS's backend logic, scoring, and access controls live almost entirely inside **standard PostgreSQL (40 migrations, 90 RLS-protected tables)** with only **two lightweight Deno Edge Functions** (`invitation-delivery` and `staff-invitations`), the platform has **near-zero cloud vendor lock-in**.

### Core Recommendation
1. **Pre-Pilot / Rehearsal (Synthetic Data Only):** Stay on **Option D (Managed Supabase `eu-west-1`)** for zero-friction development, staging, and government demonstrations. Synthetic data carries no Proclamation 1321/2024 residency restrictions.
2. **Addis Ababa Live Youth Pilot (~300–1,000 athletes):** Deploy **Option B (Hybrid Split Architecture)** — host the **PostgreSQL database, Supabase Auth, Storage, and Edge Functions 100% inside Ethiopia** (on **Ethio Telecom TeleCloud** or a Tier-III Addis Ababa ICT Park provider such as **Raxio**, **wingu.africa**, or **RedFox** via hardened Docker Compose), while serving the static **React/Vite Coach PWA** through **Cloudflare Pages** (leveraging Cloudflare's local **Addis Ababa `ADD` PoP**) with **zero PII cached at the edge**.
3. **Citywide Production (5,000–25,000+ athletes across Addis Ababa sub-cities):** Evolve **Option B** from a single-node backend to a **High-Availability (HA) multi-node PostgreSQL cluster** spanning two Addis Ababa facilities (e.g., TeleCloud + Raxio/wingu.africa ICT Park) with formal **INSA security audit certification**.
4. **Why NOT Option C (AWS Cape Town `af-south-1`):** Managed Supabase Cloud **does not support `af-south-1`**, so Cape Town still requires self-hosting, still incurs USD forex billing, still counts as a cross-border transfer under Ethiopian law, and delivers **no meaningful latency gain** (~180–230 ms RTT from Addis Ababa, identical to Frankfurt/Ireland due to Djibouti subsea routing).

---

## 1. Ethiopian Legal & Government Compliance Context

### 1.1 Personal Data Protection Proclamation No. 1321/2024

Enacted on **July 24, 2024**, Proclamation No. 1321/2024 is Ethiopia's first comprehensive data protection statute. While policy formulation sits with the **Ministry of Innovation and Technology (MInT)**, regulatory oversight and enforcement are vested in the **Ethiopian Communications Authority (ECA)**.

| Legal Dimension | Requirement Under Proclamation No. 1321/2024 | Direct Impact on Core Fit AMS |
| :--- | :--- | :--- |
| **Minors' Data** | Defines a minor as a data subject **under age 16**. Processing requires verified parent/guardian consent in the child's best interests. Prohibits profiling or direct marketing targeting children. *(Note: Ethiopia's Revised Family Code sets civil majority at 18; safeguarding practice typically requires guardian consent for ages 12–17.)* | Core Fit AMS serves athletes **ages 12+**. Guardian consent capture (already built as P42/P43 with separate consent purposes and withdrawal audit trails) is legally mandatory, and our avoidance of automated "talent rankings" (P37) directly protects against anti-profiling scrutiny. |
| **Sensitive Personal Data (Art. 9)** | Explicitly classifies **physical or mental health conditions**, genetic data, and **biometric data** as sensitive personal data requiring heightened lawful basis and explicit consent. | Core Fit's **injury/recovery episodes, participation restrictions, and health/diet context** clearly fall under health-adjacent sensitive data. Profile photos are used for human visual ID (not automated facial recognition/biometrics), and optional school/gov ID uploads are purged after verification (P71) — both strong minimization safeguards. |
| **Data Localization & Residency** | Mandates that personal data collected in Ethiopia be stored on servers or data centers **physically located inside Ethiopia**. Empowers the ECA to designate "critical personal data" barred from leaving the country. | **Primary driver for in-country hosting.** Keeping PostgreSQL, Auth, and Storage physically in Addis Ababa eliminates the single largest legal and political objection from government partners. |
| **Cross-Border Transfers** | Transferring standard personal data abroad requires proving **adequate protection** in the destination country plus **explicit, informed data subject consent**. Crucially, **any cross-border transfer of sensitive personal data (including health data) requires mandatory *prior approval* from the ECA**. | Hosting live youth + recovery data in `eu-west-1` (Ireland) or `af-south-1` (Cape Town) **without prior ECA authorization** exposes Core Fit and its government partner to direct statutory non-compliance. |
| **Registration (Ch. 4, Art. 33–39)** | Both **Data Controllers** and **Data Processors** must register with the ECA *before* commencing processing. Separate registry entries apply per distinct processing purpose. Registration certificates are valid for **2 years** (renewable). | Core Fit (as Platform Operator / Processor or Joint Controller) and participating institutions must complete ECA registration prior to live youth enrolment. |
| **DPIA & DPO** | A **Data Protection Impact Assessment (DPIA)** is mandatory before high-risk processing (including large-scale sensitive data or minors' data). Organizations conducting large-scale sensitive processing must appoint a **Data Protection Officer (DPO)**. | Core Fit must prepare a formal DPIA covering minor enrolment, offline PWA draft caching, photo/ID lifecycle, recovery records, and disclosure-safe (≥10 floor) aggregate reporting. |
| **Breach Notification & Penalties** | Personal data breaches must be reported to the ECA within **72 hours**. Severe violations (especially involving minors, sensitive data, or unauthorized cross-border transfers) carry administrative fines of **up to 4% of worldwide annual turnover** plus criminal liability (including imprisonment for willful violations). | Requires formal incident response SOPs, immutable audit logs (already built), and clear breach notification ownership between Core Fit and government partners. |

### 1.2 INSA, MInT & Addis Ababa Sports Bureau Expectations

In a public-private partnership (PPP) with the **Addis Ababa Sports Bureau** (or equivalent municipal/federal sports authority), government IT and legal reviewers evaluate compliance beyond Proclamation 1321/2024:

1. **INSA (Information Network Security Administration):**
   - Under Ethiopia's cybersecurity framework (*Critical Infrastructure Cybersecurity* and *Information Technology Products Security Clearance and Control* mandates), government-endorsed systems typically require an **INSA security audit / vulnerability assessment & penetration test (VAPT)** or clearance from an INSA-recognized auditor before citywide rollout.
   - Major cybersecurity incidents affecting public-sector systems carry a **48-hour reporting expectation** to INSA (stricter than ECA's 72-hour privacy breach clock).
   - Core Fit's existing security posture — **100% RLS across 90 private tables**, server-side permission checks, MFA for System Admins and Programme Leads (P52/P53), and zero PII in error logs — positions the platform well to pass an INSA pre-audit.
2. **Typical Government Pre-Enrolment Gatekeepers:**
   - **Data Sovereignty Guarantee:** Written confirmation (and datacenter hosting letter) showing where live youth data resides and who holds root/encryption keys.
   - **Signed DPIA & Safeguarding Protocol:** Covering minor consent (ages 12–17), ID document purge (P71), and offline device loss procedures (P28/P81).
   - **Data Controller vs. Processor MoU:** Clarifying whether the Addis Ababa Sports Bureau, participating academies/gyms, or Core Fit is the legal Data Controller, and affirming that government partners receive **disclosure-safe aggregate reports only** (≥10 distinct athletes floor, P72) without browsing raw individual child records.
   - **Exit & Data Portability Clause:** Guaranteeing that the government/academies are never locked into a foreign proprietary vendor and can export or transition the PostgreSQL dataset cleanly.

---

## 2. Core Fit AMS Stack Portability Assessment

Before comparing hosting models, it is critical to note how **cleanly portable** Core Fit AMS already is:

- **Frontend (`corefitAMS/web/`):** Pure static **React 19 + TypeScript + Vite** SPA with an installable offline-capable **Coach PWA**. Compiles to static HTML/JS/CSS/Service Worker assets — runs identically on Cloudflare Pages, Vercel, Nginx, or a local Ethiopian VM.
- **Database (`corefitAMS/supabase/migrations/`):** 40 standard PostgreSQL migrations, 90 private tables at 100% RLS, server-side SQL scoring/reporting functions, and audit triggers. **100% portable** to any PostgreSQL 15+ instance running the official Supabase stack.
- **Auth & Storage:** Standard Supabase GoTrue (email/password, OTP email codes, Google OAuth, TOTP MFA) and S3-compatible Supabase Storage (for profile photos, temporary import uploads, and short-lived ID verification files).
- **Edge Functions (`corefitAMS/supabase/functions/`):** Only **two** lightweight Deno functions exist (`invitation-delivery` and `staff-invitations`). Both run natively on the open-source self-hosted Supabase Edge Runtime.
- **Transactional Email (`Resend`):** Used for staff invitations, reminders, and security alerts. Per `CORE-FIT-ARCHITECTURE.md`, **no athlete PII or sensitive health data is ever placed in emails** — only staff operational notices and authenticated deep links. Even so, Resend is US/EU-hosted; if a government partner requires 100% domestic email routing, GoTrue and Edge Functions can be re-pointed to a local Ethiopian SMTP relay with a single environment-variable change.

---

## 3. Detailed Evaluation of 4 Deployment Models

### Option A — Local Self-Hosted Supabase in Ethiopia (Full In-Country Stack)

All components — the static React/PWA frontend, Kong/Envoy API Gateway, GoTrue Auth, PostgREST, PostgreSQL, Supabase Storage (local filesystem or MinIO S3), and Deno Edge Runtime — run inside an **Ethiopian data centre**.

#### Local Hosting Providers in Addis Ababa

| Provider | Infrastructure & Tier | Strengths for Core Fit AMS | Considerations / Constraints |
| :--- | :--- | :--- | :--- |
| **Ethio Telecom TeleCloud** | Sovereign carrier cloud (Huawei Cloud Stack) across Addis Ababa modular DCs (e.g., Bole cluster). | **Highest government political acceptance**; billed 100% in **ETB** (via bank transfer/telebirr, zero USD forex friction); direct peering with Ethio Telecom 4G/5G/fiber users; IaaS VMs, VPC, firewalls, and block storage available. | Enterprise procurement/provisioning via TeleCloud portal or account manager (994) can take 1–3 weeks; less self-service polish than AWS/Hetzner; requires verification of multi-AZ redundancy. |
| **Raxio Ethiopia (ET1)** | Private, carrier-neutral **Tier-III certified** 3MW data centre in Addis Ababa ICT Park. | True Tier-III concurrent maintainability (N+1 power/cooling, biometric security); carrier-neutral Meet-Me Room peering with both Ethio Telecom and Safaricom Ethiopia. | Primarily **colocation (rack/cage)** rather than raw single-VM IaaS; best used via a managed cloud partner inside Raxio or at Citywide scale when running dedicated servers. |
| **wingu.africa (Addis Ababa)** | Carrier- & cloud-neutral **Tier-III** hyperscale campus in Addis Ababa ICT Park (hosts Ethiopia IX). | Tier-III reliability; strong local peering; partners directly with **Safaricom Ethiopia** and local cloud integrators for enterprise cloud/VPS hosting. | Similar to Raxio — direct contracts target enterprise colocation/private cloud; smaller pilot VMs are usually procured through local cloud partners (e.g., Safaricom Enterprise). |
| **Safaricom Ethiopia Enterprise Cloud** | Telco-cloud infrastructure + Wingu Africa partnership in ICT Park. | Strong enterprise SLA, dual-carrier resilience when paired with Ethio Telecom links, localized billing. | Enterprise sales cycle; confirm public IaaS self-service maturity vs. managed private VM packages. |
| **RedFox Solutions Group (RFETH-MDC01)** | Private Tier-III-equivalent modular DC (N+2 redundancy) in Addis Ababa ICT Park. | Offers **managed VPS, Virtual Data Centers, and DCaaS** tailored to Ethiopian startups/enterprises; faster onboarding than telcos for small-to-medium workloads. | Smaller footprint than TeleCloud/Raxio; verify SLA, off-site backup options, and government partner familiarity. |
| **Government Data Centre (MInT / City Admin)** | On-premise public-sector hosting. | Zero hosting fee if subsidized by partner; maximum sovereign control. | **Not recommended for Pilot:** Slowest procurement/change-control cycles, restricted SSH/CI-CD access for Core Fit engineers, and risk of operational bottlenecks during rapid pilot fixes. |

#### Exact Operational Requirements for Self-Hosted Supabase
Running official open-source Supabase in production means operating a **10+ container distributed stack** (PostgreSQL, PostgREST, GoTrue, Storage, Imgproxy, Edge Runtime, Supavisor/PgBouncer, Kong/Envoy Gateway, Studio, Vector/Logflare):

- **Compute & Storage Sizing:**
  - *Pilot (300–1,000 athletes, ~50–150 coaches):* 1 dedicated production VM (**4–8 vCPU, 16 GB RAM, 150 GB NVMe SSD**) + 1 separate Staging VM (**4 vCPU, 8 GB RAM, 80 GB SSD**). Never colocate staging and production (P76).
  - *Citywide (5,000–25,000+ athletes):* Move to **Kubernetes (k3s/RKE2)** or multi-node cluster with **CloudNativePG / Patroni** HA PostgreSQL (Primary + Synchronous/Async Standby across two Addis Ababa DCs), dedicated stateless nodes for PostgREST/GoTrue/Edge Runtime, and MinIO S3 cluster for Storage.
- **Backups & Point-in-Time Recovery (PITR):**
  - Self-hosted Supabase has **no built-in backup UI**. You must deploy **`pgBackRest` or `WAL-G`** for continuous Write-Ahead Log (WAL) archiving (achieving 5–15 minute RPO / true PITR) plus daily encrypted `pg_dump` snapshots pushed to a **second physically separate Ethiopian facility** (e.g., TeleCloud primary → RedFox/Raxio backup target).
  - Must rehearse restoration quarterly and verify **deletion replay** (ensuring completed deletions and revoked consents are not resurrected on restore, per P49/P77).
- **Security, TLS & Secrets:**
  - Terminate TLS 1.3 via **Caddy, Traefik, or Nginx** with Let's Encrypt / local CA certificates.
  - Lock down Supabase Studio (`studio`), `postgres-meta`, and port `5432` behind **WireGuard / Tailscale VPN** — never expose them to the public internet.
  - Generate fresh cryptographic keys (`JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY`, `PGPASSWORD`, storage keys) per environment.
- **Edge Functions & Email:**
  - Mount `invitation-delivery` and `staff-invitations` into the self-hosted `edge-runtime` container and inject `RESEND_API_KEY` (or local SMTP credentials) via environment secrets.
  - Configure GoTrue SMTP for OTP login codes and password recovery.
- **Monitoring & Maintenance Burden:**
  - Deploy **Prometheus + Grafana + Loki** (or lightweight **Netdata + Uptime Kuma**) with alerting to Core Fit ops (excluding athlete PII from logs).
  - **Ongoing DevOps overhead:** ~8–15 hours/month for Docker Compose (OS security patching, Supabase image upgrades, backup verification, SSL checks); ~0.5–1.0 FTE DevOps/SRE when moving to multi-node Kubernetes HA.

---

### Option B — Hybrid Split Architecture (In-Country Backend + Edge CDN Frontend)

**Architecture:**
- **100% of sensitive data & backend compute** (PostgreSQL, Supabase Auth, Storage, Edge Functions) runs **inside Ethiopia** (using Option A's TeleCloud or ICT Park Tier-III infrastructure).
- **Static React/Vite/PWA frontend bundle** (`index.html`, JS, CSS, Amharic/English translation JSONs, Service Worker) is deployed via **Cloudflare Pages** (or Vercel), served from **Cloudflare's Addis Ababa (`ADD`) PoP**.

```mermaid
flowchart LR
    Coach["Coach Phone / Web Browser\n(Addis Ababa 4G/5G/Wi-Fi)"]
    CF["Cloudflare Pages / CDN\nAddis Ababa PoP (ADD)\nStatic PWA Assets ONLY\n(0% PII Cached)"]
    ET["Ethiopia In-Country Backend\n(TeleCloud / Raxio / Wingu / RedFox)\nTLS Proxy → Self-Hosted Supabase\nPostgreSQL + Auth + Storage + Edge Fns"]
    BK["Secondary Ethiopian DC\nEncrypted pgBackRest WAL\n& Daily Logical Backups"]

    Coach -- "5–20 ms (Static JS/CSS/PWA)" --> CF
    Coach -- "5–25 ms (Direct HTTPS API/Auth/Sync)" --> ET
    ET -- "Continuous WAL + Daily Snapshots" --> BK
```

#### Why Option B Outperforms Pure Option A
1. **Strict Legal Compliance with Zero PII Leakage:** The static frontend contains zero athlete, guardian, or health data. All authenticated API requests, photo uploads, and offline syncs flow **directly from the coach's device to the Addis Ababa backend endpoint** (`api.corefit.et`) over HTTPS — bypassing foreign servers completely. *(Important: Keep `api.corefit.et` as DNS-only / unproxied through Cloudflare if strict domestic packet-path guarantees are requested, or verify local `ADD` PoP termination with no foreign caching.)*
2. **Instant PWA Loads & Seamless CI/CD:** Static PWA updates deploy globally in <60 seconds via Git push with atomic rollbacks, and coaches on mobile networks in Addis Ababa download the app shell in **5–20 ms** from Cloudflare's `ADD` PoP instead of competing with database CPU/bandwidth on the local VM.
3. **Lower Local Infrastructure Load:** Offloading static assets and public DDoS absorption reduces bandwidth and compute demand on the Ethiopian server.
4. **Identical Sovereignty Posture:** To ECA, INSA, and the Addis Ababa Sports Bureau, 100% of personal data, authentication tokens, backups, and storage objects remain physically inside Ethiopia.

---

### Option C — Regional African Cloud (AWS Cape Town `af-south-1` / Azure South Africa North)

At first glance, hosting in South Africa (`af-south-1` or Azure South Africa North) looks like a convenient "African sovereign cloud" compromise. However, technical and legal verification reveals **three major drawbacks**:

1. **No Managed Supabase Support:** Supabase Cloud **does not offer `af-south-1` (Cape Town)** as a managed region. Deploying in South Africa forces Core Fit to **self-host Supabase on AWS EC2/EKS or Azure VMs** — meaning you still pay the full DevOps maintenance burden of Option A/B.
2. **Zero Latency Advantage Over Europe:** Because Ethiopia's international fiber routes terrestrially to **Djibouti** and connects northbound via Red Sea subsea cables (EASSy, SEA-ME-WE 5, AAE-1, PEACE, 2Africa), observed round-trip latency from Addis Ababa to **Cape Town (`af-south-1`) is ~180–230 ms** — virtually identical to **Frankfurt (`eu-central-1`, 180–230 ms)** and **Ireland (`eu-west-1`, 190–240 ms)**.
3. **Still a Cross-Border Transfer Under Ethiopian Law:** Proclamation No. 1321/2024 draws the residency boundary at **Ethiopia's national borders**, not the African continent. While South Africa's POPIA provides a strong data-protection adequacy argument, transferring Ethiopian minors' health/recovery data to South Africa **still requires prior ECA approval and explicit guardian cross-border consent**.
4. **Higher Cost & USD Forex Exposure:** AWS `af-south-1` carries a ~15–30% regional pricing premium over `eu-west-1`/`us-east-1`, billed strictly in USD.

**Verdict:** Option C combines the **self-hosting burden of Option A/B** with the **cross-border legal hurdles, latency, and USD billing of Option D**. It is not recommended unless a pan-African multi-country mandate explicitly requires a Southern African hub.

---

### Option D — Managed Supabase Cloud (`eu-west-1` / GDPR) + Local Encrypted Backup Mirror

This extends Core Fit's **existing, verified deployment** (`eu-west-1` Ireland, project `dmqzffoqxztgvtjeaygl`) with an automated **in-country encrypted backup mirror**:

- **Live Stack:** Managed Supabase Pro/Team (`eu-west-1` — GDPR-compliant, SOC 2 Type II, automated daily backups + optional PITR, managed Auth/Storage/Edge Functions, zero DB maintenance).
- **Local Sovereign Mirror:** A lightweight Ethiopian VM (e.g., TeleCloud/RedFox, 2 vCPU / 4 GB RAM) pulls an **encrypted daily logical backup (`pg_dump --format=custom` + GPG/age encryption)** and Storage object mirror every night, ensuring Core Fit and the government partner always hold a live, immediately restorable copy inside Ethiopia.

#### Legal & Strategic Reality Check
- **Strengths:** Fastest possible time-to-launch (already built and verified), highest out-of-the-box reliability (99.9%+ SLA), minimal DevOps burden (<2 hrs/month), and lowest pilot cost.
- **Critical Compliance Risk:** Under Proclamation No. 1321/2024, storing live Ethiopian youth PII and injury/recovery data in Ireland is a **cross-border transfer of sensitive data**. It is **only legally permissible** if:
  1. The **ECA grants prior written approval** for the cross-border transfer (relying on EU GDPR adequacy),
  2. Guardians provide **explicit, informed consent** acknowledging EU hosting, AND
  3. The government partner signs a **written pilot waiver** (e.g., a 6-month time-boxed pilot authorization paired with a binding migration trigger to Option B).
- **Best Use:** Ideal for **Phase 0 (synthetic-data rehearsals, demos, staging)** and as a **conditional fast-track fallback** if government leadership explicitly authorizes a time-boxed pilot waiver while local infrastructure is procured.

---

## 4. Side-by-Side Decision Matrix

*Cost estimates reflect realistic infrastructure + managed tooling (excluding engineering salaries). Pilot = ~300–1,000 athletes, 10–30 sites; Citywide = ~5,000–25,000 athletes, 100+ sites with High Availability.*

| Evaluation Criterion | Option A: Full Local Self-Hosted (Ethiopia) | Option B: Hybrid Split (Local Backend + Cloudflare `ADD` PWA) ⭐ | Option C: Regional African Cloud (Self-Hosted `af-south-1`) | Option D: Managed Supabase (`eu-west-1`) + Local Backup Mirror |
| :--- | :--- | :--- | :--- | :--- |
| **Proclamation 1321/2024 Residency** | **Full Compliance** (100% in Ethiopia; no cross-border transfer of PII) | **Full Compliance** (100% of PII/DB/Auth/Storage in Ethiopia; 0% PII at CDN edge) | **Non-Compliant without ECA Prior Approval** (cross-border sensitive data) | **Non-Compliant without ECA Prior Approval** (EU GDPR aids adequacy, but prior ECA clearance still required) |
| **Government / INSA Sign-Off Friction** | **Very Low** (strongest political & sovereign alignment) | **Very Low** (identical data sovereignty to Option A; easy to prove 0% PII on CDN) | **Medium–High** (still foreign hosting; harder to justify than local) | **High for Live Youth Data** (Low for synthetic-data demos/rehearsals) |
| **Addis Ababa Latency (RTT)** | **5–25 ms** (API & static assets local) | **5–20 ms** (static via `ADD` PoP) · **5–25 ms** (API local) | **180–230 ms** (Djibouti subsea routing penalty) | **190–240 ms** (API/Auth) · **5–20 ms** (if frontend on Cloudflare `ADD`) |
| **Reliability & Uptime** | **99.0%–99.9%** (depends on TeleCloud/Tier-III DC + single-node vs HA setup) | **99.5%–99.9%** (PWA loads even during brief backend blips; HA upgradeable) | **99.9%+** (AWS multi-AZ reliability, but self-managed stack) | **99.9%+** (fully managed AWS + Supabase SRE team) |
| **Est. Monthly Cost — Pilot** *(Prod + Staging + Backups)* | **$150 – $350 / mo** *(ETB equivalent on TeleCloud/RedFox)* | **$150 – $370 / mo** *(Cloudflare Pages Free/Pro $0–$20 + Local Backend)* | **$300 – $550 / mo** *(USD; AWS `af-south-1` EC2/EBS/NAT + backups)* | **$85 – $180 / mo** *(Supabase Pro $25×2 + PITR/compute + $30 local mirror VM)* |
| **Est. Monthly Cost — Citywide HA** *(Multi-node + Monitoring + DR)* | **$800 – $1,800 / mo** *(ETB equivalent; 2-DC HA cluster)* | **$820 – $1,850 / mo** *(Local HA cluster + Cloudflare Pro/Business)* | **$1,200 – $2,500 / mo** *(USD; Multi-AZ EKS/RDS/EC2 in `af-south-1`)* | **$650 – $1,400 / mo** *(Supabase Team $599 + compute/storage + local mirror)* |
| **Billing Currency (Forex Risk)** | **ETB (Local)** — no USD forex hurdle | **95% ETB / 5% USD** (Cloudflare free tier = 100% ETB) | **100% USD** (forex constraint for Ethiopian entity) | **90% USD / 10% ETB** |
| **DevOps Maintenance Burden** | **Medium (Pilot) → High (HA)** (~8–15 hrs/mo Docker Compose; 0.5–1 FTE for HA) | **Medium (Pilot) → High (HA)** (frontend CI/CD zero-ops; backend same as Option A) | **Medium–High** (full self-hosted Supabase ops on AWS) | **Very Low** (<2 hrs/mo; automated mirror script only) |
| **Time to Launch (from today)** | **2 – 4 weeks** (VM provisioning, hardening, `pgBackRest`, restore drill) | **2 – 4 weeks** (same backend setup; Cloudflare Pages takes <1 hour) | **2 – 3 weeks** (AWS provisioning + self-hosted Supabase setup) | **1 – 3 days** (already live; add local backup mirror script) |

---

## 5. Recommended Phased Deployment Path

To maximize both **delivery speed** and **government trust**, Core Fit should adopt a **three-phase deployment roadmap** that matches infrastructure complexity to regulatory risk at each stage:

### Phase 0: Pre-Pilot, Staging & Opening Rehearsal (Now)
- **Model:** **Option D** (Current Managed Supabase `eu-west-1` + Cloudflare Pages).
- **Rule:** **Strictly synthetic or approved anonymized data only** (per PRD P76). Zero live youth PII or real health records.
- **Purpose:** Complete opening rehearsals on representative mobile phones, demonstrate the platform to the Addis Ababa Sports Bureau, and finalize protocol standards while local infrastructure is provisioned.

### Phase 1: Addis Ababa Live Youth Pilot (~300–1,000 Athletes)
- **Primary Recommendation:** **Option B (Hybrid Split Architecture)**.
  - **Frontend:** Cloudflare Pages serving the React 19 / Vite Coach PWA from the **Addis Ababa `ADD` PoP** (`app.corefit.et`).
  - **Backend:** Official self-hosted Supabase (Docker Compose) on **Ethio Telecom TeleCloud** (primary recommendation for government alignment and ETB billing) or **RedFox / Safaricom-Wingu** in the Addis Ababa ICT Park (`api.corefit.et`).
  - **Data Protection:** Automated `pgBackRest` continuous WAL archiving + encrypted daily logical dumps mirrored to a **second Ethiopian provider** (e.g., TeleCloud primary → RedFox/ICT Park secondary) so a single facility outage never causes data loss.
  - **Migration Effort:** Because all 40 migrations, RLS policies, and 2 Edge Functions are already version-controlled in Git, standing up the local production environment requires zero application code rewrites — only DNS, TLS, environment variables, and backup/monitoring scripts.
- **Contingency Fast-Track (Only if Government Requests Immediate Launch):** If the Sports Bureau wants to start live enrolment before TeleCloud provisioning completes, request a **written, time-boxed (90-day) pilot authorization** and **ECA cross-border clearance** to launch Phase 1a on Option D (with local daily encrypted mirror), with a contractual cutover to Option B before Phase 2.

### Phase 2: Citywide Production Scale (5,000–25,000+ Athletes)
- **Model:** **Option B (High-Availability Upgrade)**.
  - Upgrade the Ethiopian backend from single-node Docker Compose to a **multi-node HA cluster** (Kubernetes + CloudNativePG/Patroni) with synchronous/asynchronous PostgreSQL replication across **two Addis Ababa Tier-III data centres** (e.g., TeleCloud + Raxio/wingu.africa in ICT Park).
  - Complete formal **INSA cybersecurity audit certification** and establish a 24/7 incident response SLA aligned with INSA's 48-hour and ECA's 72-hour notification windows.
  - Evaluate migrating transactional email from Resend to a dedicated Ethiopian SMTP relay if government policy expands to cover staff-only notification headers.

---

## 6. Government Sign-Off Checklist & Technical Discovery Questions

### 6.1 Pre-Launch Compliance & Readiness Checklist

- [ ] **Controller / Processor MoU:** Signed agreement defining Data Controller responsibilities (Sports Bureau / participating academies) vs. Data Processor role (Core Fit) and confirming aggregate-only government reporting (≥10 floor, P72).
- [ ] **ECA Registration (Proclamation 1321/2024 Ch. 4):** Register Core Fit (and confirm controller registrations) with the Ethiopian Communications Authority prior to live youth enrolment.
- [ ] **DPIA Package:** Deliver a formal Data Protection Impact Assessment covering minors' data (ages 12–17), guardian consent workflows (P42/P43), injury/recovery segregation (P32/P34), ID document auto-purge (P71), and offline PWA draft encryption/expiry (P28).
- [ ] **Data Residency Letter:** Obtain hosting residency confirmation from the chosen Ethiopian provider (TeleCloud / ICT Park DC) certifying physical server location in Addis Ababa.
- [ ] **Security & INSA Pre-Audit:** Complete internal/third-party VAPT against the deployed Addis Ababa stack; confirm whether an official INSA audit certificate is required before Pilot or before Citywide expansion.
- [ ] **Backup & Deletion-Replay Drill (P49/P77):** Execute and document a live disaster-recovery restore test proving RTO (<4 hours), RPO (<15 minutes), and preservation of completed deletions/revoked consents.
- [ ] **Transactional Email Review:** Confirm in writing whether staff-only emails (zero athlete PII) via Resend are acceptable or require a domestic SMTP relay.

### 6.2 Exact Questions for the Government IT & Legal Team

Bring these **8 targeted questions** to your joint meeting with the Addis Ababa Sports Bureau, MInT, and legal/IT counterparts:

1. **Hosting Mandate:** *Does the Bureau require 100% physical in-country hosting from Day 1 of the 300-athlete pilot, or is a time-boxed EU/GDPR pilot with a local encrypted mirror acceptable if cleared by ECA?*
2. **Preferred Sovereign Provider:** *Does the Bureau have an existing enterprise relationship or preferred hosting directive with Ethio Telecom TeleCloud, MInT Government Cloud, or an ICT Park Tier-III facility (Raxio / wingu.africa)?*
3. **ECA & DPIA Ownership:** *Will the Sports Bureau register as the primary Data Controller for the programme under Proclamation 1321/2024 (with Core Fit as registered Data Processor), and who signs off on the pre-launch DPIA?*
4. **INSA Security Audit Timing:** *Is an INSA cybersecurity audit/clearance required before the 300-athlete pilot begins, or only prior to citywide municipal rollout?*
5. **Minor Consent Age Threshold:** *Proclamation 1321/2024 defines a minor as under 16, while Ethiopian civil law sets majority at 18. Should Core Fit enforce mandatory guardian consent for all athletes under 18 (recommended for safeguarding) or under 16?*
6. **Health & Recovery Data Classification:** *Do our non-clinical injury/recovery participation restrictions trigger any additional Ministry of Health or Sports Bureau medical-record rules beyond Proclamation 1321/2024 Article 9?*
7. **CDN & Staff Email Boundaries:** *Given that static PWA code (Cloudflare `ADD` PoP) and staff invitation emails (Resend) contain zero athlete PII, does your IT security team approve the Hybrid Split (Option B) boundary?*
8. **Disaster Recovery & Key Ownership:** *What Recovery Time Objective (RTO) and Recovery Point Objective (RPO) does the Bureau require for citywide operations, and should encrypted backup keys be held solely by Core Fit or co-escrowed with the Bureau?*
