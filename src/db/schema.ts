import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Every table except `organizations` carries org_id. All queries must filter
// on it: that is what keeps one customer's data separate from another's.

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("America/Chicago"),
  nextWorkOrderNumber: integer("next_work_order_number").notNull().default(1),
  // send new work orders straight to the preferred vendor for their trade
  autoDispatch: boolean("auto_dispatch").notNull().default(false),
  // new work orders wait for an admin's approval before going to a vendor
  requireApproval: boolean("require_approval").notNull().default(false),
  // default spending limit a vendor may reach without asking, whole dollars
  defaultNte: integer("default_nte"),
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
    role: text("role", { enum: ["admin", "staff"] }).notNull().default("staff"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("users_org_idx").on(t.orgId)],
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
    status: text("status", { enum: ["active", "retired"] }).notNull().default("active"),
    notes: text("notes"),
    photo: text("photo"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assets_org_idx").on(t.orgId), uniqueIndex("assets_code_idx").on(t.code)],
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
    notes: text("notes"),
    preferred: boolean("preferred").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("vendors_org_idx").on(t.orgId)],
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
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
    category: text("category"),
    intervalValue: integer("interval_value").notNull(),
    intervalUnit: text("interval_unit", { enum: ["day", "week", "month", "year"] }).notNull(),
    nextDueDate: date("next_due_date").notNull(),
    // open the work order this many days before it is due
    leadDays: integer("lead_days").notNull().default(7),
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
    source: text("source", { enum: ["staff", "public", "pm", "monitor"] }).notNull().default("staff"),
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
    reporterName: text("reporter_name"),
    reporterContact: text("reporter_contact"),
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("work_orders_org_status_idx").on(t.orgId, t.status),
    uniqueIndex("work_orders_org_number_idx").on(t.orgId, t.number),
    uniqueIndex("work_orders_vendor_token_idx").on(t.vendorToken),
  ],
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

export type Organization = typeof organizations.$inferSelect;
export type User = typeof users.$inferSelect;
export type Location = typeof locations.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type Thermostat = typeof thermostats.$inferSelect;
export type Vendor = typeof vendors.$inferSelect;
export type PmTask = typeof pmTasks.$inferSelect;
export type WorkOrder = typeof workOrders.$inferSelect;
export type WorkOrderEvent = typeof workOrderEvents.$inferSelect;
