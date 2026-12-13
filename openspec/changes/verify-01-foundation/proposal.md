## Why

Foundation and environment checks must meet P07, P50, P51, P76, P78 before this stage can be accepted.

## What Changes

- Build from the lockfile and validate the generated database payload against the web types.
- Round-trip dates including Pagume 6 in all four language and calendar combinations.
- Confirm test credentials fail across environments without using real records.

## Capabilities

### New Capabilities

- `01-foundation` — Foundation and environment checks.

## Impact

Staff web application, scoped Supabase operations and the integration suite. Use synthetic fixtures for local verification.
