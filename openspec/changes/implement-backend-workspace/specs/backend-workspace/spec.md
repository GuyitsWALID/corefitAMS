## ADDED Requirements

### Requirement: Recover the workspace migration
The system SHALL support recover the workspace migration for authorized staff.

#### Scenario: Recover the workspace migration
- **WHEN** a coach holds active and revoked assignments
- **THEN** the response contains only active authorized scopes

### Requirement: Enforce scoped access
The system SHALL support enforce scoped access for authorized staff.

#### Scenario: Enforce scoped access
- **WHEN** a coach can finalize in Bole and enter results in Yeka
- **THEN** the server denies finalization in Yeka

### Requirement: Implement invitation lifecycle
The system SHALL support implement invitation lifecycle for authorized staff.

#### Scenario: Implement invitation lifecycle
- **WHEN** a recipient retries an accepted invitation
- **THEN** the intended assignment exists exactly once and no extra access is granted
