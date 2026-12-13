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

## Built, waiting to go live (branch `floor-plans-safety`)
- Floor plans per building and floor on the Map page.
- Shutoffs and safety layer (water, gas, electrical, extinguishers, AED and so on), printable.

## Ideas from the building-record discussion
- "What each unit serves": tap a unit and see the rooms it covers.
- Problem heat map by room.
- Printable building report with equipment ages and a replacement forecast.
- Read-only client view, and a survey-only account type, to sell the building record as a standalone service.
- 3D model viewer or a walkthrough link on a building page.

## Built, waiting to go live (branch `bulk-invoices`)
- Upload invoices in bulk (PDFs or pictures), read automatically when the AI key is set.
- Import vendors from a spreadsheet with several contacts each; address and extra contacts on the vendor page.

## Shipped after the list above
- Invoice line items with a unit per line; "Billed to this unit" on each unit's page.
- Capital plan page: replacement forecast, book value, repair-or-replace flag, fixed-asset export.

## Held back on purpose
- A tax-treatment column on the capital plan (set by the client's accountant). Add when a real client's accountant asks for it.
