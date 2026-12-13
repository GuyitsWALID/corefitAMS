# Core Fit AMS

Core Fit AMS is a staff workspace for athlete assessments, test-event attendance, and progress over time.

## Development documents

Read the [agent instructions](AGENTS.md) and [technical handoff](TECHNICAL-HANDOFF.md) before editing. The [shared examples](contracts/staff-access.json) distinguish workspace data from invitation commands.

Follow the [OpenSpec roadmap](openspec/ROADMAP.md) for implementation checkpoints and outstanding integration work.

Phase 1 delivers the full staff web platform and an installable coach progressive web app (PWA) from one responsive codebase. Coaches can also use the browser without installing anything. Phase 2 adds one read-only athlete experience. A parent or guardian uses it for a child. When ready, the athlete requests personal access to the existing profile. Access changes after authorization, never automatically on a birthday. There is no separate guardian portal. Native apps and advanced integrations are outside the first two phases.

Use the repository copies as the shared reference for both development teams.

- [Product requirements and acceptance checks](CORE-FIT-PRD.md)
- [Architecture](CORE-FIT-ARCHITECTURE.md) and [diagram](CORE-FIT-ARCHITECTURE.svg)
- [Decision log](CORE-FIT-DECISION-LOG.md)
- [Build checklist and verification scenarios](CORE-FIT-BUILD-START.md)
- [Development, staging and production](CORE-FIT-ARCHITECTURE.md#environments-and-releases)

## Athlete history

Independently run gyms and academies each manage their own branches and sites. One athlete can enrol with several organizations. A shared identity alone grants no access to another organization's results. An approved enrolment or transfer automatically gives assigned receiving staff access to the athlete’s complete prior verified performance history throughout the active enrolment, subject to applicable consent and privacy requirements. Adding an enrolment keeps existing enrolments active. A transfer closes only the departing enrolment. The System Administrator decides disputed or unanswered transfer requests. Each active enrolment has one primary branch and may include additional branches.

When an enrolment ends, the former organization retains only records it created, subject to retention rules and restricted archive access. Inherited history access ends immediately. The former organization cannot see later results from other organizations. Preserve the universal identity and all other active enrolments.

- [Research and assessment protocols](research/README.md)
- [Design](DESIGN.md)
- [Modules and build order](MODULES.md)
- [Backend design and open decisions](BACKEND.md)

The first release starts with organization onboarding and staff access. Assessment features ship in dependency order. Test data is added after the first-release workflows are implemented.
