# Steward

Facilities management for churches. Version 1 covers:

- **Work orders** with photos, priority, assignment, due dates and an activity log
- **Public report form**: anyone can report a problem from a link or QR code, no login
- **Assets** with warranty, expected life, replacement cost and a QR label per asset
- **Scheduled maintenance**: recurring tasks open a work order shortly before they are due
- **Vendors and dispatch**: work orders are routed to an outside vendor by trade and site. The vendor gets a
  private link (no login) to accept, schedule, and report the work complete with photos and an invoice total.
  Each job carries a not-to-exceed amount, and bills over it are flagged for review.
- **Approval with price history** (off by default, in Settings): new requests wait for an admin. The approval
  panel shows what similar past jobs were billed, matched by equipment, trade and shared words, and suggests a
  spending limit. Approving can send the job to the vendor in the same step. Scheduled maintenance and an
  admin's own work orders skip approval.
- **Automatic dispatch** (off by default, in Settings): a new work order with a trade goes straight to the matching vendor
- **Thermostats** (Honeywell Home, read-only): an admin connects the account, each thermostat is matched to its
  AC unit, and readings are pulled every 5 minutes. A thermostat offline for 30 minutes, or a room 4°F or more
  from its set point for 60 minutes, opens a high-priority HVAC work order against that unit.
- **Locations** (buildings and rooms), **team members** with admin, staff and client levels
- **Multiple organizations**: every record belongs to one organization and is invisible to the others

"Steward" is a working name. Change it in `src/lib/constants.ts`.

## Run it

```bash
npm install
npm run seed     # optional sample data: admin@example.com / demo-password
npm run dev      # http://localhost:3000
```

With no configuration the app stores everything in `./data` (an embedded
Postgres database, uploaded photos and the session secret). Back that folder up.

## Settings (environment variables)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Use a hosted Postgres (e.g. Supabase) instead of the embedded one. Tables are created on first start. |
| `SESSION_SECRET` | Long random string that signs login cookies. Required with `DATABASE_URL` in production. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Turn on email through Resend: job links to vendors, and alerts to staff for new reports and vendor updates. Without them, links are copied or sent from your own mail app. |
| `INBOUND_EMAIL_DOMAIN`, `RESEND_WEBHOOK_SECRET` | Enable receiving on the domain in Resend, give `RESEND_API_KEY` read access, and subscribe to `email.received` at `<APP_URL>/integrations/resend/inbound`. Set the webhook signing secret in `RESEND_WEBHOOK_SECRET`. Each client has a private forwarding address in the Invoice inbox. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Turn on text messages through Twilio: a welcome text when someone opts in, and job links and visit reminders to vendors who agreed to texts. The phone number is written like `+19565550100`. In Twilio, point the number's incoming-message webhook at `/integrations/twilio/inbound` (POST) so replies reach the Messages screen, staff can text in work orders, and STOP replies are recorded. Without them no texts are sent. |
| `HONEYWELL_CLIENT_ID`, `HONEYWELL_CLIENT_SECRET` | From your Honeywell developer app. Its redirect address must be `<APP_URL>/integrations/honeywell/callback`. |
| `THERMOSTAT_OFFLINE_MINUTES`, `THERMOSTAT_DEVIATION_MINUTES` | Optional. How long a problem must last before a work order opens (defaults 30 and 60). |
| `APP_URL` | Public address, e.g. `https://facilities.example.org`. Used in QR codes. |
| `SITE_ADMIN_EMAIL` | Optional. The sign-in email of the site administrator, the one person who can see every client. Only needed if the first account ever created is not theirs. |
| `LEGAL_BRAND_NAME`, `LEGAL_CONTACT_EMAIL`, `LEGAL_CONTACT_PHONE` | Optional. The company name and contact details shown on the public `/privacy` and `/terms` pages. The name must match the brand registered for business texting. |
| `ANTHROPIC_API_KEY` | Turns on nameplate reading (optional) |
| `DATA_DIR` | Where to keep the embedded database and photos. Default `./data`. |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | Turn on the hourly copy to storage away from the server (Cloudflare R2, Backblaze B2, Amazon S3 or anything else that speaks S3). The endpoint is the address only, `https://…` without the bucket name. Use a private bucket and a key limited to it. |
| `BACKUP_S3_REGION` | Optional, default `auto`, which suits Cloudflare R2. Other providers need their own region, e.g. `us-west-004`. |

## Layout

- `src/db/schema.ts`: the tables. After changing it run `npm run db:generate`.
- `src/app/actions/`: everything that writes data. Each action checks the login and the organization.
- `src/app/(app)/`: signed-in screens. `src/app/report`, `src/app/a`: public report form.
- `src/app/v/`: the page a vendor sees from their link. `src/lib/dispatch.ts`: vendor matching and sending.
- `src/lib/honeywell.ts`: everything that talks to Honeywell. `src/instrumentation.ts`: the 5-minute timer, which
  needs a server that stays running.
- `src/lib/pricing.ts`: finds similar past invoices. Keyword-based today; the place to plug in an AI matcher.
- `src/lib/uploads.ts`: photo storage (local disk today; the one file to change for cloud storage).

## Calendar, focus items and vendor reminders

- **Calendar**: one month view of scheduled maintenance, inspections and every work order with a due or scheduled date,
  including future rounds of recurring tasks. Filter by type, trade, building and vendor. On a phone it is a day-by-day list.
- **Focus items**: notes and photos added to a recurring task (or any work order) as you notice things. They ride along
  on the task's next work order and the vendor sees them on their job link.
- **A recurring task can have its own vendor**, so each round goes straight to them, and a **reminder** (morning of,
  1, 2, 3 or 7 days before the visit) that emails the scope, focus items and link. Reminders need `RESEND_API_KEY`,
  `EMAIL_FROM` and `APP_URL`; without them the work order records that a reminder was due but not sent.

## Walkthroughs

Walk a building with a phone: take photos one after another or pick a batch from the camera roll, choose the room, add a
note if you like. Photos are shrunk on the phone and uploaded one item at a time. Afterwards, on a phone or laptop, each
item gets an action step: **Work order** (goes to a vendor through approval and dispatch), **In house** (a work order
assigned to your own team), **Wait** (keep an eye on it) or **Not yet** (needs doing, later). Wait and Not yet items
collect on the Walkthroughs page until someone acts on them. Each walkthrough has a printable findings report.
No AI diagnosis and no QR room scanning yet; photos need a signal to upload.

## Invoices, compliance and utilities

- **Invoice files**: attach a PDF or photo to any work order, with the amount, invoice number and date. Vendors can attach
  their invoice and inspection report from their job link.
- **Invoices page**: every bill in one list, a spreadsheet download (Bill No, Vendor, Bill Date, Amount, Category, Memo,
  Location) that accounting software can import as vendor bills, and "Mark as sent" so nothing is entered twice.
- **Import past invoices**: upload a CSV of old bills; each row becomes a finished work order so price guidance works
  from day one. Re-uploading the same file adds nothing.
- **Compliance**: recurring tasks marked as required inspections show as Overdue / Due soon / Current with the last
  report on file. A task can refuse to be marked done until its report is attached. The built-in list of common
  inspections is a starting point with typical US schedules, not legal advice.
- **Utilities**: one account per meter, bills entered by hand or imported from CSV, a use-per-bill chart, and a flag when
  use per day is 25% above the same month last year (or 40% above the previous three bills when there is no last year).

There is no direct QuickBooks connection.

## Nameplate scan and map pins

- **Assets > Scan a nameplate** takes a photo of an equipment data plate and fills in the asset form for review. It needs `ANTHROPIC_API_KEY` set; without it the photo is kept and the form is filled in by hand.
- Equipment pins show on the Map page under Show: Equipment.
- A map can belong to a building and floor, so each building has its own floor plans.
- **Show: Shutoffs and safety** on the Map page marks water, gas and electrical shutoffs, extinguishers, AEDs and the like. The page prints cleanly for an on-call binder.

## Bulk invoices and vendor import

- Open **Invoices → Invoice inbox** for the correct client. Select **Copy address** and forward an email with a PDF, JPEG, PNG or WebP attachment. A subject like `Work order #57` helps identify the job. Download and attach files from payment links first. You can also upload multiple files directly.
- With `ANTHROPIC_API_KEY` set, Steward reads attachments automatically and prepares drafts. Check the original file and edit any missing details. If the work order is ambiguous, pick it yourself. No forwarded invoice is recorded until an admin reviews it.
- Check totals, duplicate warnings and spending limits. Unknown costs do not count as zero. Select a reason for accepting a discrepancy so the work order history explains the decision.
- **Approve invoice** records the bill without paying it. **File quote** keeps proposed work separate from actual costs and grants no spending approval. A $100 service bill and a $10,000 replacement quote can share a job. Each job holds one recorded invoice, so use a separate work order if the replacement is later billed separately.
- **Vendors > Import from a spreadsheet** loads companies from a CSV, one row per person. The first person is the main contact; the rest become extra contacts with notes.

## Invoice lines and the capital plan

- Uploaded bills keep the vendor's line items, and each line can be tied to a unit. A unit's page lists what was billed to it.
- **Capital plan** shows equipment cost, straight-line book value, replacement cost falling due by year, and a suggested yearly reserve. It prints, and exports a fixed-asset list as CSV. Figures are for planning, not tax depreciation.
- Each unit has a **Price paid** field; without it the replacement cost stands in and the row is marked as an estimate.

## Not in version 1

Text-message alerts, password reset by email, vendor contracts and insurance tracking, the capital
replacement forecast, AI photo intake, calendar integration and the 3D campus model.
The Honeywell connection has been tested only against a stand-in service written from the published API shape,
not against Honeywell itself. It reads thermostats and never changes a set point or schedule.
Photos are stored on local disk, so hosting needs a persistent disk. The off-server copy is a backup, not where the site reads from.

## Access levels

- **Site administrator**: one person. Sees the Clients screen, can add a client and open any client as if they were its admin.
- **Admin**: everything inside their own organization, including inviting people, changing levels and downloading a backup.
- **Client**: only the pages under `/client`: their open and finished work, spending, upcoming inspections, and a form to report
  a problem. "Can approve work" is a separate tick for each person. Every other screen, action and file refuses them, because
  `getSession()` in `src/lib/auth.ts` returns nobody for a client; only `clientSession()` answers. An admin can open `/client`
  to see what a client sees. A client login sees every building in its organization.
- **Staff**: the screens an admin leaves switched on for them (Settings → Team → Edit). Hiding a screen hides that screen
  and blocks its address; figures that also appear elsewhere (a bill's amount on a work order) are still visible there.

New accounts are by invitation only. Invitation and password-reset links are emailed when Resend is set up; otherwise the
admin copies the link and sends it. Changing or resetting a password signs out that person's other devices.

**Backup**: Settings → Download backup gives a zip with `data.json` (every record of the organization, without password
hashes or thermostat tokens) and a `files/` folder with every photo and document.

**Off-server copy**: with the `BACKUP_S3_` settings filled in, each organization's records and every new photo and
document are copied to the storage hourly. It keeps one records file per day, and nothing is ever deleted there.

**Restore**: on a new, empty site with the same `BACKUP_S3_` settings, and with the site stopped, run `npm run restore` to list
the copies, then `npm run restore -- all` (or `-- <organization id> [date]` for one). It refuses if the organization is already
there. Passwords, invitations and connections to thermostats and Asana aren't in a copy: people use Forgot password (so
email must be set up on the new site), and the connections are made again in Settings.

**Automatic jobs**: `src/instrumentation.ts` runs each one through `runJob` (`src/lib/jobs.ts`), which records when it last ran and
emails the site administrator when one fails, stops running, or works again. Settings → Automatic jobs lists them, and Today shows
a warning. If the whole server is down it can't send that email, so use the host's own alerts for that.

## Price book

Site administrator only. Items (trade, name, unit) each hold real prices: from bill lines at any client, vendor rate cards,
or job history. The low–high range uses prices from the last 24 months and, with five or more, leaves out any price over
double or under half the typical one. Quote ranges add the coordination fee (default 6%). An item with no price in 12 months
is flagged. Price book → "bill lines to match" lists lines from recorded bills; with `ANTHROPIC_API_KEY` set, "Suggest
matches" proposes an item for each, and nothing is saved until confirmed.

## Setup walk

The first walk of a building, for the site administrator only (menu: Setup walk). Pick a client (or add a new one), pick or add a building, tick what the building has, and skip any whole sections that don't apply. The checklist lives in `src/checklists/` and each walk remembers the version it was done with. Every answer saves by itself. Anything marked "Later" collects on the walk's "To find out later" list, to be answered from the desk. `npm test` checks the checklist filtering and due-date rules.
