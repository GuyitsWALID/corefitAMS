# Core Fit AMS research

Start with the [quick reference](../CORE-FIT-QUICK-REFERENCE.md) for the pilot context. Use the [module plan](../MODULES.md) to check which workflows belong in the first release.

## Product and engineering

- [Ethiopian hosting and price comparison](ETHIOPIAN-HOSTING-COMPARISON.md) compares local VM tariffs, government hosting, support, recovery and colocation for the pilot.

- [Fractall daily and weekly reports](Fractall-reports.md) reviews the supplied PDFs and proposes assessment-focused reports for coaches.

- [AMS product benchmark](AMS-PRODUCT-BENCHMARK.md) compares five platforms and walks through assessment entry, reporting and coach workflows.
- [Kitman Labs](Kitman-Labs.md) covers configurable forms, role-based reports and development plans.
- [Assessment protocol library](../CORE-FIT-ASSESSMENT-RESEARCH.md) describes raw measurements, scoring, repeatability and equipment. The examples need local approval before live use.
- [Government-aligned & local deployment options](DEPLOYMENT-OPTIONS.md) evaluates Ethiopian data-sovereignty law (Proclamation No. 1321/2024, ECA, INSA) and compares four deployment models for the Addis Ababa pilot and citywide scale.
- [Self-hosted Supabase deployment runbook](SELF-HOSTED-SUPABASE-RUNBOOK.md) provides a step-by-step beginner-friendly guide to deploying Option B (Cloudflare Pages `ADD` PoP + self-hosted Supabase in Ethiopia with Caddy, Tailscale, encrypted backups, and monitoring).
- [Objective testing hardware & direct AMS integrations](HARDWARE-INTEGRATION-OPTIONS.md) evaluates timing gates, force plates, jump mats, anti-nepotism provenance pipelines, and direct AMS integration patterns (REST API, verified CSV, local offline bridge).
- [Zero-cloud hardware SDKs & PostgreSQL schema design](ZERO-CLOUD-HARDWARE-SDK-AND-SCHEMA.md) audits which vendors support 100% zero-cloud local SDK/serial/BLE capture (Chronojump, Bertec, Kistler, Tindeq, Microgate Witty) and defines the exact `ams_private` PostgreSQL migration for tamper-evident `capture_source` and direct hardware ingestion.

## Programme examples

| Brief | Development question |
| --- | --- |
| [Belgium](Belgium.md) | How can coaches follow development over time? |
| [England](England.md) | Which method details affect comparisons across sites? |
| [Germany](Germany.md) | How should a protocol record layouts, faults and attempts? |
| [Qatar](Qatar.md) | How do repeated assessments feed into coaching reviews? |
| [Saudi Arabia](Saudi-Arabia.md) | How can multiple delivery sites use a common recording format? |
| [Spain](Spain.md) | How can coaches review measurements alongside observations? |
