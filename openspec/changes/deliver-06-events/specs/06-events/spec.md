## ADDED Requirements

### Requirement: Assessment events and offline capture
The system SHALL satisfy P04, P08, P27, P28, P29, P78, P81, P82 as described in the approved AMS product requirements.

#### Scenario: Assessment events and offline capture acceptance
- **WHEN** Two disconnected devices propose attempt two for distinct runs
- **THEN** Both physical runs survive in order and retries create no extra attempt
