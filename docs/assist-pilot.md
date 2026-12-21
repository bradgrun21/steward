# Steward Assist pilot

- [x] Install locked dependencies and isolate a feature branch.
- [x] Verify read-only building equipment lookup with synthetic data.
- [ ] Add explicit per-site grants, audited inventory movements and counts.
- [ ] Add Teach Steward proposals, evidence and reviewer approval.
- [ ] Add authorized knowledge retrieval and optional Claude photo questions.
- [ ] Pilot Gemini Live with limits, then compare Duplex separately.
- [ ] Add report drafts, review queue and verified savings. No automatic dispatch.
- [ ] Verify on iPhones, including both languages, before rollout.

## First step

The pilot lives under Equipment → Tools → Assist pilot. Use the existing authenticated
Steward app. No change to public QR reporting. No provider keys, migration or billing.
The building restriction applies to this lookup only. Existing Steward access is
unchanged. Do not create new limited staff accounts based solely on this pilot.

For isolated testing use a new database, never a production connection. Run npm ci,
npm run seed and find the synthetic organization, top-level building and active user
UUIDs in that database. Configure only the local server with these variables.

- STEWARD_ASSIST_ENABLED=true
- STEWARD_ASSIST_ORG_ID (one organization UUID)
- STEWARD_ASSIST_BUILDING_ID (one root location UUID)
- STEWARD_ASSIST_USER_IDS (comma-separated user UUIDs within that organization)

Restart and sign in as an allowed user with Equipment and Locations visible.
Try a room name, model and printed code. Try a second building, a different user
and a switched organization. Only authorized active equipment should be visible.
Set STEWARD_ASSIST_ENABLED=false and restart to disable. Do not merge to main
or change hosted settings during this step.
