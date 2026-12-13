## ADDED Requirements

### Requirement: Recover the responsive shell
The system SHALL support recover the responsive shell for authorized staff.

#### Scenario: Recover the responsive shell
- **WHEN** a staff member has no assignments
- **THEN** the application shows access guidance without any athlete data

### Requirement: Connect staff authentication
The system SHALL support connect staff authentication for authorized staff.

#### Scenario: Connect staff authentication
- **WHEN** authentication fails or expires
- **THEN** protected content is cleared and the user can retry

### Requirement: Handle scoped workspace access
The system SHALL support handle scoped workspace access for authorized staff.

#### Scenario: Handle scoped workspace access
- **WHEN** the same coach has different Bole and Yeka actions
- **THEN** the interface never combines permissions across branches
