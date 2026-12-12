# Core Fit AMS modules

One shared application supports all participating organizations. The first release is the staff workflow for physical assessments and progress. Memberships, billing and facility operations belong to the wider gym programme. Routine training attendance is outside the AMS pilot scope.

The two platform roles are System Administrator and Programme Lead. The System Administrator has full AMS access across organizations, manages Programme Lead assignments and can perform programme duties. Audit and independent approval rules still apply. The Programme Lead manages assigned standards, windows and aggregate reporting. Government partners receive approved reports without an AMS viewer account.

Organization Administrator, optional Branch Manager, Head Coach and Performance Coach are the four organization roles. A Branch Manager oversees assigned branches only. Small organizations can use the Organization Administrator directly.

| Order | Module | Owns | Ready when |
| --- | --- | --- | --- |
| 1 | Workspace and access | Sign-in, role-aware navigation, organization, branch and site context, six fixed role templates, configurable staff permissions and server enforcement. | Staff can enter an assigned workspace, and the server rejects reads and writes outside their assignment. |
| 2 | Organization onboarding | Guided profile, default branch and site, first-admin invitations, applicant submissions and Core Fit approval. Build admin-created onboarding first. | The intended recipient can accept the invitation. An application grants access only after approval and acceptance. Retrying approval creates one organization. |
| 3 | Athlete registry | Universal identity, three-part names, birth date, required photo, optional ID documents, provisional enrolment, automated verification, exception review and reversible merges, simultaneous enrolments, branch/site/team assignments, full-history transfers, participation eligibility and consent status. | Staff can manage assigned athletes and capture eligible provisional attempts without issuing duplicate IDs or publishing pending results. |
| 4 | Protocol library | Shared library and configurable local builder with protocol duplication, generated entry forms, supported scoring rules and versioned progress charts. | A published test can be selected for an event. Existing results retain the version used when tested. |
| 4a | Assessment outputs | Multiple raw readings, approved calculated metrics and qualitative observations within a single assessment. | Each numeric value has a traceable source and comparable history. Only the designated metric enters government reporting. |
| 4b | Protocol scoring | Configurable rules locked at publication for each shared or local version. | Best overall and independent best scores preserve their source attempts. New versions leave prior results intact. |
| 5 | Assessment events | Solo or multi-coach events, shared attendance, optional station assignments, concurrent autosave, offline drafts for prepared events, live server progress, lead review and corrections. | An athlete can attend and defer a test. Drafts sync safely after reconnecting. Online finalization requires station confirmation after sync or an authorized, audited override with a reason. Solo confirmation is automatic after sync. Late entries require review. Corrections preserve the original result and finalization can be retried safely. |
| 6 | Individual Development Plans and retests | Coach feedback, multiple objectives, targets, responsible coaches, review periods, retest dates and status. | Review each objective against its baseline and compatible retests in the original units. Preserve previous reviews. |
| 6a | Performance recovery | Restricted episode history, availability, participation restrictions, recorded clearance and recovery objectives. | Authorized staff can track metric-specific gaps across retests. Performance changes never alter clearance. |
| 7 | Programme reports | The Core Fit Programme Lead oversees reporting against government-approved standards. Track attendance, valid completions, comparable pairs and scoped aggregates. | Programme Leads see district and city trends and compare districts on the same designated tests and windows. Local alternatives never fill required results. The lead reviews reports before authorized release to the government partner. |

## Where development begins

Start with **Workspace and access** plus the admin-created path in **Organization onboarding**. Implement the Core Fit app shell and empty states, authentication, organization/branch/site/team structure, scoped staff membership, and the first-admin invitation. The rest of the modules rely on the organization and staff assignment.

Before implementing the athlete and assessment modules, specify the operation-level permissions, which existing test-event states a coach can edit, and how to assign the independent correction reviewer and authorize history transfers. Detailed workout programming, exercise libraries and daily training schedules are deferred. Publishing the live battery and setting consent, hosting and report release rules are pre-launch decisions.

Build the first-release modules and wire their workflows before populating the app with test data. Unit checks can use inputs in memory and the app can be exercised in empty states during construction. After implementation, populate a verification environment with synthetic organizations and assessment events to check the complete workflow. Production data comes after the launch approvals.
