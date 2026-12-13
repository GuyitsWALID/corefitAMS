# Foundation and environment checks

Record test commands, outcomes and commit references under Evidence. Keep unrelated changes out of this checkpoint.

## 1. Operational accessibility (P07, P78)

- [ ] 1.1 Frontend — Check the responsive sidebar, phone drawer, keyboard focus and install assets.
- [ ] 1.2 Backend — Verify workspace payloads for zero, one and multiple assignments.
- [ ] 1.3 Integration — Build from the lockfile and validate the generated database payload against the web types.

## 2. Localization (P50, P51)

- [ ] 2.1 Frontend — Provide English and Amharic text and independent calendar preferences.
- [ ] 2.2 Backend — Keep calendar days stable in storage and return localized protocol content.
- [ ] 2.3 Integration — Round-trip dates including Pagume 6 in all four language and calendar combinations.

## 3. Environment isolation (P76)

- [ ] 3.1 Frontend — Separate public environment configuration and show safe setup errors.
- [ ] 3.2 Backend — Isolate auth, databases, storage, secrets and test notification targets.
- [ ] 3.3 Integration — Confirm test credentials fail across environments without using real records.

## Evidence
