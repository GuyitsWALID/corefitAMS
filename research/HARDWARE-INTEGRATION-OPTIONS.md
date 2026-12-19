# Core Fit AMS: Objective Testing Hardware & Direct AMS Integration Strategy

**Status:** Decision-ready research report · **Prepared:** December 2026  
**Mission Alignment:** Eliminate nepotism, favoritism, and human measurement error in Addis Ababa youth football selection by piping **tamper-evident, hardware-originated measurements** directly into Core Fit AMS.  
**Related Docs:** [Assessment Protocol Library](../CORE-FIT-ASSESSMENT-RESEARCH.md) · [Deployment & Data Sovereignty Options](DEPLOYMENT-OPTIONS.md)

---

## Executive Summary

Manual stopwatch timing and hand-transcribed jump scores suffer from two fatal vulnerabilities in youth talent identification:
1. **Scientific Error:** Handheld stopwatch timing introduces **±0.15 to 0.25 seconds** of human reaction variance — often *larger* than an entire year of a 14-year-old's true sprint improvement.
2. **Integrity & Anti-Nepotism Risk:** Manual entry allows biased coaches or officials to shave tenths of a second off a favored player's sprint or inflate a jump score.

Top global academies (Premier League EPPP via Kitman Labs, Aspire Academy, MLS/NCAA via Teamworks Smartabase) solve this by pairing **objective testing hardware** (photocell timing gates, force plates, optical/contact jump systems) with **automated AMS ingestion pipelines** and **QR/RFID athlete identity binding**.

### Core Recommendations for Addis Ababa
1. **Adopt a Hub-and-Spoke Hardware Strategy (Not One-Size-Fits-All):**
   - **Hub (Core Fit Performance Centre + Mobile Government Combine Kit):** Deploy **Dashr Silver (3-Gate + AutoID RFID + Reaction Lights)** (~$1,700–$2,300 one-time) or **Microgate Witty Double-Photocell** (~$2,800–$3,200 one-time) for sprints/agility, paired with **Hawkin Dynamics** (Foundation single plate ~$1,200–$1,500/yr or Dual Plates) or **VALD ForceDecks** (~$3,200+/yr) for CMJ, Drop Jump, and IMTP.
   - **Spokes (District Gyms & Local Academies — Zero Recurring USD SaaS):** Deploy **Chronojump open-source contact mats** (~$150–$450 one-time) and **Chronojump WICHRO wireless photocells** (~$950–$1,700 one-time) or **Dashr 2-Gate kits** (~$940 one-time). One-time purchase avoids Ethiopia's recurring USD forex hurdles while delivering peer-reviewed accuracy.
2. **Critical Data-Sovereignty Rule (Proclamation No. 1321/2024):** Commercial cloud hardware (**VALD Hub, Hawkin Cloud, Dashr Cloud**) syncs data to foreign servers (US/EU/AU). **Never upload real Ethiopian youth names, DOBs, or health data to vendor clouds.** Sync only **pseudonymized Core Fit AMS IDs** (e.g., `CF-2026-00412`) to the hardware app, and resolve real identities strictly inside Core Fit's Ethiopian PostgreSQL database.
3. **Build Integration in 2 Clean Phases:**
   - **Phase 1 (Immediate — Pilot):** Ship **Verified Hardware File Import** (native parsers for Dashr, Witty, Brower, and Chronojump CSV/JSON exports mapped to `CF-AMS-ID`) + **QR-code athlete check-in** + immutable `"Hardware-Verified"` provenance tags.
   - **Phase 2 (Performance Centre & Citywide):** Add **Direct REST API Sync** (Supabase Edge Functions pulling from **VALD External API** and **Hawkin Dynamics REST API**) and a **Local PC Bridge** for real-time, 100% offline **Chronojump** capture.

---

## 1. Mapping Hardware to Core Fit AMS's Physical Test Battery

Directly mapped to the draft templates in [CORE-FIT-ASSESSMENT-RESEARCH.md](../CORE-FIT-ASSESSMENT-RESEARCH.md):

| Core Fit Assessment Card | Key Metrics Required | Primary Hardware Category | Gold-Standard (Hub / Elite) | High-Value / District Gym Option |
| :--- | :--- | :--- | :--- | :--- |
| **1. Linear Sprint (10 m & 30 m splits)** | 10 m split, 30 m split (s), same-attempt pairing | 3-Gate Wireless Timing Gates (0 m, 10 m, 30 m) | VALD SmartSpeed Plus · Microgate Witty (Double-Beam) | Dashr Silver (3-Gate) · Chronojump WICHRO |
| **4. Modified 505 / 12–13. DFB Slalom** | Total time (s) by plant foot / ball vs. no-ball | 1–2 Gate Timing Gates | Microgate Witty · VALD SmartSpeed | Dashr Silver (1–2 Gates) · Brower TCi |
| **5. Reactive Y-Sprint** | Time (s), cue direction, error | Timing Gates + Reactive LED Light Pods | VALD SmartSpeed (built-in LEDs) · Microgate Witty SEM | Dashr Silver + Dashr Reaction Lights |
| **2. Countermovement Jump (CMJ)** | Jump height (cm), flight time / impulse, L/R asymmetry | Dual Force Plates or Contact/Optical Mat | VALD ForceDecks · Hawkin Dynamics Dual Plates | Chronojump Contact Mat · Hawkin Foundation Plate · MyJump Lab (240fps video) |
| **10. Drop Jump** | Jump height, ground contact time (ms), RSI | Force Plates or Contact/Optical Mat | VALD ForceDecks · Hawkin Dynamics · Optojump | Chronojump Contact Mat (flight + contact time) |
| **9. Isometric Mid-Thigh Pull (IMTP)** | Relative peak force (N/kg), absolute peak force (N) | Force Plates + Fixed Rack | VALD ForceDecks · Hawkin Dynamics Dual Plates | *Hub-only specialist test* (Chronojump Force Sensor for budget) |
| **3. Standing Broad Jump / Mobility / Stature** | Distance (cm), height (cm) | Calibrated Tape / Stadiometer | Calibrated jump mat + digital stadiometer | Standardized tape/box + Coach PWA photo/dual-check |
| **6–7. Yo-Yo IR1 / 30–15 IFT** | Completed distance (m) / final stage speed (km/h) | Audio System + Roster Tap-Out | Bluetooth PA speaker + Coach PWA live tap-out | Same (no specialist hardware needed) |

---

## 2. Hardware Landscape Comparison

### 2.1 Timing Gates (Speed, Agility & Reactive COD)

| System | Pricing Model (Est. USD) | Accuracy & Anti-False-Trigger Tech | Athlete ID & Throughput | Data Export & AMS Integration | Best Fit for Core Fit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **VALD SmartSpeed Plus / Dash** | **Subscription:** ~$3,600+/yr for 4-gate Plus (3-yr minimum, 3%/yr escalator). All-inclusive warranty & unlimited profiles. | Single/error-corrected laser + built-in **reactive LED lights** on gates. | App queue + optional RFID; fast team workflow. | **Free External REST API** (VALD Hub OAuth `clientId`/`clientSecret`) + native Smartabase/Kitman connectors. | Elite Hub if ongoing USD SaaS budget is approved. |
| **Microgate Witty (Single / Double)** | **One-Time Purchase:** ~$2,200–$2,500 (Single) · **~$2,800–$3,200+ (Double-Beam 2-gate kit)**. Extra gates ~$400–$500. | **Gold-standard double-beam photocell** (prevents false arm/hand triggers; triggers on torso). 433 MHz radio (150 m range). Optional Witty SEM cognitive lights. | Witty Timer console + ProMove BLE app. | Proprietary BLE/Cloud; **CSV/Excel export** via Witty Manager / ProMove. No open public REST API. | **Best one-time purchase for pro-grade accuracy** (no recurring USD subscription). |
| **Dashr (Silver / Blue)** | **One-Time Purchase:** 1-Gate ~$475 · 2-Gate ~$940–$1,640 · **3-Gate ~$1,390–$2,090**. Roster spots: 10 free, then cheap non-expiring packs (~$20+). | Independent RF lasers (Silver line), optional **Reaction Lights** & jump laser module. | **AutoID Bluetooth RFID Module** — athlete taps wristband, auto-arms gates & stamps time hands-free! | Cloud Dashboard **CSV/Excel bulk export** + CoachMePlus/Hudl connectors. | **#1 Recommended Timing Gate for Addis Ababa Combines** (hands-free RFID, modular, no heavy annual SaaS). |
| **Brower TCi (Smart)** | **One-Time Purchase:** 1-Gate ~$1,359 · **2-Gate ~$1,589–$1,758** (with smartphone BLE interface). | Proven rugged single-beam laser gates; long battery life. | Smart Start ID numbers via BLE mobile app. | Mobile app **CSV export**. No open developer REST API. | Solid mid-tier alternative, but less modern/modular than Dashr Silver. |
| **Freelap Pro Coach BLE** | **One-Time Purchase:** Starter ~$535–$780 · Team Pro Coach BLE Pack ~$1,500–$2,200+ (chips ~$135 ea, transmitters ~$152 ea). | Magnetic chip transponder (worn on waistband) — **times multiple athletes simultaneously** on overlapping reps. | Each athlete wears a unique FxChip BLE. | MyFreelap app + cloud **CSV export**. Limited public API. | Great for **training/multi-athlete queues**, slightly less standardized than photocells for formal selection combines. |
| **Chronojump WICHRO** | **One-Time Purchase:** **~€897 (2 gates) to €1,605+ (multi-gate)**. **100% Open-Source** software & hardware. | Wireless RF photocells, peer-reviewed in sports science journals. | Managed via free PC/Linux/Mac desktop app (USB receiver). | **Open local SQLite DB + CSV + open-source code.** Zero foreign cloud required! | **#1 Budget & Sovereign Option for District Gyms** (zero subscription, 100% offline/local). |

### 2.2 Force Plates, Jump Mats & Optical Jump Systems (CMJ, Drop Jump, IMTP)

| System | Pricing Model (Est. USD) | Capabilities (Core Fit Tests) | AMS Integration & API | Best Fit for Core Fit |
| :--- | :--- | :--- | :--- | :--- |
| **VALD ForceDecks** *(Mini / Lite / Max)* | **Subscription:** **~$3,200+/yr** (3-yr commitment, all-inclusive warranty/replacements, unlimited users). | Dual wireless force plates: **CMJ, Drop Jump, IMTP**, L/R asymmetry, RFD, impulse-momentum jump height (1,000 Hz). | **Free External REST API** (VALD Hub) + native AMS connectors. | Gold standard for **Hub Performance Centre** if subscribing to VALD ecosystem. |
| **Hawkin Dynamics** *(Foundation / Dual)* | **Subscription:** **Foundation Single Plate ~$1,200–$1,500/yr** (or ~$3,000 for 3-yr upfront); Dual Plates custom quote. | Wireless force plates: **CMJ, Drop Jump, IMTP**, RSI-modified, braking RFD, L/R asymmetry (dual). | **Clean REST API** (date-range queries, `hawkinR` ecosystem, native Teamworks/AthleteMonitoring connectors). | **Best API-first Force Plate**; Foundation single plate is the most accessible pro force-plate entry point. |
| **Microgate Optojump** | **One-Time Purchase:** **~$2,500–$3,500+** (1-meter kit) up to $10,000+ for track strips. | 1,000 Hz infrared optical bars: CMJ, Drop Jump, contact time, gait/stride mechanics. No mechanical wear. | Desktop software + CSV export. | Elite lab tool; overkill vs. force plates (cannot measure IMTP strength). |
| **Chronojump Contact Mat** | **One-Time Purchase:** **~$140–$500** (A3 to DIN-A1 mat + Chronopic). **Open-source, $0/yr.** | Flight-time **CMJ** & **Drop Jump** (jump height + ground contact time + RSI). Peer-reviewed validation. | **Open local SQLite DB + CSV.** Runs 100% offline on a station laptop. | **#1 District Gym Jump System** — 10× cheaper than force plates, zero recurring fees, fully objective. |
| **Just Jump Mat** | **One-Time Purchase:** ~$845–$1,100. | Standalone rubber mat + handheld LCD box (CMJ + plyo contact time). | **None** (manual read-off from LCD screen — reintroduces transcription/bias risk!). | **Not recommended** for Core Fit (no digital export defeats anti-bias mission). |
| **MyJump Lab (Smartphone App)** | **One-Time Purchase:** ~$20–$50 app on 240 fps iPhone/Android. | Validated high-speed video frame-counting for CMJ, Drop Jump, Sprint. | CSV export; requires manual frame selection by assessor. | Ultra-low-cost backup, **but manual frame picking leaves room for human bias** — flag separately from hardware gates/mats. |

---

## 3. How Top Academies Eliminate Manual Bias: The Hardware-to-AMS Pipeline

To fulfill Core Fit's anti-nepotism mandate, hardware alone is not enough — **how the reading travels from the sensor into PostgreSQL** determines whether tampering is possible.

```mermaid
flowchart LR
    ID["1. Athlete Identity Binding\nScan Core Fit QR / RFID Band\n(Pseudonymized ID: CF-2026-00412)"]
    HW["2. Objective Sensor Capture\nTiming Gate / Force Plate / Contact Mat\n(Raw Hardware Reading + Timestamp)"]
    ING["3. Automated Ingestion Pipe\nREST API / Signed CSV / Local Bridge\n(Zero Manual Typing)"]
    DB["4. Core Fit PostgreSQL (Ethiopia)\nImmutable Attempt + capture_source='hardware'\nSHA-256 Payload Hash + RLS Audit Trail"]
    REV["5. Anti-Tamper Governance\nHardware values LOCKED\nCorrection requires 2nd Independent Reviewer (P04)"]

    ID --> HW --> ING --> DB --> REV
```

### The 5 Anti-Bias Controls to Implement in Core Fit AMS

1. **Pseudonymized Athlete Binding (QR / RFID):**
   - Core Fit AMS already generates a permanent **AMS Number + optional QR code** per athlete (PRD P12/P15).
   - At a Dashr/VALD/Hawkin/Chronojump station, athletes are registered **strictly by their pseudonymized `CF-AMS-ID`** (never real name or DOB).
   - Scanning the athlete's QR code or RFID band right before the run binds the sensor output directly to `athlete_id` — preventing coaches from assigning a fast run to a different player.
   - **Bonus Legal Win:** Because no real names, DOBs, or health data ever enter VALD Hub, Hawkin Cloud, or Dashr Cloud, **Proclamation No. 1321/2024 cross-border PII rules are completely respected!**

2. **Immutable Provenance Tagging (`capture_source`):**
   - Extend Core Fit's attempt record with a server-enforced provenance tier:
     - `hardware_api_direct` (highest trust — pulled directly via authenticated VALD/Hawkin REST API)
     - `hardware_bridge_local` (highest trust — pushed by signed local Chronojump bridge)
     - `hardware_file_import` (high trust — unaltered Dashr/Witty/Brower CSV with SHA-256 file hash stored in audit log)
     - `manual_entry` (standard trust — coach-typed stopwatch/tape reading)
   - Display a visible **"Hardware-Verified"** badge on athlete profiles and selection reports so scouts and government reviewers immediately distinguish machine-captured metrics from manual entries.

3. **Write-Once Hardware Lock (Leveraging Existing PRD P04):**
   - Once a hardware-originated attempt lands in PostgreSQL, coaches **cannot edit the numeric value**.
   - Coaches may only mark a trial `invalid` with a mandatory fault reason (e.g., *false start*, *slip*, *arm swing violation*) — and the raw invalid reading stays permanently visible in the audit trail (PRD P26).
   - Any post-finalization override requires Core Fit's existing **independent second-reviewer approval** (PRD P04).

4. **Strict Method Separation (Leveraging Existing PRD P05 & P73):**
   - Core Fit's architecture already separates incompatible methods. A manual stopwatch 30 m sprint and a Dashr/Witty gate 30 m sprint stay in **distinct series**, and **government aggregate reports can enforce a hardware-only eligibility filter** for designated citywide combines.

5. **Optional Photo/Video Spot-Audit at Combine Stations:**
   - For high-stakes citywide selection trials, a tripod smartphone at the finish line or force plate records continuous timestamped video (stored locally in Ethiopia) so any disputed outlier can be verified visually by the Programme Lead.

---

## 4. Technical Integration Patterns for Core Fit AMS

Because Core Fit AMS runs on **PostgreSQL + Supabase Edge Functions** (hosted in Ethiopia under Option B), integrating hardware does not require rewriting the platform. Four clean patterns cover every device tier:

| Pattern | Supported Hardware | How It Connects to Core Fit AMS | Offline Resilience | Engineering Effort |
| :--- | :--- | :--- | :--- | :--- |
| **1. Hardware CSV/JSON Auto-Import** *(Start Here — Phase 1)* | **Dashr, Microgate Witty, Brower TCi, Chronojump, Freelap** | Coach exports raw CSV from the hardware app/PC and drops it into Core Fit's **Batch Import UI** (reusing PRD P63–P66 validation pipeline). Core Fit parses vendor-specific columns, computes a SHA-256 hash of the raw file, matches `CF-AMS-ID`, validates units/ranges, and commits `hardware_file_import` attempts. | **100% Offline-Safe** (capture all day offline, upload CSV when back on Wi-Fi). | **Low (1–2 weeks)** — reuses existing import architecture. |
| **2. Direct Cloud REST API Pull** *(Phase 2 — Hub)* | **VALD (ForceDecks + SmartSpeed), Hawkin Dynamics** | A scheduled or button-triggered **Supabase Edge Function** in Ethiopia authenticates to VALD Hub / Hawkin REST API (OAuth/Bearer), pulls new trials since `last_synced_at`, resolves `external_id → athlete_id`, and upserts immutable `hardware_api_direct` attempts. | **High** (hardware apps cache locally on tablet, sync to vendor cloud on Wi-Fi, then Core Fit pulls automatically). | **Medium (2–3 weeks per vendor)** — clean REST/JSON mapping. |
| **3. Local Station Bridge Agent** *(Phase 2 — Sovereign Offline)* | **Chronojump (Mats + WICHRO Photocells), USB Timers** | A lightweight Python/Node service running on the gym laptop watches Chronojump's local SQLite database or USB serial stream in real time, signs each attempt with a station API key, and pushes it to Core Fit's Addis Ababa API (queuing locally if offline). | **100% Offline & 100% Domestic** (zero foreign cloud involved at any step). | **Medium (2–3 weeks)** — ideal for government-owned district gyms. |
| **4. Direct Web Bluetooth (BLE) in PWA** *(Phase 3 — Future)* | Select open-GATT BLE sensors | Coach PWA reads sensor data directly via Chrome Web Bluetooth API. *(Caveat: Apple iOS Safari still does not support Web Bluetooth, and VALD/Witty/Brower encrypt their BLE protocols.)* | **100% Offline** on Android tablets/phones. | **High** — only viable for open-protocol BLE hardware on Android. |

---

## 5. Recommended Hardware Procurement & Rollout Roadmap

### Tier 1 — Addis Ababa Pilot (Months 1–6: 1 Core Fit Hub + Mobile Combine Kit)
**Goal:** Deliver unmistakable, tamper-proof objective testing for the 300–1,000 athlete pilot without locking into heavy recurring USD subscriptions before citywide funding is secured.

| Equipment | Recommended Model | Est. Cost (USD) | Billing Type | Covers Core Fit Tests |
| :--- | :--- | :--- | :--- | :--- |
| **Timing Gates + RFID + Reaction** | **Dashr Silver 3-Gate System + AutoID RFID Module + 2 Reaction Lights** | ~$2,200 – $2,600 | One-time (+ ~$100 roster credits) | 10 m / 30 m Sprint, Modified 505, Reactive Y-Sprint, DFB Slalom |
| **Jump & Strength (Option A — Budget Hub)** | **Chronojump DIN-A1 Contact Mat** (or 2 mats) | ~$450 – $900 | One-time ($0/yr) | CMJ, Drop Jump (flight time + contact time + RSI) |
| **Jump & Strength (Option B — Pro Hub)** | **Hawkin Dynamics Foundation Plate** *(or VALD ForceDecks Lite if enterprise budget)* | ~$1,500/yr *(or $3,200+/yr VALD)* | Annual SaaS | CMJ (impulse), Drop Jump, IMTP peak force + REST API |
| **Anthropometry & Field Kit** | Seca portable stadiometer, calibrated broad jump mat, cones, PA speaker | ~$400 – $600 | One-time | Standing height, Broad Jump, Yo-Yo IR1 / 30–15 IFT |
| **Total Pilot Hardware Kit** | **Budget Sovereign Kit:** ~$3,100–$4,100 one-time · **Pro Force-Plate Hub:** ~$4,100–$6,400 Year 1 | | | |

### Tier 2 — Citywide District Gym Scale (Months 6–18: Outfitting 5–10+ District Sites)
**Goal:** Equip every district gym with standardized, rugged, zero-subscription hardware while keeping the flagship **Hub Performance Centre** (with dual force plates) for quarterly/semi-annual benchmark combines:
- **Per District Gym Kit (~$1,400–$2,100 one-time per site):**
  - 1× **Chronojump DIN-A1 Contact Mat** (~$450) + 1× **Chronojump WICHRO 2–3 Gate Kit** (~$950–$1,600) — **zero annual USD subscriptions**, open-source, 100% offline/sovereign, connected via the Core Fit Local Station Bridge.
- **Flagship Core Fit Performance Centre (1× Central Hub):**
  - **Dual Force Plates** (**Hawkin Dynamics Dual** or **VALD ForceDecks**) for full L/R asymmetry & IMTP strength profiling + **Microgate Witty Double-Beam** or **VALD SmartSpeed** for official citywide selection combines, synced directly via REST API.

---

## 6. Key Decisions to Confirm Before Purchasing Hardware

1. **Forex & Subscription Tolerance:** Can Core Fit / the government partner sustain recurring annual USD subscriptions ($1,500–$6,800/yr for Hawkin/VALD), or should procurement strictly prioritize **one-time capital purchases** (Dashr Silver, Microgate Witty, Chronojump) to avoid Ethiopian forex renewal risk?
2. **Import & Customs Lead Time:** Factor 4–8 weeks for international shipping and Ethiopian customs clearance (and check whether the Addis Ababa Sports Bureau / MInT can issue a **duty-free sports/educational equipment waiver letter**).
3. **Mobile Combine vs. Fixed Site Kits:** For the 300-athlete pilot, **one portable high-tech kit** (Dashr 3-Gate + RFID + Force Plate/Mat) transported by Core Fit's assessment team across district gyms guarantees **100% equipment equivalence** across every district — eliminating site-to-site hardware bias on Day 1!
