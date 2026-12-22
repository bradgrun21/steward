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

## Step 2 — Palm Valley inventory

Migration 0050 creates an empty directory. Apply only in an isolated test database
during the pilot. No users, locations or stock are seeded by the migration.
Existing organization backups include inventory history. A building with history
cannot be deleted, including after archiving items.

Set STEWARD_INVENTORY_ENABLED=true and reuse STEWARD_ASSIST_ORG_ID and
STEWARD_ASSIST_USER_IDS for authorized facilities staff. If Step 1 is enabled,
those same users also get Step 1 lookup access. Set STEWARD_INVENTORY_REVIEWER_IDS
to a comma-separated subset (proposed director and owner). Reviewers can approve
their own submissions. Everyone on the list can see pending suggestions across
all configured buildings. This is separate from the single equipment lookup site.

Map each configured site to a different existing top-level location UUID.
Omit sites outside the test. Invalid mappings disable the directory.

- STEWARD_MISSION_NORTH_ID — Mission Campus, North Building (Building 1)
- STEWARD_MISSION_SOUTH_ID — Mission Campus, South Building (Building 2)
- STEWARD_MISSION_WEST_ID — Mission Campus, West End (Building 3)
- STEWARD_EDINBURG_ID — Edinburg Campus, Edinburg

Open Assets → Tools → Inventory. Submit batteries with a shelf location, approve,
find by campus and suggest a move. Confirm the original stays visible until approval.
Try rejecting the move as a reviewer and verify regular staff cannot approve.

Optional STEWARD_TEACH_ENABLED=true uses the existing server ANTHROPIC_API_KEY
for paid drafts. Each explicit draft request sends one optional JPEG and typed or
keyboard-dictated description to Anthropic. No audio recording or photo storage
in Steward. The per-process limit of six attempts per user/IP per minute is not
a spending cap. Confirm provider settings and budget before activation.
Disable both new flags to hide the workflow while retaining data.

## Step 3 — Room and building storage

Apply migration 0051 in the isolated pilot. No extra settings are needed.
Locations → building → room → Storage locations lets staff suggest a cabinet,
closet or rack. Use the building page directly for standalone hallway storage.
The building view includes its rooms. Review on either page. Rejection discards
the pending suggestion. Approved storage remains permanent in this pilot.

Try a Warehouse rack in a test West End building. Approve the rack, select
View or add supplies → Add item, enter the shelf and submit. Approve the item
in Inventory → Review. Check the room, building, and storage filter. Confirm
the rack is absent from the Edinburg selector. Existing manual spots remain
valid and can be linked through Suggest change. Storage describes where stock
is kept. Rooms that consume those supplies are a separate future relationship.

## Step 4 — Steward Assist launcher

The signed-in workspace shows Assist to eligible pilot users. Existing admin chat
remains separate. Ask searches approved inventory and scoped equipment with
keyword matching, including questions like “Where are the AA batteries?”.
Room results reflect physical storage only. Clear the context checkbox to
search other permitted locations. Teach opens inventory entry and preselects
the configured building from the current room. Choose the exact storage
location manually. Live Assist is an informational placeholder.

For a private phone trial, use an isolated HTTPS instance of this branch with
access restricted to testers, a new empty database and session secret, and
synthetic data. Do not expose the development seed credentials. Use a unique
staff login and a separate reviewer. Leave provider keys, SMS, mail and Teach AI
off for the first pass. Test 390px width and landscape, bottom dock clearance,
keyboard, dialog dismissal, room-only versus global results, review, and a
non-pilot login. Check photo drafting separately after enabling it explicitly.

## Step 5 — Supply walk

Open /inventory/walk from Assist or Inventory. The existing verified inventory
gate controls the page. No new database, schema, provider keys or grants.
Room context comes from ?at= and approved storage from ?storage=. Both are
validated against the signed-in scope. The classic inventory form remains.

Open camera requests the rear camera. Scan submits one frame. Talk & scan
captures a frame at the tap and sends it with the final transcript. Selecting
a photo also submits a single compressed still. Speak without the camera for
a description alone. Browser speech recognition can involve a device vendor's
speech service. If unsupported, type or use keyboard dictation. Enable voice
playback or tap Replay when the browser restricts automatic playback.

The Anthropic draft endpoint uses the same pilot access and rate limit as
Teach. It accepts corrections to one draft at a time. Simple building answers
and short quantity corrections can be handled without another model call.
A reported count is an observation stored in notes, not a stock transaction.

Use Add to walk to queue a draft. Text drafts recover in the same tab for up
to eight hours since the last edit, scoped to user and organization. No photo
or audio is persisted by Steward. Review submits up to 30 new items in one
transaction. An exact retry with the same IDs is safe. Approval still happens
in Inventory → Review. Find matches approved records and speaks directions.
Exact duplicate checks cover names and storage spots, not alternate spellings.

Validate on iPhone with a camera scan, voice correction, a second item in the
same room, a reload before submission, and camera denial. To test without
adding records, discard the draft and remove any remaining rows before leaving.

## Room and equipment guides

Migration 0052 adds facility_guides. Guide access uses the verified inventory pilot organization,
account list, visible Locations and Equipment tabs and configured building roots. The inventory
reviewer list controls publication. STEWARD_TEACH_ENABLED and the existing Anthropic key enable
optional text organization. Manual teaching, approval, guide search and playback work with AI disabled.

Open Assist → Guides or use Teach Steward on an eligible room or equipment page. Equipment must
be active and have an assigned location. Reviewers can find unassigned records under Needs a location
in the teaching picker. The existing public equipment QR page keeps its reporting form. Signed-in
eligible staff also get a shortcut to the unit's guides. A building includes its rooms and equipment.
A room includes its own guides and the equipment assigned directly to it.

- Teach by typing or using short browser speech recognition turns. The browser or operating system
  may process audio using its own speech services. This feature sends no audio to Steward or Anthropic.
  Organize with AI sends the note and guide type to Anthropic. Keep sensitive data out of notes.
  Only phrases from the transcript can become steps. Check the order, boundaries and warnings in preview.
- Unsubmitted drafts use per-account, per-target session storage with an eight-hour recovery window.
  Submitted guides contain structured text and authorship. Pending submissions are visible to their
  author and designated reviewers. Staff search and guided playback use approved versions only.
  Reviewers can explicitly publish a preview. Approved changes archive the previous version.
- Guide me reads the approved steps on demand. Tap the microphone for one navigation command.
  Stop and get help can prefill a new work order if the user has access. The user reviews and submits
  the existing form. The walkthrough itself never dispatches work or records a resolution.
- Physical phone checks should include microphone denial, keyboard dictation, short pauses, replay,
  switching tabs, escalation from an intermediate step and scanning a QR label while signed out.
