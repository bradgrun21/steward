# Grun Solutions consultations

This feature is dormant until configured. The public form can still open an email draft without it.

## Activation after approval

1. Check the next migration number against main before merging. Migration 0047 adds only website_leads and website_stats. Run the test suite, type check and build on the complete checkout.
2. In Render Environment set GRUN_SITE_ORIGIN to the single HTTPS origin that serves the website, without a path or trailing slash. Set GRUN_INTAKE_ORG to the lower-case UUID of the operator’s own organization. Verify that organization before accepting any real submissions.
3. Confirm the migration and test with a fictional request. In the private site’s settings.js, configure intake with the HTTPS Steward URL ending in /api/grun. Confirm that browser policy allows this origin and preflight. No token goes into the site.
4. Check the request under Clients while working in the operator’s home organization. Repeat submission with the same request ID should create only one row. Test the email fallback separately. Status changes do not send messages or book appointments.
5. Before public launch review the privacy copy, request retention, and edge rate limits. The public write endpoint has strict fields, a fixed organization, payload limits and per-process throttling. Origin checks are for browsers and do not authenticate a visitor. Aggregate activity counts are directional and can include repeats. No per-visitor tracking or third-party analytics.

Set intake back to an empty string and unset GRUN_SITE_ORIGIN to stop accepting submissions. The existing rows remain available to the operator. Do not remove the tables to disable intake.
