# Steward Assist at Palm Valley

The pilot has three jobs. Set up a real place to store supplies, record and
find the supplies there, and turn an issue found on a walkthrough into a
work order. Start with one room, one shelf and one staff tester.

## Storage locations

Open More → Storage locations. Select a building and a room, or choose
Building-wide for a shared area. Submit a named cabinet, closet or rack.
The same form appears under Storage locations on a building or room page.
Reviewers approve or reject suggestions. Rejection removes a pending suggestion.
Approved storage remains permanent in this pilot.

Check that a reviewer can approve, that ordinary staff cannot approve, and
that pending storage cannot be used for inventory. Confirm a duplicate name
in another room stays separate. Each approved location has a Scan here link
and a View or add supplies link. Verify the selected building and exact spot
on both paths. A room lists supplies physically stored there.

A reviewer with Map access can expand Pin it on the map on an approved
storage location. Choose the floor plan, tap the spot and Save pin. If a
plan is missing, add one under Map first. Confirm Show on map opens the
correct pin and that the green storage pin opens inventory for that spot.
Test with a second staff member who has Map and Inventory access.

## Inventory

Open More → Inventory or choose Inventory from the desktop navigation.
Tap any row to see the product photo, on-hand totals, counts at each spot,
purchase links and the rooms that use the item. Tap Set count or Edit count
to enter an exact count or adjust with − and +. Zero means out of stock.
An uncounted spot stays blank and makes the total partial.

Edit item lets a reviewer change the name, category, photo, shared counting
unit, purchase links and notes. Use Add storage spot for stock kept in a
second closet, then enter the quantity stored there. Use Link locations
for rooms or buildings where the product is used. These appear on the
location page and do not increase the total. Open a storage pin or filter
by building to check only the quantity stored at that location.

Reviewers can save edits directly or Save & approve a new item. Other staff
use Submit for review. A suggestion stays separate until approved. Recheck
the latest record if an older suggestion conflicts with a more recent edit.

Use Scan here from a storage location or open More → Inventory → Supply walk.
Use Add manually for a manual draft. For a scan, open the camera, then tap
Scan or Talk & scan. One compressed still and the optional transcript go to
the draft service. The device may use a speech service. Select Save item
photo to keep a compressed image after submission. Unchecked images are
not saved. Only text drafts survive a refresh before submission. Steward
does not store the audio. Keep people and private information out of frame.

Check the proposed size, category, building and shelf. Use Edit to correct
any field. If spoken directions change within the same building, confirm
the original cabinet with Keep in when appropriate. Add to walk queues one
draft. Review and send up to 30 items for approval. Text drafts can recover
in the same tab for eight hours since the last edit, scoped to the user and
organization. Check that package sizes are separate from the on-hand count.
Inventory → Review is the approval queue when suggestions are pending.

On an iPhone, check camera denial, manual entry, voice correction, reload
before submission and two items in one spot. Try finding AA batteries among
AAA and asking “Where do we keep TP?” in Assist. Check that an approved empty
cabinet is searchable. Try a room-only search and then clear the checkbox.
Verify the actual supplies at the shelf without coaching the tester.

## Walkthroughs for work orders

Open Assist → Walkthroughs, choose a building and tap Start. Select the
room once, then change it when you move. Use Open camera → Snap & speak,
or choose a photo and type or dictate in the description. Try “Two lights
out by the front door. Assign to me. High priority. Due tomorrow.” Use
the keyboard mic if browser dictation is unavailable.

Save & draft saves the original finding and sends the note and first
compressed photo per issue to Anthropic. Keep people and private
information out of frame. Save without AI skips this step. Keep the page
open during uploads. Capture the next issue while drafting runs. For
separate issues from a set of photos, select Each photo is a separate
issue. The note applies to every photo. Check manual findings in Review
if drafting fails. Retry any unconfirmed uploads before leaving.

In Review, verify the room, task, owner, priority, trade, due date and
photos. Compare possible duplicates with recent open work. Select ready
skips flagged issues. Review and include those individually as appropriate.
Review edits apply when orders are created. Saving a finding writes it to
Steward even if you stop before order creation. Confirm only real work.

Create up to 50 in-house orders at once. Check the linked orders and
report, finish the walk and reopen it. The batch follows approval rules
and contacts no vendors. Individual actions, vendor orders & holds opens
the separate decision screen. A vendor order there may notify a vendor.
Keep vendor dispatch out of the pilot.

## Access and setup

Use an isolated database and synthetic records for development. Run npm ci
and npm run seed. Disable outbound mail and SMS in the test environment.
Use separate reviewer and staff accounts. Validate a non-pilot account and
a switched organization. Confirm signed-out equipment QR reporting still works.

- STEWARD_INVENTORY_ENABLED=true enables storage and inventory.
- STEWARD_ASSIST_ORG_ID is the permitted organization UUID.
- STEWARD_ASSIST_USER_IDS lists authorized active facilities users by UUID.
  They need visible Assets and Locations tabs. All listed staff can see
  pending inventory and storage across the configured buildings.
- STEWARD_INVENTORY_REVIEWER_IDS lists the subset that can approve submissions,
  including their own. Use comma-separated UUIDs for both lists.
- Map existing root location UUIDs to STEWARD_MISSION_NORTH_ID (North Building,
  Building 1), STEWARD_MISSION_SOUTH_ID (South Building, Building 2),
  STEWARD_MISSION_WEST_ID (West End, Building 3) and STEWARD_EDINBURG_ID
  (Edinburg, a separate campus). Omit unconfigured sites. Duplicate or
  invalid mappings disable inventory.
- Walkthroughs uses its existing tab permissions. Keep Walkthroughs and
  Work orders visible for the staff tester. Existing equipment lookup
  uses STEWARD_ASSIST_ENABLED and STEWARD_ASSIST_BUILDING_ID separately.
- STEWARD_TEACH_ENABLED=true and ANTHROPIC_API_KEY enable paid inventory and
  walkthrough drafting for eligible pilot users. The per-process limit of six requests per minute per user/IP
  does not cap spend. Leave these off for the first manual test.
- Keep applied migrations and backup schemas intact. Migration 0054 adds
  optional counts, purchasing, photos, additional storage and usage links
  at database startup. Existing items start uncounted.
