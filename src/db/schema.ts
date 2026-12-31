import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid, type AnyPgColumn } from "drizzle-orm/pg-core";

export type GeoRef = { x: number; y: number; lat: number; lng: number };

// Every table except `organizations` carries org_id. All queries must filter
// on it: that is what keeps one customer's data separate from another's.

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  coverPhoto: text("cover_photo"),
  timezone: text("timezone").notNull().default("America/Chicago"),
  nextWorkOrderNumber: integer("next_work_order_number").notNull().default(1),
  // send new work orders straight to the preferred vendor for their trade
  autoDispatch: boolean("auto_dispatch").notNull().default(false),
  // new work orders wait for an admin's approval before going to a vendor
  requireApproval: boolean("require_approval").notNull().default(false),
  // default spending limit a vendor may reach without asking, whole dollars
  defaultNte: integer("default_nte"),
  // coordination fee added to vendor prices when quoting, as a percentage
  feePercent: doublePrecision("fee_percent").notNull().default(6),
  // the name texts open with, e.g. "Palm Valley Church"; empty uses the operator's name
  smsName: text("sms_name"),
  // this organisation's own wording for automatic texts, by template key
  smsTemplates: jsonb("sms_templates").$type<Record<string, string>>().notNull().default({}),
  // trades this organisation added to the standard list
  // the secret part of this organisation's address for forwarding invoices by email
  eventsToken: text("events_token").unique(),
  billsToken: text("bills_token").unique(),
  customTrades: jsonb("custom_trades").$type<string[]>().notNull().default([]),
  // screens most clients never need (thermostats, utilities), switched on per organisation
  extras: jsonb("extras").$type<string[]>().notNull().default([]),
  // the morning brief: who gets it and when (see lib/brief-rules)
  // the calendar feed and the daily cleaning list made from it (see lib/cleaning)
  cleaning: jsonb("cleaning").$type<CleaningSettings>().notNull().default({}),
  brief: jsonb("brief").$type<{ on?: boolean; hour?: number; weekdays?: boolean; phones?: string[]; emails?: string[] }>().notNull().default({}),
  // the local date the brief last went out, so it goes once a day
  briefSentOn: date("brief_sent_on"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    // a client only ever sees the /client pages (see src/lib/auth.ts)
    role: text("role", { enum: ["admin", "staff", "client"] }).notNull().default("staff"),
    canDirect: boolean("can_direct").notNull().default(false),
    // Team visibility and assignment are independent of spending approval.
    canApprove: boolean("can_approve").notNull().default(false),
    active: boolean("active").notNull().default(true),
    // the one person who runs the whole site and can open every client
    siteAdmin: boolean("site_admin").notNull().default(false),
    // screens a staff member may not open (see src/lib/tabs.ts); admins see everything
    hiddenTabs: jsonb("hidden_tabs").$type<string[]>().notNull().default([]),
    // raised when the password changes, which signs out every older session
    tokenVersion: integer("token_version").notNull().default(0),
    // mobile number, and when they agreed to receive job texts on it (null = not agreed)
    phone: text("phone"),
    smsConsentAt: timestamp("sms_consent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("users_org_idx").on(t.orgId)],
);

// An invitation to join an organisation. Only a hash of the link's secret is
// kept, so the link is shown once when it is made.
export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    role: text("role", { enum: ["admin", "staff", "client"] }).notNull().default("staff"),
    canApprove: boolean("can_approve").notNull().default(false),
    hiddenTabs: jsonb("hidden_tabs").$type<string[]>().notNull().default([]),
    tokenHash: text("token_hash").notNull(),
    invitedById: uuid("invited_by_id").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("invites_org_idx").on(t.orgId), uniqueIndex("invites_token_idx").on(t.tokenHash)],
);

// A one-time link for choosing a new password.
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("password_resets_token_idx").on(t.tokenHash), index("password_resets_user_idx").on(t.userId)],
);

export const locations = pgTable(
  "locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    // null parent = a building or outdoor area; otherwise a room inside it
    parentId: uuid("parent_id"),
    name: text("name").notNull(),
    // what a building has (sprinklers, a grease trap, an elevator...); the setup
    // walk leaves out the questions that don't apply
    features: jsonb("features").$type<string[]>().notNull().default([]),
    // where this room or area is on a map picture: the corners of its outline,
    // each 0..1 across and down the picture
    // other names the calendar uses for this room ("1st Grade", "Rm 104")
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    // what cleaning this room needs each time (floors, trash...), from the organisation's list of options
    cleanTasks: jsonb("clean_tasks").$type<string[]>().notNull().default([]),
    areaMapId: uuid("area_map_id").references((): AnyPgColumn => siteMaps.id, { onDelete: "set null" }),
    area: jsonb("area").$type<{ x: number; y: number }[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("locations_org_idx").on(t.orgId)],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    // short public code printed in the QR label, e.g. "K7M2QX"
    code: text("code").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull().default("Other"),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    manufacturer: text("manufacturer"),
    model: text("model"),
    serialNumber: text("serial_number"),
    installDate: date("install_date"),
    warrantyExpires: date("warranty_expires"),
    expectedLifeYears: integer("expected_life_years"),
    replacementCost: integer("replacement_cost"), // whole dollars
    purchaseCost: integer("purchase_cost"), // what was paid for it, whole dollars
    estimatedOriginalCents: integer("estimated_original_cents"),
    healthReview: jsonb("health_review").$type<import("../lib/unit-health").Review>().notNull().default({}),
    appliedResearch: jsonb("applied_research").$type<import("../lib/apply-equipment").Applied[]>().notNull().default([]),
    status: text("status", { enum: ["active", "retired"] }).notNull().default("active"),
    notes: text("notes"),
    photo: text("photo"),
    // more photos: a second label, the other side of a tag
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    // set for the simple safety items kept alongside equipment ("extinguisher",
    // "shutoff"); `details` holds that kind's own answers (see lib/capture)
    kind: text("kind"),
    details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
    // where it is: a spot on a site map (lat and lng are no longer used)
    // how its pin reads on the map: the number painted on the unit, and a picture for what it is
    mapLabel: text("map_label"),
    mapIcon: text("map_icon"),
    pinMapId: uuid("pin_map_id").references(() => siteMaps.id, { onDelete: "set null" }),
    pinX: doublePrecision("pin_x"),
    pinY: doublePrecision("pin_y"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assets_org_idx").on(t.orgId), uniqueIndex("assets_code_idx").on(t.code)],
);

// A picture of a site (an aerial photo, a site plan, a floor plan) that work
// can be pinned on.
export const siteMaps = pgTable(
  "site_maps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    image: text("image").notNull(), // stored photo name
    // the building this is a plan of (null = the whole site), and which floor
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    floor: text("floor"),
    // two known spots on the picture with their GPS coordinates, so a phone's
    // location can be turned into a spot on the picture
    geo: jsonb("geo").$type<{ a: GeoRef; b: GeoRef; aspect: number }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("site_maps_org_idx").on(t.orgId)],
);

// Things people need to find in a hurry (shutoffs, panels, extinguishers),
// marked on a map picture. Unlike work pins these stay put.
export const mapMarkers = pgTable(
  "map_markers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    mapId: uuid("map_id")
      .notNull()
      .references(() => siteMaps.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label").notNull().default(""),
    note: text("note").notNull().default(""),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("map_markers_org_idx").on(t.orgId)],
);

export const vendors = pgTable(
  "vendors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // trades use the same list as asset categories, so routing is a direct match
    trades: jsonb("trades").$type<string[]>().notNull().default([]),
    // top-level locations (sites) this vendor serves; empty = all of them
    siteIds: jsonb("site_ids").$type<string[]>().notNull().default([]),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    notes: text("notes"),
    preferred: boolean("preferred").notNull().default(false),
    // when the vendor agreed to receive job texts on their phone number (null = not agreed)
    smsConsentAt: timestamp("sms_consent_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    // secret in the link to this vendor's visit list (everything open for them)
    listToken: text("list_token"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("vendors_org_idx").on(t.orgId), uniqueIndex("vendors_list_token_idx").on(t.listToken)],
);

// Other people at a vendor besides the main contact kept on the vendor itself.
export const vendorContacts = pgTable(
  "vendor_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    vendorId: uuid("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    // set when the vendor added this person from one of their links and confirmed they agreed to texts
    textOkAt: timestamp("text_ok_at", { withTimezone: true }),
    byVendor: boolean("by_vendor").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("vendor_contacts_vendor_idx").on(t.vendorId)],
);

export const pmTasks = pgTable(
  "pm_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    instructions: text("instructions"),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    // other units the same visit covers (all the rooftop units, every extinguisher);
    // each becomes a line to check off on the work order
    moreAssetIds: jsonb("more_asset_ids").$type<string[]>().notNull().default([]),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
    category: text("category"),
    // required inspections (fire, backflow, hood...) are tracked on the Compliance page
    compliance: boolean("compliance").notNull().default(false),
    authority: text("authority"), // who requires it, e.g. "Fire marshal"
    // the work order cannot be closed until the inspection report is attached
    requiresDocument: boolean("requires_document").notNull().default(false),
    // the vendor who does this every time; the work order goes straight to them
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    // remind the vendor this many days before the visit (0 = that morning, null = never)
    reminderDays: integer("reminder_days"),
    intervalValue: integer("interval_value").notNull(),
    intervalUnit: text("interval_unit", { enum: ["day", "week", "month", "year"] }).notNull(),
    nextDueDate: date("next_due_date").notNull(),
    // open the work order this many days before it is due
    leadDays: integer("lead_days").notNull().default(7),
    // a photo of the inspection sticker or certificate this was set up from
    photo: text("photo"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pm_tasks_org_idx").on(t.orgId)],
);

export const workOrders = pgTable(
  "work_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status", { enum: ["open", "in_progress", "on_hold", "done", "cancelled"] })
      .notNull()
      .default("open"),
    priority: text("priority", { enum: ["low", "normal", "high", "urgent"] })
      .notNull()
      .default("normal"),
    source: text("source", { enum: ["staff", "public", "pm", "monitor", "text"] }).notNull().default("staff"),
    thermostatId: uuid("thermostat_id"),
    approvalStatus: text("approval_status", { enum: ["not_required", "pending", "approved", "rejected"] })
      .notNull()
      .default("not_required"),
    approvedById: uuid("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    pmTaskId: uuid("pm_task_id").references(() => pmTasks.id, { onDelete: "set null" }),
    assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    asanaItemId: uuid("asana_item_id").unique(),
    reporterEmail: text("reporter_email"),
    reporterName: text("reporter_name"),
    reporterContact: text("reporter_contact"),
    // the person reporting ticked the box to get text updates about this request
    reporterSmsConsent: boolean("reporter_sms_consent").notNull().default(false),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    dueDate: date("due_date"),
    // trade needed, e.g. "Plumbing"; drives vendor routing
    category: text("category"),
    // --- vendor dispatch ---
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    // secret in the link the vendor receives; whoever holds it can act on this job
    vendorToken: text("vendor_token"),
    vendorStatus: text("vendor_status", { enum: ["sent", "accepted", "declined", "completed"] }),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    scheduledFor: text("scheduled_for"), // "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", site local time
    nte: integer("nte"), // not-to-exceed, whole dollars
    invoiceAmount: integer("invoice_amount"), // whole dollars
    vendorNotes: text("vendor_notes"),
    // exact bill total in cents, for accounting; invoiceAmount is the rounded figure
    invoiceCents: integer("invoice_cents"),
    reminderDays: integer("reminder_days"),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    invoiceNumber: text("invoice_number"),
    invoiceDate: date("invoice_date"),
    // null on legacy records and unreviewed vendor submissions. Never infer "no".
    invoiceAccounting: text("invoice_accounting", { enum: ["yes", "no"] }),
    invoiceMultipleLocations: boolean("invoice_multiple_locations").notNull().default(false),
    invoiceRevision: integer("invoice_revision").notNull().default(0),
    // Historical timestamps also included exclusions entered outside Steward.
    invoiceExportedAt: timestamp("invoice_exported_at", { withTimezone: true }),
    // where the work is, as a spot on a site map (x and y are 0..1 across the picture)
    pinMapId: uuid("pin_map_id").references(() => siteMaps.id, { onDelete: "set null" }),
    pinX: doublePrecision("pin_x"),
    pinY: doublePrecision("pin_y"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("work_orders_org_status_idx").on(t.orgId, t.status),
    uniqueIndex("work_orders_org_number_idx").on(t.orgId, t.number),
    uniqueIndex("work_orders_vendor_token_idx").on(t.vendorToken),
  ],
);

// Files attached to a work order: invoices, inspection reports, anything else.
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrders.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["invoice", "report", "other"] }).notNull().default("other"),
    // A filed quote is a reference for later review, never an invoice or authorization.
    invoiceFingerprint: text("invoice_fingerprint"),
    quoteCents: integer("quote_cents"),
    quoteScope: text("quote_scope", { enum: ["service", "work", "unknown"] }),
    filename: text("filename").notNull(), // the name the uploader gave it
    storedName: text("stored_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    uploadedById: uuid("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    byVendor: boolean("by_vendor").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("documents_wo_idx").on(t.workOrderId)],
);

// The lines of a vendor's bill, kept as the vendor wrote them.
export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrders.id, { onDelete: "cascade" }),
    // the piece of equipment this line was for, when the bill covers several
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    position: integer("position").notNull().default(0),
    description: text("description").notNull(),
    detail: text("detail"), // the smaller print under the line, if any
    // the rooms this line's work was done in (carpet cleaning in five rooms); the cost is shared evenly between them
    roomIds: jsonb("room_ids").$type<string[]>().notNull().default([]),
    quantity: doublePrecision("quantity"),
    unitCents: integer("unit_cents"),
    amountCents: integer("amount_cents"),
    // set when the site administrator decided this line is not a price worth keeping (tax, a trip charge, a part)
    priceSkipped: boolean("price_skipped").notNull().default(false),
  },
  (t) => [index("invoice_lines_wo_idx").on(t.workOrderId), index("invoice_lines_asset_idx").on(t.assetId)],
);

// A bill line that covers several units (filters for every rooftop unit, say),
// with each unit's share of the line. A line for one unit uses assetId instead.
export const invoiceLineAssets = pgTable(
  "invoice_line_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    lineId: uuid("line_id")
      .notNull()
      .references(() => invoiceLines.id, { onDelete: "cascade" }),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrders.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    shareCents: integer("share_cents"),
  },
  (t) => [index("invoice_line_assets_line_idx").on(t.lineId), index("invoice_line_assets_asset_idx").on(t.assetId)],
);

export const utilityAccounts = pgTable(
  "utility_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(), // e.g. "Worship Center electric"
    type: text("type", { enum: ["electric", "water", "gas", "sewer", "trash", "other"] }).notNull(),
    provider: text("provider"),
    accountNumber: text("account_number"),
    unit: text("unit").notNull().default("kWh"),
    siteId: uuid("site_id").references(() => locations.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("utility_accounts_org_idx").on(t.orgId)],
);

export const utilityBills = pgTable(
  "utility_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => utilityAccounts.id, { onDelete: "cascade" }),
    periodEnd: date("period_end").notNull(), // the bill's service-through date
    days: integer("days"), // length of the billing period, when known
    usage: doublePrecision("usage"),
    cost: integer("cost").notNull(), // cents
    storedName: text("stored_name"), // the bill file, if uploaded
    // set when usage is well above what this account normally uses
    flagReason: text("flag_reason"),
    workOrderId: uuid("work_order_id").references(() => workOrders.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("utility_bills_account_period_idx").on(t.accountId, t.periodEnd)],
);

// One row per connected outside system per organisation (e.g. Honeywell).
export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["honeywell_home"] }).notNull(),
    // tokens are encrypted before they are stored (see src/lib/secrets.ts)
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("integrations_org_provider_idx").on(t.orgId, t.provider)],
);

export const thermostats = pgTable(
  "thermostats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    siteName: text("site_name"), // the location name in the thermostat account
    // the AC unit this thermostat controls; problems open work orders against it
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    indoorTemp: integer("indoor_temp"), // tenths of a degree
    coolSetpoint: integer("cool_setpoint"),
    heatSetpoint: integer("heat_setpoint"),
    mode: text("mode"),
    units: text("units").notNull().default("F"),
    online: boolean("online").notNull().default(true),
    // when the current problem started; cleared when readings return to normal
    offlineSince: timestamp("offline_since", { withTimezone: true }),
    deviationSince: timestamp("deviation_since", { withTimezone: true }),
    monitored: boolean("monitored").notNull().default(true),
    // one a person added by hand (not read from a thermostat account): it has a
    // label, a room and its AC unit, but no live readings
    manual: boolean("manual").notNull().default(false),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    photo: text("photo"),
    notes: text("notes"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("thermostats_org_external_idx").on(t.orgId, t.externalId)],
);

export const workOrderEvents = pgTable(
  "work_order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrders.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type", { enum: ["created", "comment", "status", "assigned", "vendor", "approval"] }).notNull(),
    body: text("body"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("work_order_events_wo_idx").on(t.workOrderId)],
);

// The cover note at the top of a month's report: drafted by AI or typed, then edited by a person.
export const reportNotes = pgTable(
  "report_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    month: text("month").notNull(), // "YYYY-MM"
    body: text("body").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("report_notes_org_month_idx").on(t.orgId, t.month)],
);

// Things Steward noticed and is waiting for a person to decide: a request that
// looks urgent or belongs on a regular visit, a bill that looks wrong. Nothing
// here has been acted on; accepting one is what makes the change.
export const suggestions = pgTable(
  "suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: ["priority", "visit", "duplicate", "bill_duplicate", "bill_high", "bill_over_limit", "bill_warranty", "report"],
    }).notNull(),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrders.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    detail: text("detail"),
    // what accepting would change, e.g. { priority: "urgent" } or { pmTaskId } or { otherId }
    data: jsonb("data").$type<Record<string, string>>().notNull().default({}),
    // "ai" when a model read the request, "rules" when plain matching did
    madeBy: text("made_by", { enum: ["ai", "rules"] }).notNull().default("rules"),
    status: text("status", { enum: ["open", "accepted", "dismissed"] }).notNull().default("open"),
    resolvedById: uuid("resolved_by_id").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("suggestions_org_status_idx").on(t.orgId, t.status), uniqueIndex("suggestions_once_idx").on(t.workOrderId, t.kind)],
);

export type Organization = typeof organizations.$inferSelect;
export type Suggestion = typeof suggestions.$inferSelect;
export type User = typeof users.$inferSelect;
export type Location = typeof locations.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type UtilityAccount = typeof utilityAccounts.$inferSelect;
export type UtilityBill = typeof utilityBills.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type Thermostat = typeof thermostats.$inferSelect;
export type Vendor = typeof vendors.$inferSelect;
export type PmTask = typeof pmTasks.$inferSelect;
export type WorkOrder = typeof workOrders.$inferSelect;
export type WorkOrderEvent = typeof workOrderEvents.$inferSelect;

// A walk through a building: snap photos of everything that needs attention,
// then decide what happens to each one.
export const walkthroughs = pgTable(
  "walkthroughs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    siteId: uuid("site_id").references(() => locations.id, { onDelete: "set null" }),
    status: text("status", { enum: ["open", "finished"] }).notNull().default("open"),
    // quick = walk and snap problems. setup = the first walk of a building,
    // driven by the checklist, that fills in its assets and inspections.
    kind: text("kind", { enum: ["quick", "setup"] }).notNull().default("quick"),
    // the checklist the setup walk was done with, so later edits don't change it
    checklistVersion: text("checklist_version"),
    // whole checklist sections left out of this walk ("no kitchen here")
    skippedSections: jsonb("skipped_sections").$type<string[]>().notNull().default([]),
    // what a setup walk has already turned into assets, tasks and findings
    filed: jsonb("filed")
      .$type<{ assets: Record<string, string>; tasks: Record<string, string>; findings: Record<string, string> }>()
      .notNull()
      .default({ assets: {}, tasks: {}, findings: {} }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("walkthroughs_org_idx").on(t.orgId)],
);

export const walkthroughItems = pgTable(
  "walkthrough_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    walkthroughId: uuid("walkthrough_id")
      .notNull()
      .references(() => walkthroughs.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    // These editable fields stay on the finding until a person creates an order.
    title: text("title").notNull().default(""),
    priority: text("priority", { enum: ["low", "normal", "high", "urgent"] }).notNull().default("normal"),
    assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
    category: text("category"),
    dueDate: date("due_date"),
    draftFlags: jsonb("draft_flags").$type<string[]>().notNull().default([]),
    note: text("note"),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    // null until someone decides. work_order = send to a vendor, in_house = our
    // own staff, wait = keep an eye on it, not_yet = needs doing but later.
    // visit = added to a recurring task's list for the vendor's next visit.
    action: text("action", { enum: ["work_order", "in_house", "visit", "wait", "not_yet"] }),
    workOrderId: uuid("work_order_id").references(() => workOrders.id, { onDelete: "set null" }),
    pmTaskId: uuid("pm_task_id").references(() => pmTasks.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    decidedById: uuid("decided_by_id").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("walkthrough_items_walk_idx").on(t.walkthroughId), index("walkthrough_items_org_action_idx").on(t.orgId, t.action)],
);

// One answer on a setup walk: a checklist question, or one unit of a repeated
// item (each AC unit, each extinguisher).
export const walkAnswers = pgTable(
  "walk_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    walkthroughId: uuid("walkthrough_id")
      .notNull()
      .references(() => walkthroughs.id, { onDelete: "cascade" }),
    sectionId: text("section_id").notNull(),
    itemId: text("item_id").notNull(),
    // 0 for a plain question; 1, 2, 3... for each unit of a repeated item
    seq: integer("seq").notNull().default(0),
    name: text("name"), // what this unit is called, e.g. "RTU-3"
    // later = find out at the desk. null = not looked at yet.
    result: text("result", { enum: ["pass", "fail", "na", "later"] }),
    failedChecks: jsonb("failed_checks").$type<string[]>().notNull().default([]),
    // the details written down for a unit (make, model, serial...)
    capture: jsonb("capture").$type<Record<string, string>>().notNull().default({}),
    // when each inspection was last done, by its name: a date, or "never"
    lastDone: jsonb("last_done").$type<Record<string, string>>().notNull().default({}),
    vendorName: text("vendor_name"),
    // what was marked "find out later": a detail's key, "last:<inspection>", or "vendor"
    later: jsonb("later").$type<string[]>().notNull().default([]),
    note: text("note"),
    priority: text("priority", { enum: ["low", "normal", "high", "urgent"] }),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("walk_answers_item_idx").on(t.walkthroughId, t.itemId, t.seq), index("walk_answers_org_idx").on(t.orgId)],
);

export type WalkAnswer = typeof walkAnswers.$inferSelect;
export type Walkthrough = typeof walkthroughs.$inferSelect;
export type WalkthroughItem = typeof walkthroughItems.$inferSelect;

// Things to pay attention to on a visit: "trim the hedge by the sign", with a
// photo. Added to a recurring task any time; they ride along on its next work
// order and the vendor sees them. Can also be added straight to a work order.
export const focusItems = pgTable(
  "focus_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    pmTaskId: uuid("pm_task_id").references(() => pmTasks.id, { onDelete: "cascade" }),
    workOrderId: uuid("work_order_id").references(() => workOrders.id, { onDelete: "cascade" }),
    // the request this came from, when a work order was put on a recurring
    // visit instead of being handled on its own; it closes when this is checked off
    sourceWorkOrderId: uuid("source_work_order_id").references(() => workOrders.id, { onDelete: "set null" }),
    note: text("note"),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    // done = checked by our own team. The vendor can only say they did it.
    done: boolean("done").notNull().default(false),
    vendorDoneAt: timestamp("vendor_done_at", { withTimezone: true }),
    pinMapId: uuid("pin_map_id").references(() => siteMaps.id, { onDelete: "set null" }),
    pinX: doublePrecision("pin_x"),
    pinY: doublePrecision("pin_y"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("focus_items_task_idx").on(t.pmTaskId), index("focus_items_wo_idx").on(t.workOrderId), index("focus_items_source_idx").on(t.sourceWorkOrderId)],
);

// ---- price book ----
// What work should cost, built from real bills. It belongs to the site
// administrator's own organisation (org_id) and learns from every client's
// jobs, so a price paid at one client informs a quote at another.
export const priceItems = pgTable(
  "price_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    trade: text("trade").notNull(),
    name: text("name").notNull(), // e.g. "AC unit check, rooftop, up to 10 tons"
    unit: text("unit", { enum: ["unit", "visit", "sqft", "zone", "job", "hour"] }).notNull().default("job"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("price_items_org_idx").on(t.orgId)],
);

// One real price for an item. The low-high range is worked out from these.
export const pricePoints = pgTable(
  "price_points",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => priceItems.id, { onDelete: "cascade" }),
    cents: integer("cents").notNull(), // price for one of the item's unit
    vendorName: text("vendor_name"),
    source: text("source", { enum: ["invoice", "rate_card", "job_history"] }).notNull().default("invoice"),
    pricedOn: date("priced_on").notNull(),
    note: text("note"),
    // where it came from, when it came from a bill; the client it was billed to
    clientOrgId: uuid("client_org_id").references(() => organizations.id, { onDelete: "set null" }),
    workOrderId: uuid("work_order_id").references(() => workOrders.id, { onDelete: "set null" }),
    invoiceLineId: uuid("invoice_line_id").references(() => invoiceLines.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("price_points_item_idx").on(t.itemId), index("price_points_line_idx").on(t.invoiceLineId)],
);

// People who signed up for job texts on the public sign-up page (the one the
// QR code opens). Kept as the record of who agreed, and when.
export const smsSignups = pgTable(
  "sms_signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    company: text("company"),
    phone: text("phone").notNull(), // digits only, with the country code
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sms_signups_phone_idx").on(t.orgId, t.phone)],
);

// A name for a phone number that texted in and isn't a vendor or staff member.
export const smsContacts = pgTable(
  "sms_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(), // digits only, with the country code
    name: text("name").notNull(),
    company: text("company"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sms_contacts_phone_idx").on(t.orgId, t.phone)],
);

export type ReceiptIssue = { filename: string; message: string; retry: boolean };

export const invoiceReceipts = pgTable("invoice_receipts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  emailId: text("email_id").notNull(),
  sender: text("sender").notNull(),
  subject: text("subject").notNull(),
  issues: jsonb("issues").$type<ReceiptIssue[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, t => [
  uniqueIndex("invoice_receipts_org_id_email_id_key").on(t.orgId, t.emailId),
  index("invoice_receipts_latest").on(t.orgId, t.createdAt),
]);

export const invoiceExports = pgTable("invoice_exports", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull(),
  entries: jsonb("entries").$type<{id: string; version: string}[]>().notNull(),
  cents: bigint("cents", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
}, t => [index("invoice_exports_lookup").on(t.orgId, t.userId, t.createdAt)]);

// An invoice that has been uploaded and read but not recorded yet. Kept here
// (not just on the screen) so closing the page never loses the checking done so far.
export const billDrafts = pgTable(
  "bill_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    storedName: text("stored_name").notNull(),
    filename: text("filename").notNull(),
    // set when the file came in by email
    inboundId: uuid("inbound_id"),
    message: text("message"),
    revision: integer("revision").notNull().default(0),
    // the line as it stands, edits included
    row: jsonb("row").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("bill_drafts_org_idx").on(t.orgId)],
);

// A PDF or picture that arrived by email and is waiting to be checked as an invoice.
export const inboundFiles = pgTable(
  "inbound_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    emailId: text("email_id").notNull(), // the mail service's id for the message
    attachmentId: text("attachment_id").notNull(),
    readingAt: timestamp("reading_at", { withTimezone: true }),
    readError: text("read_error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    draftCount: integer("draft_count").notNull().default(0),
    recordedCount: integer("recorded_count").notNull().default(0),
    storedName: text("stored_name").notNull(),
    filename: text("filename").notNull(),
    fromEmail: text("from_email"),
    subject: text("subject"),
    status: text("status", { enum: ["new", "used", "discarded", "filed"] }).notNull().default("new"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("inbound_files_attachment_idx").on(t.emailId, t.attachmentId), index("inbound_files_org_idx").on(t.orgId, t.status)],
);

// Things worth knowing about a room or building that aren't equipment: paint
// colours, lamp types, how to get on the roof. `kind` says which, and `details`
// holds that kind's own answers (see lib/capture).
export const locationNotes = pgTable(
  "location_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
    notes: text("notes"),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    pinMapId: uuid("pin_map_id").references(() => siteMaps.id, { onDelete: "set null" }),
    pinX: doublePrecision("pin_x"),
    pinY: doublePrecision("pin_y"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("location_notes_location_idx").on(t.locationId), index("location_notes_org_idx").on(t.orgId)],
);

export type LocationNote = typeof locationNotes.$inferSelect;
export type InboundFile = typeof inboundFiles.$inferSelect;
export type FocusItem = typeof focusItems.$inferSelect;
export type PriceItem = typeof priceItems.$inferSelect;
export type PricePoint = typeof pricePoints.$inferSelect;
export type VendorContact = typeof vendorContacts.$inferSelect;
export type InvoiceLine = typeof invoiceLines.$inferSelect;
export type MapMarker = typeof mapMarkers.$inferSelect;
export type SiteMap = typeof siteMaps.$inferSelect;
export type Invite = typeof invites.$inferSelect;

// The people a vendor says need a job's details: the technician who will be on
// site. Each gets their own link, which shows the job and takes photos but
// cannot accept, reschedule or close it.
export const jobTechs = pgTable(
  "job_techs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workOrderId: uuid("work_order_id")
      .notNull()
      .references(() => workOrders.id, { onDelete: "cascade" }),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    phone: text("phone"), // digits only, with the country code
    email: text("email"),
    token: text("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_techs_wo_idx").on(t.workOrderId), index("job_techs_phone_idx").on(t.phone), uniqueIndex("job_techs_token_idx").on(t.token)],
);

export type JobTech = typeof jobTechs.$inferSelect;

// Every text message sent or received, kept so the Messages screen can show
// each conversation. `phone` is digits with the country code ("19565550100").
export const smsMessages = pgTable(
  "sms_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    phone: text("phone").notNull(),
    body: text("body").notNull().default(""),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    // out: did the carrier service accept it
    failed: boolean("failed").notNull().default(false),
    error: text("error"), // why, in plain words
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    workOrderId: uuid("work_order_id").references(() => workOrders.id, { onDelete: "set null" }),
    sentById: uuid("sent_by_id").references(() => users.id, { onDelete: "set null" }),
    // the carrier service's own id for an incoming text, so a repeat delivery is ignored
    providerId: text("provider_id"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sms_messages_org_phone_idx").on(t.orgId, t.phone, t.createdAt), uniqueIndex("sms_messages_provider_idx").on(t.providerId)],
);

export type SmsMessage = typeof smsMessages.$inferSelect;

export type CleaningSettings = {
  /** the calendar's private subscribe link, encrypted */
  feed?: string;
  vendorId?: string | null;
  /** send each day's list on its own at this hour */
  auto?: boolean;
  hour?: number;
  /** a week-ahead email on Sunday evening */
  weekly?: boolean;
  syncedAt?: string;
  syncError?: string | null;
  daySentOn?: string;
  weekSentOn?: string;
  /** an admin approves each day's rooms before anything goes to the vendor (on unless set false) */
  review?: boolean;
  /** the Monday of the week admins were last asked to review, reminded about, and that was sent */
  weekAskedFor?: string;
  weekRemindedFor?: string;
  weekSentFor?: string;
  /** when admins are asked to look over next week, and when the week-ahead email goes: weekday (0 = Sunday) and hour */
  askDay?: number;
  askHour?: number;
  weekDay?: number;
  weekHour?: number;
  /** the day admins were told today's list is waiting */
  dayHeldOn?: string;
  /** what a room can need when it's cleaned; every room ticks from this one list (unset = the starter list) */
  tasks?: string[];
  /** fixes to remember: what an event's location says -> the rooms it means */
  learned?: Record<string, string[]>;
};

// What's on the organisation's own calendar, copied from its feed, with the
// rooms each event uses worked out from the wording.
export const calendarEvents = pgTable(
  "calendar_events",
  {
    manual: boolean("manual").notNull().default(false),
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // the feed's id for the event plus its start time
    title: text("title").notNull(),
    location: text("location").notNull().default(""),
    description: text("description").notNull().default(""),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    roomIds: jsonb("room_ids").$type<string[]>().notNull().default([]),
    // room names found that could mean more than one room
    unsure: jsonb("unsure").$type<string[]>().notNull().default([]),
    // a person chose the rooms (or said none need cleaning): a re-read leaves them alone
    fixed: boolean("fixed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendar_events_key_idx").on(t.orgId, t.key), index("calendar_events_start_idx").on(t.orgId, t.startsAt)],
);
export type CalendarEventRow = typeof calendarEvents.$inferSelect;

// One day's cleaning list as the cleaning vendor sees it: the link they open
// and the rooms they have ticked off.
export const cleaningDays = pgTable(
  "cleaning_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    token: text("token").notNull(),
    done: jsonb("done").$type<string[]>().notNull().default([]),
    // what staff changed before it went: rooms added by hand, and suggested rooms taken off
    added: jsonb("added").$type<string[]>().notNull().default([]),
    removed: jsonb("removed").$type<string[]>().notNull().default([]),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cleaning_days_day_idx").on(t.orgId, t.day), uniqueIndex("cleaning_days_token_idx").on(t.token)],
);
export type CleaningDay = typeof cleaningDays.$inferSelect;

// A named set of rooms ("Kids wing", "Sunday setup"). An event that names the
// group uses every room in it.
export const roomGroups = pgTable(
  "room_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    roomIds: jsonb("room_ids").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("room_groups_org_idx").on(t.orgId)],
);
export type RoomGroup = typeof roomGroups.$inferSelect;

// A remodel, build-out or other one-off project: its quotes and bills, what it
// was expected to cost against what it did, and its timeline.
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    status: text("status").$type<"planning" | "active" | "on_hold" | "done">().notNull().default("planning"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("projects_org_idx").on(t.orgId)],
);
export type Project = typeof projects.$inferSelect;

// One line of a project's cost breakdown ("Flooring", "Electrical").
export const projectLines = pgTable(
  "project_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // set on a part of a bigger line ("Materials" under "Flooring"); one level deep
    parentId: uuid("parent_id").references((): AnyPgColumn => projectLines.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    // what it was expected to cost at the start (the quote or budget), in cents
    initialCents: integer("initial_cents"),
    // what it has cost, typed in; ignored once invoices are filed on the line
    actualCents: integer("actual_cents"),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("project_lines_project_idx").on(t.projectId)],
);
export type ProjectLine = typeof projectLines.$inferSelect;

// Anything filed on a project: quotes, invoices, contracts, drawings, photos.
export const projectDocs = pgTable(
  "project_docs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    lineId: uuid("line_id").references(() => projectLines.id, { onDelete: "set null" }),
    kind: text("kind").$type<"quote" | "invoice" | "contract" | "plan" | "photo" | "other">().notNull().default("other"),
    // an amount can be recorded with no file behind it
    filename: text("filename"),
    storedName: text("stored_name"),
    amountCents: integer("amount_cents"),
    docDate: date("doc_date"),
    note: text("note").notNull().default(""),
    uploadedById: uuid("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("project_docs_project_idx").on(t.projectId)],
);
export type ProjectDoc = typeof projectDocs.$inferSelect;

// A step on a project's timeline ("Demo", "Permit approved", "Flooring install").
export const projectSteps = pgTable(
  "project_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    done: boolean("done").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("project_steps_project_idx").on(t.projectId)],
);
export type ProjectStep = typeof projectSteps.$inferSelect;

// Draft findings stay separate from the asset's recorded purchase and replacement costs.
export const equipmentResearch = pgTable("equipment_research", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  assetId: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
  identity: text("identity").notNull(),
  findings: jsonb("findings").$type<import("../lib/equipment").Finding[]>().notNull(),
  approved: jsonb("approved").$type<number[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("equipment_research_asset_idx").on(t.orgId, t.assetId)]);

export const storagePlaces = pgTable("storage_places", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  locationId: uuid("location_id").notNull().references(() => locations.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  normalized: text("normalized").notNull(),
  pinMapId: uuid("pin_map_id").references(() => siteMaps.id, { onDelete: "set null" }),
  pinX: doublePrecision("pin_x"),
  pinY: doublePrecision("pin_y"),
  proposedBy: uuid("proposed_by").notNull(),
  reviewedBy: uuid("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("storage_location_name_idx").on(t.orgId, t.locationId, t.normalized)]);

// One product, with its original storage spot and optional additional spots.
// Current saves write the live state explicitly. Older pending items remain editable drafts.
export const inventoryEntries = pgTable("inventory_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  buildingId: uuid("building_id").notNull().references(() => locations.id, { onDelete: "restrict" }),
  category: text("category").notNull(),
  name: text("name").notNull(),
  storageId: uuid("storage_id").references(() => storagePlaces.id, { onDelete: "restrict" }),
  spot: text("spot").notNull(),
  quantity: integer("quantity"),
  unit: text("unit").notNull().default(""),
  purchaseUrls: jsonb("purchase_urls").$type<string[]>().notNull().default([]),
  photo: text("photo"),
  revision: integer("revision").notNull().default(0),
  notes: text("notes").notNull().default(""),
  state: text("state", { enum: ["pending", "approved", "rejected", "archived"] }).notNull().default("pending"),
  replaces: uuid("replaces"),
  proposedBy: uuid("proposed_by").notNull(),
  reviewedBy: uuid("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("inventory_scope_idx").on(t.orgId, t.buildingId, t.state),
  check("inventory_count_range", sql`${t.quantity} BETWEEN 0 AND 999999`),
]);

export const inventoryStock = pgTable("inventory_stock", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => inventoryEntries.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  buildingId: uuid("building_id").notNull().references(() => locations.id, { onDelete: "restrict" }),
  storageId: uuid("storage_id").references(() => storagePlaces.id, { onDelete: "restrict" }),
  spot: text("spot").notNull(),
  quantity: integer("quantity"),
}, t => [
  uniqueIndex("inventory_stock_item_idx").on(t.orgId, t.itemId, t.position),
  check("stock_count_range", sql`${t.quantity} BETWEEN 0 AND 999999`),
]);

// A room can use supplies from a different building. Usage never adds to stock.
export const inventoryUses = pgTable("inventory_uses", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => inventoryEntries.id, { onDelete: "cascade" }),
  locationId: uuid("location_id").notNull().references(() => locations.id, { onDelete: "cascade" }),
}, t => [uniqueIndex("inventory_uses_idx").on(t.orgId, t.itemId, t.locationId)]);

// Retain migration 0052 and its data for backups. No active feature reads or writes these drafts.
export const facilityGuides = pgTable("facility_guides", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  locationId: uuid("location_id").references(() => locations.id, { onDelete: "restrict" }),
  assetId: uuid("asset_id").references(() => assets.id, { onDelete: "restrict" }),
  draft: jsonb("draft").notNull(),
  state: text("state", { enum: ["pending", "approved", "rejected", "archived"] }).notNull().default("pending"),
  replaces: uuid("replaces").references((): AnyPgColumn => facilityGuides.id),
  proposedBy: uuid("proposed_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  archivedBy: uuid("archived_by").references(() => users.id),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
}, t => [
  check("facility_guides_one_target", sql`(${t.locationId} IS NULL) <> (${t.assetId} IS NULL)`),
  index("facility_guides_location_idx").on(t.orgId, t.locationId, t.state),
  index("facility_guides_asset_idx").on(t.orgId, t.assetId, t.state),
]);

// One scheduled occurrence only. Recurring template text, recipient details,
// delivery links and consent remain in their original records.
export const scheduledTextEdits = pgTable("scheduled_text_edits", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  occurrenceId: text("occurrence_id").notNull(),
  day: date("day").notNull(),
  body: text("body").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  editorId: uuid("editor_id").references(() => users.id, { onDelete: "set null" }),
}, t => [
  uniqueIndex("scheduled_text_occurrence_idx").on(t.orgId, t.occurrenceId),
  check("scheduled_text_body_length", sql`char_length(${t.body}) BETWEEN 1 AND 480`),
]);

export const scheduledEmailEdits = pgTable("scheduled_email_edits", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  occurrenceId: text("occurrence_id").notNull(),
  day: date("day").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  editorId: uuid("editor_id").references(() => users.id, { onDelete: "set null" }),
}, t => [
  uniqueIndex("scheduled_email_occurrence_idx").on(t.orgId, t.occurrenceId),
]);

// One claim per occurrence, channel and recipient. The key is an opaque hash,
// so this ledger doesn't retain addresses, phone numbers or private links.
export const scheduledDeliveries = pgTable("scheduled_deliveries", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  key: text("delivery_key").notNull(),
  day: date("day").notNull(),
  state: text("state", { enum: ["sending", "sent", "uncertain"] }).notNull().default("sending"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("scheduled_delivery_key_idx").on(t.orgId, t.key),
  check("scheduled_delivery_state", sql`${t.state} IN ('sending', 'sent', 'uncertain')`),
]);

// A facilities plan survives removal or rescheduling of its feed occurrence.
// Never cascade from the disposable calendar cache.
export type Reservation = { item: string; building: string; quantity: number; before: number; after: number; unit: string };
export type EventDetails = {
  facilitiesHidden?: boolean;
  layout?: import("@/lib/room-layout").RoomLayout;
  equipment?: Reservation[];
  brief?: {
    at: string; hash: string; summary: string; diagrams: string[];
    supplies: { item: string; quantity: string; source: string }[];
    questions: string[]; actions: { title: string; teardown: boolean }[];
  };
  alerts?: { staff: string; version: string; question: string; ready: boolean; code: string };
  contact?: string;
  phone?: string;
  campus?: string;
  notes?: { id: string; text: string; by: string; at: string }[];
  files?: { storedName: string; filename: string }[];
  orders?: string[];
  sharedTasks?: string[];
};
export const eventPlans = pgTable("event_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  title: text("title").notNull(),
  location: text("location").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  details: jsonb("details").$type<EventDetails>().notNull().default({}),
}, t => [uniqueIndex("event_plan_occurrence").on(t.orgId, t.key)]);
export type EventPlan = typeof eventPlans.$inferSelect;

export const eventTasks = pgTable("event_tasks", {
  category: text("category"),
  scheduleKey: text("schedule_key"),
  relativeMinutes: integer("relative_minutes"),
  copiedFrom: uuid("copied_from"),
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  planId: uuid("plan_id").notNull().references(() => eventPlans.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  teardown: boolean("teardown").notNull().default(false),
  assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
  due: date("due"),
  done: boolean("done").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("event_schedule_once").on(t.planId,t.scheduleKey),uniqueIndex("event_copy_once").on(t.planId,t.copiedFrom),index("event_tasks_org_plan").on(t.orgId,t.planId)]);
export type EventTask = typeof eventTasks.$inferSelect;

export type AsanaApproval = {
  autoLinked?: boolean;
  kind: "event" | "order" | "inspection" | "maintenance" | "walkthrough";
  id: string;
  notes: string;
  title: string;
  by: string;
  at: string;
};
export type AsanaRules = {
  collaborators?: string[];
  assignees?: string[];
  project: string;
  assignee: string;
  following: boolean;
  automatic: boolean;
  write: boolean;
};
export const asanaConnections = pgTable("asana_connections", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  owner: uuid("owner").notNull().references(() => users.id, { onDelete: "cascade" }),
  revision: uuid("revision").notNull().defaultRandom(),
  secret: text("secret").notNull(),
  account: text("account").notNull(),
  actor: text("actor").notNull(),
  workspace: text("workspace").notNull(),
  workspaceName: text("workspace_name").notNull(),
  rules: jsonb("rules").$type<AsanaRules>().notNull(),
  lastSync: timestamp("last_sync", { withTimezone: true }),
  warning: text("warning"),
});
export type AsanaConnection = typeof asanaConnections.$inferSelect;

export type RecurringReview = {
  reason: string;
  expected: { title: string; campus: string; day: string | null; source: string; series: string }[];
  eventId?: string;
  linkedItem?: string;
};
export type AsanaData = {
  recurringReview?: RecurringReview;
  projectIds?: string[];
  assigneeId?: string;
  title: string;
  due: string | null;
  notes: string;
  completed: boolean;
  assignee: string;
  projects: string[];
  comments?: { by: string; text: string }[];
};
export const asanaItems = pgTable("asana_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  workspace: text("workspace").notNull(),
  gid: text("gid").notNull(),
  approval: jsonb("approval").$type<AsanaApproval>(),
  data: jsonb("data").$type<AsanaData>().notNull(),
  taskId: uuid("task_id").unique().references(() => eventTasks.id, { onDelete: "set null" }),
  dismissed: boolean("dismissed").notNull().default(false),
  refreshed: timestamp("refreshed", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("asana_task_source").on(t.orgId,t.workspace,t.gid)]);
export type AsanaItem = typeof asanaItems.$inferSelect;

export const eventMessages = pgTable("event_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  planId: uuid("plan_id").references(() => eventPlans.id, { onDelete: "cascade" }),
  source: text("source").notNull().unique(),
  kind: text("kind").notNull(),
  sender: text("sender").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  state: text("state").notNull().default("review"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("event_messages_review").on(t.orgId, t.state)]);

export type SeriesPayload =
  | {kind:"timeline"; steps:import("@/lib/event-timing").Step[]}
  | {kind:"layout"; layout:import("@/lib/room-layout").RoomLayout}
  | {kind:"equipment"; booking:Reservation}
  | { kind: "task"; asana?: { signature: string; legacy: boolean; anchor: string; firstDay: string; campus: string; offset: number }; category?:string|null; id: string; shared: boolean; title: string; teardown: boolean; owner: string | null; offset: number | null; minutes?:number|null }
  | { kind: "note"; note: NonNullable<EventDetails["notes"]>[number] }
  | { kind: "file"; file: NonNullable<EventDetails["files"]>[number] }
  | { kind: "order"; id: string }
  | { kind: "contact"; name: string; phone: string };

export const eventRules = pgTable("event_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  series: text("series").notNull(),
  since: timestamp("since", { withTimezone:true }),
  payload: jsonb("payload").$type<SeriesPayload>().notNull(),
  applied: jsonb("applied").$type<string[]>().notNull(),
}, t=>[index("event_rules_series").on(t.orgId,t.series)]);

// How each automatic job is doing, for the whole site. One row per job in src/lib/jobs.ts.
export const jobRuns = pgTable("job_runs", {
  job: text("job").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  // set at the first failure in a row, cleared when it works again
  failingSince: timestamp("failing_since", { withTimezone: true }),
  lastError: text("last_error"),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
});
export type JobRun = typeof jobRuns.$inferSelect;

// Private to one operator in their home organization. Never part of tenant exports.
export const ownerRecords = pgTable("owner_records", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  key: text("record_key").notNull(),
  revision: integer("revision").notNull().default(1),
  content: jsonb("content").$type<unknown>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("owner_records_key").on(t.orgId, t.ownerId, t.key)]);

// A migration pins one existing operator. There is no public enrollment action.
export const ownerBinding = pgTable("owner_binding", {
  singleton: boolean("singleton").primaryKey().default(true),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [check("single_owner", sql`${t.singleton}`)]);

// Private Operations records. Unmatched messages have no client and never appear
// in client exports. A matched message also has a normal SMS and timeline entry.
export const contractorReplies = pgTable("contractor_replies", {
  id: uuid("id").primaryKey().defaultRandom(),
  providerId: text("provider_id").notNull(),
  phone: text("phone").notNull(),
  body: text("body").notNull(),
  photos: jsonb("photos").$type<string[]>().notNull().default([]),
  orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
  workOrderId: uuid("work_order_id").references(() => workOrders.id, { onDelete: "cascade" }),
  // Keep the original sender identity if a contact is later removed or replaced.
  vendorId: uuid("vendor_id"),
  techId: uuid("tech_id"),
  sender: text("sender").notNull().default(""),
  reason: text("reason").notNull().default(""),
  candidates: jsonb("candidates").$type<{id:string;orgId:string;vendorId:string;techId:string|null}[]>().notNull().default([]),
  // NULL is reserved for pre-upgrade messages, [] means no eligible requester.
  facilityCandidates: jsonb("facility_candidates").$type<{id:string;orgId:string;userId:string|null}[]>(),
  verification: text("verification", {enum: ["verified", "unresolved"]}),
  insight: jsonb("insight").$type<import("../lib/reply-insight").ReplyInsight>().notNull(),
  receivedAt: timestamp("received_at", {withTimezone:true}).notNull().default(sql`clock_timestamp()`),
  reviewedAt: timestamp("reviewed_at", {withTimezone:true}),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
}, t=>[
  uniqueIndex("contractor_replies_provider_idx").on(t.providerId),
  index("contractor_replies_work_idx").on(t.workOrderId,t.receivedAt),
  index("contractor_replies_review_idx").on(t.reviewedAt),
  check("reply_scope",sql`(${t.orgId} IS NULL) = (${t.workOrderId} IS NULL)`),
]);

// One versioned schedule per client. Office changes never alter work orders.
export const officeHours = pgTable("office_hours", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  revision: uuid("revision").notNull().defaultRandom(),
  settings: jsonb("settings").$type<import("../lib/office-hours").OfficeHours>().notNull(),
});

export const officeReviews = pgTable("office_reviews", {
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  day: date("day").notNull(),
  state: text("state", { enum: ["contacted", "access", "sending", "sent", "uncertain", "verified"] }).notNull(),
  actor: uuid("actor").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("office_review_once").on(t.orgId, t.key),
  index("office_review_day").on(t.orgId, t.day),
  check("office_review_state", sql`${t.state} IN ('contacted', 'access', 'sending', 'sent', 'uncertain', 'verified')`),
]);
