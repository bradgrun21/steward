# Ideas to build next

Kept here so they are not lost between sessions. Order is the suggested priority.

## Before relying on it day to day
1. Invite-only sign-up (anyone can currently create an organization).
2. Turn on email (Resend): vendor reminders, emailed visit lists, password reset.
3. Backups for the database and the photo disk.

## Vendor side, matching how vendors really work
4. "Text it" button: open the phone's messages with the visit-list link filled in.
5. Staff log the visit: "Visit happened" on a work order (date, invoice photo, tick what was done). Vendors never need the app.
6. Before and after photos on each visit item when it is checked off.

## Map
7. Drop the pin from the phone at the moment of taking a walkthrough photo.
8. Pin assets too (valves, backflow preventers, shutoffs, breaker panels).
9. Repeat-problem view: faint pins for work closed in the past year.

## For selling it
10. A clean second organization for the bakery (five locations).
11. Monthly client summary page: work done, money spent, what's open, inspections due.

## Built, waiting to go live (branch `nameplate-gps`)
- Scan a nameplate: a phone photo of the data plate fills in the asset (make, model, serial, build year, specs). Needs `ANTHROPIC_API_KEY`.
- GPS pinning: the phone's location drops a pin on an uploaded map picture, after a one-time two-spot setup per map.
- Equipment shows on the Map page (item 8 above).
