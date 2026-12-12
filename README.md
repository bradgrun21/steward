# Steward

Facilities management for churches. Version 1 covers:

- **Work orders** with photos, priority, assignment, due dates and an activity log
- **Public report form**: anyone can report a problem from a link or QR code, no login
- **Assets** with warranty, expected life, replacement cost and a QR label per asset
- **Scheduled maintenance**: recurring tasks open a work order shortly before they are due
- **Locations** (buildings and rooms), **team members** with admin and staff roles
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
| `APP_URL` | Public address, e.g. `https://facilities.example.org`. Used in QR codes. |
| `DATA_DIR` | Where to keep the embedded database and photos. Default `./data`. |

## Layout

- `src/db/schema.ts`: the tables. After changing it run `npm run db:generate`.
- `src/app/actions/`: everything that writes data. Each action checks the login and the organization.
- `src/app/(app)/`: signed-in screens. `src/app/report`, `src/app/a`: public report form.
- `src/lib/uploads.ts`: photo storage (local disk today; the one file to change for cloud storage).

## Not in version 1

Email notifications, password reset by email, vendors and contracts, the capital
replacement forecast, AI photo intake, calendar integration and the 3D campus model.
Photos are stored on local disk, so hosting needs a persistent disk until storage is moved to the cloud.
